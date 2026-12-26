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
 *   h  hello  {t:'h', n:name, a:[cloth, skin, heightCm], v:protocolVersion,
 *              x:dm, z:dm, k:resumeKey?, f:personId?}
 *             First message after the socket opens. Until it arrives the
 *             connection holds no player record. `k` is the resume key handed
 *             out by the previous welcome; see RESUME below. `f` is the real
 *             person the player chose to be; see PERSON_IDS.
 *   m  move   {t:'m', x:dm, z:dm, y:deg, s:stateCode}
 *             Sent on a 10 Hz timer (never per frame), even when standing
 *             still — a steady beat is what lets the server drop zombies and
 *             what lets the client interpolate without a clock sync.
 *   p  ping   {t:'p', c:clientTimeMs}
 *             Clock sync probe. Answered immediately with 'q'; see TIME below.
 *             Accepted before hello, so the clock is already good by the time
 *             the player enters the world.
 *
 * Server -> client
 *   w  welcome {t:'w', i:yourId, r:roomId, c:capacity, p:[record, ...],
 *               k:resumeKey, d:resumedFlag}
 *             Everyone already in the room, including those far away: identity
 *             is room-wide, only *movement* is interest-filtered.
 *   q  pong    {t:'q', c:echoedClientTimeMs, n:serverTimeMs}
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
 * record = {i:id, n:name, a:[cloth, skin, heightCm], x:dm, z:dm, y:deg, s:state,
 *           f:personId?}
 *          `f` is present only for a player who sent a known one. A client
 *          draws a record without it as the figure picked from `i`.
 *
 * ---------------------------------------------------------------------------
 * TIME (why 'p'/'q' exist)
 * ---------------------------------------------------------------------------
 * Pappanji burns at midnight. If each phone decides when midnight is from its
 * own `Date.now()`, everyone sees the one moment this whole thing exists for at
 * a different second, and a phone with a wrong clock sees it at the wrong time
 * entirely. So the client runs a miniature NTP against this server: send 'p'
 * stamped with its own clock, get 'q' back carrying both the echo and the
 * server's clock, and from the round trip compute
 *     offset = serverTime - (sendTime + receiveTime) / 2
 * The client keeps a window of samples, trusts the one with the LOWEST round
 * trip (least queueing, so least asymmetry) and slews gently towards it. The
 * error is bounded by half the best round trip.
 *
 * The echo in `c` is deliberate: it means the server holds no per-socket sync
 * state at all, and a client that has three probes in flight can still tell
 * which answer belongs to which.
 *
 * ---------------------------------------------------------------------------
 * RESUME (why hello carries 'k')
 * ---------------------------------------------------------------------------
 * Phones sleep, wifi hands over, tabs get backgrounded. A plain reconnect would
 * mint a NEW player id, so for as long as the server took to notice the old
 * socket had died (up to two heartbeats) the room would hold two bodies for one
 * person, and the player would lose their identity to the voice layer and to
 * anyone who had blocked or muted them.
 *
 * Every welcome therefore hands out a fresh single-use resume key. A client
 * that reconnects replays it in `k` and the server rebinds the SAME player
 * record to the new socket:
 *   - old socket still open (the common mobile case — the server has no idea
 *     the radio changed): the old socket is closed and the record changes
 *     hands. Nobody else sees anything at all: no leave, no join, no flicker.
 *   - old socket already closed: the record is held, flagged offline and
 *     excluded from snapshots for RESUME_GRACE_MS, and its room slot is held
 *     with it, so a packed room cannot lock a player out while their phone
 *     wakes up. Resuming inside the window restores name, avatar, position and
 *     id; after it the key is gone and they come back as someone new.
 * Keys rotate on every welcome, so a captured key is useless once used.
 */

/** Bumped whenever the shape of a message changes incompatibly.
 *  v2 added 'p'/'q' clock sync and the resume key on hello/welcome. Both are
 *  additive — a v1 client talking to a v2 server simply never syncs its clock
 *  and never resumes — but the bump is what makes a stale cached client
 *  identifiable in a log instead of merely odd.
 *  v3 added the chosen figure (`f` on hello and on the record) and the WAVE and
 *  DANCE pose codes. Additive too: a v2 client sends no `f` and is drawn as the
 *  figure picked from its id, ignores `f` on everyone else, and reads a pose
 *  code it does not know as idle. */
