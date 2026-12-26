/**
 * The carnival's seats on the room socket. Client half; the server half is
 * `server/carnival.mjs`. KEEP IN LOCKSTEP: tests/unit/carnival.test.ts
 * round-trips frames through both.
 *
 *   -> {t:'cv', k:'c', i}                 claim seat i (seats.ts numbering)
 *   -> {t:'cv', k:'r', i}                 get off seat i
 *   <- {t:'cv', k:'c', i, b, n, y?}       seat i is b's since server ms n (y:1: yours)
 *   <- {t:'cv', k:'r', i, b}              seat i is free
 *   <- {t:'cv', k:'x', i, b?}             your claim was refused
 *
 * Positions are NOT sent here: a rider's body sits on their seat (or drives
 * their bumper car), so the ordinary 10 Hz player pose stream carries it.
 */

import { SEAT_COUNT } from './seats'

export const CARNIVAL_MSG = 'cv'
export const CARNIVAL_FRAME_PREFIX = `{"t":"${CARNIVAL_MSG}"`

export function isCarnivalFrame(text: string): boolean {
  return text.startsWith(CARNIVAL_FRAME_PREFIX)
}

export function encodeCarnivalClaim(i: number): string {
  return JSON.stringify({ t: CARNIVAL_MSG, k: 'c', i })
}

export function encodeCarnivalRelease(i: number): string {
  return JSON.stringify({ t: CARNIVAL_MSG, k: 'r', i })
}

export type CarnivalFrame =
  | { k: 'c'; i: number; b: string; n: number; mine: boolean }
  | { k: 'r'; i: number; b: string }
  | { k: 'x'; i: number; b: string | null }

/** Parses a server frame. Never throws; null for anything unusable. */
export function decodeCarnivalFrame(text: string): CarnivalFrame | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (raw === null || typeof raw !== 'object') return null
  const f = raw as Record<string, unknown>
  if (f.t !== CARNIVAL_MSG) return null
  const i = f.i
  if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= SEAT_COUNT) return null
  const b = typeof f.b === 'string' ? f.b : null
  switch (f.k) {
    case 'c': {
      const n = f.n
      if (b === null || typeof n !== 'number' || !Number.isFinite(n)) return null
      return { k: 'c', i, b, n, mine: f.y === 1 }
    }
    case 'r':
      return b === null ? null : { k: 'r', i, b }
    case 'x':
      return { k: 'x', i, b }
    default:
      return null
  }
}
