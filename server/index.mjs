/**
 * Room server for the Fort Kochi New Year world.
 *
 * A plain Node process, one dependency (`ws`), no database, no managed realtime
 * service, no Durable Objects. That is deliberate: this has to run for one
 * night on a free always-on host, and anything with a metered realtime quota
 * would either cost money or fall over at midnight.
 *
 * ===========================================================================
 * DEPLOY: free tier, step by step
 * ===========================================================================
 * The client talks to `VITE_ROOM_SERVER` (a ws:// or wss:// URL). Pick ONE of
 * the hosts below, deploy, then set that variable where the static site is
 * built. Any host works as long as it keeps a TCP connection open and does not
 * sleep after 15 minutes of idle.
 *
 * --- Option A: Oracle Cloud Always Free (recommended; genuinely always on) ---
 *  1. Create an "Always Free" ARM (Ampere A1) VM, Ubuntu 22.04+.
 *  2. In the VCN security list, add an ingress rule for TCP 443 (and 80 if you
 *     terminate TLS with Caddy). Then open it in the host firewall too — Oracle
 *     images ship with iptables closed:
 *       sudo iptables -I INPUT 1 -p tcp --dport 443 -j ACCEPT
 *       sudo netfilter-persistent save
 *  3. Install Node 20+ and copy this folder up:
 *       curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
 *       sudo apt-get install -y nodejs caddy
 *       scp -r server/ ubuntu@<ip>:~/room-server
 *       cd ~/room-server && npm install --omit=dev
 *  4. Browsers refuse ws:// from an https:// page, so TLS is not optional.
 *     Point a hostname at the VM and let Caddy get a certificate. /etc/caddy/Caddyfile:
 *       rooms.example.com {
 *         reverse_proxy 127.0.0.1:8787
 *       }
 *     Caddy proxies WebSocket upgrades with no extra configuration.
 *       sudo systemctl restart caddy
 *  5. Keep the process up with systemd (/etc/systemd/system/room-server.service):
 *       [Unit]
 *       Description=Canary room server
 *       After=network.target
 *       [Service]
 *       WorkingDirectory=/home/ubuntu/room-server
 *       Environment=PORT=8787
 *       Environment=TRUST_PROXY=1
 *       ExecStart=/usr/bin/node index.mjs
 *       Restart=always
 *       User=ubuntu
 *       [Install]
 *       WantedBy=multi-user.target
 *     then: sudo systemctl enable --now room-server
 *  6. Build the client with VITE_ROOM_SERVER=wss://rooms.example.com
 *
 * --- Option B: Fly.io free allowance ---
 *  1. fly launch --no-deploy   (in this `server/` folder)
 *  2. fly.toml:
 *       [http_service]
 *         internal_port = 8787
 *         force_https = true
 *         auto_stop_machines = false     # a sleeping machine drops sockets
 *         min_machines_running = 1
 *  3. fly secrets set TRUST_PROXY=1 && fly deploy
 *  4. VITE_ROOM_SERVER=wss://<app>.fly.dev
 *
 * --- Option C: Render free web service (easiest, but it sleeps) ---
 *  1. New > Web Service, root directory `server`, runtime Node.
 *     Build: `npm install`   Start: `npm start`
 *  2. Environment: TRUST_PROXY=1. Render supplies PORT; do not set it.
 *  3. Free instances spin down after ~15 min idle and take ~50 s to wake.
 *     The client reconnects with backoff, so the first player of the evening
 *     waits; everyone after that does not. Hit `/healthz` from a free cron
 *     (e.g. cron-job.org every 10 minutes) on the night itself to keep it warm.
 *  4. VITE_ROOM_SERVER=wss://<service>.onrender.com
 *
 * Local development: `node index.mjs` then VITE_ROOM_SERVER=ws://localhost:8787
 * (that is also the client's built-in default, so nothing to configure).
 *
 * ===========================================================================
 * Environment
 * ===========================================================================
 *   PORT          listening port (default 8787)
 *   HOST          bind address (default 0.0.0.0)
 *   TRUST_PROXY   "1" when behind Caddy/Fly/Render, so x-forwarded-for is the
 *                 real client address
 *   MAX_PER_IP    concurrent sockets per address (default 24)
 *   ORIGINS       comma-separated allowed Origins; unset means allow any
 */

