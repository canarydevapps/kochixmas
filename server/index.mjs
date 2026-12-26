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
 *   MAX_PER_IP    concurrent sockets per address (default 400 — see below;
 *                 most of the crowd shares a carrier NAT address)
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
  encodePong,
  encodeVoice,
  encodeWelcome,
  quantYaw,
  readMove,
  readVoice,
  sanitizeAppearance,
  sanitizePerson,
  sanitizeName,
  sanitizeResumeKey,
  sanitizeRoomId,
} from './protocol.mjs'
import {
  applyMove,
  createRoomRegistry,
  detachPlayer,
  joinRoom,
  purgeExpiredHolds,
  refreshStaleVersions,
  resumeInto,
  roomRecords,
  sendToPlayer,
  tickRoom,
} from './rooms.mjs'
import { handleGreet } from './greetings.mjs'
import { FRIEND_POSITION_HZ, createFriends, encodeFriendError, sanitizeInviteCode } from './friends.mjs'
import { createDanceoffs } from './danceoff.mjs'
import { activities } from './activities.mjs'
import { handleLanternMessage, lanternBacklog } from './lanterns.mjs'
import { handleFood } from './food.mjs'
import { createGroupPhotoLimiter, handleGroupPhoto } from './photospots.mjs'
import { beachPropBacklog, handleBeachPropMessage } from './beachprops.mjs'
import { flashBacklog, flashPlayerGone, handleFlashMessage } from './flashtower.mjs'
import { handleParkMessage, parkBacklog, parkPlayerGone } from './parkplay.mjs'
import { carnivalBacklog, carnivalPlayerGone, handleCarnivalMessage } from './carnival.mjs'
import { columbusBacklog, columbusPlayerGone, handleColumbusMessage } from './columbus.mjs'

/** One countdown per photo spot per room, and per player, every 10 s. */
const groupPhotoLimiter = createGroupPhotoLimiter()

const PORT = Number(process.env.PORT ?? 8787)
const HOST = process.env.HOST ?? '0.0.0.0'
const TRUST_PROXY = process.env.TRUST_PROXY === '1'

/**
 * Per-IP connection cap.
 *
 * This has to be large, not merely "generous". Most of the crowd will be on
 * Jio or Airtel mobile data, which is carrier-grade NAT: hundreds of phones in
 * Fort Kochi can present the same public address, and a cap of a couple of
 * dozen would silently lock out an entire carrier at five to midnight. The cap
 * exists to stop one scripted host from eating the box, so it is set well below
 * total capacity (ROOM_CAPACITY x MAX_ROOMS = 2000) and well above anything a
 * shared NAT will legitimately produce.
 *
 * Raise it further, not lower, if a carrier is being turned away.
 */
const MAX_PER_IP = Number(process.env.MAX_PER_IP ?? 400)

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
/** Invite links and friend marks; see friends.mjs. A code dies with its room. */
const friends = createFriends({ isLive: (room) => registry.rooms.get(room.id) === room })
/** Dance-offs at the Veli DJ; see danceoff.mjs. */
const danceoffs = createDanceoffs()
/** @type {Map<string, number>} */
const connectionsPerIp = new Map()

/**
 * Counters for /metrics. Plain integers updated on the hot path — no
 * histograms, no labels, nothing that allocates per message. They exist so the
 * night can be watched from a phone with `curl`, and so the load harness can
 * read bandwidth from the server's own point of view instead of inferring it.
 *
 * Byte counts are payload bytes, not wire bytes: WebSocket framing adds 2-4
 * bytes and TCP/IP another 40-ish per packet, so treat these as a floor.
 */
const stats = {
  startedAt: Date.now(),
  socketsOpened: 0,
  socketsClosed: 0,
  framesIn: 0,
  framesOut: 0,
  bytesIn: 0,
  bytesOut: 0,
  resumesTakeover: 0,
  resumesAfterClose: 0,
  resumesRejected: 0,
  holdsExpired: 0,
  pings: 0,
  rejectedUpgrades: 0,
  rateClosures: 0,
}

