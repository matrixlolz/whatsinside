const MAX_ROWS = 300, MAX_COLUMNS = 50
const n = (count, one, many = one + 's') => `${count.toLocaleString('en')} ${count === 1 ? one : many}`

/** Numbers of 2 and 4 bytes with only as many digits as they really have: 0.1 and not 0.10000000149011612. */
const short = (value, bits) => {
  if (!value || !Number.isFinite(value)) return value
  const size = Math.log2(Math.abs(value))
  // Halfway to the next number. Below 1, 2, 4, 8 and so on the numbers are twice as close.
  const close = 2 ** (Math.floor(size) - bits - (Number.isInteger(size) ? 1 : 0))
  for (let digits = 1; digits < 17; digits++) {
    const less = Number(value.toPrecision(digits))
    if (Math.abs(less - value) < close) return less
  }
  return value
}

/** A number of 2 bytes with a fraction: 1 bit for the sign, 5 for the size, 10 for the digits. */
const half = (bits) => {
  const sign = bits >> 15 ? -1 : 1, size = (bits >> 10) & 31, digits = bits & 1023
  if (size === 31) return digits ? NaN : sign * Infinity
  return sign * (size ? (1024 + digits) * 2 ** (size - 25) : digits * 2 ** -24)
}

const letters = (codes) => codes.map((code) => (code > 0x10ffff ? '?' : String.fromCodePoint(code))).join('').replace(/\0+$/, '')

// How each kind is called, and how one of them is read.
const FRACTION = 'numbers with a fraction', WHOLE = 'whole numbers', COUNT = 'whole numbers, never below zero'
const KINDS = {
  f2: [FRACTION, (f, label) => f.quiet(label, () => short(half(f.u16(label)), 11))],
  f4: [FRACTION, (f, label) => short(f.f32(label), 24)],
  f8: [FRACTION, (f, label) => f.f64(label)],
  i1: [WHOLE, (f, label) => f.i8(label)],
  i2: [WHOLE, (f, label) => f.i16(label)],
  i4: [WHOLE, (f, label) => f.i32(label)],
  i8: [WHOLE, (f, label) => f.i64(label, '', { exact: true })],
  u1: [COUNT, (f, label) => f.u8(label)],
  u2: [COUNT, (f, label) => f.u16(label)],
  u4: [COUNT, (f, label) => f.u32(label)],
  u8: [COUNT, (f, label) => f.u64(label, '', { exact: true })],
  b1: ['yes or no', (f, label) => (f.pick(label, 1, { 0: 'no', 1: 'yes' }) ? 'yes' : 'no')],
}
const LENGTH = 'The description is filled up with spaces, so that the numbers start at a round place.'
const OTHERS = { O: 'Python objects', M: 'dates', m: 'lengths of time', c: 'complex numbers', V: 'raw bytes', f: 'very exact numbers' }

