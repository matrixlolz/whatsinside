#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { readFileSync, existsSync, statSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { once } from 'node:events'
import path from 'node:path'
import { ids, load, loadAll, KINDS, ROOT } from './lib/shelf.js'
import { readFile, lookInWorker } from './lib/open.js'
import { tell, table, hexRows } from './lib/print.js'
import { save } from './lib/save.js'
import { wanted } from './lib/wanted.js'
import { serve } from './lib/mcp.js'
import { checkInWorker } from './lib/check.js'
import { wrap } from './engine/sample.js'
import { template } from './engine/template.js'

const HELP = `What's inside this file?

  whatsinside photo.xyz             tell what is in it
  whatsinside photo.xyz --bytes     explain every byte too
  whatsinside photo.xyz --hex       show the first 512 bytes in hex
  whatsinside photo.xyz --save out  save the files, pictures and sounds inside
  whatsinside photo.xyz --json      the same for programs
  whatsinside list                  all kinds of files it can open
  whatsinside mcp                   start it for Claude or another AI agent

To add a kind of file yourself:

  whatsinside new                   kinds that are waiting for somebody
  whatsinside new my-kind file.xyz  make kinds/my-kind.js, with file.xyz as its sample
  whatsinside sample file.xyz       print a file as text, for “data” in a sample
  whatsinside check my-kind         what your reader finds in its sample, and what is missing

  --all   show everything, not only the start of long lists
  --as    read the file as this kind, for example --as gzip
  --by    your name on GitHub, for “new”`

const readArgs = () => parseArgs({
  allowPositionals: true,
  options: { bytes: { type: 'boolean' }, hex: { type: 'boolean' }, all: { type: 'boolean' }, json: { type: 'boolean' }, save: { type: 'string' }, as: { type: 'string' }, by: { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } },
})
let args
try { args = readArgs() } catch (error) {
  console.error(`${error.message.split('. ')[0]}. See: whatsinside --help`)
  process.exit(1)
}
const { values: options, positionals: [first, ...rest] } = args

const COMMANDS = {
  async list() {
    const all = await loadAll()
    const people = new Set(all.map((k) => k.by)).size
    console.log(table(['Kind', 'Name', 'Files'], all.map((k) => [k.id, k.name, k.names.slice(0, 4).join(' ')]), 110))
    console.log(`\n${all.length} kinds, by ${people} ${people === 1 ? 'person' : 'people'}. Is yours missing? https://github.com/matrixlolz/whatsinside`)
  },
  mcp: serve,
  async new() {
    const [id, file] = rest
    const waiting = await wanted()
    if (!id) {
      console.log('How should it be called? For example: whatsinside new my-kind file.xyz')
      if (waiting.length) console.log(`\nThese are waiting for somebody, with a sample and a description:\n\n${table(['Kind', 'What it is'], waiting.map((w) => [w.id, w.title]), 110)}\n\nFor example: whatsinside new ${waiting[0].id}`)
      return
    }
    const target = path.join(KINDS, `${id}.js`)
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) throw new Error('Please use small letters, numbers and dashes, like quake-pak.')
    if (existsSync(target)) throw new Error(`${path.relative('.', target)} is there already.`)
    const known = waiting.find((w) => w.id === id)
    if (known && !file) {
      writeFileSync(target, options.by ? known.start.replace('your-github-name', options.by) : known.start, { flag: 'wx' })
      console.log(`Made ${path.relative('.', target)}, with a sample in it. How such a file is built stands in ${path.relative('.', path.join(ROOT, 'wanted', `${id}.md`))}.\nChange it, and look at your progress with:\n\n  node whatsinside.js check ${id}\n\ndocs/READERS.md explains everything a reader can do. The file in wanted/ can stay where it is.`)
      return
    }
    const sample = file ? await readFile(file) : null
    if (sample && sample.size > 262_144) throw new Error('Please take a sample under 256 KB. It becomes a part of the project.')
    writeFileSync(target, template({ name: id.replaceAll('-', ' '), by: options.by, ...(sample && { file: sample.name, bytes: sample.bytes, data: wrap(sample.bytes, gzipSync(sample.bytes, { level: 9 })) }) }), { flag: 'wx' })
    console.log(`Made ${path.relative('.', target)}. Change it, and look at your progress with:\n\n  node whatsinside.js check ${id}\n  node whatsinside.js ${file || 'your-file'} --as ${id} --bytes\n\ndocs/READERS.md explains everything a reader can do.`)
    if (sample) console.log('\nThe sample becomes public. Only use a file you made, or one that is free to share, with nothing private in it.')
  },
  async sample() {
    if (!rest[0]) throw new Error('Which file? For example: whatsinside sample file.xyz')
    const { bytes } = await readFile(rest[0])
    if (bytes.length > 262_144) throw new Error('Please take a sample under 256 KB.')
    console.log(wrap(bytes, gzipSync(bytes, { level: 9 })))
  },
  async check() {
    let bad = 0
    for (const id of rest.length ? rest.map((x) => path.basename(x, '.js')) : await ids()) {
      const { fix, better, kind, samples } = await checkInWorker(id)
      const part = samples.length ? `, ${Math.floor(Math.min(...samples.map((r) => r.explained)) * 1000) / 10}% explained` : ''
      if (rest.length === 1) for (const report of samples) {
        console.log(`${tell({ kind, others: [], report }, { bytes: options.bytes, all: options.all })}\n`)
        if (options.save) await save(report, options.save)
      }
      console.log(`${fix.length ? '✗' : '✓'} ${id}: ${fix.length ? `${fix.length} ${fix.length === 1 ? 'thing' : 'things'} to fix` : 'good'}${part}`)
      for (const text of fix) console.log(`    Fix: ${text.replaceAll('\n', '\n         ')}`)
      if (rest.length) for (const text of better) console.log(`    Nice to have: ${text}`)
      if (fix.length) bad++
    }
    if (bad) process.exitCode = 1
    else if (rest.length === 1) console.log('\nTo see it on the page, with every byte in colour: npm start')
  },
}

