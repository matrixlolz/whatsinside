// The command line tool and the server for AI agents, used from the outside.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync, spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { load, ROOT } from '../lib/shelf.js'
import { lookInWorker } from '../lib/open.js'
import { hexRows } from '../lib/print.js'
import { checkInWorker } from '../lib/check.js'
import { unwrap } from '../engine/sample.js'

const tool = path.join(ROOT, 'whatsinside.js')
const run = (...args) => spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8' })
const folder = mkdtempSync(path.join(tmpdir(), 'whatsinside-'))
after(() => rmSync(folder, { recursive: true, force: true }))

const sample = async (id) => {
  const { samples: [{ name, data }] } = await load(id)
  const file = path.join(folder, name)
  writeFileSync(file, unwrap(data))
  return file
}

test('tells what is in a file', async () => {
  const { stdout, status } = run(await sample('winmail-dat'), '--bytes')
  assert.equal(status, 0)
  assert.match(stdout, /winmail\.dat is an Outlook mail packet\./)
  assert.match(stdout, /Subject +Boat trip on Saturday/)
  assert.match(stdout, /000000 +Signature: 78 9f 3e 22/)
})

test('saves what is inside and never overwrites', async () => {
  const file = await sample('winmail-dat'), out = path.join(folder, 'out')
  assert.equal(run(file, '--save', out).status, 0)
  assert.equal(run(file, '--save', out).status, 0)
  assert.deepEqual(readdirSync(out).sort(), ['Timetable (2).csv', 'Timetable.csv', 'What to bring (2).txt', 'What to bring.txt'])
  assert.match(readFileSync(path.join(out, 'Timetable.csv'), 'utf8'), /Meet at the pier/)
})

test('pictures and sounds are saved as files that everything can open', async () => {
  const out = path.join(folder, 'media')
  run(await sample('doom-wad'), '--save', out)
  run(await sample('midi-song'), '--save', out)
  const names = readdirSync(out)
  const start = (end) => readFileSync(path.join(out, names.find((n) => n.endsWith(end)))).subarray(0, 4).toString('latin1')
  assert.equal(start('.png'), '\x89PNG')
  assert.equal(start('.wav'), 'RIFF')
})

test('speaks to programs too', async () => {
  const { stdout } = run(await sample('dbase-table'), '--json')
  const found = JSON.parse(stdout)
  assert.equal(found.kind.id, 'dbase-table')
  assert.equal(found.shows.find((s) => s.title === 'Rows').rows.length, 5)
})

test('unknown files, missing files and wrong options get a clear answer', () => {
  const file = path.join(folder, 'mystery.xyz')
  writeFileSync(file, Uint8Array.from({ length: 900 }, (_, i) => (i % 90 < 9 ? 'treasure '.charCodeAt(i % 90) : i & 3)))
  assert.match(run(file).stdout, /Nobody has written a reader for mystery\.xyz yet[^]*treasure/)
  assert.match(run('nothing-here.bin').stderr, /There is no file called nothing-here\.bin/)
  assert.equal(run('nothing-here.bin').status, 1)
  assert.match(run('--wrong').stderr, /Unknown option '--wrong'/)
  assert.match(run(file, '--as', 'nonsense').stderr, /There is no kind called/)
  assert.match(run('list').stdout, /\d+ kinds, by/)
})

