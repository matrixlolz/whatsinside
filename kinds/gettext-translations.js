// The notes at the start, in the order people care about, with the name each one has in the file.
const NOTES = { 'Language': 'Language', 'Project-Id-Version': 'Program', 'PO-Revision-Date': 'Last changed', 'Last-Translator': 'Last translator', 'Language-Team': 'Team', 'X-Generator': 'Made with' }
// Windows has numbers of its own for some sets of letters.
const LETTERS = { cp932: 'shift_jis', cp936: 'gbk', cp949: 'euc-kr', cp950: 'big5' }

export default {
  name: 'Program translation (MO)',
  names: ['*.mo'],
  starts: ['DE 12 04 95', '95 04 12 DE'],
  shelf: 'Programs',
  story: 'The words of a program in one other language, each sentence next to its translation. WordPress plugins and most Linux programs have one such file for every language they speak. It belongs to “gettext”, which GNU has been giving away since 1995. MO stands for “machine object”: translators write a PO file, a “portable object” that people can read, and a tool turns it into this one, which a program can search quickly.',
  tip: 'To correct a translation, change the .po file that belongs to it, for example with the free program Poedit, and make a new .mo from it. If you only have the .mo, the gettext tool “msgunfmt” turns it back into a .po.',
  sources: ['https://www.gnu.org/software/gettext/manual/html_node/MO-Files.html'],
  by: 'PhysBY',

  // f reads the file from the start to the end. show puts things on the page.
  read(f, show) {
    f.peek(1)[0] === 0x95 ? f.big() : f.little()
    const [count, originals, translations, more] = f.group('Header', () => {
      f.u32('Signature')
      const version = f.u32('Version')
      if (version >>> 16 > 1) f.stop('This file was made by a newer gettext, in a way that is not read yet.')
      const places = [f.u32('Sentences'), f.u32('Where the list of originals is'), f.u32('Where the list of translations is')]
      const size = f.u32('Size of the search table', 'With this table a program finds a sentence without looking through all of them.')
      const at = f.u32('Where the search table is')
      if (size) f.at(at, () => f.numbers('Search table', size, 4))
      // Since 2002 a few sentences can be stored in parts, because a piece of them depends on the computer.
      if (version & 0xffff) places.push([f.u32('Parts that depend on the computer'), f.u32('Where the list of those parts is'), f.u32('Sentences with such parts'), f.u32('Where their originals are'), f.u32('Where their translations are')])
      return places
    })
    if (count * 16 > f.size) f.stop(`The file says it has ${count.toLocaleString('en')} sentences, but it is too small for that. It is damaged.`)

    // Each list has two numbers for a sentence: how long it is, and where.
    const list = (label, at) => f.at(at, () => f.numbers(label, count * 2, 4, 'For each sentence: how long it is, and where.'))
    const from = list('List of originals', originals), to = list('List of translations', translations)

    let words = new TextDecoder()
    const sentence = (label, places, i) => f.at(places[i * 2 + 1], () => {
      const bytes = f.bytes(label, places[i * 2])
      f.skip(1, 'A zero ends it')
      return bytes
    })
    // “One crab” and “%d crabs” are kept in one piece, with a zero between them.
    const forms = (bytes) => words.decode(bytes).split('\0').join(' / ')

    const rows = []
    let empty = 0
    const row = (original, translation) => {
      // Where one word needs two translations, the place it is used stands in front of it, with the sign number 4 between them.
      const [text, place] = forms(original).split('\x04').reverse()
      if (!translation.length) empty++
      rows.push([text, forms(translation), place ?? ''])
    }
    try {
      f.quiet('Sentences', () => {
        for (let i = 0; i < count; i++) {
          const original = sentence('Original', from, i), translation = sentence('Translation', to, i)
          if (!original.length) {
            const notes = Object.fromEntries(new TextDecoder().decode(translation).split('\n').map((line) => line.split(/:\s*(.*)/)))
            const letters = notes['Content-Type']?.match(/charset=([\w-]+)/i)?.[1]
            try {
              words = new TextDecoder(LETTERS[letters?.toLowerCase()] ?? letters)
            } catch {
              show.fact('Careful', 'The letters are stored in an old way that is not known here, so some may look wrong.')
            }
            const own = Object.fromEntries(words.decode(translation).split('\n').map((line) => line.split(/:\s*(.*)/)))
            for (const [key, label] of Object.entries(NOTES)) show.fact(label, own[key])
            if (/@/.test(own['Last-Translator'])) show.fact('Careful', 'The notes give the name and email address of the last translator.')
            continue
          }
          row(original, translation)
        }
      })
      if (more) f.quiet('Sentences in parts', () => {
        const [parts, names, sentences, first, second] = more
        const list = (label, at, count) => f.at(at, () => f.numbers(label, count, 4))
        const places = list('List of parts', names, parts * 2)
        const name = Array.from({ length: parts }, (_, i) => f.at(places[i * 2 + 1], () => f.text('Name of a part', places[i * 2])))
        // A sentence is where its words are, and then for each stretch of them: how long it is, and which part follows.
        const pieces = (at) => f.at(at, () => {
          let from = f.u32('Where the words are')
          const bytes = []
          for (let part = 0; part !== 0xffffffff;) {
            const length = f.u32('How long the next words are')
            part = f.u32('Which part comes after them', 'The highest number there is means: none, this is the end.')
            const own = f.at(from, () => f.bytes('Words', length)), next = part === 0xffffffff ? '' : `<${name[part]}>`
            for (const b of own) bytes.push(b)
            for (const c of next) bytes.push(c.charCodeAt(0))
            if (bytes.length > f.size) f.stop('A sentence is longer than the whole file. It is damaged.')
            from += length
          }
          return new Uint8Array(bytes.slice(0, -1))
        })
        const from = list('List of originals', first, sentences), to = list('List of translations', second, sentences)
        from.forEach((at, i) => row(pieces(at), pieces(to[i])))
      })
    } finally {
      // A file that was cut off still shows what did arrive.
      show.fact('Sentences', rows.length)
      if (empty) show.fact('Not translated', empty)
      const places = rows.some((row) => row[2])
      if (rows.length) show.table('Sentences', ['Original', 'Translation', ...(places ? ['Where it is used'] : [])], places ? rows : rows.map((row) => row.slice(0, 2)))
    }
  },

  samples: [
    {
      name: 'de.mo',
      about: 'Three sentences and their German translation, made for this page with the gettext tools.',
      expect: ['Language: de', 'High tide | Flut', 'Eine Krabbe'],
      data: `gz:
H4sIAAAAAAACA1WLsU7DMBgGb+gA2WBgYvDS0VQwodBOqBWISjC0iAEGx/6VGiI7clwBK+/A0yEhFt6jasnCt9wN330fDj4BBsAxMOb/HoF94AnYA2rgAGiB
B+Cjb796/gBHwO82vvL1SmXvhHl8/ZPbIMomUzF0O3bcpfgsNutrp+8ldT6GcnfVton2RZ2enBVzE+q1qaVUTorLGLKErBfvrZQqy1setY3x4ULZlUmd5Mly
MdPnBbNmnZlWlTD1QdRNMlsfut4CG59KZ6n8AAAA`,
    },
    {
      name: 'nl.mo',
      about: 'The rarer things, made with a script for this page: big numbers first, older letters, one word with two translations, and a sentence in parts.',
      expect: ['Not translated: 1', 'Light | Vuurtoren | harbour', 'Sea | Zeeën', '%<PRIu64> waves | %<PRIu64> golven'],
      data: `gz:
H4sIAAAAAAACCk2OPUvDUBiFn6vV1oCLvyBLx6jFD2rFyakQsFgpWhC8ppckNdxbkpv6MYn/wc3RwcEf4Y/Q1cHVxd0h0iaDZ3lfDuc8nMfa2icggCVgEzgF
6sB95T9V9xl4odQ70AA+gEVgxlgFvgAH+AHOgd8yLs5KvhgCKyAuyr4YV7wZf6Fi1aoty+UOkQGvwBuIuyo7U70oigLEwz+vMfd8c+3aeKToK0kk00uTpzU/
DiNLFsWT6u2lZqwC63VH3kClWWx0Z97ygsQEV25rfcvxpQ5zGaqOqxPn0GirtPVObieq41p1YzcmiYz1vhtEMs2UPej2j7x2e2fPazkwVOpbM8jz1JpUaXyp
rZSppnfczXe3abrXcqoymm5okqnS/AGpAp+biwEAAA==`,
    },
  ],
}
