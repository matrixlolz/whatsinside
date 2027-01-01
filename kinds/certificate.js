const KINDS = {
  0x01: 'yes or no', 0x02: 'number', 0x03: 'bits', 0x04: 'bytes', 0x05: 'nothing', 0x06: 'code', 0x0c: 'words', 0x13: 'words', 0x14: 'words', 0x16: 'words',
  0x17: 'date', 0x18: 'date', 0x1e: 'words', 0x30: 'list', 0x31: 'set',
}
const WORDS = { 0x0c: 'utf8', 0x13: 'latin1', 0x14: 'latin1', 0x16: 'latin1', 0x1e: 'utf16' }

// Certificates use codes instead of words, so that they mean the same in every language.
const RSA = '1.2.840.113549.1.1.1'
const CODES = {
  '2.5.4.3': 'name', '2.5.4.5': 'number of the owner', '2.5.4.6': 'country', '2.5.4.7': 'place', '2.5.4.8': 'state', '2.5.4.10': 'organisation', '2.5.4.11': 'department', '2.5.4.97': 'number of the organisation',
  '1.2.840.113549.1.9.1': 'email', '0.9.2342.19200300.100.1.25': 'part of a web address',
  [RSA]: 'RSA', '1.2.840.10045.2.1': 'elliptic curve', '1.3.101.112': 'Ed25519',
  '1.2.840.10045.3.1.7': 'P-256', '1.3.132.0.34': 'P-384', '1.3.132.0.35': 'P-521',
  '1.2.840.113549.1.1.4': 'MD5 with RSA', '1.2.840.113549.1.1.5': 'SHA-1 with RSA', '1.2.840.113549.1.1.10': 'RSA-PSS', '1.2.840.113549.1.1.11': 'SHA-256 with RSA', '1.2.840.113549.1.1.12': 'SHA-384 with RSA', '1.2.840.113549.1.1.13': 'SHA-512 with RSA',
  '1.2.840.10045.4.1': 'SHA-1 with ECDSA', '1.2.840.10045.4.3.2': 'SHA-256 with ECDSA', '1.2.840.10045.4.3.3': 'SHA-384 with ECDSA', '1.2.840.10045.4.3.4': 'SHA-512 with ECDSA',
  '2.5.29.14': 'fingerprint of this key', '2.5.29.15': 'what the key may do', '2.5.29.17': 'addresses', '2.5.29.19': 'may it sign others', '2.5.29.31': 'where the list of cancelled ones is', '2.5.29.32': 'rules it was made by', '2.5.29.35': 'fingerprint of the key that signed it', '2.5.29.37': 'meant for',
  '1.3.6.1.5.5.7.1.1': 'where to ask the signer', '1.3.6.1.4.1.11129.2.4.2': 'public logs it is listed in',
  '1.3.6.1.5.5.7.3.1': 'websites', '1.3.6.1.5.5.7.3.2': 'people and devices that sign in', '1.3.6.1.5.5.7.3.3': 'signing programs', '1.3.6.1.5.5.7.3.4': 'email', '1.3.6.1.5.5.7.3.8': 'time stamps', '1.3.6.1.5.5.7.3.9': 'answers about cancelled certificates',
}
const ADDRESS = { 0x81: 'Email', 0x82: 'Website', 0x86: 'Link', 0x87: 'IP address' }

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ')

/** 55 04 03 is 2.5.4.3. After the first byte every number has 7 bits in a byte, and the highest bit says that it goes on. */
function code(bytes) {
  const parts = []
  let n = 0
  for (const byte of bytes) {
    n = n * 128 + (byte & 127)
    if (byte & 128) continue
    if (parts.length) parts.push(n)
    else { const first = Math.min(2, Math.floor(n / 40)); parts.push(first, n - first * 40) }
    n = 0
  }
  return parts.join('.')
}

/** 261231235959Z, or 20261231235959Z with the year in full. */
function moment(words) {
  const [, year, ...rest] = /^(\d\d(?:\d\d)?)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/.exec(words) || []
  if (!year) return words
  const [month, day, hour, minute, second] = rest
  return `${year.length === 4 ? year : (year < '50' ? '20' : '19') + year}-${month}-${day} ${hour}:${minute}:${second}`
}

function ip(bytes) {
  if (bytes.length === 4) return bytes.join('.')
  if (bytes.length !== 16) return hex(bytes)
  const parts = Array.from({ length: 8 }, (_, i) => (bytes[i * 2] * 256 + bytes[i * 2 + 1]).toString(16)).join(':')
  const empty = (parts.match(/\b0(?::0)+\b/g) || []).sort((a, b) => b.length - a.length)[0]
  return empty ? parts.replace(empty, '*').replace(/:?\*:?/, '::') : parts
}