export default {
  name: 'NumPy array',
  names: ['*.npy'],
  starts: '93 4E 55 4D 50 59',
  shelf: 'Data',
  story: 'NumPy is the part of Python that works with big tables of numbers. Scientists keep measurements in such files, and people who train AI models keep pictures, sounds and texts in them, all turned into numbers. The start of the file is a short piece of Python that says how big the table is. After that there are only numbers.',
  tip: 'In Python, numpy.load("file.npy") opens it, and numpy.savetxt("file.csv", array, delimiter=",") turns a table into a file for Excel.',
  sources: ['https://numpy.org/doc/stable/reference/generated/numpy.lib.format.html'],
  by: 'PhysBY',

  read(f, show) {
    const about = f.group('Header', () => {
      f.expect('Signature', [0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59], 'The byte 93, then the letters NUMPY.')
      const version = f.u8('Version', 'Nearly always 1. Newer ones allow longer descriptions and names in every script.')
      f.u8('Version, after the point')
      if (version < 1 || version > 3) f.stop(`This is version ${version} of the format. Only 1, 2 and 3 are read here.`)
      const length = version === 1 ? f.u16('Length of the description', LENGTH) : f.u32('Length of the description', LENGTH)
      return f.text('Description', length, 'A piece of Python. “descr” is the kind of numbers and “shape” is how many there are in each direction.', { as: version === 3 ? 'utf8' : 'latin1' })
    })

    const shape = /'shape':\s*\(([\d\sL,]*)\)/.exec(about)?.[1].match(/\d+/g)?.map(Number) ?? (/'shape':\s*\(\s*\)/.test(about) ? [] : null)
    if (!shape) f.stop('The description doesn’t say how big the array is.')
    const count = shape.reduce((all, size) => all * size, 1)
    const [rows, columns] = shape.slice(-2)
    const inWords = shape.length === 2 ? `${n(rows, 'row')}, ${n(columns, 'column')}`
      : shape.length === 3 ? `${n(shape[0], 'table')} with ${n(rows, 'row')} and ${n(columns, 'column')} each` : ''
    show.fact('Shape', shape.length ? `${shape.map((size) => size.toLocaleString('en')).join(' × ')}${inWords && ` (${inWords})`}` : 'A single value')

    const fields = /'descr':\s*\[/.test(about)
    const [, kind, order, letter, size] = /'descr':\s*'(([<>|=]?)([A-Za-z])(\d*)[^']*)'/.exec(about) ?? []
    if (fields) {
      show.fact('Holds', `several values in each place, with the names ${[...about.matchAll(/\('([^']+)',/g)].map((found) => found[1]).join(', ')}. That kind isn’t read yet`)
      return void f.unknown(f.left)
    }
    if (!kind) f.stop('The description doesn’t say what kind of numbers these are.')

    const words = letter === 'U' || letter === 'S'
    const [called, readNumber] = KINDS[letter + size] ?? []
    if (!words && !called) {
      show.fact('Holds', `${OTHERS[letter] ?? 'something nobody has seen here before'} (${kind}). That kind can’t be shown here`)
      if (letter !== 'O') return void f.unknown(f.left)
      show.fact('Careful', 'Opening Python objects can start a program that is hidden in the file. NumPy only does it with allow_pickle=True. Do that only with files from people you trust.')
      return void f.bytes('Python objects', f.left, 'Packed by “pickle”, a part of Python.')
    }
    const wide = Number(size) * (letter === 'U' ? 4 : 1)
    show.fact('Holds', words ? `words, up to ${n(Number(size), 'letter')} each (${kind})` : `${called}, ${n(wide, 'byte')} each (${kind})`)

    const byColumns = /'fortran_order':\s*True/.test(about) && shape.length > 1
    if (byColumns) show.fact('Order in the file', 'Column by column. The table below is the right way round')
    if (order === '>') f.big()

    const read = !words ? readNumber
      : letter === 'U' ? (_, label) => f.quiet(label, () => letters(f.numbers(label, Number(size), 4)))
        : (_, label) => f.text(label, wide, '', { as: 'latin1' })
    const start = f.pos
    const have = Math.min(count, wide ? Math.floor(f.left / wide) : count)

    // How far apart two neighbours are, in each direction.
    const steps = shape.map((_, i) => (byColumns ? shape.slice(0, i) : shape.slice(i + 1)).reduce((all, size) => all * size, 1))
    const placeOf = (number) => shape.map((size, i) => (Math.floor(number / steps[i]) % size) + 1)

    // A few numbers get a line each in the X-ray. Many become one line, and only what the table needs is read.
    const values = []
    const title = words ? 'The words' : 'The numbers'
    if (have <= 1000) f.group(title, () => { for (let i = 0; i < have; i++) values.push(read(f, shape.length ? `Place ${placeOf(i).join(', ')}` : 'Value')) })
    const value = (i) => (i >= have ? '' : String(have <= 1000 ? values[i] : f.at(start + i * wide, () => read(f, 'Value'))))

    // One row for each place in all directions but the last, which becomes the columns. A plain list stands upright.
    const across = shape.length > 1 ? columns : 1
    const down = across ? count / across : 0
    const rowsShown = Math.min(down, MAX_ROWS), columnsShown = Math.min(across, MAX_COLUMNS)
    const sides = shape.length > 1 ? shape.slice(0, -1) : [down]
    const table = () => Array.from({ length: rowsShown }, (_, row) => {
      let rest = row, first = 0
      const place = []
      for (let i = sides.length - 1; i >= 0; i--) {
        place.unshift((rest % sides[i]) + 1)
        first += (rest % sides[i]) * (steps[i] ?? 1)
        rest = Math.floor(rest / sides[i])
      }
      return [place.join(', '), ...Array.from({ length: columnsShown }, (_, column) => value(first + column * (shape.length > 1 ? steps.at(-1) : 1)))]
    })
    let cells = []
    if (have <= 1000) cells = table()
    else f.quiet(title, `${n(count, 'value')}, one after the other.`, () => { cells = table(); f.bytes(title, have * wide) })

    if (have < count) cells = cells.filter((row) => row.some((cell, i) => i && cell !== ''))

    const parts = [down > rowsShown && `the first ${rowsShown} of ${n(down, 'row')}`, across > columnsShown && `the first ${columnsShown} of ${n(across, 'column')}`].filter(Boolean)
    const heads = shape.length > 1 ? Array.from({ length: columnsShown }, (_, i) => String(i + 1)) : ['Value']
    if (!shape.length) show.fact('Value', cells[0]?.[1])
    else if (count) show.table(title + (parts.length ? ` (${parts.join(', ')})` : ''), [shape.length > 2 ? 'Place' : 'Row', ...heads], cells)

    if (have < count) f.stop(`The end of the file is missing. ${n(have, 'value')} of ${count.toLocaleString('en')} ${have === 1 ? 'is' : 'are'} here.`)
    if (f.left) f.unknown(f.left, 'More than the description says.')
  },

  samples: [
    {
      name: 'tides.npy',
      about: 'Invented heights of the sea on four days, saved with NumPy for this page.',
      expect: ['4 × 3', '<f8', '1.2 | 3.4 | 0.8'],
      data: `gz:
H4sIAAAAAAACA5vsF+obEMnIUMZQrZ6SWpxcpG6loG6TZqGuo6Cell9UUpSYF59flJIKEndLzClO1VFQL85ILEhVt1LQMNFRMNbUUahVIBtwGYPBZ3sIze0w
ayYIvLSH0B/tz54BAR6HNDB4Zs8ABh+g8rwOEH2Poeq+QOV5HCD8N/YAhE7PWuAAAAA=`,
    },
    {
      name: 'steps.npy',
      about: 'Invented steps of two people on three days, in the morning and in the evening. The big end of each number comes first, and the columns lie one after the other.',
      expect: ['2 × 3 × 2 (2 tables with 3 rows and 2 columns each)', '(>i2)', '1, 2 | 6120 | 5990', '2, 3 | 2300 | 2150'],
      data: `gz:
H4sIAAAAAAACCpvsF+obEMnIUMZQrZ6SWpxcpG6loG6XaaSuo6Cell9UUpSYF59flJIKEg8pKk3VUVAvzkgsSFW3UtAw0lEw1lEw0tRRqFUgE3AJFAkaiL8Q
e8f+l+MPvzL/evE0CSf2PRxpAJT4A3WYAAAA`,
    },
    {
      name: 'names.npy',
      about: 'NumPy can keep words too. Every letter takes four bytes.',
      expect: ['words, up to 3 letters each (<U3)', '2 | Zoë', '3 | 日本', '4 | 🐟'],
      data: `gz:
H4sIAAAAAAACCpvsF+obEMnIUMZQrZ6SWpxcpG6loG4Taqyuo6Cell9UUpSYF59flJIKEndLzClO1VFQL85ILEhVt1LQMNHR1FGoVaAAcDkyMDCkMDAwJDIw
MEQxMDDkMzAwvGZgYHiaysCgk84ABvJfGBlgAABqMEnHsAAAAA==`,
    },
  ],
}