/** CPU reference point, so /metrics can report an average rather than a total
 *  that means nothing without knowing the uptime. */
const cpuStart = process.cpuUsage()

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

  /*
   * Clock sync over plain HTTP.
   *
   * The WebSocket probe ('p'/'q') only starts once a player ENTERS the world,
   * but the countdown is on screen from the moment the page loads — so without
   * this a visitor who arrives at 23:59:50 with a three-second-fast phone would
   * watch the last ten seconds, and possibly the burn itself, on the wrong
   * clock. One fetch closes that window before anyone has tapped anything.
   *
   * It also happens to be the fallback that matters most on a festival network:
   * where a captive portal or a corporate proxy blocks WebSocket upgrades
   * entirely, the world runs single-player — but it still runs on the right
   * clock, and Pappanji still burns at the same moment as everyone else's.
   *
   * Same arithmetic as the socket probe: echo the client's stamp, add ours.
   */
  if (req.url !== undefined && req.url.startsWith('/time')) {
    const query = new URL(req.url, 'http://localhost').searchParams.get('c')
    const echo = Number(query)
    res.writeHead(200, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      // Read cross-origin: the world is static files on another host entirely.
      'access-control-allow-origin': '*',
    })
    res.end(JSON.stringify({ c: Number.isFinite(echo) ? echo : 0, n: Date.now() }))
    return
  }

  // Operational view for the night, and the ground truth the load harness
  // reads. Deliberately unauthenticated and read-only: it exposes counts, not
  // names, positions or anything else about a player.
  if (req.url === '/metrics') {
    const cpu = process.cpuUsage(cpuStart)
    const memory = process.memoryUsage()
    const elapsedMs = Date.now() - stats.startedAt
    const cpuMs = (cpu.user + cpu.system) / 1000
    const live = registry.playerCount
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(
      JSON.stringify({
        protocol: PROTOCOL_VERSION,
        uptimeMs: elapsedMs,
        rooms: registry.roomCount,
        players: live,
        holding: registry.holdingCount,
        sockets: wss.clients.size,
        cpu: {
          userMs: Math.round(cpu.user / 1000),
          systemMs: Math.round(cpu.system / 1000),
          /** Share of one core, averaged over the whole run. */
          cores: Number((cpuMs / Math.max(1, elapsedMs)).toFixed(4)),
        },
        memory: {
          rssMb: Number((memory.rss / 1048576).toFixed(1)),
          heapUsedMb: Number((memory.heapUsed / 1048576).toFixed(1)),
          heapTotalMb: Number((memory.heapTotal / 1048576).toFixed(1)),
          /** Per connected player, which is the number that decides whether a
           *  free 1 GB box survives midnight. */
          rssKbPerPlayer: live === 0 ? 0 : Number((memory.rss / 1024 / live).toFixed(1)),
        },
        traffic: {
          framesIn: stats.framesIn,
          framesOut: stats.framesOut,
          bytesIn: stats.bytesIn,
          bytesOut: stats.bytesOut,
          outBytesPerSec: Math.round(stats.bytesOut / Math.max(1, elapsedMs / 1000)),
          inBytesPerSec: Math.round(stats.bytesIn / Math.max(1, elapsedMs / 1000)),
        },
        tick: {
          count: tickStats.count,
          /** Milliseconds spent building and sending one broadcast round. */
          avgWorkMs: Number((tickStats.totalWorkMs / Math.max(1, tickStats.count)).toFixed(3)),
          maxWorkMs: tickStats.maxWorkMs,
          /** How far past its due time a tick ran. This is the one to watch. */
          avgLatenessMs: Number(
            (tickStats.totalLatenessMs / Math.max(1, tickStats.count)).toFixed(3),
          ),
          maxLatenessMs: tickStats.maxLatenessMs,
          overruns: tickStats.overruns,
          /** Achieved broadcast rate. Should sit at TICK_HZ; below it, every
           *  client's interpolation buffer is running dry. */
          achievedHz: Number(
            (tickStats.count / Math.max(1, (Date.now() - stats.startedAt) / 1000)).toFixed(2),
          ),
        },
        sessions: {
          opened: stats.socketsOpened,
          closed: stats.socketsClosed,
          resumesTakeover: stats.resumesTakeover,
          resumesAfterClose: stats.resumesAfterClose,
          resumesRejected: stats.resumesRejected,
          holdsExpired: stats.holdsExpired,
          rejectedUpgrades: stats.rejectedUpgrades,
          rateClosures: stats.rateClosures,
          pings: stats.pings,
        },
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
      stats.rejectedUpgrades++
      socket.destroy()
      return
    }
  }

  const ip = clientAddress(req)
  const open = connectionsPerIp.get(ip) ?? 0
  if (open >= MAX_PER_IP) {
    stats.rejectedUpgrades++
    socket.destroy()
    return
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req, ip)
  })
})