/** The first two parts of every value: what it is and how long it is. */
function head(f, end) {
  const kind = f.pick('Kind of value', 1, KINDS)
  let length = f.u8('Length', 'From 128 on it only says how many bytes the length takes.')
  if (length === 128 || length > 131) f.stop('A value has a length that makes no sense here.')
  if (length > 128) length = f.numbers('The length itself', 1, length - 128)[0]
  if (f.pos + length > end) f.stop('The file is cut off or damaged: a value is longer than the space it is in.')
  return { kind, length, end: f.pos + length }
}

/** Reads one value, and the values inside it. `before` are the ones in front of it in the same list, they say what some bytes mean. */
function value(f, end, label = 'Value', depth = 0, before = [], extra = '') {
  if (depth > 40) f.stop('There are too many lists inside each other.')
  return f.group(label, (node) => {
    const it = { ...head(f, end), kids: [], node }
    const { kind, length } = it
    const more = (about = extra) => { it.kids.push(value(f, it.end, 'Value', depth + 1, it.kids, about)) }
    const first = before[0]
    if (kind & 0x20) while (f.pos < it.end) more()
    else if (kind === 0x04 && first?.kind === 0x06 && /^(2\.5\.29|1\.3\.6\.1\.5\.5\.7\.1)\./.test(first.value) && length) more(first.value)
    else if (kind === 0x03 && length) {
      f.u8('Bits left over at the end')
      if (first?.kids[0]?.value === RSA) more()
      else f.bytes('Bits', length - 1)
    }
    else if (kind === 0x01 && length === 1) it.value = f.pick('Answer', 1, { 0: 'no', 255: 'yes' }) !== 0
    else if (kind === 0x06) { it.value = code(f.bytes('Code', length)); node.value = CODES[it.value] || it.value }
    else if (WORDS[kind]) node.value = it.value = f.text('Words', length, undefined, { as: WORDS[kind] })
    else if (kind === 0x17 || kind === 0x18) node.value = it.value = moment(f.text('Date', length, 'Year, month, day, hour, minute, second. Z means the time in Greenwich.'))
    else if (extra === '2.5.29.17' && kind === 0x87) node.value = it.value = ip(f.bytes('IP address', length))
    else if (kind === 0x86 || (extra === '2.5.29.17' && ADDRESS[kind])) node.value = it.value = f.text(ADDRESS[kind], length, undefined, { as: 'latin1' })
    else if (length) it.value = f.bytes('Contents', length)
    if (f.pos < it.end) f.unknown(it.end - f.pos)
    return it
  })
}

/** A name is a list of pairs, a code and words. */
function person(f, end, label) {
  const at = f.pos
  const it = value(f, end, label)
  const own = { all: hex(f.peek(f.pos - at, at)) }
  for (const pair of it.kids.flatMap((set) => set.kids)) {
    const [what, words] = pair.kids
    if (what?.kind !== 0x06 || typeof words?.value !== 'string') continue
    pair.node.label = (CODES[what.value] || 'Value').replace(/^./, (c) => c.toUpperCase())
    pair.node.value = words.value
    own[CODES[what.value]] ||= words.value
  }
  own.short = own.name || own.organisation || own.department || own.email || ''
  own.long = [own.name, own.organisation, own.department, own.email, own.place, own.state, own.country].filter((x, i, all) => x && all.indexOf(x) === i).join(', ') || 'nobody, the name is empty'
  it.node.value = own.short
  return own
}

