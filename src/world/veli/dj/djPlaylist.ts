/**
 * The big stage's playlist: songs, pictures and short video loops the owner
 * drops into `public/media/dj/` and lists in `public/media/dj/playlist.json`.
 *
 * NOTHING IS BUNDLED. Film songs and movie stills are copyrighted, so this
 * project ships an EMPTY list and the stage falls back to its own original
 * visuals (videoWall.ts) and its own synthesised set (audio/djMusic.ts). Only
 * files the owner has the rights to belong in that folder. See its README.md.
 *
 * This file is pure: parsing and validation only, so it runs in Node tests.
 * Bad entries are skipped one by one, never the whole list.
 */

export type DjTrack = {
  /** Shown in the title strip along the bottom of the LED wall. */
  readonly title: string
  /** The song's name in Malayalam (`title_ml`), for the wall's title card. */
  readonly titleMl: string | null
  /** The song's name in English (`title_en`, else `title`). */
  readonly titleEn: string
  /** Who it is by (`artist`). */
  readonly artist: string | null
  /** URL of the song (mp3 / ogg / m4a / aac / wav / opus). */
  readonly audio: string
  /** Stills for the wall, cycled every eight bars. May be empty. */
  readonly images: readonly string[]
  /** A short muted loop (mp4 / webm) for the wall; wins over images. */
  readonly video: string | null
  /** Tempo, so the lights and screens land on the song's own kick. */
  readonly bpm: number | null
  /** Seconds from the start of the file to its first downbeat. */
  readonly offset: number
}

export const PLAYLIST_FOLDER = 'media/dj/'
export const PLAYLIST_FILE = 'playlist.json'
export const MAX_TRACKS = 200
const MAX_IMAGES = 8

const AUDIO_EXT = /\.(mp3|ogg|oga|m4a|aac|wav|opus)$/i
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif)$/i
const VIDEO_EXT = /\.(mp4|webm|m4v)$/i

/**
 * A file name or path INSIDE the media folder, resolved against `base`.
 * Local files only: no scheme (http:, data:, javascript:), no `..`, no `//`.
 * Returns null for anything else.
 */
