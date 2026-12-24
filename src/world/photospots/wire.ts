/**
 * Group photo countdown on the wire — client half.
 *
 * KEEP IN LOCKSTEP WITH server/photospots.mjs (tag, keys, limits). The tag is
 * also listed in MSG in src/net/protocol.ts and server/protocol.mjs.
 *
 *   -> ph  {t:'ph', s:spotIndex}
 *          "I started a countdown at this spot." Sent once per press.
 *   <- ph  {t:'ph', s:spotIndex, n:serverTimeMs, i:starterId}
 *          Someone near that spot started one at server time `n`. Sent to the
 *          other players near the spot, never back to the starter.
 *
 * The server allows one countdown per spot per room every
 * GROUP_PHOTO_COOLDOWN_MS, and one per player in the same window, and only from
 * a player standing near the spot. A refused start is dropped silently: the
 * starter's own countdown still runs and still takes their photo, they just
 * were not first.
 *
 * Only a spot index travels. The picture never leaves the device.
 */

export const GROUP_PHOTO_TAG = 'ph'
export const GROUP_PHOTO_COUNTDOWN_MS = 3000
export const GROUP_PHOTO_COOLDOWN_MS = 10_000

export type GroupPhotoMessage = {
  kind: 'groupPhoto'
  spot: number
  /** Server clock, ms. */
  startedAt: number
  from: string
}

/** Cheap test on the raw frame, before anyone parses it. The server always
 *  writes the tag first (JSON.stringify keeps insertion order). */
export function isGroupPhotoFrame(data: string): boolean {
  return data.startsWith('{"t":"ph"')
}

/** Parses a raw frame already known to be ours. Null when unusable. */
export function parseGroupPhotoFrame(data: string, spotCount: number): GroupPhotoMessage | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(data)
  } catch {
    return null
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const raw = parsed as Record<string, unknown>
  if (raw.t !== GROUP_PHOTO_TAG) return null
  return decodeGroupPhoto(raw, spotCount)
}

export function encodeGroupPhoto(spot: number): string {
  return JSON.stringify({ t: GROUP_PHOTO_TAG, s: spot })
}

/** Never throws; anything off the socket that is not exactly this shape is
 *  dropped. `spotCount` bounds the index. */
export function decodeGroupPhoto(
  raw: Record<string, unknown>,
  spotCount: number,
): GroupPhotoMessage | null {
  const spot = raw.s
  const startedAt = raw.n
  const from = raw.i
  if (typeof spot !== 'number' || !Number.isInteger(spot) || spot < 0 || spot >= spotCount) {
    return null
  }
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt)) return null
  if (typeof from !== 'string' || from.length === 0 || from.length > 64) return null
  return { kind: 'groupPhoto', spot, startedAt, from }
}