wss.on('connection', (ws, req, ip) => {
  connectionsPerIp.set(ip, (connectionsPerIp.get(ip) ?? 0) + 1)
  stats.socketsOpened++

  const url = new URL(req.url ?? '/', 'http://localhost')
  const requestedRoom = sanitizeRoomId(url.searchParams.get('room'))
  // `?join=` from a friend's invite link: an opaque code, checked for shape here.
  const inviteCode = sanitizeInviteCode(url.searchParams.get('join'))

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
        stats.framesOut++
        stats.bytesOut += text.length
      } catch {
        // A send failure means the socket is going away; the close handler
        // cleans up. Swallowing it keeps one dead socket from aborting a
        // broadcast to 49 healthy ones.
      }
    }
  }

  /**
   * Lets the room layer hang up on this socket when another one resumes the
   * same player. Handed over as a closure rather than the socket itself so
   * rooms.mjs stays free of any `ws` knowledge.
   */
  const closeSocket = (code, reason) => {
    try {
      ws.close(code, reason)
    } catch {
      try {
        ws.terminate()
      } catch {
        /* already gone */
      }
      return
    }
    /*
     * A close frame is a HANDSHAKE, and the socket we are superseding usually
     * belongs to a phone that has already fallen off the network — so the reply
     * never comes and the socket sits in CLOSING until a heartbeat kills it,
     * holding its file descriptor and its buffers the whole time. Measured: the
     * takeover test saw three sockets where two were expected.
     *
     * So ask politely, then hang up. The grace is for the case where the old
     * socket IS alive (a second tab), which deserves to be told why it was
     * dropped; the timer is for the far more common case where it is not.
     */
    setTimeout(() => {
      if (ws.readyState !== 3) {
        try {
          ws.terminate()
        } catch {
          /* already gone */
        }
      }
    }, 1000).unref()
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
    stats.framesIn++
    stats.bytesIn += text.length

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
          stats.rateClosures++
          send(encodeError('rate', 'too many messages'))
          ws.close(1008, 'rate limit')
        }
        return
      }
      tokens -= 1
    }

    if (message.t === MSG.PING) {
      // Answered before anything else and without needing a session, so a
      // client's clock is already right by the time it enters the world — the
      // countdown on the entry screen is the first thing anyone reads.
      //
      // `now` is the receive stamp rather than a fresh read at send time: it is
      // the closest thing we have to the midpoint of the round trip, and
      // re-reading here would fold this handler's own work into the client's
      // estimate of the network.
      stats.pings++
      send(encodePong(message.c, now))
      return
    }

    if (message.t === MSG.HELLO) {
      // Re-hello on an established session is ignored rather than fatal:
      // a flaky client retrying its handshake should not lose its player.
      if (session !== null) return

      const resumeKey = sanitizeResumeKey(message.k)
      if (resumeKey !== null) {
        const claim = registry.claimResume(resumeKey)
        if (claim !== null) {
          const takeover = !claim.player.offline
          const spawnX = Number.isFinite(Number(message.x))
            ? dequantPos(Number(message.x))
            : claim.player.x
          const spawnZ = Number.isFinite(Number(message.z))
            ? dequantPos(Number(message.z))
            : claim.player.z
          const player = resumeInto(
            claim.room,
            claim.player,
            {
              name: sanitizeName(message.n),
              appearance: sanitizeAppearance(message.a),
              person: sanitizePerson(message.f),
              x: spawnX,
              z: spawnZ,
              send,
              closeSocket,
            },
            now,
          )
          session = { room: claim.room, player }
          if (takeover) stats.resumesTakeover++
          else stats.resumesAfterClose++
          send(
            encodeWelcome(
              player.id,
              claim.room.id,
              roomRecords(claim.room),
              registry.rotateResumeKey(claim.room, player),
              true,
            ),
          )
          // The client dropped its friend list with its roster; hand it back.
          friends.resend(claim.room, player)
          activities.sendState(claim.room, send)
          // Sky lanterns still in the air (server/lanterns.mjs).
          for (const frame of lanternBacklog(claim.room, now)) send(frame)
          // Flash Tower seats: who rides which (server/flashtower.mjs).
          for (const frame of flashBacklog(claim.room)) send(frame)
          // Park play slots: who is on which swing (server/parkplay.mjs).
          for (const frame of parkBacklog(claim.room, now)) send(frame)
          // Carnival seats: who rides the carousel, the train, the bumper cars (server/carnival.mjs).
          for (const frame of carnivalBacklog(claim.room, now)) send(frame)
          // Columbus ride seats: who sits where on this ride (server/columbus.mjs).
          for (const frame of columbusBacklog(claim.room, now)) send(frame)
          return
        }
        // An unknown or expired key is not an error worth telling anyone about:
        // the phone was simply away too long. Fall through to a fresh join,
        // which — because the client replays the old room id in `?room=` — will
        // usually still put them back among their friends.
        stats.resumesRejected++
      }

      // A friend's invite link wins over `?room=`. A code that cannot be used
      // is answered with 'fe' and the player simply joins as usual; a full
      // friend's room is refused plainly, and the client then joins another.
      let invited = null
      if (inviteCode !== null) {
        const lookup = friends.resolve(inviteCode, ip, now)
        if (lookup.party === undefined) send(encodeFriendError(lookup.error))
        else if (!friends.hasSpace(lookup.party)) {
          send(encodeError('full', "your friend's room is full (50 max)"))
          ws.close(1013, 'full')
          return
        } else invited = lookup.party
      }

      const room = invited !== null ? invited.room : registry.acquireRoom(requestedRoom)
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
        person: sanitizePerson(message.f),
        x: spawnX,
        z: spawnZ,
        yaw: quantYaw(0),
        send,
        closeSocket,
      })
      if (player === null) {
        send(encodeError('full', 'room filled up — reconnecting will find another'))
        ws.close(1013, 'full')
        return
      }

      session = { room, player }
      // joinRoom already told everyone else; the welcome lists them all,
      // including the new player, so the client can size its roster once.
      send(
        encodeWelcome(
          player.id,
          room.id,
          roomRecords(room),
          registry.rotateResumeKey(room, player),
          false,
        ),
      )
      if (invited !== null) friends.joinParty(invited, player)
      // The room's resolution stars and wish-box slips (server/activities.mjs).
      activities.sendState(room, send)
      // Sky lanterns still in the air, so a late arrival sees them mid-climb.
      for (const frame of lanternBacklog(room, now)) send(frame)
      // Beach toys: each one's last event, so the ball kicked a minute ago is
      // where it stopped. See server/beachprops.mjs.
      for (const frame of beachPropBacklog(room, now)) send(frame)
      // Flash Tower seats: who rides which, and where. See server/flashtower.mjs.
      for (const frame of flashBacklog(room)) send(frame)
      // Park play slots: who is on which swing, seesaw or slide. See server/parkplay.mjs.
      for (const frame of parkBacklog(room, now)) send(frame)
      // Carnival seats (carousel, train, bumper cars). See server/carnival.mjs.
      for (const frame of carnivalBacklog(room, now)) send(frame)
      // Columbus ride seats (the pirate-ship swing). See server/columbus.mjs.
      for (const frame of columbusBacklog(room, now)) send(frame)
      return
    }

    // Resolution stars and the wish box: 'ah' / 'as'. See server/activities.mjs.
    if (activities.handle(session, message, now)) return

    // Food in hand: {t:'fd', h}. See server/food.mjs.
    if (message.t === MSG.FOOD) {
      if (session === null) return
      if (!handleFood(session.room, session.player, message, now)) strikes++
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

    // Preset greeting cards: validation, reach and rate limits in greetings.mjs.
    if (message.t === MSG.GREET) {
      if (session === null) return
      if (!handleGreet(session.room, session.player, message, now)) strikes++
      return
    }

    // Friends: invite code requests and "meet at the rain tree". See friends.mjs.
    if (friends.handles(message.t)) {
      if (session === null) return
      if (!friends.handle(session.room, session.player, message, now)) strikes++
      return
    }

    // Dance-offs: checks, rate limits and the result are all in danceoff.mjs.
    if (message.t === MSG.DANCE) {
      if (session === null) return
      if (!danceoffs.handle(session.room, session.player, message, now)) strikes++
      return
    }

    // Sky lanterns: checks, cooldown, room cap and relay in lanterns.mjs.
    if (message.t === MSG.LANTERN) {
      if (session === null) return
      if (!handleLanternMessage(session.room, session.player, message, now)) strikes++
      return
    }

    // Flash Tower seats: claims, state relay and limits in flashtower.mjs.
    if (message.t === MSG.FLASH_TOWER) {
      if (session === null) return
      if (!handleFlashMessage(session.room, session.player, message, now)) strikes++
      return
    }

    // Park play (swings, seesaws, slides ...): claims and limits in parkplay.mjs.
    if (message.t === MSG.PARK_PLAY) {
      if (session === null) return
      if (!handleParkMessage(session.room, session.player, message, now)) strikes++
      return
    }

    // Carnival rides (carousel, train, bumper cars): claims and limits in carnival.mjs.
    if (message.t === MSG.CARNIVAL) {
      if (session === null) return
      if (!handleCarnivalMessage(session.room, session.player, message, now)) strikes++
      return
    }

    // The Columbus ride's seats: claims, the boarding window and limits in columbus.mjs.
    if (message.t === MSG.COLUMBUS) {
      if (session === null) return
      if (!handleColumbusMessage(session.room, session.player, message, now)) strikes++
      return
    }

    // Beach toys (balls, ducks, balloons, kites): checks and relay in beachprops.mjs.
    if (message.t === MSG.BEACH_PROPS) {
      if (session === null) return
      if (!handleBeachPropMessage(session.room, session.player, message, now)) strikes++
      return
    }

    // Group photo countdowns: checks, cooldowns and relay in photospots.mjs.
    // A refusal is two friends pressing at once, not abuse, so no strike.
    if (message.t === MSG.GROUP_PHOTO) {
      if (session === null) return
      handleGroupPhoto(session.room, session.player, message, now, groupPhotoLimiter)
      return
    }

    // Unknown type: ignore. Forward compatibility matters more than strictness
    // here, since the client may be a cached older or newer build.
  })

  let cleanedUp = false
  const cleanup = () => {
    // Both 'error' and 'close' land here, and an error is always followed by a
    // close, so without this guard the per-IP counter was decremented twice for
    // every socket that failed — which over an evening lets an address hold far
    // more connections than MAX_PER_IP allows.
    if (cleanedUp) return
    cleanedUp = true
    stats.socketsClosed++
    const remaining = (connectionsPerIp.get(ip) ?? 1) - 1
    if (remaining <= 0) connectionsPerIp.delete(ip)
    else connectionsPerIp.set(ip, remaining)

    if (session !== null) {
      const { room, player } = session
      session = null
      // THE HANDOVER GUARD. When a reconnecting socket resumed this player, the
      // record's `send` was rebound to that socket and this one was closed —
      // and this handler is the close we asked for. Detaching here would take
      // the live session down with the dead one, so a record that no longer
      // answers to our `send` is simply none of our business any more.
      if (player.send !== send) return
      // The record is held, not deleted: name, avatar, position, id and the
      // room slot all stay put for RESUME_GRACE_MS. Everyone else sees a leave,
      // so nothing is left standing on the promenade.
      // Their Flash Tower seat is free at once, not after the resume grace.
      flashPlayerGone(room, player)
      // And their park swing, seesaw end or slide.
      parkPlayerGone(room, player)
      // And their carnival seat or bumper car.
      carnivalPlayerGone(room, player)
      // And their Columbus seat.
      columbusPlayerGone(room, player)
      detachPlayer(room, player, Date.now())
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
/**
 * Tick health — the first thing that breaks under load, and therefore the first
 * thing to measure.
 *
 * The broadcast loop builds a separate interest-filtered snapshot for every
 * player, which is O(players^2) WITHIN a room. If that work ever takes longer
 * than the 100 ms between ticks, the timer cannot keep up: the broadcast rate
 * silently falls below 10 Hz, every client's interpolation buffer starts
 * running dry, and the whole crowd begins to stutter. Nothing else reports
 * that — CPU can look fine while the loop is late — so it is measured directly.
 *
 * `lateness` is how far past its due time a tick actually ran. Sustained
 * lateness above a few tens of milliseconds is the signal to cut TICK_HZ or
 * tighten INTEREST_RADIUS.
 */
const tickStats = {
  count: 0,
  lastAt: Date.now(),
  totalWorkMs: 0,
  maxWorkMs: 0,
  totalLatenessMs: 0,
  maxLatenessMs: 0,
  /** Ticks that ran more than a whole period late — a dropped broadcast. */
  overruns: 0,
}

const TICK_PERIOD_MS = 1000 / TICK_HZ

const tick = setInterval(() => {
  const startedAt = Date.now()
  const lateness = Math.max(0, startedAt - tickStats.lastAt - TICK_PERIOD_MS)
  tickStats.lastAt = startedAt
  tickStats.count++
  tickStats.totalLatenessMs += lateness
  if (lateness > tickStats.maxLatenessMs) tickStats.maxLatenessMs = lateness
  if (lateness > TICK_PERIOD_MS) tickStats.overruns++

  const now = startedAt
  for (const room of registry.rooms.values()) {
    // Expired holds go before the broadcast, so a record whose phone never came
    // back cannot keep a room alive or keep its slot for even one more tick.
    const expired = purgeExpiredHolds(room, now)
    for (const player of expired) {
      registry.dropResumeKey(player)
      stats.holdsExpired++
      // Ids are reused within a room: the friendship must not outlive the record.
      friends.forget(room, player.id)
    }
    // Nudge anyone who has not changed in a while, so a crowd standing
    // perfectly still is still heard from before clients prune them.
    refreshStaleVersions(room, now)
    tickRoom(room, now, tickStats.count)
    // Friends' positions, past the interest radius, for the edge arrows.
    if (tickStats.count % (TICK_HZ / FRIEND_POSITION_HZ) === 0) friends.tick(room, now)
    if (room.players.size === 0) registry.retireIfEmpty(room)
  }
  // Expired invite codes, closed rooms, idle limiter entries: every 10 s.
  if (tickStats.count % (TICK_HZ * 10) === 0) friends.sweep(now)
  // Dance-offs: expire challenges, settle overdue or abandoned ones. 1 Hz.
  if (tickStats.count % TICK_HZ === 0) danceoffs.sweep(now)

  const workMs = Date.now() - startedAt
  tickStats.totalWorkMs += workMs
  if (workMs > tickStats.maxWorkMs) tickStats.maxWorkMs = workMs
}, TICK_PERIOD_MS)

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
  activities.flush() // resolution stars survive the restart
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