export function resolveMediaPath(value: unknown, base: string, ext: RegExp): string | null {
  if (typeof value !== 'string') return null
  const raw = value.trim().replace(/\\/g, '/')
  if (raw.length === 0 || raw.length > 300) return null
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) return null
  const path = raw.replace(/^\/+/, '')
  if (path.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')) return null
  // Match the extension on the path without a query or fragment.
  if (!ext.test(path.replace(/[?#].*$/, ''))) return null
  const prefix = base.endsWith('/') ? base : `${base}/`
  return prefix + path.split('/').map(encodeURIComponent).join('/')
}

function titleFromFile(path: string): string {
  const name = decodeURIComponent(path.split('/').pop() ?? path).replace(/\.[^.]+$/, '')
  return name.replace(/[_-]+/g, ' ').trim() || 'Untitled'
}

/** One manifest entry, or null if it cannot be played. */
export function parseTrack(entry: unknown, base: string): DjTrack | null {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null
  const e = entry as Record<string, unknown>
  const audio = resolveMediaPath(e.audio, base, AUDIO_EXT)
  if (!audio) return null

  const rawImages = Array.isArray(e.images) ? e.images : e.image !== undefined ? [e.image] : []
  const images: string[] = []
  for (const img of rawImages) {
    const url = resolveMediaPath(img, base, IMAGE_EXT)
    if (url && images.length < MAX_IMAGES) images.push(url)
  }
  const video = resolveMediaPath(e.video, base, VIDEO_EXT)

  const bpmRaw = typeof e.bpm === 'number' ? e.bpm : Number.NaN
  const bpm = Number.isFinite(bpmRaw) && bpmRaw >= 40 && bpmRaw <= 240 ? bpmRaw : null
  const offsetRaw = typeof e.offset === 'number' ? e.offset : 0
  const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 && offsetRaw < 60 ? offsetRaw : 0

  const text = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 120) : '')
  const titleEn = text(e.title_en) || text(e.title) || titleFromFile(audio).slice(0, 120)
  const titleMl = text(e.title_ml) || null
  const artist = text(e.artist) || null
  const title = text(e.title) || titleEn

  return { title, titleMl, titleEn, artist, audio, images, video, bpm, offset }
}

/**
 * The whole manifest. Accepts `{ "tracks": [...] }` or a bare array; anything
 * else (a missing file served as the app's index.html, broken JSON already
 * caught by the caller, `null`) is an empty list, which means "fallback".
 */
export function parsePlaylist(json: unknown, base = `/${PLAYLIST_FOLDER}`): DjTrack[] {
  const list = Array.isArray(json)
    ? json
    : typeof json === 'object' && json !== null && Array.isArray((json as { tracks?: unknown }).tracks)
      ? (json as { tracks: unknown[] }).tracks
      : []
  const out: DjTrack[] = []
  for (const entry of list) {
    if (out.length >= MAX_TRACKS) break
    const track = parseTrack(entry, base)
    if (track) out.push(track)
  }
  return out
}

/**
 * The LED wall's "now playing" strip for a song: the Malayalam and English
 * titles on one line (each drawn whole, see src/lib/malayalamText.ts), and
 * the artist under it.
 */
export function trackWallTitle(track: DjTrack): { title: string; sub: string } {
  return {
    title: track.titleMl ? `${track.titleMl}  ·  ${track.titleEn}` : track.titleEn,
    sub: track.artist ?? track.titleEn,
  }
}

/** Which still of a track is up at `beats`: a new one every eight bars. */
export function imageIndexAt(track: DjTrack, beats: number): number {
  const n = track.images.length
  if (n === 0) return -1
  const slot = Math.floor(Math.max(0, beats) / 32)
  return slot % n
}

/** Where the playing track is on the beat grid, for `BeatClock.follow`. */
export function trackBeats(track: DjTrack, seconds: number): number | null {
  if (track.bpm === null) return null
  return ((seconds - track.offset) * track.bpm) / 60
}

/* ------------------------------------------------- the shared schedule --- */

/** Seconds a playlist song crossfades into the next. */
export const PLAYLIST_CROSSFADE = 3
/** The shortest turn a track gets, seconds, however short the file. */
const MIN_SLOT = 4

export type PlaylistPosition = {
  /** Index into the track list. */
  readonly index: number
  /** Seconds into that track's file. */
  readonly seconds: number
  /**
   * Which turn this is, counted from the epoch: changes at every hand-over,
   * even when the list is one song looping, so the PA knows to crossfade.
   */
  readonly slot: number
}

/**
 * WHERE THE PLAYLIST IS at world time `nowMs` (serverNow()). The list loops
 * forever from the Unix epoch on the WORLD clock, each track holding the floor
 * for its length less the crossfade, so the same files and the same clock put
 * every visitor on the same song at the same second, however late they arrive.
 * Like a radio station: joining mid-song plays from the middle.
 *
 * `durations[i]` is track i's length in seconds; anything that is not a
 * positive finite number (a missing or broken file) is skipped. Null when
 * nothing is playable, which means the original set.
 */
export function playlistPositionAt(
  durations: readonly (number | null | undefined)[],
  nowMs: number,
  crossfade = PLAYLIST_CROSSFADE,
): PlaylistPosition | null {
  const slots = durations.map((d) =>
    typeof d === 'number' && Number.isFinite(d) && d > 0 ? Math.max(MIN_SLOT, d - crossfade) : 0,
  )
  const playable = slots.filter((s) => s > 0).length
  const total = slots.reduce((a, b) => a + b, 0)
  if (playable === 0 || !(total > 0) || !Number.isFinite(nowMs)) return null
  const now = nowMs / 1000
  const cycle = Math.floor(now / total)
  let t = now - cycle * total
  let turn = 0
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i] ?? 0
    if (s <= 0) continue
    if (t < s || turn === playable - 1) {
      return { index: i, seconds: Math.max(0, Math.min(t, s)), slot: cycle * playable + turn }
    }
    t -= s
    turn++
  }
  return null
}
