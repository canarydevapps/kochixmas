/**
 * Wire protocol — client half.
 *
 * KEEP IN LOCKSTEP WITH server/protocol.mjs. Same type tags, same keys, same
 * quantisation constants. They are duplicated rather than shared because the
 * server is a dependency-free Node process with no build step (it has to run on
 * a free always-on box) while this half goes through Vite. If you change one
 * file, change the other in the same commit; PROTOCOL_VERSION exists so a stale
 * cached client can be spotted rather than silently misbehaving.
 *
 * Message catalogue (full prose lives in server/protocol.mjs):
 *   -> h  hello    {t,n,a,v,x,z,k?,f?}      once, right after the socket opens
 *   -> m  move     {t,x,z,y,s}              10 Hz, never per frame
 *   -> p  ping     {t,c}                    clock probe; see serverClock.ts
 *   <- w  welcome  {t,i,r,c,p[],k,d}        your id, room id, roster, resume key
 *   <- q  pong     {t,c,n}                  echo + the server's clock
 *   <- j  join     {t,p}
 *   <- l  leave    {t,i}
 *   <- s  snap     {t,n,p[[id,x,z,y,s]]}    10 Hz, interest-filtered to ~80 m
 *   <- k  keep     {t,n,c}                  liveness beat when nobody is near
 *   <- e  error    {t,c,m}                  'full' | 'rate' | 'proto' | 'ip'
 *   <> v  voice    {t,p:signal}             opaque point-to-point signalling
 *
 * The voice envelope carries the proximity-voice layer's own messages without
 * understanding them. `p` is forwarded verbatim to `p.to` inside the same room
 * — except that the server overwrites `p.from` with the authenticated sender id,
 * so a received signal's `from` can be trusted. `voice/report` payloads are
 * logged server-side and never relayed. Keeping the payload opaque means voice
 * can change its format without touching this file.
 */

/** v2 added clock sync ('p'/'q') and the resume key on hello/welcome. Both are
 *  additive, so the halves cannot disagree destructively — but a mismatch is
 *  worth spotting, which is what the version is for.
 *
 *  v3 added the chosen figure (`f` on hello and on the player record) and the
 *  WAVE and DANCE pose codes. Additive again, and every pairing of old and new
 *  still works:
 *    - an old client sends no `f`, so everyone draws it as the figure picked
 *      from its player id; it ignores the `f` on other people's records;
 *    - an old server drops `f` and clamps a pose above CHEER down to CHEER, so
 *      new clients get the id-picked figure and a plain cheer;
 *    - an old client reads a pose code it does not know as idle. */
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
  /** Preset greeting card; see the GREET_* block below. */
  GREET: 'g',
  /** Dance-off frame {t:'d', p}; inner shapes in src/world/dancegame/wire.ts. */
  DANCE: 'd',
  /** Sky lantern released; see src/world/lanterns/wire.ts. No text, ever. */
  LANTERN: 'sl',
  /** What a player holds from a food stall; see the FOOD block at the end. */
  FOOD: 'fd',
  /** Group photo countdown; routed raw in useRoom, see src/world/photospots/wire.ts. */
  GROUP_PHOTO: 'ph',
  /** Beach toy event; routed raw in useRoom, see src/world/beach/props/wire.ts. */
  BEACH_PROPS: 'bp',
  /** Flash Tower seats; routed raw in useRoom, see src/world/flashtower/wire.ts. */
  FLASH_TOWER: 'ft',
  /** Park play slots; routed raw in useRoom, see src/world/veli/park/play/wire.ts. */
  PARK_PLAY: 'pp',
  /** Carnival seat claim or release {t:'cv', k, i}. See server/carnival.mjs. */
  CARNIVAL: 'cv',
  /** Columbus ride seat claim or release {t:'cb', k, i}. See server/columbus.mjs. */
  COLUMBUS: 'cb',
} as const

/** A const object rather than an enum: the project's tsconfig sets
 *  `erasableSyntaxOnly`, which rules enums out. */
