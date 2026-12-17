/**
 * Shared scaffolding for the room-server tests.
 *
 * Every suite here talks to a REAL server over REAL WebSockets. Nothing is
 * mocked: the point of these tests is to find out what the thing actually does
 * on the night, and a mock can only tell you what you already believed. The
 * wire format in particular was documented wrongly once already, by reasoning
 * about it rather than reading it off a socket.
 *
 * Run them with `npm test` in this folder, or individually:
 *   node test/protocol-contract.mjs
 *   node test/clock.mjs
 *   node test/reconnect.mjs
 *   node test/interpolation.mjs
 *   node test/load.mjs 50
 */

import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

import { WebSocket } from 'ws'

const HERE = dirname(fileURLToPath(import.meta.url))
export const SERVER_ENTRY = resolve(HERE, '..', 'index.mjs')

// ---------------------------------------------------------------------------
// Assertions
// ---------------------------------------------------------------------------

let passed = 0
let failed = 0
const failures = []

export function check(label, condition, detail) {
  if (condition) {
    passed++
    console.log(`  PASS  ${label}`)
  } else {
    failed++
    failures.push(label)
    console.log(`  FAIL  ${label}${detail === undefined ? '' : ` — ${detail}`}`)
  }
}

export function equal(label, actual, expected) {
  check(
    label,
    actual === expected,
    `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
  )
}

export function note(label, value) {
  console.log(`  ..    ${label}: ${value}`)
}

export function section(title) {
  console.log(`\n${title}`)
}

export function summary() {
  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed > 0) console.log(`failing: ${failures.join(', ')}`)
  return failed === 0
}

export function exitWithSummary() {
  process.exit(summary() ? 0 : 1)
}

// ---------------------------------------------------------------------------
// A server of our own
// ---------------------------------------------------------------------------

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Starts a fresh room server on its own port.
 *
 * A dedicated process rather than the one already serving the dev page: a test
 * that fills rooms to capacity, drops fifty sockets at once and then asserts on
 * global counters cannot share a server with a browser someone has open.
 *
 * MAX_PER_IP is lifted because every test client arrives from 127.0.0.1 — the
 * per-address cap is exactly the protection we want in production and exactly
 * the wrong thing here.
 */
export async function startServer({ port, env = {} } = {}) {
  const chosen = port ?? 18000 + Math.floor(Math.random() * 2000)
  const child = spawn(process.execPath, [SERVER_ENTRY], {
    env: { ...process.env, PORT: String(chosen), MAX_PER_IP: '4000', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const logs = []
  child.stdout.on('data', (d) => logs.push(d.toString()))
  child.stderr.on('data', (d) => logs.push(d.toString()))

  const base = `http://127.0.0.1:${chosen}`
  const deadline = Date.now() + 15_000
  for (;;) {
    if (Date.now() > deadline) {
      child.kill('SIGKILL')
      throw new Error(`server did not start on ${chosen}: ${logs.join('')}`)
    }
    try {
      const res = await fetch(`${base}/healthz`)
      if (res.ok) break
    } catch {
      /* not up yet */
    }
    await sleep(100)
  }

  return {
    port: chosen,
    pid: child.pid,
    url: `ws://127.0.0.1:${chosen}`,
    http: base,
    logs,
    async metrics() {
      const res = await fetch(`${base}/metrics`)
      return res.json()
    },
    async health() {
      const res = await fetch(`${base}/healthz`)
      return res.json()
    },
    async stop() {
      child.kill('SIGKILL')
      await sleep(150)
    },
  }
}

// ---------------------------------------------------------------------------
// A dead radio
// ---------------------------------------------------------------------------

/**
 * A TCP proxy that can swallow a connection whole, leaving it open and silent.
 *
 * WHY THIS IS NECESSARY. The obvious way to simulate a phone dropping off the
 * network is `ws.terminate()`, and it is wrong: terminate destroys the socket,
 * which sends a FIN or an RST, which the server sees immediately. The server
 * then knows the player is gone and cleans up within milliseconds. That is a
 * CONNECTION RESET — what you get when an OS kills a backgrounded tab — and it
 * is a real case, but it is the easy one.
 *
 * A phone that drives into a tunnel, or whose wifi hands over to 5G, sends
 * nothing at all. No FIN, no RST. The server's socket stays ESTABLISHED and
 * perfectly silent, and the server will not find out for up to two heartbeats —
 * fifty seconds. THAT is the window in which a reconnecting player gets a
 * second body standing next to their first one in everyone else's world, and it
 * cannot be reproduced without something sitting in the middle of the
 * connection and simply stopping.
 *
 * So: clients connect through this proxy, and `blackhole()` stops forwarding in
 * both directions while holding both sockets open.
 */
export async function startBlackholeProxy(targetPort, { delayMs = 0, jitterMs = 0 } = {}) {
  const { createServer: createTcpServer, connect } = await import('node:net')
  const links = []

  /**
   * Holds a chunk back to imitate a slow link.
   *
   * Scheduling is monotonic per direction: each chunk goes out no earlier than
   * the one before it. Real TCP does not reorder bytes, and a proxy that did
   * would be testing a network that does not exist — the jitter we want to
   * imitate is "the next packet is late", not "the packets arrive shuffled".
   */
  function forward(link, direction, socket, chunk) {
    if (delayMs === 0 && jitterMs === 0) {
      if (socket.writable) socket.write(chunk)
      return
    }
    const now = Date.now()
    const wait = delayMs + (jitterMs === 0 ? 0 : Math.random() * jitterMs)
    const at = Math.max(now + wait, link.nextAt[direction])
    link.nextAt[direction] = at
    setTimeout(() => {
      if (!link.blocked && socket.writable) socket.write(chunk)
    }, at - now).unref()
  }

  const proxy = createTcpServer((client) => {
    const upstream = connect(targetPort, '127.0.0.1')
    const link = { client, upstream, blocked: false, nextAt: { up: 0, down: 0 } }
    links.push(link)

    client.on('data', (chunk) => {
      if (!link.blocked) forward(link, 'up', upstream, chunk)
    })
    upstream.on('data', (chunk) => {
      if (!link.blocked) forward(link, 'down', client, chunk)
    })

    // Tear the pair down together — UNLESS we are deliberately swallowing this
    // link, in which case the upstream half must survive the client half dying
    // so the server goes on believing the player is there.
    const teardown = () => {
      if (link.blocked) return
      client.destroy()
      upstream.destroy()
    }
    for (const event of ['end', 'close', 'error']) {
      client.on(event, teardown)
      upstream.on(event, teardown)
    }
  })

  const port = await new Promise((done) => {
    proxy.listen(0, '127.0.0.1', () => done(proxy.address().port))
  })

  return {
    port,
    url: `ws://127.0.0.1:${port}`,
    /** The radio dies: nothing more gets through, and nobody is told. */
    blackhole() {
      for (const link of links) link.blocked = true
    },
    linkCount: () => links.length,
    async stop() {
      for (const link of links) {
        link.blocked = false
        link.client.destroy()
        link.upstream.destroy()
      }
      await new Promise((done) => proxy.close(done))
    },
  }
}

// ---------------------------------------------------------------------------
// A client of our own
// ---------------------------------------------------------------------------

/**
 * A scriptable room client.
 *
 * Records every frame it receives, unparsed, so a test can assert on what the
 * SERVER SENT rather than on what some abstraction thought it meant — which is
 * how the wire format came to be mis-documented in the first place.
 */
export class TestClient {
  constructor(url, { room = null, label = 'c' } = {}) {
    this.url = room === null ? url : `${url}?room=${room}`
    this.label = label
    this.frames = []
    this.bytesIn = 0
    this.bytesOut = 0
    this.framesOut = 0
    this.selfId = null
    this.roomId = null
    this.resumeKey = null
    this.resumed = null
    this.closeCode = null
    this.ws = null
    this.onFrame = undefined
  }

  async open() {
    this.ws = new WebSocket(this.url)
    this.ws.on('message', (data) => {
      const text = data.toString()
      this.bytesIn += text.length
      let parsed
      try {
        parsed = JSON.parse(text)
      } catch {
        return
      }
      this.frames.push(parsed)
      if (parsed.t === 'w') {
        this.selfId = parsed.i
        this.roomId = parsed.r
        this.resumeKey = parsed.k ?? null
        this.resumed = parsed.d === 1
      }
      this.onFrame?.(parsed)
    })
    this.ws.on('close', (code) => {
      this.closeCode = code
    })
    this.ws.on('error', () => {
      /* a test may kill a socket deliberately */
    })
    await new Promise((done, fail) => {
      this.ws.once('open', done)
      this.ws.once('error', fail)
    })
    return this
  }

  send(message) {
    const text = JSON.stringify(message)
    this.bytesOut += text.length
    this.framesOut++
    if (this.ws.readyState === 1) this.ws.send(text)
  }

  hello({ name = 'Tester', appearance = [1, 1, 170], x = 0, z = 0, resumeKey = null } = {}) {
    const frame = { t: 'h', n: name, a: appearance, v: 2, x, z }
    if (resumeKey !== null) frame.k = resumeKey
    this.send(frame)
  }

  move(x, z, yawDeg = 0, state = 1) {
    this.send({ t: 'm', x, z, y: yawDeg, s: state })
  }

  ping(at = Date.now()) {
    this.send({ t: 'p', c: at })
  }

  /** Waits for the first frame of a given type, or null on timeout. */
  async waitFor(type, timeoutMs = 3000) {
    const existing = this.frames.find((f) => f.t === type)
    if (existing !== undefined) return existing
    return new Promise((done) => {
      const timer = setTimeout(() => {
        this.onFrame = undefined
        done(null)
      }, timeoutMs)
      this.onFrame = (frame) => {
        if (frame.t !== type) return
        clearTimeout(timer)
        this.onFrame = undefined
        done(frame)
      }
    })
  }

  of(type) {
    return this.frames.filter((f) => f.t === type)
  }

  clearFrames() {
    this.frames.length = 0
  }

  /** A graceful close — what a tab closing or a page reload looks like. */
  close(code = 1000) {
    try {
      this.ws.close(code, 'test')
    } catch {
      /* already gone */
    }
  }

  /**
   * A HARD kill: the connection is destroyed without a close handshake, which
   * is what a phone losing its radio actually does. The server has no idea the
   * socket is dead until its heartbeat fails, and that gap is precisely the
   * window in which a naive reconnect duplicates a body in everyone's world.
   */
  kill() {
    try {
      this.ws.terminate()
    } catch {
      /* already gone */
    }
  }
}

export async function openClient(url, options) {
  const client = new TestClient(url, options)
  await client.open()
  return client
}
