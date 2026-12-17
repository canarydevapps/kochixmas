/**
 * Wire protocol for the Fort Kochi New Year world.
 *
 * KEEP IN LOCKSTEP WITH src/net/protocol.ts — same constants, same keys, same
 * quantisation. The two files are deliberate duplicates instead of a shared
 * package because the server is a plain Node process with no build step (it has
 * to run on a free always-on box) while the client goes through Vite.
 *
 * Design notes (WHY):
 * - JSON, not a binary format. Payloads are already tiny once positions are
 *   quantised, and JSON stays debuggable from a browser console on New Year's
 *   Eve when nobody wants to decode a hexdump.
 * - Single-character keys and type tags. At 10 Hz x 50 players the key names
 *   would otherwise outweigh the data.
 * - Positions travel as decimetres (0.1 m) and yaw as whole degrees. The world
 *   is ~1700 m across, so a decimetre is well under what anyone can see at
 *   walking speed, and both fit in small integers.
 *
 * ---------------------------------------------------------------------------
 * MESSAGE TYPES
 * ---------------------------------------------------------------------------
 * Client -> server
 *   h  hello  {t:'h', n:name, a:[cloth, skin, heightCm], v:protocolVersion}
 *             First message after the socket opens. Until it arrives the
 *             connection holds no player record.
 *   m  move   {t:'m', x:dm, z:dm, y:deg, s:stateCode}
 *             Sent on a 10 Hz timer (never per frame), even when standing
 *             still — a steady beat is what lets the server drop zombies and
 *             what lets the client interpolate without a clock sync.
 *
 * Server -> client
 *   w  welcome {t:'w', i:yourId, r:roomId, c:capacity, p:[record, ...]}
 *             Everyone already in the room, including those far away: identity
 *             is room-wide, only *movement* is interest-filtered.
 *   j  join    {t:'j', p:record}
 *   l  leave   {t:'l', i:id}
 *   s  snap    {t:'s', n:serverTimeMs, p:[[id, x, z, y, s], ...]}
 *             10 Hz batch of everyone within INTEREST_RADIUS of the receiver.
 *   k  keep    {t:'k', n:serverTimeMs, c:roomPlayerCount}
 *             Liveness beat for a client that is alone or far from everyone,
 *             so "no traffic" can be told apart from "socket is wedged".
 *   e  error   {t:'e', c:code, m:humanText}
 *             Codes: 'full' (every room full), 'rate' (too chatty),
 *             'proto' (bad message), 'ip' (too many sockets from one address).
 *
 * Both ways
 *   v  voice  {t:'v', p:signal}
 *             Point-to-point signalling for the proximity-voice layer, carried
 *             as an OPAQUE payload: this protocol deliberately knows nothing
 *             about SDP or ICE, so voice can change its own wire format without
 *             a protocol version bump here. The server routes on `p.to`, never
 *             broadcasts, and OVERWRITES `p.from` with the authenticated sender
 *             id — trusting the client's `from` would let anyone hijack someone
 *             else's negotiation. Inner types (discriminated on `p.type`):
 *               voice/desc   {to, from, description:{type, sdp}}  forwarded
 *               voice/ice    {to, from, candidate|null}           forwarded
 *               voice/bye    {to, from}                           forwarded
 *               voice/report {to, from, reason, note?}            logged, NEVER
 *                            forwarded — the reported player must not learn
 *                            they were reported.
 *
 * record = {i:id, n:name, a:[cloth, skin, heightCm], x:dm, z:dm, y:deg, s:state}
 */

/** Bumped whenever the shape of a message changes incompatibly. */
export const PROTOCOL_VERSION = 1

export const MSG = {
  HELLO: 'h',
  MOVE: 'm',
  WELCOME: 'w',
  JOIN: 'j',
  LEAVE: 'l',
  SNAPSHOT: 's',
  KEEPALIVE: 'k',
  ERROR: 'e',
  VOICE: 'v',
}

