// Confirms the ACTUAL wire format of the running room server.
import { WebSocket } from 'ws'
const URL_ = process.argv[2] ?? 'ws://localhost:8787'
const log = []
function open(name, onMsg) {
  const ws = new WebSocket(URL_)
  ws.on('message', (d) => { const s = d.toString(); log.push([name, s]); onMsg?.(s, ws) })
  return ws
}
const a = open('A')
await new Promise((r) => a.once('open', r))
a.send(JSON.stringify({ t: 'h', n: 'Alpha<script>', a: [3, 2, 181], v: 1, x: 1500, z: 2000 }))
await new Promise((r) => setTimeout(r, 300))
const b = open('B')
await new Promise((r) => b.once('open', r))
b.send(JSON.stringify({ t: 'h', n: 'Bravo', a: [1, 1, 160], v: 1, x: 1520, z: 2010 }))
await new Promise((r) => setTimeout(r, 300))
// move A
a.send(JSON.stringify({ t: 'm', x: 1530, z: 2020, y: 90, s: 1 }))
await new Promise((r) => setTimeout(r, 400))
// probe: does an unknown 'p' (ping) type get an answer on the OLD server?
a.send(JSON.stringify({ t: 'p', c: Date.now() }))
await new Promise((r) => setTimeout(r, 400))
a.close(); b.close()
await new Promise((r) => setTimeout(r, 200))
for (const [n, s] of log) console.log(n, s.length.toString().padStart(4), s.slice(0, 400))
process.exit(0)
