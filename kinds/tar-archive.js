// The kinds of entries. Each one is a sign: 48 is the sign “0”.
const KINDS = {
  0: 'a file', 48: 'a file', 49: 'one more name for a file above', 50: 'a link', 51: 'a device', 52: 'a device', 53: 'a folder', 54: 'a pipe between programs', 55: 'a file',
  75: 'a long target for the next link', 76: 'a long name for the next entry', 83: 'a file with holes', 103: 'notes about all entries', 120: 'notes about the next entry',
}
const PLAIN = [0, 48, 55]

export default {
  name: 'TAR archive',
  names: ['*.tar'],
  starts: { at: 257, bytes: '75 73 74 61 72' },
  shelf: 'Archives',
  story: 'A box that keeps many files and folders together, mostly from Linux and Mac. The name comes from “tape archive”: in 1979 it was made to write files one after the other onto a reel of magnetic tape. It doesn’t make anything smaller, so people usually squeeze the whole box afterwards, and then it is called .tar.gz or .tgz. The source code of many programs is handed out that way.',
  tip: 'Linux, Macs and Windows 11 open it with a double click. In a terminal, “tar -xf” and the name of the file unpacks it into the folder you are in.',
  sources: ['https://www.gnu.org/software/tar/manual/html_node/Standard.html'],
  by: 'PhysBY',

  // f reads the file from the start to the end. show puts things on the page.
  read(f, show) {
    // Numbers are words here, with the digits 0 to 7. Only very big ones are stored as plain bytes, and those begin with a byte of 128 or more.
    const number = (label, length, meaning = (n) => n.toLocaleString('en')) => {
      if (f.peek(1)[0] >= 128) return f.numbers(label, length, 1, 'Too big for digits, so it is stored as plain bytes.').reduce((n, b, i) => n * 256 + (i ? b : b & 127), 0)
      const n = parseInt(String.fromCharCode(...f.peek(length)), 8) || 0
      f.text(label, length, `Written with the digits 0 to 7. It means ${meaning(n)}.`)
      return n
    }
    const day = (seconds) => (seconds > 0 && seconds < 8e12 ? new Date(seconds * 1000) : null)

    const entries = [], owners = new Set()
    let room = 40_000_000, longName = '', longTarget = '', notes = ''
    const note = (key) => notes.match(new RegExp(`(?:^|\\n)\\d+ ${key}=(.*)`))?.[1]

    const entry = (node) => {
      if (f.left < 512) f.stop('The archive ends in the middle of an entry. It is probably cut off, for example by a download that stopped too early.')
      // The checksum adds up all bytes of the block, as if the checksum itself were eight spaces.
      const sum = f.peek(512).reduce((all, b, i) => all + (i >= 148 && i < 156 ? 32 : b), 0)
      const name = f.text('Name', 100)
      f.text('Rights', 8, 'Who may read, change and start it.')
      number('Number of the owner', 8)
      number('Number of the group', 8)
      let size = number('Size', 12, (n) => `${n.toLocaleString('en')} bytes`)
      const changed = number('Changed', 12, (n) => `${n.toLocaleString('en')} seconds since 1970`)
      if (number('Checksum', 8) !== sum) f.stop(`The archive is damaged here: the description of “${name}” doesn’t fit its checksum.`)
      const kind = f.pick('Kind', 1, KINDS)
      const target = f.text('Where a link leads', 100)
      const standard = f.next('ustar\0')
      f.text('Signature', 6)
      f.text('Version', 2)
      const owner = f.text('Owner', 32)
      const group = f.text('Group', 32)
      f.text('Numbers of a device', 16)
      // GNU tar keeps other things in this place, and has entries of their own for long names.
      const start = standard ? f.text('Start of a long name', 155, 'It goes in front of the name, with a / between them.') : ''
      f.skip(standard ? 12 : 167)

      // These entries only say more about the ones after them.
      if ([75, 76, 103, 120].includes(kind)) {
        node.value = KINDS[kind]
        const words = f.text(kind === 103 || kind === 120 ? 'Notes' : 'Long name', size)
        f.skip(-size & 511, 'Filled up to a full block')
        if (kind === 75) longTarget = words
        if (kind === 76) longName = words
        if (kind === 120) notes = words
        if (kind === 103) show.fact('Made from the Git commit', words.match(/^\d+ comment=([0-9a-f]{40,64})$/m)?.[1])
        return
      }

      const path = note('path') || longName || (start ? `${start}/${name}` : name)
      const leads = note('linkpath') || longTarget || target
      if (note('size')) size = Number(note('size'))
      const holes = kind === 83 || notes.includes(' GNU.sparse.')
      longName = longTarget = notes = ''
      node.value = path
      if (owner && owner !== 'root') owners.add(owner)

      const has = PLAIN.includes(kind) || holes
      const what = kind === 49 ? `the same file as ${leads}` : kind === 50 ? `a link to ${leads}` : KINDS[holes ? 83 : kind] || 'something special'
      entries.push({ has, row: [path, has ? size : '', day(changed), [owner, group].filter(Boolean).join(', '), what] })
      if (kind >= 49 && kind <= 54 || !size) return

      const contents = f.bytes('Contents', size)
      f.skip(-size & 511, 'Filled up to a full block')
      if (has && !holes && size <= room) {
        room -= size
        show.file(path, contents, path.includes('/') ? `from ${path.replace(/[^/]*$/, '')}` : '')
      }
    }

    try {
      while (f.left && f.peek(512).some((b) => b)) f.group('Entry', entry)
      if (f.peek(f.left).some((b) => b)) f.unknown(f.left, 'The archive has ended, but the file goes on.')
      else f.skip(f.left, 'The end: at least two empty blocks')
    } finally {
      // A download that stopped too early still shows what did arrive.
      show.fact('Files', entries.filter((x) => x.has).length, { first: true })
      if (owners.size) show.fact('Careful', `The archive also says who owned the files on the computer it was made on: ${[...owners].slice(0, 5).join(', ')}.`)
      show.table('Files', ['Name', 'Size', 'Changed', 'Owner, group', 'What it is'], entries.map((x) => x.row))
    }
  },

  samples: [
    {
      name: 'tide.tar',
      about: 'Two small text files in a folder, packed with tar for this page.',
      expect: ['tide/today.txt | 19', 'clock.sh (20 bytes)'],
      data: `gz:
H4sIAAAAAAACA+3UwQrCMAwG4Jz3FBXvW9K12yv4GrUbtkw3sBH07WWCIAP1tIks3yWH5vb3D8emLWBeiIi1teOk2uLrfAKyGivS2iACEpK1oCws4JLYnQEx
udPHvW/vf4rH/Hlo3C3nK8+Xf2XM+/x1OclfY0mgUPKf3S4egho/gXKs+ti3eQZiPR7998fBd3kKv7r/2kz6TxWW0v8lbDfFPvZFClnrw6A4+k4OgBBCrMAd
QJB4wwAOAAA=`,
    },
  ],
}
