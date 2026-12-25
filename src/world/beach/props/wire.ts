/**
 * The beach toys' frame on the room socket. Client half; the server half is
 * `server/beachprops.mjs`. KEEP IN LOCKSTEP: tests/unit/beachProps.test.ts
 * round-trips frames through both.
 *
 *   -> bp {t:'bp', k, i, n, p?, v?, a?}
 *   <- bp {t:'bp', k, i, n, b, p?, v?, a?, c?}
 *
 *   k   what happened to toy `i` (its index in `catalog.ts`):
 *         'h'  picked up / untied / took the kite's line, by `b`
 *         's'  set loose at position `p` with velocity `v` at server time `n`
 *              (a throw, a kick, a push, letting a balloon go)
 *         'r'  back home (a kite let go, a holder who left)
 *         'w'  the flyer steers their kite: `a` in -100..100
 *   n   server time of the state, integer ms (the shared clock, serverNow())
 *   p   centimetres, integers [x, y, z]
 *   v   centimetres per second, integers [vx, vy, vz]
 *   b   who did it (server-assigned id; never trusted from the client)
 *   c   1 on a CORRECTION: the server refused the sender's frame and this is
 *       what the toy really is. Applied even when it looks older.
 *
 * Positions travel quantised, so the sender quantises its own state the same
 * way before simulating on: every client then replays identical numbers.
 */

export const BEACH_PROPS_MSG = 'bp'
/** Toy indices are 0..MAX-1. */
export const BEACH_PROPS_MAX = 96
export const BEACH_PROPS_KINDS = ['h', 's', 'r', 'w'] as const
export type BeachPropKind = (typeof BEACH_PROPS_KINDS)[number]

export const BEACH_FRAME_PREFIX = `{"t":"${BEACH_PROPS_MSG}"`

export function isBeachPropFrame(text: string): boolean {
  return text.startsWith(BEACH_FRAME_PREFIX)
}

export type Vec3 = readonly [number, number, number]

/** A frame as the world sees it: metres and m/s, ms. */
export type PropFrame = {
  k: BeachPropKind
  i: number
  n: number
  /** Who: a player id, or SELF for the local player. */
  b?: string
  p?: Vec3
  v?: Vec3
  a?: number
  c?: boolean
}

export const q = (m: number) => Math.round(m * 100)
export const dq = (cm: number) => cm / 100

/** Round a metre value the way the wire will. */
export function quantise(m: number): number {
  return dq(q(m))
}

export function encodePropFrame(f: PropFrame): string {
  const out: Record<string, unknown> = { t: BEACH_PROPS_MSG, k: f.k, i: f.i, n: Math.round(f.n) }
  if (f.p) out.p = [q(f.p[0]), q(f.p[1]), q(f.p[2])]
  if (f.v) out.v = [q(f.v[0]), q(f.v[1]), q(f.v[2])]
  if (f.a !== undefined) out.a = Math.max(-100, Math.min(100, Math.round(f.a)))
  return JSON.stringify(out)
}

function vec(raw: unknown, limit: number): Vec3 | null {
  if (!Array.isArray(raw) || raw.length !== 3) return null
  const out: number[] = []
  for (const value of raw) {
    if (typeof value !== 'number' || !Number.isInteger(value) || Math.abs(value) > limit) return null
    out.push(dq(value))
  }
  return [out[0], out[1], out[2]]
}

/** Parses a server frame. Never throws; null for anything unusable. */
export function decodePropFrame(text: string): PropFrame | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const raw = parsed as Record<string, unknown>
  if (raw.t !== BEACH_PROPS_MSG) return null
  const k = raw.k
  if (typeof k !== 'string' || !(BEACH_PROPS_KINDS as readonly string[]).includes(k)) return null
  const i = raw.i
  if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= BEACH_PROPS_MAX) return null
  const n = raw.n
  if (typeof n !== 'number' || !Number.isFinite(n)) return null
  const frame: PropFrame = { k: k as BeachPropKind, i, n: Math.round(n) }
  if (typeof raw.b === 'string' && raw.b.length > 0 && raw.b.length <= 64) frame.b = raw.b
  if (raw.p !== undefined) {
    const p = vec(raw.p, 1_000_000)
    if (p === null) return null
    frame.p = p
  }
  if (raw.v !== undefined) {
    const v = vec(raw.v, 10_000)
    if (v === null) return null
    frame.v = v
  }
  if (typeof raw.a === 'number' && Number.isFinite(raw.a)) frame.a = Math.max(-100, Math.min(100, Math.round(raw.a)))
  if (raw.c === 1) frame.c = true
  if (k === 's' && (frame.p === undefined || frame.v === undefined)) return null
  return frame
}