import { createServer } from 'node:http'
import { WebSocketServer } from 'ws'

import {
  MAX_MESSAGE_BYTES,
  MAX_SOCKET_FRAME_BYTES,
  MSG,
  PROTOCOL_VERSION,
  TICK_HZ,
  VOICE,
  VOICE_RATE_LIMIT,
  VOICE_RATE_WINDOW_MS,
  decode,
  dequantPos,
  encodeError,
  encodeVoice,
  encodeWelcome,
  quantYaw,
  readMove,
  readVoice,
  sanitizeAppearance,
  sanitizeName,
  sanitizeRoomId,
} from './protocol.mjs'
import {
  applyMove,
  createRoomRegistry,
  joinRoom,
  leaveRoom,
  roomRecords,
  sendToPlayer,
  tickRoom,
} from './rooms.mjs'

const PORT = Number(process.env.PORT ?? 8787)
const HOST = process.env.HOST ?? '0.0.0.0'
const TRUST_PROXY = process.env.TRUST_PROXY === '1'

/**
 * Per-IP connection cap. Deliberately generous: a large share of players will
 * be on Indian mobile carriers behind CGNAT, where thousands of phones share
 * one public address. A tight cap would lock out a whole carrier, which is a
 * far worse outcome than one person opening six tabs.
 */
const MAX_PER_IP = Number(process.env.MAX_PER_IP ?? 24)

/** Token bucket per socket. A well-behaved client sends 10 moves a second; the
 *  bucket leaves room for bursts after a stall without letting a script flood. */
const RATE_CAPACITY = 40
const RATE_REFILL_PER_SEC = 25
/** Dropped frames tolerated before the socket is closed outright. */
const RATE_STRIKES = 60

/** Heartbeat. ws ping frames are answered by browsers automatically, so a
 *  missed pong means the socket is genuinely gone (phone locked, tunnel died)
 *  rather than the page being busy. Also keeps proxies from idling us out. */
const HEARTBEAT_MS = 25_000

const ALLOWED_ORIGINS = (process.env.ORIGINS ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter((value) => value.length > 0)

const registry = createRoomRegistry()
/** @type {Map<string, number>} */
const connectionsPerIp = new Map()

// ---------------------------------------------------------------------------
// HTTP: health check only. The world itself is static files served elsewhere.
// ---------------------------------------------------------------------------
const http = createServer((req, res) => {
  if (req.url === '/healthz' || req.url === '/') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(
      JSON.stringify({
        ok: true,
        protocol: PROTOCOL_VERSION,
        rooms: registry.roomCount,
        players: registry.playerCount,
        uptime: Math.round(process.uptime()),
      }),
    )
    return
  }
  res.writeHead(404)
  res.end()
})

// maxPayload covers the largest frame of any type — voice SDP, not movement.
// Movement-class frames are held to the much tighter MAX_MESSAGE_BYTES below.
const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_SOCKET_FRAME_BYTES })

function clientAddress(req) {
  if (TRUST_PROXY) {
    const forwarded = req.headers['x-forwarded-for']
    if (typeof forwarded === 'string' && forwarded.length > 0) {
      const first = forwarded.split(',')[0].trim()
      if (first.length > 0) return first
    }
  }
  return req.socket.remoteAddress ?? 'unknown'
}

http.on('upgrade', (req, socket, head) => {
  // Reject before the handshake where we can: a refused upgrade costs the
  // server almost nothing, an accepted socket costs it memory.
  if (ALLOWED_ORIGINS.length > 0) {
    const origin = req.headers.origin
    if (typeof origin !== 'string' || !ALLOWED_ORIGINS.includes(origin)) {
      socket.destroy()
      return
    }
  }

  const ip = clientAddress(req)
  const open = connectionsPerIp.get(ip) ?? 0
  if (open >= MAX_PER_IP) {
    socket.destroy()
    return
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req, ip)
  })
})