/** Animation/pose hint. A plain object, not an enum, so the client mirror can
 *  be a const object too (the client tsconfig forbids erasable enums). */
export const STATE = {
  IDLE: 0,
  WALK: 1,
  RUN: 2,
  CHEER: 3,
}

export const MAX_STATE = 3

/** 1 unit = 1 metre; positions travel as decimetres. */
export const POS_SCALE = 10

/**
 * Generous world bounds used only to reject nonsense (NaN, Infinity, someone
 * poking the socket with a script). The play area is roughly
 * x -400..1300, z -400..1700; this leaves slack for whatever the layout grows.
 */
export const WORLD_BOUNDS = { minX: -800, maxX: 1800, minZ: -800, maxZ: 2200 }

export const MAX_NAME_LENGTH = 16

/** Cap for movement-class frames. A move is ~43 bytes; anything near this is
 *  either a bug or someone probing. */
export const MAX_MESSAGE_BYTES = 512

/**
 * Cap on the raw socket frame (ws `maxPayload`). This has to clear the largest
 * voice frame, not the largest move frame — an SDP offer is kilobytes, and a
 * 512-byte payload limit would silently kill voice before any of the checks
 * below ever ran.
 */
export const MAX_SOCKET_FRAME_BYTES = 24_000

/** Per inner voice type, measured on the serialised payload. */
export const MAX_VOICE_DESC_BYTES = 16_384
export const MAX_VOICE_ICE_BYTES = 1024

/** Voice signalling bursts during negotiation (a trickle of ICE candidates),
 *  so it gets its own allowance rather than competing with movement. */
export const VOICE_RATE_LIMIT = 120
export const VOICE_RATE_WINDOW_MS = 10_000
export const MIN_HEIGHT_CM = 140
export const MAX_HEIGHT_CM = 200

/** Rooms stay social rather than sparse: fill one before opening the next. */
export const ROOM_CAPACITY = 50

/** Metres. Movement outside this radius is not relayed — a packed room would
 *  otherwise push 50x50 position updates per tick to phones that cannot see
 *  any of it anyway. */
export const INTEREST_RADIUS = 80

/** Server broadcast rate and the client's send rate, in Hz. */
export const TICK_HZ = 10

// ---------------------------------------------------------------------------
// Quantisation
// ---------------------------------------------------------------------------

/** metres -> decimetres (integer) */
export function quantPos(metres) {
  return Math.round(metres * POS_SCALE)
}

/** decimetres -> metres */
export function dequantPos(units) {
  return units / POS_SCALE
}

/** radians -> whole degrees in 0..359 */
export function quantYaw(radians) {
  const deg = Math.round((radians * 180) / Math.PI)
  return ((deg % 360) + 360) % 360
}

/** whole degrees -> radians */
export function dequantYaw(degrees) {
  return (degrees * Math.PI) / 180
}

// ---------------------------------------------------------------------------
// Sanitisation — everything below is applied to data off the wire
// ---------------------------------------------------------------------------

/** Strips control characters and angle brackets, collapses runs of spaces and
 *  caps the length, because names are rendered into name tags and shown to
 *  strangers. Returns a fallback when nothing usable is left. */
export function sanitizeName(value, fallback = 'guest') {
  if (typeof value !== 'string') return fallback
  const cleaned = value
    // Stripping control characters is the entire point here: names are
    // rendered into name tags and shown to strangers.
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH)
  return cleaned.length > 0 ? cleaned : fallback
}

function clampInt(value, min, max, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

/** [clothIndex, skinIndex, heightCm] — indices are palette slots chosen by the
 *  client; the server only keeps them in a sane range and passes them on. */
export function sanitizeAppearance(value) {
  const source = Array.isArray(value) ? value : []
  return [
    clampInt(source[0], 0, 31, 0),
    clampInt(source[1], 0, 15, 0),
    clampInt(source[2], MIN_HEIGHT_CM, MAX_HEIGHT_CM, 170),
  ]
}

/** Room ids end up in a shareable link, so keep them to safe URL characters. */
export function sanitizeRoomId(value) {
  if (typeof value !== 'string') return null
  const cleaned = value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24)
  return cleaned.length > 0 ? cleaned : null
}

