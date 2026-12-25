/**
 * THE PHONE FRAMING.
 *
 * The owner's note: "in phone view the camera feels too zoomed in; make it a bit
 * farther from the person". On a portrait phone the vertical FOV of 55 degrees
 * is only ~27 degrees ACROSS (390 x 844), so the desktop boom of 3.6 m fills
 * the frame with the avatar's back. A phone therefore gets its own resting
 * framing: a longer boom, a slightly higher lens and aim (the avatar sits in the
 * lower-middle of the frame), a smaller shoulder truck (0.45 m is a third of the
 * half-width of a portrait frame), and in portrait a few degrees more FOV.
 *
 * Desktop is untouched: its profile overrides nothing.
 *
 * Selection is by the viewport and the primary pointer, never the user agent:
 *   - no coarse (touch) pointer          -> desktop, whatever the window size;
 *   - touch, taller than wide            -> phone-portrait (a tablet held
 *     upright too: its view across is just as narrow);
 *   - touch, wider than tall, short side <= PHONE_SHORT_SIDE -> phone-landscape;
 *   - touch, wider than tall, bigger     -> desktop (a tablet on its side or a
 *     touchscreen laptop already has a desktop-shaped frame).
 *
 * The collision is unchanged and still applies: the boom is still swept by
 * `obstacles.ts`, the mesh ray and the body cut, so a longer boom only means
 * the lens has further to come in when a stall is behind you. Every boom here
 * (rest + sprint + zoom, capped at `maxDistance`) stays well inside the 14 m
 * obstacle window the controller keeps live.
 *
 * Pure numbers, no React and no DOM at import: tested in plain node. The DOM
 * reading is in `readCameraViewport`/`subscribeCameraViewport`, guarded for SSR
 * and node.
 */

import type { FollowCameraConfig } from './followCamera'

export type CameraProfile = 'desktop' | 'phone-portrait' | 'phone-landscape'

export type CameraViewport = {
  /** CSS pixels. */
  width: number
  height: number
  /** The primary pointer is a finger (`(pointer: coarse)`). */
  coarse: boolean
}

/** Phone framing overrides: only these keys of the follow camera change. */
export type PhoneCameraOverrides = Pick<
  FollowCameraConfig,
  'distance' | 'maxDistance' | 'pitch' | 'aimHeight' | 'shoulderOffset' | 'fov'
>

/**
 * THE TUNING. Desktop for reference: distance 3.6, max 9, pitch 0.20 rad,
 * aim 1.22 m, shoulder 0.45 m, fov 55 deg. Lens height over the feet at rest
 * (aim + boom * sin pitch): desktop 1.94 m, portrait 2.74 m, landscape 2.52 m.
 */
export const PHONE_CAMERA = {
  /** A landscape viewport whose short side is at most this (CSS px) is a phone. */
  shortSide: 600,
  portrait: {
    distance: 5.2, // +44 %
    maxDistance: 10,
    pitch: 0.26,
    aimHeight: 1.4,
    shoulderOffset: 0.2,
    fov: 61,
  } satisfies PhoneCameraOverrides,
  landscape: {
    distance: 4.9, // +36 %
    maxDistance: 10,
    pitch: 0.24,
    aimHeight: 1.35,
    shoulderOffset: 0.35,
    fov: 55,
  } satisfies PhoneCameraOverrides,
  /**
   * Boat chase views (ferry 18 m, yacht 8 m) are pulled back by this much on a
   * phone, capped at their own `maxDistance`.
   */
  chaseScale: 1.2,
  /**
   * ...but only a chase that is allowed to reach at least this far out. The
   * Flash Tower seat's chase is boxed in by its own lattice (3.5 m, max 3.7) and
   * must not be lengthened, so anything with a short leash is left alone.
   */
  chaseOpenBoom: 10,
} as const

export const PHONE_SHORT_SIDE = PHONE_CAMERA.shortSide

export function cameraProfileFor(viewport: CameraViewport): CameraProfile {
  const { width, height, coarse } = viewport
  if (!coarse || !(width > 0) || !(height > 0)) return 'desktop'
  if (height > width) return 'phone-portrait'
  if (Math.min(width, height) <= PHONE_CAMERA.shortSide) return 'phone-landscape'
  return 'desktop'
}

const NO_OVERRIDES: Partial<FollowCameraConfig> = Object.freeze({})

/** The follow-camera keys a profile changes. Desktop: none. */
export function cameraOverridesFor(profile: CameraProfile): Partial<FollowCameraConfig> {
  if (profile === 'phone-portrait') return PHONE_CAMERA.portrait
  if (profile === 'phone-landscape') return PHONE_CAMERA.landscape
  return NO_OVERRIDES
}

/**
 * Pull an open-water chase view back on a phone. Mutates and returns `cfg`
 * (the controller's per-frame chase settings, so nothing allocates).
 */
export function pullBackChase<T extends FollowCameraConfig>(cfg: T, profile: CameraProfile): T {
  if (profile === 'desktop') return cfg
  if (!(cfg.maxDistance >= PHONE_CAMERA.chaseOpenBoom)) return cfg
  cfg.distance = Math.min(cfg.maxDistance, cfg.distance * PHONE_CAMERA.chaseScale)
  return cfg
}

/* --------------------------------------------------------------- the DOM --- */

const COARSE = '(pointer: coarse)'

export function readCameraViewport(): CameraViewport {
  if (typeof window === 'undefined') return { width: 0, height: 0, coarse: false }
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    coarse: typeof window.matchMedia === 'function' && window.matchMedia(COARSE).matches,
  }
}

/** The live profile, for `useSyncExternalStore`: a string, so a stable snapshot. */
export function readCameraProfile(): CameraProfile {
  return cameraProfileFor(readCameraViewport())
}

/** Re-read on resize, orientation change, and a pointer change (keyboard case on/off). */
export function subscribeCameraViewport(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener('resize', onChange)
  window.addEventListener('orientationchange', onChange)
  const query = typeof window.matchMedia === 'function' ? window.matchMedia(COARSE) : null
  query?.addEventListener?.('change', onChange)
  return () => {
    window.removeEventListener('resize', onChange)
    window.removeEventListener('orientationchange', onChange)
    query?.removeEventListener?.('change', onChange)
  }
}
