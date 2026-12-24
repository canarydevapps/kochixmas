/**
 * Friends on the wire — client half.
 *
 * KEEP IN LOCKSTEP with server/friends.mjs (the full message catalogue lives
 * there). tests/unit/friends.contract.test.ts imports both halves and feeds the
 * server's own frames to the decoder below.
 *
 * These frames ride the room socket but are kept out of the shared MSG table:
 * useRoom hands any frame its own decoder does not know to `friendChannel`,
 * which hands it here.
 */

import { dequantPos } from '../../net/protocol'

export const FRIEND_MSG = {
  INVITE: 'fi',
  CODE: 'fc',
  ADDED: 'fa',
  GONE: 'fx',
  POSITIONS: 'fp',
  MEET: 'fm',
  ERROR: 'fe',
} as const

export const INVITE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz'
export const INVITE_CODE_LENGTH = 7
export const MEET_SPOTS = ['tree'] as const
export type MeetSpot = (typeof MEET_SPOTS)[number]
export const MEET_COOLDOWN_MS = 8000

/** The URL parameter an invite link carries. Opaque: nothing personal in it. */
export const INVITE_PARAM = 'join'

const CODE_PATTERN = new RegExp(`^[${INVITE_ALPHABET}]{${INVITE_CODE_LENGTH}}$`)

/** Exactly the shape the server mints, or null. */
export function sanitizeInviteCode(value: unknown): string | null {
  if (typeof value !== 'string' || value.length !== INVITE_CODE_LENGTH) return null
  return CODE_PATTERN.test(value) ? value : null
}

/** The link a friend opens: this page, with only the invite code on it. */
export function inviteLinkFor(code: string, href: string): string | null {
  if (sanitizeInviteCode(code) === null) return null
  try {
    const url = new URL(href)
    // Drop everything else (an old ?room=, a debug flag, a hash): the code is
    // all a friend needs and all we are willing to put in a shared link.
    url.search = ''
    url.hash = ''
    url.searchParams.set(INVITE_PARAM, code)
    return url.toString()
  } catch {
    return null
  }
}

export type FriendFrame =
  | { kind: 'code'; code: string }
  | {
      kind: 'added'
      selfId: string
      friends: { id: string; name: string }[]
      replace: boolean
      joined: boolean
    }
  | { kind: 'gone'; id: string }
  | { kind: 'positions'; rows: { id: string; x: number; z: number }[] }
  | { kind: 'meet'; from: string; spot: MeetSpot; delivered: number | null }
  | { kind: 'error'; code: 'gone' | 'busy' }

const MAX_ROWS = 64

function asId(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= 32 ? value : null
}

/**
 * Parses a friend frame, or returns null for anything else. Never throws:
 * this runs on whatever a public socket delivers.
 */
export function decodeFriendFrame(data: string): FriendFrame | null {
  // Cheap reject before a parse: every friend frame starts {"t":"f
  if (typeof data !== 'string' || data.length > 16_384 || !data.startsWith('{"t":"f')) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(data)
  } catch {
    return null
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const raw = parsed as Record<string, unknown>

  switch (raw.t) {
    case FRIEND_MSG.CODE: {
      const code = sanitizeInviteCode(raw.c)
      return code === null ? null : { kind: 'code', code }
    }
    case FRIEND_MSG.ADDED: {
      const selfId = asId(raw.s)
      if (selfId === null || !Array.isArray(raw.p)) return null
      const friends: { id: string; name: string }[] = []
      for (const entry of raw.p.slice(0, MAX_ROWS)) {
        if (!Array.isArray(entry)) continue
        const id = asId(entry[0])
        if (id === null || id === selfId) continue
        friends.push({ id, name: typeof entry[1] === 'string' ? entry[1].slice(0, 32) : '' })
      }
      return { kind: 'added', selfId, friends, replace: raw.r === 1, joined: raw.j === 1 }
    }
    case FRIEND_MSG.GONE: {
      const id = asId(raw.i)
      return id === null ? null : { kind: 'gone', id }
    }
    case FRIEND_MSG.POSITIONS: {
      if (!Array.isArray(raw.p)) return null
      const rows: { id: string; x: number; z: number }[] = []
      for (const entry of raw.p.slice(0, MAX_ROWS)) {
        if (!Array.isArray(entry)) continue
        const id = asId(entry[0])
        const x = entry[1]
        const z = entry[2]
        if (id === null || typeof x !== 'number' || typeof z !== 'number') continue
        if (!Number.isFinite(x) || !Number.isFinite(z)) continue
        rows.push({ id, x: dequantPos(x), z: dequantPos(z) })
      }
      return { kind: 'positions', rows }
    }
    case FRIEND_MSG.MEET: {
      const from = asId(raw.i)
      const spot = MEET_SPOTS.find((known) => known === raw.k)
      if (from === null || spot === undefined) return null
      const delivered =
        typeof raw.n === 'number' && Number.isInteger(raw.n) && raw.n >= 0 ? raw.n : null
      return { kind: 'meet', from, spot, delivered }
    }
    case FRIEND_MSG.ERROR: {
      return { kind: 'error', code: raw.c === 'busy' ? 'busy' : 'gone' }
    }
    default:
      return null
  }
}

export function encodeInviteRequest(): string {
  return JSON.stringify({ t: FRIEND_MSG.INVITE })
}

export function encodeMeetRequest(spot: MeetSpot): string {
  return JSON.stringify({ t: FRIEND_MSG.MEET, k: spot })
}
