/**
 * The people's portraits, kept between visits.
 *
 * WHY. A portrait is drawn in a throw-away WebGL context, and that draw waits
 * for the world's first frame (see `afterWorldFrame` in portraits.ts) — tens
 * of seconds on a slow laptop. Without a copy kept from last time, a returning
 * visitor's "Welcome back" card showed a flat colour stand-in for all of that
 * wait, which read as somebody else's face. With one, the picture of the
 * person they chose is there on the first paint.
 *
 * WHAT IS KEPT. One localStorage key holding every person's 128-pixel WebP as
 * a data URL (a few kilobytes each), under a SIGNATURE: the cache version plus
 * the framing the picture was drawn with. A record whose signature does not
 * match is ignored and replaced on the next draw, so changing the framing, or
 * bumping PORTRAIT_CACHE_VERSION when the figures' textures change, throws
 * every old picture away at once. Pictures are looked up by the person's id,
 * so choosing somebody else shows THEIR picture, never the old one.
 *
 * Pure apart from the storage handed in, so it is unit-tested in node
 * (tests/unit/avatarPortrait.test.ts).
 */

import { avatarPresetOrDefault } from '../../player/avatarPresets'

/** Bump when the figures' look changes (textures, meshes, the idle pose). */
export const PORTRAIT_CACHE_VERSION = 1

export const PORTRAIT_CACHE_KEY = 'canarymas.portraits'

/** How a portrait is drawn. Part of the signature: change any, redraw all. */
export interface PortraitFraming {
  /** Pixels on a side. */
  size: number
  /** Vertical field of view, degrees. */
  fov: number
  /** Frame centre, as a fraction of the figure's height. */
  centre: number
  /** Half the frame's height, as a fraction of the figure's height. */
  half: number
  /** Turn of the shoulders, radians. */
  yaw: number
}

/** The part of `Storage` this needs; a Map-backed stand-in in tests. */
export interface PortraitStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** Person id -> image URL. */
export type PortraitMap = ReadonlyMap<string, string>

interface StoredPortraits {
  sig: string
  items: Record<string, string>
}

export function portraitSignature(
  framing: PortraitFraming,
  version: number = PORTRAIT_CACHE_VERSION,
): string {
  return `v${version}|${framing.size}|${framing.fov}|${framing.centre}|${framing.half}|${framing.yaw}`
}

/** The page's localStorage, or null where it is blocked or absent (node). */
export function browserStorage(): PortraitStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** Everything kept under `signature`; empty when nothing usable is. */
export function readPortraitCache(
  storage: PortraitStorage | null,
  signature: string,
): Map<string, string> {
  const out = new Map<string, string>()
  if (storage === null) return out
  let raw: string | null = null
  try {
    raw = storage.getItem(PORTRAIT_CACHE_KEY)
  } catch {
    return out
  }
  if (raw === null) return out
  try {
    const stored = JSON.parse(raw) as Partial<StoredPortraits> | null
    if (stored === null || typeof stored !== 'object' || stored.sig !== signature) return out
    const items = stored.items
    if (typeof items !== 'object' || items === null) return out
    for (const [id, url] of Object.entries(items)) {
      // Only pictures: a hand-edited value must not become an <img src>.
      if (typeof url === 'string' && url.startsWith('data:image/')) out.set(id, url)
    }
  } catch {
    // Not JSON. Ignored; the next draw overwrites it.
  }
  return out
}

/** Replace the kept pictures with `portraits`, drawn under `signature`. */
export function writePortraitCache(
  storage: PortraitStorage | null,
  signature: string,
  portraits: PortraitMap,
): void {
  if (storage === null || portraits.size === 0) return
  const stored: StoredPortraits = { sig: signature, items: Object.fromEntries(portraits) }
  try {
    storage.setItem(PORTRAIT_CACHE_KEY, JSON.stringify(stored))
  } catch {
    // Quota or private mode: the pictures are simply drawn again next time.
  }
}

/** The ids in `wanted` that `portraits` has no picture for. */
export function missingPortraits(portraits: PortraitMap, wanted: readonly string[]): string[] {
  return wanted.filter((id) => !portraits.has(id))
}

/**
 * The picture for a chosen avatar id. Resolved exactly as the profile and the
 * world resolve it — a retired or unknown id is the person it stands for — so
 * the face on the card is always the figure the visitor walks in as.
 */
export function portraitFor(
  portraits: PortraitMap | null | 'failed',
  avatarId: string | null | undefined,
): string | undefined {
  if (portraits === null || portraits === 'failed') return undefined
  return portraits.get(avatarPresetOrDefault(avatarId).person)
}
