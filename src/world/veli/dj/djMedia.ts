import { LinearFilter, LinearMipmapLinearFilter, Texture, VideoTexture } from 'three'
import { serverNow } from '../../../net/serverClock'
import {
  imageIndexAt,
  parsePlaylist,
  playlistPositionAt,
  PLAYLIST_FILE,
  PLAYLIST_FOLDER,
  type DjTrack,
  type PlaylistPosition,
} from './djPlaylist'

/**
 * The stage's media, shared by the screen (DjSetup, inside the Canvas) and the
 * PA (audio/djMusic, outside it). One module-level store, polled by version
 * number, so neither side subscribes to the other.
 *
 * WHO DECIDES WHAT PLAYS: the WORLD clock. Once every song's length is known
 * (a metadata-only probe of each file), `playlistPositionAt(durations,
 * serverNow())` names the song and the second for everybody at once, muted or
 * not, near the stage or not. Nobody's playback moves the list on, so two
 * people standing at the barrier hear the same bar.
 *
 * A file that will not load (missing, wrong type, will not decode) has no
 * length and is skipped. If none loads, `currentTrack()` is null and the
 * stage plays its original synthesised set.
 */

/** A file's length in seconds, or null if it cannot be loaded. */
export type DurationProbe = (url: string) => Promise<number | null>

/** Files probed at once, so a long list does not flood the connection. */
const PROBE_CONCURRENCY = 4
/** Give up on one file's metadata after this long. */
const PROBE_TIMEOUT_MS = 30_000

type Store = {
  tracks: DjTrack[]
  /** Seconds per track; null = will not load; undefined = still probing. */
  durations: (number | null | undefined)[]
  ready: boolean
  index: number
  slot: number
  version: number
  requested: boolean
}

const store: Store = {
  tracks: [],
  durations: [],
  ready: false,
  index: -1,
  slot: -1,
  version: 0,
  requested: false,
}

function baseUrl(): string {
  const env = (import.meta as unknown as { env?: { BASE_URL?: string } }).env
  const base = env?.BASE_URL ?? '/'
  return (base.endsWith('/') ? base : `${base}/`) + PLAYLIST_FOLDER
}

/** The browser's probe: load only the file's header and read its duration. */
export const audioDurationProbe: DurationProbe = (url) =>
  new Promise((resolve) => {
    if (typeof Audio === 'undefined') {
      resolve(null)
      return
    }
    const el = new Audio()
    el.preload = 'metadata'
    let done = false
    const finish = (value: number | null): void => {
      if (done) return
      done = true
      window.clearTimeout(timer)
      el.onloadedmetadata = null
      el.onerror = null
      el.removeAttribute('src')
      el.load()
      resolve(value)
    }
    const timer = window.setTimeout(() => finish(null), PROBE_TIMEOUT_MS)
    el.onloadedmetadata = () => finish(Number.isFinite(el.duration) && el.duration > 0 ? el.duration : null)
    el.onerror = () => finish(null)
    el.src = url
  })

async function probeAll(tracks: readonly DjTrack[], probe: DurationProbe): Promise<(number | null)[]> {
  const out: (number | null)[] = tracks.map(() => null)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < tracks.length) {
      const i = next++
      const track = tracks[i]
      if (!track) continue
      try {
        const d = await probe(track.audio)
        out[i] = typeof d === 'number' && Number.isFinite(d) && d > 0 ? d : null
      } catch {
        out[i] = null
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PROBE_CONCURRENCY, tracks.length) }, worker))
  return out
}

export type PlaylistRequest = {
  /** Folder URL holding playlist.json; defaults to the app's media/dj/. */
  readonly base?: string
  /** How a file's length is read; defaults to an <audio> metadata load. */
  readonly probe?: DurationProbe
}

/**
 * Fetch the manifest once, lazily, then measure every song. A missing or
 * broken manifest is an empty list (the original set). Resolves when done.
 */
export function requestPlaylist(options: PlaylistRequest = {}): Promise<void> {
  if (store.requested || typeof fetch !== 'function') return Promise.resolve()
  store.requested = true
  const base = options.base ?? baseUrl()
  const probe = options.probe ?? audioDurationProbe
  return fetch(base + PLAYLIST_FILE, { cache: 'no-cache' })
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null)
    .then(async (json: unknown) => {
      const tracks = parsePlaylist(json, base)
      if (tracks.length === 0) return
      store.tracks = tracks
      store.durations = tracks.map(() => undefined)
      const durations = await probeAll(tracks, probe)
      // Keep anything marked failed while we were probing.
      store.durations = durations.map((d, i) => (store.durations[i] === null ? null : d))
      store.ready = true
      store.index = -1
      store.slot = -1
      store.version++
    })
}

/** Bumps whenever the current track changes. Cheap to poll every frame. */
export function mediaVersion(): number {
  return store.version
}

/**
 * Where the shared playlist is now: the track, the second into its file and
 * the turn. Null means the original fallback set (no list, still measuring,
 * or nothing in it will load). Also bumps `mediaVersion` on a new track.
 */
export function currentPlayback(nowMs: number = serverNow()): (PlaylistPosition & { track: DjTrack }) | null {
  if (!store.ready || store.tracks.length === 0) return null
  const pos = playlistPositionAt(store.durations, nowMs)
  const track = pos ? store.tracks[pos.index] : undefined
  if (!pos || !track) {
    if (store.index !== -1) {
      store.index = -1
      store.slot = -1
      store.version++
    }
    return null
  }
  if (pos.index !== store.index) {
    store.index = pos.index
    store.version++
  }
  store.slot = pos.slot
  return { ...pos, track }
}