const forPrograms = ({ kind, others, report, guess }) => ({
  kind: kind && { id: kind.id, name: kind.name, story: kind.story, tip: kind.tip },
  couldAlsoBe: others.map((o) => o.id),
  ...(report && { name: report.name, size: report.size, problem: report.problem, explained: report.explained, shows: report.shows.map(({ pixels, samples, bytes, ...s }) => (bytes ? { ...s, size: bytes.length } : s)), ...(options.bytes && { tree: report.tree }) }),
  ...(guess && { name: guess.name, size: guess.size, known: guess.known, text: guess.text, feel: guess.feel, words: guess.words, inside: guess.inside }),
})

try {
  if (options.version) console.log(JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version)
  else if (options.help || !first) console.log(HELP)
  // A file that happens to be called “list” or “new” can still be opened. A folder of that name changes nothing.
  else if (Object.hasOwn(COMMANDS, first) && !(existsSync(first) && statSync(first).isFile())) await COMMANDS[first]()
  else {
    if (options.as && !(await ids()).includes(options.as)) throw new Error(`There is no kind called “${options.as}”. See: whatsinside list`)
    if (!existsSync(first)) throw new Error(`There is no file called ${first}.`)
    if (rest.length) throw new Error('One file at a time, please.')
    const input = await readFile(first)
    const found = await lookInWorker({ ...input, kind: options.as, paint: options.hex && !options.json })
    if (options.json) console.log(JSON.stringify(forPrograms(found), null, 2))
    else console.log(tell(found, { bytes: options.bytes, all: options.all }))
    if (options.hex && !options.json) {
      const colour = process.stdout.isTTY && !Object.hasOwn(process.env, 'NO_COLOR')
      console.log('\nHex (where each row starts, its bytes and letters)')
      for (const row of hexRows(input.bytes, found.report?.layers[0]?.paint, { all: options.all, colour })) {
        if (!process.stdout.write(row + '\n')) await once(process.stdout, 'drain')
      }
      const shown = Math.min(input.bytes.length, options.all ? input.bytes.length : 512)
      if (shown < input.size) console.log(`Showing ${shown} of ${input.size} bytes.${!options.all && shown < input.bytes.length ? ' Ask for more with --hex --all.' : ''}`)
    }
    if (options.save && found.report) {
      const written = await save(found.report, options.save)
      console.error(written.length ? `\nSaved ${written.length} ${written.length === 1 ? 'file' : 'files'} to ${options.save}` : '\nThere is nothing in it to save.')
    }
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