test('strange letters from a file can’t change the terminal', async () => {
  const file = path.join(folder, '$Itest.txt')
  const name = Buffer.from('C:\\\u001b[2Jevil.txt\0', 'utf16le')
  const head = Buffer.alloc(28)
  head.writeUInt32LE(2, 0)
  head.writeBigUInt64LE(133_000_000_000_000_000n, 16)
  head.writeUInt32LE(name.length / 2, 24)
  writeFileSync(file, Buffer.concat([head, name]))
  const { stdout } = run(file)
  assert.match(stdout, /Deleted file +C:\\·\[2Jevil\.txt/)
  assert.ok(!stdout.includes('\u001b'))
})

test('a reader that never comes back is stopped', async () => {
  // Deep nesting and long lists: a file that says it holds a list of two thousand million lists.
  const bytes = Uint8Array.from([10, 0, 0, 9, 0, 1, 65, 9, 0x7f, 255, 255, 255, ...Array(2000).fill(0)])
  const { report } = await lookInWorker({ bytes, name: 'level.dat', size: bytes.length, kind: 'minecraft-nbt' }, 20)
  assert.ok(report.problem)
  assert.equal(report.bug, null)
})

test('the check stops a reader that never ends, and says when that happens', async () => {
  const start = (read) => `export default { name: 'Endless', names: ['*.zze'], starts: '5A 5A 45 21', read(f, show) { ${read} }, samples: [{ name: 'a.zze', data: 'hex: 5A 5A 45 21 00 00 00 00 00 00 08 40' }] }`
  writeFileSync(path.join(folder, 'package.json'), '{ "type": "module" }')
  writeFileSync(path.join(folder, 'endless.js'), start("f.text('Signature', 4); const n = f.f64('Steps'); for (let i = 0; i < n; i++);"))
  writeFileSync(path.join(folder, 'broken.js'), 'export default {')
  writeFileSync(path.join(folder, 'nothing.js'), 'const reader = 1')
  const [endless, broken, nothing] = await Promise.all(['endless', 'broken', 'nothing'].map((id) => checkInWorker(id, { folder, seconds: 2 })))
  assert.match(endless.fix[0], /never comes to an end with a damaged copy of the sample/)
  assert.match(broken.fix[0], /can’t be loaded/)
  assert.match(nothing.fix[0], /export default/)
  await assert.rejects(checkInWorker('not-here'), /There is no kinds/)
})

test('serves AI agents over MCP', async () => {
  const file = await sample('windows-shortcut')
  const server = spawn(process.execPath, [tool, 'mcp'], { stdio: ['pipe', 'pipe', 'inherit'] })
  const answers = new Map()
  let text = ''
  const wait = new Promise((resolve) => server.stdout.on('data', (part) => {
    text += part
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n')) { const message = JSON.parse(text.slice(0, at)); answers.set(message.id, message); text = text.slice(at + 1) }
    if (answers.size === 6) resolve()
  }))
  const ask = (id, method, params) => server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  ask(1, 'initialize', { protocolVersion: '2025-06-18' })
  server.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
  ask(2, 'tools/list')
  ask(3, 'tools/call', { name: 'look_inside', arguments: { path: file } })
  ask(4, 'tools/call', { name: 'read_bytes', arguments: { path: file, from: 0, length: 16 } })
  ask(5, 'tools/call', { name: 'look_inside', arguments: { path: 'nowhere' } })
  ask(6, 'something/else')
  await wait
  server.stdin.end()
  server.kill()
  assert.equal(answers.get(1).result.protocolVersion, '2025-06-18')
  assert.deepEqual(answers.get(2).result.tools.map((t) => t.name), ['look_inside', 'read_bytes', 'take_out', 'list_kinds'])
  assert.match(answers.get(3).result.content[0].text, /Points to +C:\\Games\\Tide Pool\\tidepool\.exe/)
  assert.match(answers.get(4).result.content[0].text, /00000000 {2}4c 00 00 00/)
  assert.equal(answers.get(5).result.isError, true)
  assert.equal(answers.get(6).error.code, -32601)
})

test('hex view prints sixteen bytes per row, safely and with a bounded default', () => {
  const file = path.join(folder, 'hex.bin')
  const data = Buffer.alloc(513, 0x41)
  data[0] = 0x1b; data[1] = 0x7f; data[2] = 0xff; data[3] = 0x20
  writeFileSync(file, data)
  const rows = (text) => text.split('\n').filter((line) => /^[0-9A-F]{8}  /.test(line))
  const bounded = run(file, '--hex')
  assert.equal(bounded.status, 0)
  assert.equal(rows(bounded.stdout).length, 32)
  assert.match(rows(bounded.stdout)[0], /^00000000  1B 7F FF 20 (?:41 ){12}.*\.\.\. A{12}$/)
  assert.match(bounded.stdout, /512 of 513 bytes/)
  assert.ok(!bounded.stdout.includes('\u001b'))
  const all = run(file, '--hex', '--all')
  assert.equal(all.status, 0)
  assert.equal(rows(all.stdout).length, 33)
  assert.match(rows(all.stdout).at(-1), /^00000200  41 +A$/)
  assert.ok(!run(file).stdout.includes('00000000  '))
  assert.deepEqual(JSON.parse(run(file, '--json', '--hex').stdout), JSON.parse(run(file, '--json').stdout))
})

test('hex view handles a known reader without changing its explanation', async () => {
  const file = await sample('quake-pak')
  const normal = run(file)
  const hex = run(file, '--hex')
  assert.equal(hex.status, 0)
  assert.ok(hex.stdout.startsWith(normal.stdout))
  assert.match(hex.stdout, /^00000000  50 41 43 4B /m)
  assert.match(hex.stdout, /PACK/)
})


test('hex colours follow the bytes classified by the worker', async () => {
  const file = await sample('quake-pak')
  const bytes = readFileSync(file)
  const { report } = await lookInWorker({ bytes, name: path.basename(file), size: bytes.length, kind: 'quake-pak', paint: true })
  const paint = report.layers[0].paint
  assert.ok(paint instanceof Uint8Array)
  const first = [...hexRows(bytes, paint, { colour: true })][0]
  assert.match(first, /\x1b\[38;5;208m50\x1b\[0m/)
  assert.match(first, /\x1b\[34m4F\x1b\[0m/)
  assert.match(first, /\x1b\[32m41\x1b\[0m/)
  assert.equal(first.replace(/\x1b\[[0-9;]*m/g, ''), [...hexRows(bytes, paint)][0])
  assert.match([...hexRows(new Uint8Array([0xff]), undefined, { colour: true })][0], /\x1b\[37;40mFF\x1b\[0m/)
})
