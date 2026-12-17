/**
 * One process-worth of load clients. Driven by load.mjs over IPC.
 *
 * WHY A SEPARATE PROCESS. Node is single-threaded, and a hundred WebSocket
 * clients parsing a hundred snapshot streams in the SAME process as the
 * measurement will saturate that thread long before the server notices
 * anything. The result looks like a server that fell over at eighty clients
 * when in fact the test harness did. So the clients are spread across several
 * processes, and the only numbers trusted for the server itself come from the
 * server's own /metrics.
 *
 * Each client behaves like a real visitor: joins, then sends a 10 Hz move
 * frame forever, walking a slow circuit so positions genuinely change and the
 * interest filter has real work to do.
 */

import { WebSocket } from 'ws'

const { url, room, count, startIndex, moveHz, spreadMetres, mode } = JSON.parse(process.argv[2])

const SEND_INTERVAL_MS = 1000 / moveHz
const clients = []

const stats = {
  connected: 0,
  welcomed: 0,
  failed: 0,
  closedEarly: 0,
  errors: [],
  framesIn: 0,
  bytesIn: 0,
  snapshots: 0,
  snapshotRows: 0,
  keepalives: 0,
  movesSent: 0,
  /** Gaps between consecutive snapshots, to see whether 10 Hz is really held. */
  gapSum: 0,
  gapCount: 0,
  gapMax: 0,
  /** Round trips measured by the clock probe, which doubles as a latency probe
   *  because the server answers a ping on the same path as everything else. */
  rtts: [],
}

function spawnClient(index) {
  const ws = new WebSocket(`${url}?room=${room}`)
  const state = {
    ws,
    id: null,
    lastSnapAt: 0,
    // Everyone starts inside one 80 m neighbourhood: the worst case for the
    // interest filter, and exactly what the Parade Ground looks like at
    // midnight. A spread-out crowd would flatter the server.
    angle: (index / count) * Math.PI * 2,
    radius: 5 + (index % 7) * (spreadMetres / 7),
  }
  clients.push(state)

  ws.on('open', () => {
    stats.connected++
    ws.send(
      JSON.stringify({
        t: 'h',
        n: `Load${startIndex + index}`,
        a: [index % 8, index % 4, 160 + (index % 40)],
        v: 2,
        x: Math.round(Math.cos(state.angle) * state.radius * 10),
        z: Math.round(Math.sin(state.angle) * state.radius * 10),
      }),
    )
  })

  ws.on('message', (data) => {
    const text = data.toString()
    stats.framesIn++
    stats.bytesIn += text.length
    let frame
    try {
      frame = JSON.parse(text)
    } catch {
      return
    }
    if (frame.t === 's') {
      stats.snapshots++
      stats.snapshotRows += frame.p.length
      const now = Date.now()
      if (state.lastSnapAt !== 0) {
        const gap = now - state.lastSnapAt
        stats.gapSum += gap
        stats.gapCount++
        if (gap > stats.gapMax) stats.gapMax = gap
      }
      state.lastSnapAt = now
    } else if (frame.t === 'k') {
      stats.keepalives++
    } else if (frame.t === 'w') {
      stats.welcomed++
      state.id = frame.i
    } else if (frame.t === 'q') {
      stats.rtts.push(Date.now() - frame.c)
    } else if (frame.t === 'e') {
      stats.errors.push(frame.c)
    }
  })

  ws.on('close', () => {
    stats.closedEarly++
  })
  ws.on('error', (error) => {
    stats.failed++
    if (stats.errors.length < 20) stats.errors.push(String(error.message ?? error))
  })

  return state
}

for (let i = 0; i < count; i++) {
  spawnClient(i)
  // Stagger the opens slightly: a hundred simultaneous TCP handshakes from one
  // process measures the handshake, not the room.
  if (i % 10 === 9) await new Promise((r) => setTimeout(r, 20))
}

// Walk. One timer for all of this worker's clients rather than one each — a
// hundred intervals in one process is its own source of jitter.
let phase = 0
const mover = setInterval(() => {
  // 'stand' is the midnight case: everybody stops and looks up at the effigy.
  // A real client keeps publishing at 10 Hz even when still — that steady beat
  // is how the server tells a quiet player from a dead socket — so the frames
  // keep flowing and only the CONTENT stops changing.
  if (mode !== 'stand') phase += 0.02
  for (const state of clients) {
    if (state.ws.readyState !== 1 || state.id === null) continue
    const angle = state.angle + phase
    const x = Math.round(Math.cos(angle) * state.radius * 10)
    const z = Math.round(Math.sin(angle) * state.radius * 10)
    const yaw = Math.round(((angle + Math.PI / 2) * 180) / Math.PI) % 360
    try {
      state.ws.send(
        JSON.stringify({
          t: 'm',
          x,
          z,
          y: ((yaw % 360) + 360) % 360,
          s: mode === 'stand' ? 3 : 1,
        }),
      )
      stats.movesSent++
    } catch {
      /* closing */
    }
  }
}, SEND_INTERVAL_MS)

// A clock probe from every client every few seconds, so latency under load is
// measured rather than guessed.
const pinger = setInterval(() => {
  for (const state of clients) {
    if (state.ws.readyState !== 1) continue
    try {
      state.ws.send(JSON.stringify({ t: 'p', c: Date.now() }))
    } catch {
      /* closing */
    }
  }
}, 3000)

process.on('message', (message) => {
  if (message === 'report') {
    const rtts = [...stats.rtts].sort((a, b) => a - b)
    process.send({
      ...stats,
      rtts: undefined,
      rttCount: rtts.length,
      rttMin: rtts[0] ?? 0,
      rttMedian: rtts[rtts.length >> 1] ?? 0,
      rttP95: rtts[Math.floor(rtts.length * 0.95)] ?? 0,
      rttMax: rtts[rtts.length - 1] ?? 0,
      avgGapMs: stats.gapCount === 0 ? 0 : stats.gapSum / stats.gapCount,
      errors: stats.errors.slice(0, 10),
    })
  }
  if (message === 'stop') {
    clearInterval(mover)
    clearInterval(pinger)
    for (const state of clients) {
      try {
        state.ws.close()
      } catch {
        /* already gone */
      }
    }
    setTimeout(() => process.exit(0), 200)
  }
})

process.send({ ready: true })
