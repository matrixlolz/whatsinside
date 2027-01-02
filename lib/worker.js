import { parentPort, workerData } from 'node:worker_threads'
import { load, loadAll } from './shelf.js'
import { rank } from '../engine/match.js'
import { look } from '../engine/look.js'
import { guess } from '../engine/guess.js'

const { bytes, name, size, kind: wanted, paint } = workerData
const fits = wanted ? [{ kind: await load(wanted) }] : rank(await loadAll(), bytes, name)
const about = ({ id, name: called, story, tip, shelf, by, sources }) => ({ id, name: called, story, tip, shelf, by, sources })
parentPort.postMessage(fits.length
  ? { kind: about(fits[0].kind), others: fits.slice(1).map((x) => about(x.kind)), report: look(fits[0].kind, bytes, { name, size, paint }) }
  : { kind: null, others: [], guess: guess(bytes, name, size) })
