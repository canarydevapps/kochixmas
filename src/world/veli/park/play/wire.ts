/**
 * The park's play slots on the room socket. Client half; the server half is
 * `server/parkplay.mjs`. KEEP IN LOCKSTEP: tests/unit/parkPlay.test.ts
 * round-trips frames through both.
 *
 *   -> {t:'pp', k:'c', i}                 claim slot i
 *   -> {t:'pp', k:'r', i}                 get off slot i
 *   <- {t:'pp', k:'c', i, b, n, y?}       slot i is b's since server ms n (y:1: yours)
 *   <- {t:'pp', k:'r', i, b}              slot i is free
 *   <- {t:'pp', k:'x', i, b?}             your claim was refused
 */

import { PLAY_SLOT_COUNT } from './slots'

export const PARK_MSG = 'pp'
export const PARK_FRAME_PREFIX = `{"t":"${PARK_MSG}"`

export function isParkFrame(text: string): boolean {
  return text.startsWith(PARK_FRAME_PREFIX)
}

export function encodeParkClaim(i: number): string {
  return JSON.stringify({ t: PARK_MSG, k: 'c', i })
}

export function encodeParkRelease(i: number): string {
  return JSON.stringify({ t: PARK_MSG, k: 'r', i })
}

export type ParkFrame =
  | { k: 'c'; i: number; b: string; n: number; mine: boolean }
  | { k: 'r'; i: number; b: string }
  | { k: 'x'; i: number; b: string | null }

/** Parses a server frame. Never throws; null for anything unusable. */
export function decodeParkFrame(text: string): ParkFrame | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (raw === null || typeof raw !== 'object') return null
  const f = raw as Record<string, unknown>
  if (f.t !== PARK_MSG) return null
  const i = f.i
  if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= PLAY_SLOT_COUNT) return null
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