export const STATE = {
  IDLE: 0,
  WALK: 1,
  RUN: 2,
  CHEER: 3,
  /** v3. Before it, every emote travelled as CHEER. */
  WAVE: 4,
  DANCE: 5,
} as const

export type PlayerState = (typeof STATE)[keyof typeof STATE]

/** 1 unit = 1 metre; positions travel as decimetres. */
export const POS_SCALE = 10

export const ROOM_CAPACITY = 50
export const INTEREST_RADIUS = 80
export const TICK_HZ = 10
export const MAX_NAME_LENGTH = 16

/** How long the server holds a dropped player's id, name, avatar, position and
 *  room slot. Mirrored from server/protocol.mjs; the client uses it only to
 *  decide when a stored resume key is certainly dead and can be forgotten. */
export const RESUME_GRACE_MS = 45_000

/** Clock-sync cadence. A short burst converges the estimate in under a second,
 *  then one probe every 15 s tracks crystal drift for about 4 bytes a second. */
export const PING_BURST_COUNT = 5
export const PING_BURST_INTERVAL_MS = 220
export const PING_INTERVAL_MS = 15_000

/** [clothPaletteIndex, skinPaletteIndex, heightCm] */
export type Appearance = [number, number, number]

/**
 * The real people a player can be: the avatar ids in public/people/people.json.
 *
 * The id a player chose travels as `f` on hello and on their record. It comes
 * off a public socket, so it is only ever accepted when it is one of THESE —
 * never passed on as a string to look something up with. A missing or unknown
 * value decodes to null, and whoever draws the player then picks a figure from
 * the player id instead, the same one on every screen.
 *
 * KEEP IN LOCKSTEP with PERSON_IDS in server/protocol.mjs and with the picker's
 * catalogue in src/player/avatarPresets.ts; tests/unit/protocol.contract.test.ts
 * compares all three with the asset index.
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
] as const

export type PersonId = (typeof PERSON_IDS)[number]

const KNOWN_PERSON_IDS: ReadonlySet<string> = new Set(PERSON_IDS)

/** Narrows anything at all to a known figure id, or null. */
export function asPersonId(value: unknown): PersonId | null {
  return typeof value === 'string' && KNOWN_PERSON_IDS.has(value) ? (value as PersonId) : null
}

/** A player as described in welcome/join — identity plus a starting pose. */
export type PlayerRecord = {
  id: string
  name: string
  appearance: Appearance
  /** The figure they chose, or null: an older client, or an id this build does
   *  not ship. Draw a null as the figure picked from `id`. */
  person: PersonId | null
  x: number
  z: number
  yaw: number
  state: PlayerState
  /** What they hold from a food stall, if anything (`fd`). */
  food?: FoodId | null
  /** How long ago they took it, ms (`fa`); 0 when absent. */
  foodAge?: number
}

/** One row of a snapshot: [id, xDecimetres, zDecimetres, yawDegrees, state] */
export type SnapshotRow = [string, number, number, number, number]

/**
 * An opaque voice signalling payload. Unknown-valued rather than `any` so the
 * voice layer is forced to narrow it with its own guard — this file must not
 * grow opinions about SDP.
 */
export type VoiceSignal = Record<string, unknown>

export type ServerMessage =
  | {
      kind: 'welcome'
      selfId: string
      roomId: string
      capacity: number
      players: PlayerRecord[]
      /** Single-use key that buys this player's identity back after a drop.
       *  Null from a server too old to issue one. */
      resumeKey: string | null
      /** True when this socket took over an existing record rather than
       *  creating one — i.e. the reconnect kept the player's id. */
      resumed: boolean
    }
  | { kind: 'join'; player: PlayerRecord }
  | { kind: 'leave'; id: string }
  | { kind: 'snapshot'; serverTime: number; rows: SnapshotRow[] }
  | { kind: 'keepalive'; serverTime: number; playerCount: number }
  | { kind: 'pong'; clientTime: number; serverTime: number }
  | { kind: 'error'; code: string; text: string }
  | { kind: 'voice'; signal: VoiceSignal }
  | GreetMessage
  /** Dance-off; `payload` is validated by src/world/dancegame/wire.ts. */
  | { kind: 'dance'; payload: Record<string, unknown> }
  /** Somebody now holds `item` from a food stall, or nothing (null), taken
   *  `age` ms ago (so everyone shrinks it in step). */
  | { kind: 'food'; id: string; item: FoodId | null; age: number }