export const PROTOCOL_VERSION = 3

export const MSG = {
  HELLO: 'h',
  MOVE: 'm',
  PING: 'p',
  WELCOME: 'w',
  PONG: 'q',
  JOIN: 'j',
  LEAVE: 'l',
  SNAPSHOT: 's',
  KEEPALIVE: 'k',
  ERROR: 'e',
  VOICE: 'v',
  /** Preset greeting card. See GREETINGS below and server/greetings.mjs. */
  GREET: 'g',
  /** Dance-off at the Veli DJ, {t:'d', p:{k, ...}}. Inner shapes, checks and
   *  limits: server/danceoff.mjs and src/world/dancegame/wire.ts. */
  DANCE: 'd',
  /** Sky lantern released, {t:'sl', x, z, s}; relayed with id and age.
   *  Position and seed only, never text. See server/lanterns.mjs. */
  LANTERN: 'sl',
  /** What a player holds from a food stall, {t:'fd', h, a}. See FOOD_IDS below. */
  FOOD: 'fd',
  /** Group photo countdown at a photo spot, {t:'ph', s}; relayed with the
   *  server time and starter id. Index only, never a picture. See
   *  server/photospots.mjs. */
  GROUP_PHOTO: 'ph',
  /** Beach toy event {t:'bp', k, i, n, p?, v?, a?}: a pick-up, throw, kick or
   *  kite steer. See server/beachprops.mjs. */
  BEACH_PROPS: 'bp',
  /** Flash Tower seat claim, release or state {t:'ft', k, i, ...}. See
   *  server/flashtower.mjs. */
  FLASH_TOWER: 'ft',
  /** Park play slot claim or release {t:'pp', k, i}. See server/parkplay.mjs. */
  PARK_PLAY: 'pp',
  /** Carnival seat claim or release {t:'cv', k, i}. See server/carnival.mjs. */
  CARNIVAL: 'cv',
  /** Columbus ride seat claim or release {t:'cb', k, i}. See server/columbus.mjs. */
  COLUMBUS: 'cb',
}

/** Animation/pose hint. A plain object, not an enum, so the client mirror can
 *  be a const object too (the client tsconfig forbids erasable enums). */
export const STATE = {
  IDLE: 0,
  WALK: 1,
  RUN: 2,
  CHEER: 3,
  /** v3. Before it, every emote travelled as CHEER — which is also what a v2
   *  server turns these into, because it clamps to its own MAX_STATE. */
  WAVE: 4,
  DANCE: 5,
}

export const MAX_STATE = 5

/**
 * The real people a player can be: the avatar ids in public/people/people.json.
 *
 * KEEP IN LOCKSTEP with PERSON_IDS in src/net/protocol.ts. The server never
 * loads a figure, it only relays which one a player chose — but the value
 * comes off a public socket and is handed to every other client in the room,
 * so it is checked against this list here, at the boundary, and anything else
 * is dropped before it is stored.
 */
export const PERSON_IDS = [
  'male-06',
  'male-07',
  'male-08',
  'male-09',
  'male-12',
  'male-17',
  'male-20',
  'female-03',
  'female-05',
  'female-06',
  'female-07',
  'female-08',
  'female-party-02',
  'male-child-01',
  'female-child-02',
]

const KNOWN_PERSON_IDS = new Set(PERSON_IDS)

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

/**
 * How long a disconnected player's record — id, name, avatar, position AND its
 * room slot — is held for them to come back to.
 *
 * Tuned against what actually drops a phone: a wifi/5G handover recovers in a
 * second or two, a backgrounded tab in however long it takes the player to
 * swipe back, a locked screen in as long as they like. 45 s covers every case
 * but the last one, and the last one is where the cost flips: a held slot in a
 * room of 50 is a slot a present player cannot have. Past the window the key
 * dies and they rejoin as someone new — into the same room if it still has
 * space, because the client replays the room id in `?room=`.
 *
 * Overridable by env ONLY so the reconnection suite can test expiry without
 * waiting three quarters of a minute per case. Leave it alone in production.
 */
