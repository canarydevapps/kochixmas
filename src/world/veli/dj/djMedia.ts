import { LinearFilter, LinearMipmapLinearFilter, Texture, VideoTexture } from 'three'
import { imageIndexAt, parsePlaylist, PLAYLIST_FILE, PLAYLIST_FOLDER, type DjTrack } from './djPlaylist'

/**
 * The stage's media, shared by the screen (DjSetup, inside the Canvas) and the
 * PA (audio/djMusic, outside it). One module-level store, polled by version
 * number, so neither side subscribes to the other.
 *
 * Who moves the playlist on: the song itself when sound is on and the visitor
 * is in earshot (`ended`); otherwise a timer, so the wall still changes when
 * the world is muted.
 */

/** Seconds a track's pictures stay up when no audio is driving the playlist. */
const SILENT_TRACK_SECONDS = 90

type Store = {
  tracks: DjTrack[]
  index: number
  version: number
  requested: boolean
  audioDriving: boolean
  startedAt: number
  failed: Set<string>
}

const store: Store = {
  tracks: [],
  index: 0,
  version: 0,
  requested: false,
  audioDriving: false,
  startedAt: -1,
  failed: new Set(),
}

function baseUrl(): string {
  const env = (import.meta as unknown as { env?: { BASE_URL?: string } }).env
  const base = env?.BASE_URL ?? '/'
  return (base.endsWith('/') ? base : `${base}/`) + PLAYLIST_FOLDER
}

/** Fetch the manifest once, lazily. A missing or broken file is an empty list. */
export function requestPlaylist(): void {
  if (store.requested || typeof fetch !== 'function') return
  store.requested = true
  const base = baseUrl()
  void fetch(base + PLAYLIST_FILE, { cache: 'no-cache' })
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null)
    .then((json: unknown) => {
      const tracks = parsePlaylist(json, base)
      if (tracks.length === 0) return
      store.tracks = tracks
      store.index = 0
      store.startedAt = -1
      store.version++
    })
}

/** Bumps whenever the current track changes. Cheap to poll every frame. */
export function mediaVersion(): number {
  return store.version
}

/** The track that is up now, or null: null means the original fallback show. */
export function currentTrack(): DjTrack | null {
  if (store.tracks.length === 0 || store.failed.size >= store.tracks.length) return null
  return store.tracks[store.index % store.tracks.length] ?? null
}

/** Next playable track. */
export function advanceTrack(): void {
  const n = store.tracks.length
  if (n === 0) return
  for (let i = 1; i <= n; i++) {
    const next = (store.index + i) % n
    const t = store.tracks[next]
    if (t && !store.failed.has(t.audio)) {
      store.index = next
      break
    }
  }
  store.startedAt = -1
  store.version++
}

/** A file that will not load or decode: skip it for the rest of the visit. */
export function markTrackFailed(track: DjTrack): void {
  store.failed.add(track.audio)
  advanceTrack()
}

/** Set by the PA while a song is actually playing; stops the silent timer. */
export function setAudioDriving(on: boolean): void {
  store.audioDriving = on
}

/** The silent rotation. Called from the screen's frame loop with seconds. */
export function tickPlaylist(nowSeconds: number): void {
  if (store.audioDriving || store.tracks.length < 2) return
  if (store.startedAt < 0) store.startedAt = nowSeconds
  if (nowSeconds - store.startedAt > SILENT_TRACK_SECONDS) advanceTrack()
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
  dispose(): void
}

export function createMediaPicture(): MediaPicture {
  let version = -1
  let track: DjTrack | null = null
  let video: HTMLVideoElement | null = null
  let videoTexture: VideoTexture | null = null
  const images = new Map<string, Texture>()
  let aspect = 16 / 9
  let wasActive = false

  const release = (): void => {
    if (video) {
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
    img.src = url
    images.set(url, t)
    tex = t
    return tex
  }

  return {
    get aspect() {
      return aspect
    },
    update(active, beats) {
      if (typeof document === 'undefined') return null
      if (mediaVersion() !== version) {
        version = mediaVersion()
        track = currentTrack()
        release()
      }
      if (!active) {
        if (wasActive) release()
        wasActive = false
        return null
      }
      wasActive = true
      if (!track) return null

      if (track.video) {
        if (!video) {
          const v = document.createElement('video')
          v.muted = true
          v.loop = true
          v.playsInline = true
          v.preload = 'auto'
          v.crossOrigin = 'anonymous'
          v.src = track.video
          v.onerror = () => {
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

      const i = imageIndexAt(track, beats)
      if (i < 0) return null
      const url = track.images[i]
      if (!url) return null
      const tex = imageTexture(url)
      // Warm the next still a beat early so the cut is clean.
      const next = track.images[(i + 1) % track.images.length]
      if (next && next !== url && beats % 32 > 28) imageTexture(next)
      const img = tex.image as HTMLImageElement | undefined
      if (!img || !img.naturalWidth) return null
      aspect = img.naturalWidth / img.naturalHeight
      return tex
    },
    dispose: release,
  }
}