/** The track that is up now, or null: null means the original fallback show. */
export function currentTrack(nowMs: number = serverNow()): DjTrack | null {
  return currentPlayback(nowMs)?.track ?? null
}

/**
 * A file that would not load or decode while playing: drop it from this
 * visitor's schedule. (Every visitor's own probe drops it the same way.)
 */
export function markTrackFailed(track: DjTrack): void {
  const i = store.tracks.indexOf(track)
  if (i < 0 || store.durations[i] === null) return
  store.durations[i] = null
  store.version++
}

/**
 * The screen's frame hook: keeps `mediaVersion` moving with the world clock
 * when no audio is running (muted, out of earshot). The argument is ignored;
 * the schedule is on serverNow().
 */
export function tickPlaylist(_nowSeconds?: number): void {
  currentPlayback()
}

/** Tests only: forget the manifest so another can be loaded. */
export function resetPlaylistForTests(): void {
  store.tracks = []
  store.durations = []
  store.ready = false
  store.index = -1
  store.slot = -1
  store.version++
  store.requested = false
}

/* ------------------------------------------------------ wall textures --- */

/**
 * Loads the current track's picture for the LED wall, ONLY while `active`
 * (the visitor is near or the stage is in view) and lets go of it otherwise:
 * video paused and unloaded, textures disposed. Never throws.
 */
export type MediaPicture = {
  /** The texture to show, or null for the fallback show. */
  update(active: boolean, beats: number): Texture | null
  /** Width / height of what `update` returned. */
  readonly aspect: number
  /**
   * True when the track HAS pictures but none of them will load (a missing
   * cover or video): the screen then shows a generated title card instead.
   */
  readonly broken: boolean
  dispose(): void
}

export function createMediaPicture(): MediaPicture {
  let version = -1
  let track: DjTrack | null = null
  let video: HTMLVideoElement | null = null
  let videoTexture: VideoTexture | null = null
  const images = new Map<string, Texture>()
  /** Files of this track that failed to load: never retried for this track. */
  const failed = new Set<string>()
  let aspect = 16 / 9
  let wasActive = false

  const release = (): void => {
    if (video) {
      video.onerror = null
      video.pause()
      video.removeAttribute('src')
      video.load()
      video = null
    }
    videoTexture?.dispose()
    videoTexture = null
    for (const t of images.values()) t.dispose()
    images.clear()
  }

  const imageTexture = (url: string): Texture => {
    let tex = images.get(url)
    if (tex) return tex
    const t = new Texture()
    t.generateMipmaps = true
    t.minFilter = LinearMipmapLinearFilter
    t.magFilter = LinearFilter
    t.anisotropy = 8
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      t.image = img
      t.needsUpdate = true
    }
    img.onerror = () => {
      failed.add(url)
    }
    img.src = url
    images.set(url, t)
    tex = t
    return tex
  }

  return {
    get aspect() {
      return aspect
    },
    get broken() {
      if (!track) return false
      if (track.video) return failed.has(track.video) && track.images.every((u) => failed.has(u))
      return track.images.length > 0 && track.images.every((u) => failed.has(u))
    },
    update(active, beats) {
      if (typeof document === 'undefined') return null
      if (mediaVersion() !== version) {
        // Read the track FIRST: reading it can itself bump the version.
        track = currentTrack()
        version = mediaVersion()
        release()
        failed.clear()
      }
      if (!active) {
        if (wasActive) release()
        wasActive = false
        return null
      }
      wasActive = true
      if (!track) return null

      if (track.video && !failed.has(track.video)) {
        if (!video) {
          const v = document.createElement('video')
          v.muted = true
          v.loop = true
          v.playsInline = true
          v.preload = 'auto'
          v.crossOrigin = 'anonymous'
          v.src = track.video
          const src = track.video
          v.onerror = () => {
            // Missing or unplayable: fall back to the stills (or the card).
            failed.add(src)
            release()
          }
          void v.play().catch(() => {})
          video = v
          videoTexture = new VideoTexture(v)
          videoTexture.minFilter = LinearFilter
          videoTexture.magFilter = LinearFilter
        }
        if (video.videoWidth > 0) aspect = video.videoWidth / video.videoHeight
        if (video.paused) void video.play().catch(() => {})
        return video.readyState >= 2 ? videoTexture : null
      }

      // Stills that loaded (or have not failed yet): a missing one is skipped.
      const stills = failed.size === 0 ? track.images : track.images.filter((u) => !failed.has(u))
      const i = imageIndexAt(stills === track.images ? track : { ...track, images: stills }, beats)
      if (i < 0) return null
      const url = stills[i]
      if (!url) return null
      const tex = imageTexture(url)
      // Warm the next still a beat early so the cut is clean.
      const next = stills[(i + 1) % stills.length]
      if (next && next !== url && beats % 32 > 28) imageTexture(next)
      const img = tex.image as HTMLImageElement | undefined
      if (!img || !img.naturalWidth) return null
      aspect = img.naturalWidth / img.naturalHeight
      return tex
    },
    dispose: release,
  }
}