export const RESUME_GRACE_MS = Number(process.env.RESUME_GRACE_MS ?? 45_000)

/** Clock-sync cadence, client side. A burst on connect converges in under a
 *  second; after that one probe every 15 s is enough to track crystal drift
 *  (a bad phone crystal is ~50 ppm, i.e. under a millisecond per probe) and
 *  costs ~4 bytes/s. */
export const PING_BURST_COUNT = 5
export const PING_BURST_INTERVAL_MS = 220
export const PING_INTERVAL_MS = 15_000

/** Metres. Movement outside this radius is not relayed at all. */
export const INTEREST_RADIUS = 80

/**
 * DISTANCE TIERS, and why they exist.
 *
 * A single interest radius is nearly useless at this event. Everyone comes to
 * stand in front of the stage, so in a packed room every player is inside
 * everyone else's 80 m and each snapshot carries all fifty rows. Measured, at
 * 10 Hz, that is 9.6 KB/s DOWN PER CLIENT — about 33 MB an hour, on festival
 * mobile data, per person. That is not a bandwidth budget, it is a phone bill.
 *
 * But a player 60 m away walking at 1.4 m/s moves fourteen centimetres between
 * ticks, and at that distance they are a few pixels tall. Nobody can see the
 * difference between ten updates a second and one. So movement is relayed at a
 * rate that falls with distance:
 *
 *   <= NEAR_RADIUS   every tick        10 Hz   the people you are talking to
 *   <= MID_RADIUS    every 3rd tick   3.3 Hz   the crowd around you
 *   <= INTEREST      every 8th tick  1.25 Hz   the far side of the ground
 *
 * For a crowd packed into a 60 m circle this cuts rows per snapshot by roughly
 * three quarters. Identity (join/leave) is untouched and still room-wide, so
 * counts and name tags stay exactly right.
 *
 * The client's interpolator adapts its buffer PER TRACK to the rate it actually
 * observes, which is what keeps a 1.25 Hz player moving smoothly rather than
 * hopping once a second. The two halves have to change together.
 */
export const NEAR_RADIUS = 18
export const MID_RADIUS = 45
export const MID_DIVISOR = 3
export const FAR_DIVISOR = 8

/**
 * UNCHANGED ROWS ARE NOT RESENT, and this is how often that is overridden.
 *
 * The tiers above cut a packed room from 9.6 to 3.7 KB/s per client. What they
 * cannot help with is the moment the whole thing is for: at midnight everybody
 * STOPS, turns to the effigy and looks up. A crowd standing still was still
 * costing a full snapshot ten times a second describing fifty people who had
 * not moved a decimetre.
 *
 * So each player carries a version that only advances when their QUANTISED row
 * actually changes, and each receiver remembers the version it last had for
 * everyone it can see. Identical rows are simply not sent.
 *
 * This is only safe because the transport is a WebSocket, i.e. TCP: delivery is
 * reliable and ordered, so "I did not send it" and "you already have it" are
 * the same statement. Over anything lossy this would be a desync waiting to
 * happen.
 *
 * The version is also advanced on a timer, at least this often, for two
 * reasons: a client prunes any track it has not heard about for 3 seconds and
 * would make a motionless player vanish, and a row arriving now and then is
 * what lets a client tell "standing still" from "gone". Advancing the version
 * rather than tracking send times separately means ONE number per pair instead
 * of two, which is what keeps this affordable at fifty by fifty.
 */
