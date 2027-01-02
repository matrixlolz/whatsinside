// The report as words, for a terminal or for an AI agent.
import { clean } from '../engine/words.js'
import { SORTS } from '../engine/look.js'

const cut = (text, length) => (text.length > length ? text.slice(0, length - 1) + '…' : text)
const plain = (x) => clean(x ?? '').replace(/\s*\n\s*/g, ' ')
const percent = (n) => (n > 0.999 ? '100%' : `${Math.floor(n * 1000) / 10}%`)
const a = (name) => (/^([aeio]|u(?!ni|se)|NES)/i.test(name) ? 'an ' : 'a ') + name
const indent = (text) => text.split('\n').map((line) => '  ' + line).join('\n')

export function table(columns, rows, width = 100) {
  const cells = [columns, ...rows].map((row) => columns.map((_, i) => plain(row[i])))
  const wide = columns.map((_, i) => Math.min(400, Math.max(...cells.map((row) => row[i].length))))
  while (wide.reduce((a, b) => a + b + 2, 0) > width && Math.max(...wide) > 8) wide[wide.indexOf(Math.max(...wide))]--
  const line = (row) => row.map((text, i) => cut(text, wide[i]).padEnd(wide[i])).join('  ').trimEnd()
  return [line(cells[0]), wide.map((n) => '-'.repeat(n)).join('  '), ...cells.slice(1).map(line)].join('\n')
}

export function tree(nodes, { depth = 99, most = 400 } = {}) {
  const out = []
  let hidden = 0
  const walk = (list, deep) => {
    for (const node of list) {
      if (out.length >= most) { hidden++; continue }
      const place = `${node.layer ? '+' : ' '}${node.from.toString(16).toUpperCase().padStart(6, '0')}`
      const value = node.value === undefined ? '' : node.sort === 'group' ? ` ${plain(node.value)}` : `: ${cut(plain(node.value), 90)}`
      out.push(`${place}  ${'  '.repeat(deep)}${plain(node.label)}${value}${node.note ? `   (${plain(node.note)})` : ''}`)
      if (node.kids && deep < depth) walk(node.kids, deep + 1)
    }
  }
  walk(nodes, 0)
  if (hidden) out.push(`         … and more. Ask for everything with --bytes --all`)
  return out.join('\n')
}

export function tell({ kind, others, report, guess }, { rows = 20, words = 1200, bytes = false, all = false } = {}) {
  const out = []
  if (!kind) {
    if (!guess.size) return `${clean(guess.name)} is empty. There is not a single byte in it.`
    const { known, feel, text, inside, every, size } = guess
    out.push(known ? `${clean(guess.name)} is ${a(known.name)}. ${known.tip}` : text ? `${clean(guess.name)} is plain text.` : `Nobody has written a reader for ${clean(guess.name)} yet.`)
    out.push('', `Size: ${size.toLocaleString('en')} bytes`)
    if (text) out.push('', indent(clean(text.slice(0, words))))
    else {
      out.push(feel)
      if (every) out.push(`Something repeats every ${every} bytes, which often means a list of things of the same size.`)
      if (inside.length) out.push('', 'Other files that seem to be inside:', indent(table(['Where', 'What'], inside.slice(0, rows).map((x) => [x.at, x.label]))))
      if (guess.words.length) out.push('', 'Words that can be read in it:', indent(guess.words.slice(0, all ? 400 : 30).map((w) => cut(clean(w.words), 100)).join('\n')))
      if (!known) out.push('', 'You can be the first to explain it: whatsinside new my-kind ' + clean(guess.name))
    }
    return out.join('\n')
  }
  out.push(`${clean(report.name)} is ${a(kind.name)}.`, '', clean(kind.story))
  if (kind.tip) out.push(clean(kind.tip))
  if (report.problem) out.push('', `Careful: ${clean(report.problem)}`)
  const facts = report.shows.filter((s) => s.type === 'fact')
  if (facts.length) {
    const wide = Math.min(28, Math.max(...facts.map((s) => s.label.length)))
    out.push('', ...facts.map((s) => `${clean(s.label).padEnd(wide)}  ${plain(s.value)}`))
  }
  for (const s of report.shows) {
    if (s.type === 'table') {
      out.push('', `${clean(s.title)}`, indent(table(s.columns, s.rows.slice(0, all ? undefined : rows))))
      if (!all && s.total > rows) out.push(`  … and ${s.total - rows} more`)
    }
    if (s.type === 'words') out.push('', clean(s.title), indent(clean(all ? s.text : cut(s.text, words))))
    if (s.type === 'picture') out.push('', `Picture: ${clean(s.title)}, ${s.width} × ${s.height}`)
    if (s.type === 'sound') out.push('', `Sound: ${clean(s.title)}, ${(s.samples.length / s.rate).toFixed(1)} seconds`)
  }
  const files = report.shows.filter((s) => s.type === 'file')
  if (files.length) out.push('', 'Files inside (get them with --save folder)', indent(table(['Name', 'Bytes', 'What'], files.slice(0, all ? undefined : rows).map((s) => [s.name, s.bytes.length, s.about]))))
  if (!all && files.length > rows) out.push(`  … and ${files.length - rows} more`)
  if (bytes) out.push('', 'Every byte (where it starts, what it is, what it says)', tree(report.tree, { most: all ? 40_000 : 400 }))
  out.push('', `${percent(report.explained)} of the bytes are explained. Reader by ${kind.by}.${others.length ? ` It could also be: ${others.map((o) => o.name).join(', ')}.` : ''}`)
  return out.join('\n')
}

// The outer file only: use the same byte sorts as the website.
const colours = { unknown: '\x1b[37;40m', words: '\x1b[38;5;208m', number: '\x1b[34m', inside: '\x1b[32m', gap: '\x1b[90m' }
export function* hexRows(bytes, paint, { all = false, colour = false } = {}) {
  const end = Math.min(bytes.length, all ? bytes.length : 512)
  for (let at = 0; at < end; at += 16) {
    let nums = '', letters = ''
    for (let i = at; i < at + 16; i++) {
      if (i >= end) { nums += '   '; continue }
      const byte = bytes[i]
      const prefix = colour ? colours[SORTS[paint?.[i]] || 'unknown'] : ''
      const reset = colour ? '\x1b[0m' : ''
      nums += prefix + byte.toString(16).toUpperCase().padStart(2, '0') + reset + ' '
      letters += prefix + (byte >= 32 && byte < 127 ? String.fromCharCode(byte) : '.') + reset
    }
    yield at.toString(16).toUpperCase().padStart(8, '0') + '  ' + nums + ' ' + letters
  }
}