// ---------------------------------------------------------------------------
// Quantisation
// ---------------------------------------------------------------------------

/** metres -> decimetres (integer) */
export function quantPos(metres: number): number {
  return Math.round(metres * POS_SCALE)
}

/** decimetres -> metres */
export function dequantPos(units: number): number {
  return units / POS_SCALE
}

/** radians -> whole degrees in 0..359 */
export function quantYaw(radians: number): number {
  const deg = Math.round((radians * 180) / Math.PI)
  return ((deg % 360) + 360) % 360
}

/** whole degrees -> radians */
export function dequantYaw(degrees: number): number {
  return (degrees * Math.PI) / 180
}

/** Same rules the server applies, run locally too so the name in the UI is the
 *  name other people will actually see. */
export function sanitizeName(value: string, fallback = 'guest'): string {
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

// ---------------------------------------------------------------------------
// Encoding (client -> server)
// ---------------------------------------------------------------------------

export function encodeHello(
  name: string,
  appearance: Appearance,
  x: number,
  z: number,
  resumeKey: string | null,
  person: string | null = null,
): string {
  // Checked on the way out as well as on the way in: a value that is not a
  // known figure is left off the frame rather than sent for the server to drop.
  const figure = asPersonId(person)
  return JSON.stringify({
    t: MSG.HELLO,
    n: sanitizeName(name),
    a: appearance,
    v: PROTOCOL_VERSION,
    // Spawn position, so a reconnect mid-walk does not teleport you back to
    // the Parade Ground in front of everyone.
    x: quantPos(x),
    z: quantPos(z),
    // The key from our last welcome, if we have one. With it the server hands
    // this socket the SAME player record — id, name, avatar, position and room
    // slot — instead of minting a new one and leaving a second body of us
    // standing in everyone else's world until the old socket is declared dead.
    // Omitted entirely rather than sent as null, so a first connection's
    // handshake stays the smallest frame it can be.
    ...(resumeKey === null ? {} : { k: resumeKey }),
    // The real person this player chose to be. Omitted when there is none, so
    // the frame an older server sees is exactly the one it always saw.
    ...(figure === null ? {} : { f: figure }),
  })
}

/**
 * A clock probe. `c` is our own `Date.now()`; the server echoes it back beside
 * its own clock and the round trip tells us the offset. See serverClock.ts.
 *
 * Deliberately NOT `performance.now()`: the whole point is to correct the wall
 * clock that the countdown reads, and the two are unrelated time bases.
 */
export function encodePing(clientTime: number): string {
  return JSON.stringify({ t: MSG.PING, c: clientTime })
}

export function encodeMove(x: number, z: number, yawRadians: number, state: PlayerState): string {
  return JSON.stringify({
    t: MSG.MOVE,
    x: quantPos(x),
    z: quantPos(z),
    y: quantYaw(yawRadians),
    s: state,
  })
}

/** Wraps a voice signal for the server to route. The payload is sent untouched;
 *  whatever `from` is put here is overwritten server-side anyway. */
export function encodeVoice(signal: VoiceSignal): string {
  return JSON.stringify({ t: MSG.VOICE, p: signal })
}

/** Wraps a dance-off frame (src/world/dancegame/wire.ts) for the server. */
export function encodeDance(payload: object): string {
  return JSON.stringify({ t: MSG.DANCE, p: payload })
}

// ---------------------------------------------------------------------------
// Greetings ('g'). KEEP IN LOCKSTEP with the GREET block in server/protocol.mjs.
// Only a preset INDEX travels, never text. Presets: src/world/greetings/presets.ts
// ---------------------------------------------------------------------------

export const GREET_PRESET_COUNT = 8
export const GREET_SENDER_COOLDOWN_MS = 5000
export const GREET_PAIR_LIMIT = 3
export const GREET_PAIR_WINDOW_MS = 60_000
export const GREET_INBOX_LIMIT = 10
export const GREET_INBOX_WINDOW_MS = 60_000
export const GREET_MAX_DISTANCE_M = 8
export const GREET_SPARK_RADIUS_M = 30

/**
 * A greeting frame from the server:
 *   - `code` set: you were greeted by `from`;
 *   - `code` null, `from` set: someone near you greeted someone (sparkle only);
 *   - `refused` set: your own greeting was refused ('wait' | 'far' | 'away').
 */
export type GreetMessage = {
  kind: 'greet'
  from: string | null
  code: number | null
  refused: string | null
}

export function encodeGreet(to: string, code: number): string {
  return JSON.stringify({ t: MSG.GREET, o: to, c: code })
}

function decodeGreet(raw: Record<string, unknown>): GreetMessage | null {
  if (typeof raw.x === 'string') {
    return { kind: 'greet', from: null, code: null, refused: raw.x.slice(0, 16) }
  }
  if (typeof raw.f !== 'string' || raw.f.length === 0) return null
  const code =
    typeof raw.c === 'number' && Number.isInteger(raw.c) && raw.c >= 0 && raw.c < GREET_PRESET_COUNT
      ? raw.c
      : null
  // A frame carrying a code this build does not know is dropped whole, rather
  // than shown as a sparkle that pretends nothing was said.
  if (raw.c !== undefined && code === null) return null
  return { kind: 'greet', from: raw.f, code, refused: null }
}

// ---------------------------------------------------------------------------
// Decoding (server -> client)
// ---------------------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** Narrows an untrusted number to a known pose, defaulting to idle. Exported
 *  because snapshot rows are decoded as plain numbers in the hot path. */
export function toPlayerState(value: number): PlayerState {
  const n = Math.round(value)
  return n === STATE.WALK ||
    n === STATE.RUN ||
    n === STATE.CHEER ||
    n === STATE.WAVE ||
    n === STATE.DANCE
    ? n
    : STATE.IDLE
}

function asState(value: unknown): PlayerState {
  return toPlayerState(asNumber(value, STATE.IDLE))
}

function asAppearance(value: unknown): Appearance {
  if (!Array.isArray(value)) return [0, 0, 170]
  return [asNumber(value[0]), asNumber(value[1]), asNumber(value[2], 170)]
}

function asPlayerRecord(value: unknown): PlayerRecord | null {
  const raw = asRecord(value)
  if (raw === null || typeof raw.i !== 'string') return null
  return {
    id: raw.i,
    name: typeof raw.n === 'string' ? sanitizeName(raw.n) : 'guest',
    appearance: asAppearance(raw.a),
    person: asPersonId(raw.f),
    food: asFoodId(raw.fd),
    foodAge: asFoodAge(raw.fa),
    x: dequantPos(asNumber(raw.x)),
    z: dequantPos(asNumber(raw.z)),
    yaw: dequantYaw(asNumber(raw.y)),
    state: asState(raw.s),
  }
}

/**
 * Parses a frame into a tagged union, or null when it is unusable.
 *
 * Never throws. Anything arriving over a public socket on New Year's Eve may be
 * truncated, replayed, or from a build that does not exist yet, and a parse
 * error must not take the renderer down with it.
 */
export function decodeServerMessage(data: string): ServerMessage | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(data)
  } catch {
    return null
  }
  const raw = asRecord(parsed)
  if (raw === null || typeof raw.t !== 'string') return null

  switch (raw.t) {
    case MSG.WELCOME: {
      if (typeof raw.i !== 'string' || typeof raw.r !== 'string') return null
      const players: PlayerRecord[] = []
      if (Array.isArray(raw.p)) {
        for (const entry of raw.p) {
          const record = asPlayerRecord(entry)
          if (record !== null) players.push(record)
        }
      }
      return {
        kind: 'welcome',
        selfId: raw.i,
        roomId: raw.r,
        capacity: asNumber(raw.c, ROOM_CAPACITY),
        players,
        resumeKey: typeof raw.k === 'string' && raw.k.length > 0 ? raw.k : null,
        resumed: raw.d === 1,
      }
    }
    case MSG.JOIN: {
      const record = asPlayerRecord(raw.p)
      return record === null ? null : { kind: 'join', player: record }
    }
    case MSG.LEAVE: {
      return typeof raw.i === 'string' ? { kind: 'leave', id: raw.i } : null
    }
    case MSG.SNAPSHOT: {
      if (!Array.isArray(raw.p)) return null
      const rows: SnapshotRow[] = []
      for (const entry of raw.p) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue
        rows.push([
          entry[0],
          asNumber(entry[1]),
          asNumber(entry[2]),
          asNumber(entry[3]),
          asNumber(entry[4]),
        ])
      }
      return { kind: 'snapshot', serverTime: asNumber(raw.n), rows }
    }
    case MSG.KEEPALIVE: {
      return { kind: 'keepalive', serverTime: asNumber(raw.n), playerCount: asNumber(raw.c) }
    }
    case MSG.PONG: {
      // Both numbers are load-bearing for the clock, so a pong missing either
      // is dropped rather than folded in as a zero — a zero here would poison
      // the offset and with it the moment Pappanji burns.
      if (typeof raw.c !== 'number' || typeof raw.n !== 'number') return null
      if (!Number.isFinite(raw.c) || !Number.isFinite(raw.n)) return null
      return { kind: 'pong', clientTime: raw.c, serverTime: raw.n }
    }
    case MSG.GREET:
      return decodeGreet(raw)
    case MSG.VOICE: {
      const signal = asRecord(raw.p)
      return signal === null ? null : { kind: 'voice', signal }
    }
    case MSG.DANCE: {
      const payload = asRecord(raw.p)
      return payload === null ? null : { kind: 'dance', payload }
    }
    case MSG.FOOD:
      return decodeFood(raw)
    case MSG.ERROR: {
      return {
        kind: 'error',
        code: typeof raw.c === 'string' ? raw.c : 'unknown',
        text: typeof raw.m === 'string' ? raw.m : '',
      }
    }
    default:
      // Unknown type from a newer server: ignore rather than disconnect.
      return null
  }
}

