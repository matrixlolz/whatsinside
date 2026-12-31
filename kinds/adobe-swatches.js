// Display approximation only: convert D50 Lab to D65 linear sRGB, then encode sRGB.
function toRGB(model, values) {
  if (model === 'RGB') return values
  if (model === 'Gray') return [values[0], values[0], values[0]]
  if (model === 'CMYK') return values.slice(0, 3).map((v) => (1 - v) * (1 - values[3]))
  const [l, a, b] = values
  const y = (100 * l + 16) / 116
  const inverse = (t) => t > 6 / 29 ? t ** 3 : 3 * (6 / 29) ** 2 * (t - 4 / 29)
  const xyz = [0.96422 * inverse(y + a / 500), inverse(y), 0.82521 * inverse(y - b / 200)]
  // Bradford-adapted D50 XYZ to linear sRGB (combined matrices).
  const matrix = [[3.1338561, -1.6168667, -0.4906146], [-0.9787684, 1.9161415, 0.0334540], [0.0719453, -0.2289914, 1.4052427]]
  return matrix.map((row) => row.reduce((sum, v, i) => sum + v * xyz[i], 0))
    .map((v) => v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)
}

export default {
  name: 'Adobe swatch file (ASE)',
  names: ['*.ase'],
  starts: '41 53 45 46',
  shelf: 'Pictures',
  story: 'An Adobe Swatch Exchange file is a little collection of named colours. Designers use it to carry a palette between Photoshop, Illustrator and InDesign, so the same colours can be used in different projects.',
  tip: 'Open it here to see the palette, or import it into an Adobe design app. The web colour codes are approximate for printing and Lab colours.',
  sources: ['https://www.selapa.net/swatches/colors/fileformats.php#adobe_ase', 'https://www.w3.org/TR/css-color-4/#color-conversion-code'],
  by: 'daichunghy',

  // f reads the file from the start to the end. show puts things on the page.
  read(f, show) {
    f.big().expect('Signature', 'ASEF')
    const major = f.u16('Major version')
    const minor = f.u16('Minor version')
    if (major !== 1 || minor !== 0) f.stop('Only version 1.0 is understood here.')
    const count = f.u32('Blocks', 'Colours and group markers together.')
    if (count > Math.floor(f.left / 6) || count > 10000) f.stop('The number of blocks does not fit this file or is too large.')
    const groups = [], rows = [], colours = []
    const types = { 0: 'Global', 1: 'Spot', 2: 'Normal' }
    let total = 0
    for (let i = 0; i < count; i++) f.group(`Block ${i + 1}`, () => {
      const type = f.pick('Kind', 2, { 1: 'Colour', 0xc001: 'Group start', 0xc002: 'Group end' })
      const length = f.u32('Block length', 'Bytes after this length.')
      if (length > f.left) f.stop('A block ends outside the file.')
      const end = f.pos + length
      const need = (bytes) => { if (bytes > end - f.pos) f.stop('A field ends outside its block.') }
      if (type === 0xc002) {
        if (length || !groups.length) f.stop('A group end does not match a group start.')
        groups.pop()
        return
      }
      if (type !== 1 && type !== 0xc001) { f.unknown(length); return }
      need(2)
      const letters = f.u16('Name length', 'Includes the final zero.')
      if (!letters) f.stop('The name has no final zero.')
      need(letters * 2)
      // textz retains spaces in names; validate its terminator before letting it read.
      const bytes = f.peek(letters * 2)
      for (let j = 0; j < bytes.length; j += 2) {
        if ((!bytes[j] && !bytes[j + 1]) !== (j === bytes.length - 2)) f.stop('The name has an invalid ending.')
      }
      const name = f.textz('Name', '', { as: 'utf16', max: letters })
      if (type === 0xc001) {
        if (groups.length >= 32) f.stop('Too many groups inside each other.')
        groups.push(name)
      } else {
        need(4)
        const code = String.fromCharCode(...f.peek(4))
        const model = f.text('Colour model', 4)
        const parts = { 'RGB ': ['Red', 'Green', 'Blue'], CMYK: ['Cyan', 'Magenta', 'Yellow', 'Black'], 'LAB ': ['Lightness', 'a', 'b'], Gray: ['Gray'] }[code]
        total++
        if (!Array.isArray(parts)) {
          if (rows.length < 2000) rows.push([name, groups.at(-1) || '', model, 'Not decoded', ''])
        } else {
          need(parts.length * 4 + 2)
          const values = parts.map((part) => f.f32(part))
          const colourType = f.pick('Colour type', 2, types)
          const valid = values.every(Number.isFinite) && (model === 'LAB'
            ? values[0] >= 0 && values[0] <= 1
            : values.every((v) => v >= 0 && v <= 1))
          if (!valid) f.stop('A colour has invalid component values.')
          const rgb = toRGB(model, values).map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255))
          const hex = '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('')
          if (rows.length < 2000) rows.push([name, groups.at(-1) || '', model, hex, types[colourType] || 'Unknown'])
          if (colours.length < 256) colours.push(rgb)
        }
      }
      f.unknown(end - f.pos)
    })
    if (groups.length) f.stop('A group has no ending.')
    if (f.left) f.unknown(f.left)
    show.fact('Colours', total)
    show.table('Swatches', ['Name', 'Group', 'Model', 'Web colour (approx.)', 'Type'], rows)
    if (total > rows.length) show.fact('Table', 'First 2,000 colours')
    if (colours.length) {
      const size = 48, columns = Math.min(8, colours.length)
      const width = columns * size, height = Math.ceil(colours.length / columns) * size
      const pixels = new Uint8Array(width * height * 4)
      colours.forEach((rgb, i) => {
        const x = i % columns * size, y = Math.floor(i / columns) * size
        const pixel = [...rgb, 255]
        for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) {
          pixels.set(pixel, ((y + dy) * width + x + dx) * 4)
        }
      })
      show.picture('Palette (up to 256 readable colours)', { width, height, pixels })
      show.fact('Preview', 'Printing inks and Lab colours are approximated on screen; no colour profile is applied.')
    }
  },

  samples: [
    {
      name: 'unicode.ase',
      about: 'Two made-up swatches with Vietnamese names, created by hand for this reader.',
      expect: ['Đỏ thử | Màu thử | RGB | #ff4000 | Normal', 'Xám thử | Màu thử | Gray | #808080 | Global'],
      data: `hex:
        415345460001000000000004
        c001000000120008004d00e000750020007400681eed0000
        000100000022000701101ecf0020007400681eed0000524742203f8000003e800000000000000002
        00010000001c0008005800e1006d0020007400681eed0000477261793f0000000000
        c00200000000
      `,
    },
    {
      name: 'beach.ase',
      about: 'Four colours of a beach, typed by hand for this page.',
      expect: ['Crab shell', '#d94729', '(picture'],
      data: `gz:
H4sIAAAAAAACAy2OsQqCUABFTxFBCU19gBAENbQ45yMrHbKlhhBcXvXMQSosiL7Cub7GD3jO/U488S53uOde7mK/9mlh1C2ND+jioZCcSKHOxvQ4oHhi80By
5Qy7wLOFV8TCcRxh+u2anWKxJEdyrOkURUbW8NHn6xbxxB39+g0/w2KFQnHH5oXkiSKH5TbaiCRJzLYb6mqudUWrbNdfTXNIB58bFwhy+RahruAPzAK5+tAA
AAA=`,
    },
  ],
}