function certificate(f, show) {
  const out = {}
  f.big()
  f.group('Certificate', () => {
    const { end } = head(f, f.size)
    f.group('What was signed', () => {
      const inner = head(f, end)
      const next = (label) => value(f, inner.end, label)
      const wrong = () => f.stop('This is built like a certificate, but it is something else. It may be a request for a certificate, or a list of cancelled ones.')
      if (f.next([0xa0])) next('Version')
      const serial = next('Serial number')
      const way = next('Way of signing')
      if (serial.kind !== 0x02 || way.kids[0]?.kind !== 0x06) wrong()
      const signer = person(f, inner.end, 'Signed by')
      const valid = next('Valid')
      const [from, until] = valid.kids.map((kid) => kid.value)
      if (!from || !until) wrong()
      valid.kids[0].node.label = 'From'
      valid.kids[1].node.label = 'Until'
      const owner = person(f, inner.end, 'Belongs to')
      Object.assign(out, { owner: owner.short, signer: signer.short, until })

      const alone = owner.all === signer.all
      show?.fact('Belongs to', owner.long)
      show?.fact('Valid until', `${until} UTC`)
      show?.fact('Valid from', `${from} UTC`)
      show?.fact('Signed by', alone ? 'itself. Nobody else says that the name is right' : signer.long)
      const how = CODES[way.kids[0].value] || way.kids[0].value
      if (!alone && /MD5|SHA-1 /.test(how)) show?.fact('Careful', `It was signed in an old way (${how}) that can be forged. Browsers don’t accept it any more.`)

      const key = next('Key')
      const [lock, bits] = key.kids
      const [type, curve] = (lock?.kids || []).map((kid) => CODES[kid.value] || kid.value)
      const long = bits?.kids[0]?.kids[0]?.value
      const size = long instanceof Uint8Array ? `, ${((long.length - (long[0] ? 0 : 1)) * 8).toLocaleString('en')} bits` : type === 'elliptic curve' && curve ? `, ${curve}` : ''
      show?.fact('Kind of key', type && `${type}${size}`)
      show?.fact('Way of signing', how)
      if (serial.value) show?.fact('Serial number', hex(serial.value))

      while (f.pos < inner.end) {
        const extras = next('Extras')
        for (const extra of extras.kids.flatMap((list) => list.kids)) {
          const id = extra.kids[0]?.value
          const inside = extra.kids.at(-1)?.kids[0]?.kids || []
          extra.node.value = CODES[id] || id
          if (id === '2.5.29.17') show?.table('Addresses it is for', ['Address', 'Kind'], inside.filter((kid) => ADDRESS[kid.kind] && kid.value).map((kid) => [kid.value, ADDRESS[kid.kind]]))
          if (id === '2.5.29.19' && inside[0]?.value === true) show?.fact('May sign others', 'yes. Who trusts this one trusts every certificate it signs')
          if (id === '2.5.29.37') show?.fact('Meant for', inside.map((kid) => CODES[kid.value] || kid.value).join(', '))
        }
      }
    })
    value(f, end, 'Way of signing')
    value(f, end, 'Signature')
  })
  f.unknown(f.left)
  return out
}

/** The same as text: the bytes in 64 signs that survive every email. Several can follow each other. */
function written(f, show) {
  let text = ''
  for (let at = 0; at < f.size; at += 4096) text += String.fromCharCode(...f.peek(4096, at))
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)) show.fact('Careful', 'This file also holds a private key. With it, others can pretend to be the owner. Don’t share it.')
  const all = []
  const notes = (to) => { if (to > f.pos) f.text('Between the certificates', to - f.pos) }
  for (const { 0: whole, 1: what, 2: inside, index } of text.matchAll(/-----BEGIN ([A-Z0-9 ]+)-----([^-]*)-----END \1-----/g)) {
    notes(index)
    f.group(what === 'CERTIFICATE' ? 'Certificate as text' : 'Something else as text', () => {
      f.text('First line', 16 + what.length)
      f.bytes('Packed as letters', inside.length, 'Four letters or signs hold three bytes.')
      f.text('Last line', whole.length - 16 - what.length - inside.length)
      // The page has room for about 40 parts, and some files hold all the signers a browser knows.
      if (what !== 'CERTIFICATE' || all.length >= 30) { if (what === 'CERTIFICATE') all.push(null); return }
      let bytes
      try { bytes = Uint8Array.from(atob(inside), (c) => c.charCodeAt(0)) } catch { f.stop('The letters of a certificate are damaged.') }
      all.push(f.open('Certificate', bytes, (inner) => certificate(inner, all.length ? null : show)))
    })
  }
  notes(f.size)
  if (!all.length) f.stop('The text ends before the certificate does.')
  if (all.length > 1) {
    show.fact('Certificates in this file', `${all.length}. The lines above are about the first one`)
    show.table(all.length > 30 ? 'The first 30' : 'All of them', ['Belongs to', 'Signed by', 'Valid until'], all.filter(Boolean).map((one) => [one.owner, one.signer, one.until]))
  }
}

