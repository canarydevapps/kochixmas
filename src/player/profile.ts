import { DEFAULT_AVATAR_ID, findAvatarPreset } from './avatarPresets'

/**
 * The visitor's saved identity: who they are and who they look like.
 *
 * WHY persist it at all: the client's complaint was being asked to type a name
 * on every visit. A returning visitor should get one button and be in the
 * world, so both halves of the identity have to survive a reload.
 *
 * WHY every read is defensive: localStorage is the least trustworthy input in a
 * browser. It throws outright in locked-down private modes, it can hold JSON
 * written by an older build of this app, and a user can edit it by hand. None
 * of that is allowed to stop someone getting into a fireworks show, so every
 * failure path here degrades to "act like a first visit".
 */

export type PlayerProfile = {
  name: string
  avatarId: string
  /** Epoch ms. Kept so a later build can expire or migrate stale profiles. */
  updatedAt: number
}

/**
 * One namespaced key for the whole profile. One key rather than three means a
 * read can never see a half-written identity (a name with someone else's
 * avatar), because localStorage writes a single string atomically.
 */
export const PROFILE_STORAGE_KEY = 'canarymas.player.profile'

export const NAME_MIN_LENGTH = 1
/**
 * Matches the field's own maxLength.
 *
 * Deliberately 16, matching MAX_NAME_LENGTH in src/net/protocol.ts. The wire
 * truncates at 16, so allowing 24 here would let someone type a name that
 * reads one way in this panel and another above their head for everyone else.
 * A name you cannot see yourself is a bug, not a feature, so the shorter of
 * the two limits wins. Change both or neither.
 */
export const NAME_MAX_LENGTH = 16

/**
 * Characters stripped from a name before it is stored or drawn.
 *
 * C0/C1 controls would break the name tag above the avatar's head; the
 * zero-width and bidi-override run is the classic trick for making a name
 * render as something other than what it is. Angle brackets go too, only
 * because protocol.ts strips them on the wire — leaving them in would mean the
 * name in this panel is not the name other visitors see.
 */
const UNSAFE_NAME_CHARS =
  // oxlint-disable-next-line no-control-regex -- stripping them is the point
  /[\u0000-\u001f\u007f-\u009f<>\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g

/**
 * Trim, de-fang and clamp. Pure and total: anything in, a safe string out,
 * possibly empty. The empty result is what the Enter button tests against.
 */
export function normalizeName(raw: string): string {
  return raw
    .replace(UNSAFE_NAME_CHARS, '')
    // Collapse runs of whitespace so "a     b" cannot be used to push a name
    // wide in the roster, and so a name of only spaces normalises to empty.
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NAME_MAX_LENGTH)
}

export function isValidName(raw: string): boolean {
  return normalizeName(raw).length >= NAME_MIN_LENGTH
}

/** Shape guard. Written out longhand because the value came from outside. */
function parseProfile(value: unknown): PlayerProfile | null {
  if (typeof value !== 'object' || value === null) return null

  const record = value as Record<string, unknown>

  const rawName = record.name
  if (typeof rawName !== 'string') return null
  const name = normalizeName(rawName)
  if (name.length < NAME_MIN_LENGTH) return null

  // An avatar that no longer ships (renamed preset, older build) falls back
  // rather than invalidating a perfectly good name.
  const rawAvatarId = record.avatarId
  const avatarId =
    typeof rawAvatarId === 'string' && findAvatarPreset(rawAvatarId) !== null
      ? rawAvatarId
      : DEFAULT_AVATAR_ID

  const rawUpdatedAt = record.updatedAt
  const updatedAt =
    typeof rawUpdatedAt === 'number' && Number.isFinite(rawUpdatedAt) ? rawUpdatedAt : 0

  return { name, avatarId, updatedAt }
}

/** Null means "we have nothing usable" — missing, blocked, or corrupt alike. */
export function loadProfile(): PlayerProfile | null {
  let stored: string | null = null
  try {
    stored = window.localStorage.getItem(PROFILE_STORAGE_KEY)
  } catch {
    // Storage disabled or partitioned. Treat it as a first visit.
    return null
  }
  if (stored === null) return null

  try {
    return parseProfile(JSON.parse(stored) as unknown)
  } catch {
    // Not JSON at all. Leave the bad value in place — clearing it could wipe a
    // key another tab is mid-write on, and it costs nothing to ignore.
    return null
  }
}

/**
 * Normalises, writes, and returns what it stored. Returns the profile even when
 * the write failed, so the current session still works with storage blocked —
 * the identity simply will not outlive the tab.
 */
export function saveProfile(name: string, avatarId: string): PlayerProfile {
  const profile: PlayerProfile = {
    name: normalizeName(name),
    avatarId: findAvatarPreset(avatarId) !== null ? avatarId : DEFAULT_AVATAR_ID,
    updatedAt: Date.now(),
  }

  try {
    window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile))
  } catch {
    // Quota, private mode, or storage turned off. Not worth telling anyone.
  }

  return profile
}

export function clearProfile(): void {
  try {
    window.localStorage.removeItem(PROFILE_STORAGE_KEY)
  } catch {
    // Nothing to do — if we cannot remove it we cannot have written it either.
  }
}
