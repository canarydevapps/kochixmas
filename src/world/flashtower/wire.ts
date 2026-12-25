/**
 * The Flash Tower's frame on the room socket. Client half; the server half is
 * `server/flashtower.mjs`. KEEP IN LOCKSTEP: tests/unit/flashTower.test.ts
 * round-trips frames through both.
 *
 *   -> {t:'ft', k:'c', i}                          claim seat i
 *   -> {t:'ft', k:'r', i}                          get off seat i
 *   -> {t:'ft', k:'s', i, m, n, l, v, a?, d?}      seat i's state
 *   <- {t:'ft', k:'c', i, b, y?}                   seat i is b's (y:1: yours)
 *   <- {t:'ft', k:'r', i, b}                       seat i is free
 *   <- {t:'ft', k:'x', i, b?}                      your claim was refused
 *   <- {t:'ft', k:'s', i, b, m, n, l, v, a?, d?}   the rider's state
 *
 * m 'a' auto (a: the cycle's anchor), 'm' manual, 'w' lowering to get off;
 * l cm and v cm/s sampled at shared-clock time n ms; d 1: a drop began then.
 */

import { SEAT_COUNT } from './site'
import type { SeatMode, SeatRecord } from './motion'

export const FLASH_MSG = 'ft'
export const FLASH_FRAME_PREFIX = `{"t":"${FLASH_MSG}"`

export function isFlashFrame(text: string): boolean {
  return text.startsWith(FLASH_FRAME_PREFIX)
}

const MODE_CODE: Record<SeatMode, string> = { auto: 'a', manual: 'm', lower: 'w' }
const CODE_MODE: Record<string, SeatMode> = { a: 'auto', m: 'manual', w: 'lower' }

export function encodeClaim(i: number): string {
  return JSON.stringify({ t: FLASH_MSG, k: 'c', i })
}

export function encodeRelease(i: number): string {
  return JSON.stringify({ t: FLASH_MSG, k: 'r', i })
}

export function encodeState(i: number, rec: SeatRecord): string {
  const out: Record<string, unknown> = {
    t: FLASH_MSG,
    k: 's',
    i,
    m: MODE_CODE[rec.m],
    n: Math.round(rec.n),
    l: Math.round(rec.l * 100),
    v: Math.round(rec.v * 100),
  }
  if (rec.m === 'auto') out.a = Math.round(rec.a)
  if (rec.m === 'manual' && rec.d) out.d = 1
  return JSON.stringify(out)
}

/** Round a record the way the wire will, so the sender evaluates what everyone else does. */
export function quantiseRecord(rec: SeatRecord): SeatRecord {
  rec.n = Math.round(rec.n)
  rec.a = Math.round(rec.a)
  rec.l = Math.round(rec.l * 100) / 100
  rec.v = Math.round(rec.v * 100) / 100
  return rec
}

export type FlashFrame =
  | { k: 'c'; i: number; b: string; mine: boolean }
  | { k: 'r'; i: number; b: string }
  | { k: 'x'; i: number; b: string | null }
  | { k: 's'; i: number; b: string; rec: SeatRecord }

function seat(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw < SEAT_COUNT ? raw : null
}

function num(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
}

/** Parses a server frame. Never throws; null for anything unusable. */
export function decodeFlashFrame(text: string): FlashFrame | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (raw === null || typeof raw !== 'object') return null
  const f = raw as Record<string, unknown>
  if (f.t !== FLASH_MSG) return null
  const i = seat(f.i)
  if (i === null) return null
  const b = typeof f.b === 'string' ? f.b : null
  switch (f.k) {
    case 'c':
      return b === null ? null : { k: 'c', i, b, mine: f.y === 1 }
    case 'r':
      return b === null ? null : { k: 'r', i, b }
    case 'x':
      return { k: 'x', i, b }
    case 's': {
      if (b === null || typeof f.m !== 'string') return null
      const m = CODE_MODE[f.m]
      const n = num(f.n)
      const l = num(f.l)
      const v = num(f.v)
      if (m === undefined || n === null || l === null || v === null) return null
      const a = m === 'auto' ? num(f.a) : 0
      if (a === null) return null
      return { k: 's', i, b, rec: { m, n, l: l / 100, v: v / 100, a, d: m === 'manual' && f.d === 1 } }
    }
    default:
      return null
  }
}
