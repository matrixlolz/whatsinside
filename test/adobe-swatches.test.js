import { test } from 'node:test'
import assert from 'node:assert/strict'
import { open, look } from '../engine/index.js'
import { unwrap } from '../engine/sample.js'
import kind from '../kinds/adobe-swatches.js'

const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b }
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b }
const name = (s) => Buffer.concat([u16(s.length + 1), Buffer.from(s + '\0', 'utf16le').swap16()])
const block = (type, bytes = Buffer.alloc(0)) => Buffer.concat([u16(type), u32(bytes.length), bytes])
const colour = (label, model, values, type = 2) => {
  const floats = Buffer.alloc(values.length * 4)
  values.forEach((v, i) => floats.writeFloatBE(v, i * 4))
  return block(1, Buffer.concat([name(label), Buffer.from(model), floats, u16(type)]))
}
const file = (...blocks) => Buffer.concat([Buffer.from('ASEF'), u16(1), u16(0), u32(blocks.length), ...blocks])
const swatches = (report) => report.shows.find((s) => s.type === 'table').rows
const report = (bytes) => look(kind, bytes, { name: 'test.ase' })

test('ASE signature selects Adobe swatches, not a same-extension Aseprite drawing', async () => {
  const { kind: found, report: result } = await open(unwrap(kind.samples.find((s) => s.name === 'beach.ase').data), 'beach.ase')
  assert.equal(found.id, 'adobe-swatches')
  assert.equal(result.problem, null)
  assert.equal(result.explained, 1)
  assert.deepEqual(swatches(result).map((row) => [row[0], row[3]]), [
    ['Wet sand', '#c2b280'], ['Crab shell', '#d94729'], ['Deep water', '#1773b8'], ['Fog', '#cccccc'],
  ])
  const drawing = Buffer.alloc(128)
  drawing.writeUInt32LE(128)
  drawing.writeUInt16LE(0xa5e0, 4)
  assert.notEqual((await open(drawing, 'drawing.ase')).kind?.id, 'adobe-swatches')
})

test('ASE Unicode names, groups, all colour models and actual preview pixels', () => {
  const result = report(file(block(0xc001, name('Nhóm 🌈')),
    colour('Đỏ thử ', 'RGB ', [1, 0.25, 0]),
    colour('Mực', 'CMYK', [1, 0, 1, 0], 1),
    block(0xc001, name('Trong')),
    colour('Xám', 'Gray', [0.5], 0),
    block(0xc002),
    colour('Lab neutral', 'LAB ', [0.5, 0, 0]),
    colour('Lab violet', 'LAB ', [128 / 255, 20, -30]),
    block(0xc002),
    colour('White', 'LAB ', [1, 0, 0])))
  assert.equal(result.problem, null)
  assert.equal(result.explained, 1)
  assert.deepEqual(swatches(result), [
    ['Đỏ thử ', 'Nhóm 🌈', 'RGB', '#ff4000', 'Normal'],
    ['Mực', 'Nhóm 🌈', 'CMYK', '#00ff00', 'Spot'],
    ['Xám', 'Trong', 'Gray', '#808080', 'Global'],
    ['Lab neutral', 'Nhóm 🌈', 'LAB', '#777777', 'Normal'],
    ['Lab violet', 'Nhóm 🌈', 'LAB', '#856dab', 'Normal'],
    ['White', '', 'LAB', '#ffffff', 'Normal'],
  ])
  // Independent LittleCMS Lab→sRGB gives (133, 108, 171) for the 8-bit Lab input.
  // A one-byte difference is expected from quantization and the preview matrix.
  const violet = swatches(result)[4][3].slice(1).match(/../g).map((v) => parseInt(v, 16))
  assert.ok(violet.every((v, i) => Math.abs(v - [133, 108, 171][i]) <= 1))
  const picture = result.shows.find((s) => s.type === 'picture')
  assert.equal(picture.width, 288)
  assert.equal(picture.height, 48)
  assert.deepEqual([...picture.pixels.slice(0, 4)], [255, 64, 0, 255])
  assert.deepEqual([...picture.pixels.slice(48 * 4, 48 * 4 + 4)], [0, 255, 0, 255])
})

test('Unknown blocks and colour models are not interpreted as known colours', () => {
  const result = report(file(block(0x1234, Buffer.from([1, 2, 3])),
    colour('Unknown', 'XYZ ', [1, 2, 3]), colour('Blue', 'RGB ', [0, 0, 1])))
  assert.equal(result.problem, null)
  assert.ok(result.explained < 1)
  assert.equal(swatches(result)[0][3], 'Not decoded')
  assert.equal(swatches(result)[1][3], '#0000ff')
})

test('Truncated or oversized fields cannot escape their declared block', () => {
  const valid = file(colour('Test', 'RGB ', [0, 0, 1]), colour('Next', 'Gray', [0.5]))
  const shortLength = Buffer.from(valid); shortLength.writeUInt32BE(4, 14)
  const longLength = Buffer.from(valid); longLength.writeUInt32BE(0xffffffff, 14)
  const longName = Buffer.from(valid); longName.writeUInt16BE(0xffff, 18)
  const count = Buffer.from(valid); count.writeUInt32BE(0xffffffff, 8)
  const badEnd = Buffer.from(valid); badEnd.writeUInt16BE(65, 28)
  const cases = [valid.subarray(0, valid.length - 1), shortLength, longLength, longName, count, badEnd,
    file(colour('bad', 'RGB ', [NaN, 0, 1])), file(colour('bad', 'Gray', [Infinity])),
    file(block(0xc002)), file(block(0xc001, name('missing end')))]
  for (const bytes of cases) {
    const result = report(bytes)
    assert.equal(result.bug, null)
    assert.ok(result.problem, 'malformed file should be stopped')
  }
})

test('An empty palette and a large palette have bounded previews', () => {
  const empty = report(file())
  assert.equal(empty.problem, null)
  assert.equal(swatches(empty).length, 0)
  assert.equal(empty.shows.some((s) => s.type === 'picture'), false)
  const large = report(file(...Array.from({ length: 257 }, (_, i) => colour(String(i), 'Gray', [0.5]))))
  assert.equal(large.problem, null)
  assert.equal(swatches(large).length, 257)
  const image = large.shows.find((s) => s.type === 'picture')
  assert.equal(image.width, 384)
  assert.equal(image.height, 1536)
})