// ---------------------------------------------------------------------------
// Encode / decode
// ---------------------------------------------------------------------------

export function encode(message) {
  return JSON.stringify(message)
}

/** Never throws: a malformed frame returns null and the caller decides. */
export function decode(text) {
  if (typeof text !== 'string' || text.length === 0) return null
  try {
    const parsed = JSON.parse(text)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    if (typeof parsed.t !== 'string') return null
    return parsed
  } catch {
    return null
  }
}

/** Player record as it appears in welcome/join. */
export function playerRecord(player) {
  return {
    i: player.id,
    n: player.name,
    a: player.appearance,
    x: quantPos(player.x),
    z: quantPos(player.z),
    y: player.yaw,
    s: player.state,
  }
}

export function encodeWelcome(selfId, roomId, records) {
  return encode({ t: MSG.WELCOME, i: selfId, r: roomId, c: ROOM_CAPACITY, p: records })
}

export function encodeJoin(record) {
  return encode({ t: MSG.JOIN, p: record })
}

export function encodeLeave(id) {
  return encode({ t: MSG.LEAVE, i: id })
}

/** rows: [id, xDecimetres, zDecimetres, yawDegrees, state][] */
export function encodeSnapshot(serverTimeMs, rows) {
  return encode({ t: MSG.SNAPSHOT, n: serverTimeMs, p: rows })
}

export function encodeKeepalive(serverTimeMs, playerCount) {
  return encode({ t: MSG.KEEPALIVE, n: serverTimeMs, c: playerCount })
}

export function encodeError(code, text) {
  return encode({ t: MSG.ERROR, c: code, m: text })
}

/** Wraps an opaque voice signal. The payload is passed through untouched apart
 *  from the `from` rewrite the server does before calling this. */
export function encodeVoice(signal) {
  return encode({ t: MSG.VOICE, p: signal })
}

export const VOICE = {
  DESC: 'voice/desc',
  ICE: 'voice/ice',
  BYE: 'voice/bye',
  REPORT: 'voice/report',
}

/**
 * Validates the envelope of a client voice frame — recipient, inner type and
 * size — without interpreting the signal itself.
 *
 * Returns {to, type, payload} or null. Size is measured on the serialised inner
 * payload, since that is what actually crosses the wire to the recipient.
 */
export function readVoice(message) {
  const payload = message.p
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null
  if (typeof payload.to !== 'string' || payload.to.length === 0) return null
  if (typeof payload.type !== 'string') return null

  const size = JSON.stringify(payload).length
  if (payload.type === VOICE.DESC && size > MAX_VOICE_DESC_BYTES) return null
  if (payload.type === VOICE.ICE && size > MAX_VOICE_ICE_BYTES) return null
  // bye/report are tiny; hold them to the ICE budget.
  if (payload.type !== VOICE.DESC && size > MAX_VOICE_ICE_BYTES) return null

  return { to: payload.to, type: payload.type, payload }
}

/**
 * Validates a client 'm' frame. Returns null when it is unusable, so the
 * caller can count the violation instead of trusting the numbers.
 */
export function readMove(message) {
  const x = dequantPos(Number(message.x))
  const z = dequantPos(Number(message.z))
  const yaw = Number(message.y)
  const state = Number(message.s)
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(yaw)) return null
  if (x < WORLD_BOUNDS.minX || x > WORLD_BOUNDS.maxX) return null
  if (z < WORLD_BOUNDS.minZ || z > WORLD_BOUNDS.maxZ) return null
  return {
    x,
    z,
    yaw: ((Math.round(yaw) % 360) + 360) % 360,
    state: Number.isFinite(state) ? Math.min(MAX_STATE, Math.max(0, Math.round(state))) : STATE.IDLE,
  }
}