// ---------------------------------------------------------------------------
// Food ('fd'). KEEP IN LOCKSTEP with the FOOD block in server/protocol.mjs.
// Only an id from FOOD_IDS travels. Names, durations and models:
// src/world/food/menu.ts.
// ---------------------------------------------------------------------------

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
] as const

export type FoodId = (typeof FOOD_IDS)[number]

const KNOWN_FOOD_IDS: ReadonlySet<string> = new Set(FOOD_IDS)

/** Narrows anything at all to a known food id, or null. */
export function asFoodId(value: unknown): FoodId | null {
  return typeof value === 'string' && KNOWN_FOOD_IDS.has(value) ? (value as FoodId) : null
}

/** Nothing is in hand longer than this, ms. Mirrors FOOD_HOLD_MS on the server. */
export const FOOD_HOLD_MS = 125_000

/** An age off the wire, ms: a whole number in 0..FOOD_HOLD_MS, else 0. */
export function asFoodAge(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
  return Math.min(FOOD_HOLD_MS, Math.round(value))
}

/**
 * What I hold now, or nothing, and how long ago I took it (ms). An unknown id
 * is sent as nothing. The age is what lets a reconnect resend the same ice
 * cream without everyone else's copy growing back to full.
 */
export function encodeFood(item: string | null, age = 0): string {
  const food = asFoodId(item)
  return JSON.stringify(food === null ? { t: MSG.FOOD } : { t: MSG.FOOD, h: food, a: asFoodAge(age) })
}

function decodeFood(raw: Record<string, unknown>): ServerMessage | null {
  if (typeof raw.i !== 'string' || raw.i.length === 0 || raw.i.length > 64) return null
  // Absent is "nothing in hand"; present but unknown (a newer build's menu) is
  // drawn as nothing rather than guessed at.
  return { kind: 'food', id: raw.i, item: asFoodId(raw.h), age: asFoodAge(raw.a) }
}