export default {
  name: 'Certificate',
  names: ['*.cer', '*.crt', '*.der', '*.pem'],
  starts: ['30 82 ?? ?? 30 82', '30 82 ?? ?? 30 81 ?? A0 03 02 01', '30 81 ?? 30 81 ?? A0 03 02 01', '2D 2D 2D 2D 2D 42 45 47 49 4E 20 43 45 52 54 49 46 49 43 41 54 45 2D'],
  shelf: 'Data',
  story: 'The ID card of a website, a program or a company. It says who somebody is and until when that is true, and somebody others trust has signed it. Your browser checks one every time it shows the little lock. When one runs out, the website stops working until there is a new one.',
  tip: 'Windows shows a .cer or .crt with a double click. On other systems, “openssl x509 -in file.cer -noout -text” prints everything.',
  sources: ['https://www.rfc-editor.org/rfc/rfc5280', 'https://www.rfc-editor.org/rfc/rfc7468', 'https://letsencrypt.org/docs/a-warm-welcome-to-asn1-and-der/'],
  by: 'PhysBY',

  read(f, show) {
    if (f.next('-----')) written(f, show)
    else certificate(f, show)
  },

  samples: [
    {
      name: 'tides.example.com.cer',
      about: 'Made with OpenSSL for the example address tides.example.com. It signs itself, and its key was thrown away.',
      expect: ['tides.example.com', 'Tide Clock Club', '2028'],
      data: `gz:
H4sIAAAAAAACAzNoYhIyaGLcsYCZiZGJSSR/NTfTzYJ+jU/LdmQb5Sce793D9diAi41Dq83jnC0LM5OBsyG3AScbcygLmzCTp5+hhIEYiMPFwx+SmZKq4JyT
n5yt4JxTmmQoZSABkmHmESzJTEkt1kutSMwtyEnVS87PNZAT5zUyMzQyNjQwMjY1MYgS5zWyMDQyNoByqWNJpIEwGzvY3UyMUA8wM7IzOzGwPMhb+3zz51bR
zof35+qUPW1/4Ft9JXBb3swVku+Os5jWpPFEm91SPfPad3GHjX/Cf8Vqx/lbpq/I+7tfVTsqb9/9P+mLGzsNGtsMZNmYQ2X5WMRYRJacX+DBH9bxNJbzr6Ph
1w/6Ug/8vxjIg6SVWSQMxBqwK+AHKRBmZPzPwmrAzMj438AYJCDIomOg1YTpnybR8vJyPUxvIkUOsweDgSuTgkd123GleHaj6Pc23+Icnm358mJTjKrH22Pn
v3NW3Mrvz2NSZDjPeblp5aXHSjc915Q5TVuyeHnALhnhRxPsfUpTtjcazpsHAF+9IKwWAgAA`,
    },
    {
      name: 'boats.example.com.pem',
      about: 'Made with OpenSSL for the example address boats.example.com, together with the certificate that signed it. Both keys were thrown away.',
      expect: ['Signed by: Harbour Club Root', '*.boats.example.com', '192.0.2.7', '2001:db8::7', 'Certificates in this file: 2'],
      data: `gz:
H4sIAAAAAAACCsXTQa+iOhQH8D0J3+HtjVFU9LKYxSktWKV4i4DgTlALehFRpMinf7neyWTeZDKzfE2aNOc07b/Jr/1+v99HxKbuPybxfGpRE3zyWeyrCqMU
Gb5pwvYhQFIEggb7YoFnLd/axGG7pNI9N99o1o1fNoE0RUyX5ZZ2pyEBSaWqsI6EDDEbtICYQrK1bT3jwtDSHOFkHubMK6UNMQ45xxhZNI4WeTIOn5S49/2G
ClUJCqPZYzhYcvh0O2gZJpJhkAyj3VeNPNlrBrrrf+wYkq19ghgJN0TAmKqQzaKJI69zinASbzSZ2MEjHhk1s86SyHj+PbEJ/Ed6DDzFXAB5lMZVVUxni4KA
XXbV/CnWt3f9Plrtm16Hb+61usIJ0iDdikOvQ0gk457t7pCfy+Fy5CQmXSZYVepB0h7D/eyClqloJ2dnukJlZ6ISo8Vn0rlHCD8hEJmVJyNrmD71j4Nt1and
fjiF26hKElN/meu/7SZxSiSAiSYpp0DcB/x3oA58VXndsw4IxrBEQtyQIBbiKQYf9q8enxBL8CAPmXA2G007HtZroKPRKVtXeDtWFdoEci5jHHrDE0JCWiUE
0p5HR0f72N6CAFsWce+efxkeH9dB+qsHrCprAOlxmsHivttzOFs+cd98NGTBYzlqdKZ5xoTwEGbjhLa3S5v5AwNyQGAm9lpPn6riePZhjzJ6LcpJLZaP3nTm
9HDt5ItI59ViNhXfvqnKCzBx8W9Q9/8m/tGZJmzsH+Ld5zY+W2uSHSae/uxWVZvdL4Njrd35/yF++GuNYdZaPvhf4kumKphkWVosmn1EBR+1WnwiO4bEKxNI
6f2aiVqLJhlzuXmdklaqkp1Pq3dOERKi+lozhKRrAnjmCj3b8Xxa8PhEqbF6N8oIXera640H+3IfTObVlquKmbwlb9H9rTqG15gv5tPa9cbrPGmq8zQbes5s
FB+8wTgTxjFP28gtNSaDnySqyqfFP+n6m0RV+Xk3/trtA58PEAQSJEGD7vUTvr+QYxAuBYwsyAnIg22rSsHsotNrudy0ZyMKm2J9Tryyzu/TaLoqC6zrVdZr
U5OSvOfbI+h0HVrNr0nkRoPtoVKVkwGzeNgcP6b2OWsM35vG8Eef/wL6KnQekgUAAA==`,
    },
  ],
}