export const FORCED_REFRESH_MS = 1200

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
    /*
     * A LENGTH CAP ALONE STOPS NONE OF THE FOLLOWING, because every one of
     * these is a legal character and 16 of them is still 16:
     *
     *   'ab' + '\u0300'.repeat(14)  a vertical Zalgo smear over the crowd
     *   'a\u200b\u200b\u200bb'       zero-width padding, two names look identical
     *   'abc\u202Edef'              a bidi override reorders everything after it
     *
     * These reach the DOM: VoiceControls renders the name straight off the
     * wire. The client strips them too, but the client is not the boundary --
     * anything that trusts a name from the socket needs this to have happened
     * already. Kept in step with displayName() in src/world/social/nameTags.ts.
     *
     * NOT solvable by normalising to NFC, which COMPOSES combining marks onto
     * the base letter rather than removing them -- the opposite of a Zalgo
     * guard.
     */
    // oxlint-disable-next-line no-misleading-character-class
    .replace(/[\u0300-\u036f\u0483-\u0489\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20f0\ufe00-\ufe0f\ufe20-\ufe2f]/g, '')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    // Cap by CODE POINT, not UTF-16 unit. A plain .slice(16) can cut a
    // surrogate pair in half and leave an orphan that renders as a box whose
    // width differs per platform -- which also desynchronises the name-tag
    // overlap boxes from what is actually drawn.
    .slice(0, MAX_NAME_LENGTH * 2)
  const points = Array.from(cleaned).slice(0, MAX_NAME_LENGTH).join('').trim()
  return points.length > 0 ? points : fallback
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

/** The chosen figure off the wire: one of PERSON_IDS, or null. */
export function sanitizePerson(value) {
  return typeof value === 'string' && KNOWN_PERSON_IDS.has(value) ? value : null
}

/**
 * A resume key is a bearer token for a player identity, so it is only ever
 * accepted in the exact shape this server issues (a v4 UUID from
 * crypto.randomUUID). Anything else is not "a key we do not know", it is a
 * client trying its luck, and it is rejected before it reaches the lookup.
 */
export function sanitizeResumeKey(value) {
  if (typeof value !== 'string') return null
  if (value.length !== 36) return null
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
    ? value
    : null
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
    // Only when there is one, so a record for a player without a chosen figure
    // is byte-for-byte what it was in v2.
    ...(typeof player.person === 'string' ? { f: player.person } : {}),
    // What they hold from a food stall, while it lasts. See FOOD below.
    ...foodField(player, Date.now()),
  }
}

export function encodeWelcome(selfId, roomId, records, resumeKey, resumed) {
  return encode({
    t: MSG.WELCOME,
    i: selfId,
    r: roomId,
    c: ROOM_CAPACITY,
    p: records,
    k: resumeKey,
    // 1 when this socket took over an existing player record rather than
    // creating one. The client uses it only for logging and for tests; nothing
    // about rendering depends on it, because a welcome always re-seeds the
    // whole roster either way.
    d: resumed ? 1 : 0,
  })
}

/**
 * Answers a clock probe. `clientTime` is echoed back untouched — it is the
 * client's own stamp and the server neither trusts nor interprets it, which is
 * what keeps sync stateless here.
 */
