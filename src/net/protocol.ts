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
 *   -> h  hello    {t,n,a,v,x,z}            once, right after the socket opens
 *   -> m  move     {t,x,z,y,s}              10 Hz, never per frame
 *   <- w  welcome  {t,i,r,c,p[]}            your id, room id, whole roster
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
} as const

/** A const object rather than an enum: the project's tsconfig sets
 *  `erasableSyntaxOnly`, which rules enums out. */
export const STATE = {
  IDLE: 0,
  WALK: 1,
  RUN: 2,
  CHEER: 3,
} as const

export type PlayerState = (typeof STATE)[keyof typeof STATE]

/** 1 unit = 1 metre; positions travel as decimetres. */
export const POS_SCALE = 10

export const ROOM_CAPACITY = 50
export const INTEREST_RADIUS = 80
export const TICK_HZ = 10
export const MAX_NAME_LENGTH = 16

/** [clothPaletteIndex, skinPaletteIndex, heightCm] */
export type Appearance = [number, number, number]

/** A player as described in welcome/join — identity plus a starting pose. */
export type PlayerRecord = {
  id: string
  name: string
  appearance: Appearance
  x: number
  z: number
  yaw: number
  state: PlayerState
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
  | { kind: 'welcome'; selfId: string; roomId: string; capacity: number; players: PlayerRecord[] }
  | { kind: 'join'; player: PlayerRecord }
  | { kind: 'leave'; id: string }
  | { kind: 'snapshot'; serverTime: number; rows: SnapshotRow[] }
  | { kind: 'keepalive'; serverTime: number; playerCount: number }
  | { kind: 'error'; code: string; text: string }
  | { kind: 'voice'; signal: VoiceSignal }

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
): string {
  return JSON.stringify({
    t: MSG.HELLO,
    n: sanitizeName(name),
    a: appearance,
    v: PROTOCOL_VERSION,
    // Spawn position, so a reconnect mid-walk does not teleport you back to
    // the Parade Ground in front of everyone.
    x: quantPos(x),
    z: quantPos(z),
  })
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
  return n === STATE.WALK || n === STATE.RUN || n === STATE.CHEER ? n : STATE.IDLE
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
    case MSG.VOICE: {
      const signal = asRecord(raw.p)
      return signal === null ? null : { kind: 'voice', signal }
    }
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