wss.on('connection', (ws, req, ip) => {
  connectionsPerIp.set(ip, (connectionsPerIp.get(ip) ?? 0) + 1)

  const url = new URL(req.url ?? '/', 'http://localhost')
  const requestedRoom = sanitizeRoomId(url.searchParams.get('room'))

  /** Set once the hello frame lands: {room, player}. Null means "connected but
   *  not yet a player", which is a real state we must tolerate. */
  let session = null
  let tokens = RATE_CAPACITY
  let lastRefill = Date.now()
  let strikes = 0
  /** Separate fixed-window budget for voice signalling: negotiation arrives in
   *  bursts of ICE candidates and must not eat the movement allowance. */
  let voiceCount = 0
  let voiceWindowStart = Date.now()

  const send = (text) => {
    // readyState 1 === OPEN. Checked because broadcasts fan out to sockets that
    // may have closed between this tick and the last one.
    if (ws.readyState === 1) {
      try {
        ws.send(text)
      } catch {
        // A send failure means the socket is going away; the close handler
        // cleans up. Swallowing it keeps one dead socket from aborting a
        // broadcast to 49 healthy ones.
      }
    }
  }

  // Liveness flag read by the heartbeat sweeper below. A browser answers ping
  // frames automatically, so a missing pong means the socket is really gone.
  ws.isAlive = true
  ws.on('pong', () => {
    ws.isAlive = true
  })

  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      // The protocol is text-only; a binary frame is either a bug or a probe.
      ws.close(1003, 'text only')
      return
    }

    const now = Date.now()
    const text = data.toString()

    // Parse before metering. Which budget a frame is charged to depends on its
    // type, and the type is only trustworthy once parsed — an earlier version
    // sniffed for the substring `"t":"v"`, which quietly misfiled any
    // pretty-printed voice frame into the 512-byte movement budget and closed
    // the socket on the next SDP offer. The parse itself is bounded by ws's
    // maxPayload (MAX_SOCKET_FRAME_BYTES), so this cannot be made to chew
    // through more than one 24 KB JSON.parse per frame, and malformed frames
    // still accrue strikes below.
    const message = decode(text)
    if (message === null) {
      strikes++
      if (strikes > RATE_STRIKES) ws.close(1008, 'bad frames')
      return
    }

    if (message.t === MSG.VOICE) {
      // Voice gets its own fixed window, applied in the branch below. Signalling
      // bursts hard during negotiation — a trickle of ICE candidates is easily a
      // hundred frames — so charging it to the movement bucket as well would
      // truncate a negotiation and then drop the socket mid-call.
      if (now - voiceWindowStart > VOICE_RATE_WINDOW_MS) {
        voiceWindowStart = now
        voiceCount = 0
      }
      voiceCount++
      if (voiceCount > VOICE_RATE_LIMIT) {
        // Dropped silently rather than closed: a renegotiation storm is far
        // more likely than an attack, and closing would take the player's whole
        // session with it.
        return
      }
    } else {
      // Movement-class frames: small, and metered by the token bucket.
      if (text.length > MAX_MESSAGE_BYTES) {
        ws.close(1009, 'message too large')
        return
      }
      tokens = Math.min(RATE_CAPACITY, tokens + ((now - lastRefill) / 1000) * RATE_REFILL_PER_SEC)
      lastRefill = now
      if (tokens < 1) {
        strikes++
        if (strikes > RATE_STRIKES) {
          send(encodeError('rate', 'too many messages'))
          ws.close(1008, 'rate limit')
        }
        return
      }
      tokens -= 1
    }

    if (message.t === MSG.HELLO) {
      // Re-hello on an established session is ignored rather than fatal:
      // a flaky client retrying its handshake should not lose its player.
      if (session !== null) return

      const room = registry.acquireRoom(requestedRoom)
      if (room === null) {
        // Distinguish the two reasons: a full *named* room means the player
        // followed a friend's link to a room of 50, and dropping ?room= will
        // get them into the party. Saying "every room is full" there would be
        // both wrong and a dead end.
        const namedRoomFull = requestedRoom !== null && registry.rooms.has(requestedRoom)
        send(
          encodeError(
            'full',
            namedRoomFull
              ? "your friends' room is full (50 max) — open the link without ?room= to join another"
              : 'every room is full — try again in a moment',
          ),
        )
        ws.close(1013, 'full')
        return
      }

      // Spawn where the client says it already is, so a reconnect does not
      // teleport anyone. Falls back to the Parade Ground origin.
      const spawnX = Number.isFinite(Number(message.x)) ? dequantPos(Number(message.x)) : 0
      const spawnZ = Number.isFinite(Number(message.z)) ? dequantPos(Number(message.z)) : 0

      const player = joinRoom(room, {
        name: sanitizeName(message.n),
        appearance: sanitizeAppearance(message.a),
        x: spawnX,
        z: spawnZ,
        yaw: quantYaw(0),
        send,
      })
      if (player === null) {
        send(encodeError('full', 'room filled up — reconnecting will find another'))
        ws.close(1013, 'full')
        return
      }

      session = { room, player }
      // joinRoom already told everyone else; the welcome lists them all,
      // including the new player, so the client can size its roster once.
      send(encodeWelcome(player.id, room.id, roomRecords(room)))
      return
    }

    if (message.t === MSG.MOVE) {
      if (session === null) return
      const move = readMove(message)
      if (move === null) {
        strikes++
        return
      }
      applyMove(session.player, move, now)
      return
    }

    if (message.t === MSG.VOICE) {
      // Rate limiting already happened above, before the type was dispatched.
      if (session === null) return

      const voice = readVoice(message)
      if (voice === null) {
        strikes++
        return
      }

      // SECURITY: the sender does not get to say who it is. Overwriting `from`
      // with the authenticated id is what stops one player impersonating
      // another inside someone else's negotiation.
      voice.payload.from = session.player.id

      if (voice.type === VOICE.REPORT) {
        // Reports are moderation signals, not traffic: logged here and never
        // relayed, so the reported player cannot tell they were reported.
        console.log(
          `[voice-report] room=${session.room.id} from=${session.player.id} ` +
            `about=${voice.to} reason=${String(voice.payload.reason ?? 'unspecified')} ` +
            `note=${JSON.stringify(voice.payload.note ?? null)} at=${new Date(now).toISOString()}`,
        )
        return
      }

      // Same room only, addressed recipient only. A frame for someone who has
      // left or is in another room is dropped without an error — by the time it
      // arrives the peer is simply gone.
      sendToPlayer(session.room, voice.to, encodeVoice(voice.payload))
      return
    }

    // Unknown type: ignore. Forward compatibility matters more than strictness
    // here, since the client may be a cached older or newer build.
  })

  const cleanup = () => {
    const remaining = (connectionsPerIp.get(ip) ?? 1) - 1
    if (remaining <= 0) connectionsPerIp.delete(ip)
    else connectionsPerIp.set(ip, remaining)

    if (session !== null) {
      leaveRoom(session.room, session.player.id)
      registry.retireIfEmpty(session.room)
      session = null
    }
  }

  ws.on('close', cleanup)
  ws.on('error', () => {
    // Errors always precede a close, but a socket that errors before the
    // handshake completes may never emit one.
    cleanup()
    try {
      ws.terminate()
    } catch {
      /* already gone */
    }
  })
})

// ---------------------------------------------------------------------------
// Timers
// ---------------------------------------------------------------------------

/** One shared 10 Hz tick for every room: 50 players in 40 rooms is still only
 *  a couple of thousand distance checks, and one timer is easier to reason
 *  about than one per room. */
const tick = setInterval(() => {
  const now = Date.now()
  for (const room of registry.rooms.values()) tickRoom(room, now)
}, 1000 / TICK_HZ)

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate()
      continue
    }
    ws.isAlive = false
    try {
      ws.ping()
    } catch {
      ws.terminate()
    }
  }
}, HEARTBEAT_MS)

function shutdown() {
  clearInterval(tick)
  clearInterval(heartbeat)
  for (const ws of wss.clients) ws.close(1012, 'server restarting')
  http.close(() => process.exit(0))
  // Do not wait forever for sockets to drain during a deploy.
  setTimeout(() => process.exit(0), 3000).unref()
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)

http.listen(PORT, HOST, () => {
  console.log(`[rooms] listening on ${HOST}:${PORT} (protocol v${PROTOCOL_VERSION})`)
})
