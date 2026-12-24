/**
 * Activity messages, client half. KEEP IN LOCKSTEP WITH server/activities.mjs,
 * which has the full catalogue. Every tag starts with 'a', which no core
 * message in src/net/protocol.ts does, so a frame can be routed here on its
 * first few characters without parsing it twice.
 *
 *   -> ah  hang   {t,m:text,s:slot,k?:ownerToken}
 *   -> as  slip   {t}                              never any text
 *   <- al  list   {t,r:[star],w:[slipTimeMs]}      after every welcome
 *   <- ar  hung   {t,r:star,d:[droppedId],y?:1}
 *   <- aw  slip   {t,w:timeMs,y?:1}
 *   <- an  note   {t,c:'rate'|'filtered'|'empty'}
 *
 *   star = [id, slot, name, text, timeMs]
 */

import { SLOT_COUNT } from './slots'

export const ACT = {
  HANG: 'ah',
  SLIP: 'as',
  LIST: 'al',
  HUNG: 'ar',
  SLIPPED: 'aw',
  NOTE: 'an',
} as const

export const MAX_TEXT = 80
export const PER_OWNER = 3
export const ROOM_CAP = 300
export const SLIP_CAP = 300
export const RATE_MS = 10_000
export const FILTERED_TEXT = '★'

/** What every activity frame from the server starts with. */
export const ACTIVITY_FRAME_PREFIX = '{"t":"a'

export type Star = {
  id: string
  slot: number
  name: string
  text: string
  at: number
}

export type ActivityMessage =
  | { kind: 'list'; stars: Star[]; slips: number[] }
  | { kind: 'hung'; star: Star; dropped: string[]; yours: boolean }
  | { kind: 'slipped'; at: number; yours: boolean }
  | { kind: 'note'; code: 'rate' | 'filtered' | 'empty' | 'unknown' }

/** Same cleaning the server does (minus the word list), so the counter in the
 *  panel and the offline star show what the room would. */
export function cleanText(value: string): string {
  const cleaned = value
    .slice(0, MAX_TEXT * 4)
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    // oxlint-disable-next-line no-misleading-character-class
    .replace(/[\u0300-\u036f\u0483-\u0489\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20f0\ufe20-\ufe2f]/g, '')
    // oxlint-disable-next-line no-misleading-character-class
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufe00-\ufe0e]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return Array.from(cleaned).slice(0, MAX_TEXT).join('').trim()
}

export function encodeHang(text: string, slot: number, ownerToken: string | null): string {
  return JSON.stringify({
    t: ACT.HANG,
    m: cleanText(text),
    s: slot,
    ...(ownerToken === null ? {} : { k: ownerToken }),
  })
}

/**
 * "I dropped a slip." Takes no argument ON PURPOSE: there is no way to pass the
 * words to this function, so there is no way for them to reach the socket.
 */
export function encodeSlip(): string {
  return JSON.stringify({ t: ACT.SLIP })
}

function asStar(value: unknown): Star | null {
  if (!Array.isArray(value) || value.length < 5) return null
  const [id, slot, name, text, at] = value as unknown[]
  if (typeof id !== 'string' || id.length === 0 || id.length > 24) return null
  if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= SLOT_COUNT) {
    return null
  }
  if (typeof text !== 'string') return null
  return {
    id,
    slot,
    name: typeof name === 'string' ? cleanText(name).slice(0, 24) : 'guest',
    text: cleanText(text) || FILTERED_TEXT,
    at: typeof at === 'number' && Number.isFinite(at) ? at : 0,
  }
}

/** Never throws; null for anything that is not a usable activity frame. */
export function decodeActivityMessage(data: string): ActivityMessage | null {
  let raw: unknown
  try {
    raw = JSON.parse(data)
  } catch {
    return null
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const m = raw as Record<string, unknown>
  switch (m.t) {
    case ACT.LIST: {
      const stars: Star[] = []
      if (Array.isArray(m.r)) {
        for (const entry of m.r) {
          const star = asStar(entry)
          if (star !== null) stars.push(star)
        }
      }
      const slips = Array.isArray(m.w)
        ? m.w.filter((t): t is number => typeof t === 'number' && Number.isFinite(t))
        : []
      return { kind: 'list', stars: stars.slice(-ROOM_CAP), slips: slips.slice(-SLIP_CAP) }
    }
    case ACT.HUNG: {
      const star = asStar(m.r)
      if (star === null) return null
      const dropped = Array.isArray(m.d)
        ? m.d.filter((id): id is string => typeof id === 'string')
        : []
      return { kind: 'hung', star, dropped, yours: m.y === 1 }
    }
    case ACT.SLIPPED: {
      if (typeof m.w !== 'number' || !Number.isFinite(m.w)) return null
      return { kind: 'slipped', at: m.w, yours: m.y === 1 }
    }
    case ACT.NOTE: {
      const code = m.c === 'rate' || m.c === 'filtered' || m.c === 'empty' ? m.c : 'unknown'
      return { kind: 'note', code }
    }
    default:
      return null
  }
}