export function encodePong(clientTime, serverTimeMs) {
  return encode({ t: MSG.PONG, c: clientTime, n: serverTimeMs })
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

// ---------------------------------------------------------------------------
// GREETINGS ('g') — KEEP IN LOCKSTEP with the GREET_* block in src/net/protocol.ts
// ---------------------------------------------------------------------------
//   -> {t:'g', o:toId, c:presetCode}   send a preset card to one nearby player
//   <- {t:'g', f:fromId, c:presetCode} you were greeted (recipient only)
//   <- {t:'g', f:fromId}               someone near you greeted someone
//                                      (bystanders: draws the sparkle only)
//   <- {t:'g', x:reason}               your greeting was refused:
//                                      'wait' | 'far' | 'away'
// Only an INDEX into a fixed list travels, never text, so there is nothing to
// moderate. The server knows only how many presets exist.

/** Preset codes are 0..GREET_PRESET_COUNT-1. Append-only on the client. */
export const GREET_PRESET_COUNT = 8
/** One greeting per sender per this many ms, to anyone. */
export const GREET_SENDER_COOLDOWN_MS = 5000
/** At most this many greetings from one sender to one receiver per window. */
export const GREET_PAIR_LIMIT = 3
export const GREET_PAIR_WINDOW_MS = 60_000
/** At most this many greetings delivered to one receiver per window, from
 *  everyone together, so a crowd cannot bury one person in cards. */
export const GREET_INBOX_LIMIT = 10
export const GREET_INBOX_WINDOW_MS = 60_000
/** Server-side reach. The client offers greeting at 5 m; the slack covers
 *  interpolation lag and the 10 Hz position beat. */
export const GREET_MAX_DISTANCE_M = 8
/** Bystanders within this distance of the sender see the sparkle. */
export const GREET_SPARK_RADIUS_M = 30

/** Validates a client 'g' frame. Returns {to, code} or null. */
export function readGreet(message) {
  const to = message.o
  const code = message.c
  if (typeof to !== 'string' || to.length === 0 || to.length > 64) return null
  if (typeof code !== 'number' || !Number.isInteger(code)) return null
  if (code < 0 || code >= GREET_PRESET_COUNT) return null
  return { to, code }
}

export function encodeGreet(fromId, code) {
  return encode({ t: MSG.GREET, f: fromId, c: code })
}

export function encodeGreetSpark(fromId) {
  return encode({ t: MSG.GREET, f: fromId })
}

export function encodeGreetRefused(reason) {
  return encode({ t: MSG.GREET, x: reason })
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

// ---------------------------------------------------------------------------
// FOOD ('fd') — KEEP IN LOCKSTEP with FOOD_IDS in src/net/protocol.ts
// ---------------------------------------------------------------------------
//   -> {t:'fd', h:itemId, a?:ms}   I am holding this (taken, free, at a stall)
//                                  and took it `a` ms ago (0 or absent: now)
//   -> {t:'fd'}                    I am holding nothing (finished or dropped)
//   <- {t:'fd', i:id, h:itemId, a:ms} / {t:'fd', i:id}   relayed to the room
// Only an id from the fixed list below and a whole number of milliseconds
// travel, never text. `a` is an AGE, not a time, so no clocks need agreeing:
// everyone shrinks the item in step from "taken a ms ago". Records in
// welcome/join carry `fd` (the item) and `fa` (its age now) while it can still
// be in hand, so a late joiner sees the ice cream already half eaten.

/** Everything a stall hands out. Ids only; names and models live in the client. */
export const FOOD_IDS = [
  'chai',
  'sulaimani',
  'parippu-vada',
  'pazham-pori',
  'unniyappam',
  'kappa-meen',
  'biryani',
  'corn',
  'icecream',
  'kulfi',
  'cottoncandy',
  // The ice cream stalls (v3, additive: an older client draws these as nothing).
  'choco-scoop',
  'softy',
  'sundae',
  'mango-kulfi',
  'falooda',
]

const KNOWN_FOOD_IDS = new Set(FOOD_IDS)

/** Nothing is in hand longer than this (the client finishes it in 120 s). */
export const FOOD_HOLD_MS = 125_000

/** How long ago it was taken, ms, off the wire: a whole number in
 *  0..FOOD_HOLD_MS, and 0 for anything else (absent, junk, negative). */
export function sanitizeFoodAge(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
  return Math.min(FOOD_HOLD_MS, Math.round(value))
}

/** A food id off the wire, or null for "nothing" / anything unknown. */
export function sanitizeFood(value) {
  return typeof value === 'string' && KNOWN_FOOD_IDS.has(value) ? value : null
}

/** The `fd`/`fa` fields of a record: present only while the item can still be
 *  held. `fa` is how long ago it was taken, ms. */
export function foodField(player, now) {
  if (typeof player.food !== 'string') return {}
  const age = Math.max(0, now - (player.foodAt ?? 0))
  return age < FOOD_HOLD_MS ? { fd: player.food, fa: Math.round(age) } : {}
}

export function encodeFood(playerId, item, age = 0) {
  return encode(
    item === null
      ? { t: MSG.FOOD, i: playerId }
      : { t: MSG.FOOD, i: playerId, h: item, a: sanitizeFoodAge(age) },
  )
}
