/**
 * The Columbus ride's seats on the room socket. Client half; the server half
 * is `server/columbus.mjs`. KEEP IN LOCKSTEP: tests/unit/columbusRide.test.ts
 * round-trips frames through both.
 *
 *   -> {t:'cb', k:'c', i}                 claim seat i (boarding only)
 *   -> {t:'cb', k:'r', i}                 get off seat i
 *   <- {t:'cb', k:'c', i, b, c, y?}       seat i is b's for cycle c (y:1: yours)
 *   <- {t:'cb', k:'r', i, b}              seat i is free
 *   <- {t:'cb', k:'x', i, b?, w?}         your claim was refused: b has it, or
 *                                         w 'closed' (not boarding) / 'far'
 *
 * The ride itself is never on the wire: every client swings the boat from the
 * shared clock (`motion.ts`).
 */

import { SEAT_COUNT } from './site'

export const COLUMBUS_MSG = 'cb'
export const COLUMBUS_FRAME_PREFIX = `{"t":"${COLUMBUS_MSG}"`

export function isColumbusFrame(text: string): boolean {
  return text.startsWith(COLUMBUS_FRAME_PREFIX)
}

export function encodeColumbusClaim(i: number): string {
  return JSON.stringify({ t: COLUMBUS_MSG, k: 'c', i })
}

export function encodeColumbusRelease(i: number): string {
  return JSON.stringify({ t: COLUMBUS_MSG, k: 'r', i })
}

export type ColumbusRefusal = 'taken' | 'closed' | 'far'

export type ColumbusFrame =
  | { k: 'c'; i: number; b: string; c: number; mine: boolean }
  | { k: 'r'; i: number; b: string }
  | { k: 'x'; i: number; b: string | null; why: ColumbusRefusal }

/** Parses a server frame. Never throws; null for anything unusable. */
export function decodeColumbusFrame(text: string): ColumbusFrame | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (raw === null || typeof raw !== 'object') return null
  const f = raw as Record<string, unknown>
  if (f.t !== COLUMBUS_MSG) return null
  const i = f.i
  if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= SEAT_COUNT) return null
  const b = typeof f.b === 'string' ? f.b : null
  switch (f.k) {
    case 'c': {
      const c = f.c
      if (b === null || typeof c !== 'number' || !Number.isInteger(c)) return null
      return { k: 'c', i, b, c, mine: f.y === 1 }
    }
    case 'r':
      return b === null ? null : { k: 'r', i, b }
    case 'x': {
      const why: ColumbusRefusal = f.w === 'closed' ? 'closed' : f.w === 'far' ? 'far' : 'taken'
      return { k: 'x', i, b, why }
    }
    default:
      return null
  }
}
