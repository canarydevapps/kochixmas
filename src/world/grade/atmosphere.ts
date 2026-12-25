import { lookForHour, type LookName } from '../look'

/**
 * THE AIR. Every number that decides how much haze sits between the camera
 * and the world, per fixed look, in one place. Tune here and nowhere else.
 *
 * Fog is three's LINEAR fog, `fogFactor = smoothstep(near, far, depth)`:
 * nothing at all inside `near`, the fog colour (the sky at the horizon, see
 * SkyDome) at `far` and beyond. It stays linear ON PURPOSE -- switching to
 * FogExp2 changes every built-in shader's program key, which shaderWarmup
 * would then have to cover again. Changing these numbers is a uniform update
 * and compiles nothing.
 *
 * WHY THEY MOVED. The owner: "too smoky -- keep it, but make nearer things
 * more visible and move the smoke farther out, like the clouds." At the old
 * 140/380 the fog was already 16% at 200 m, 50% at 260 m and 74% at 300 m,
 * so the far side of the festival, the bridge and the stage wall stood in a
 * pale (by day) or grey-blue (by night) wash from wherever the player stood.
 * Now the whole site is crisp from anywhere on it and the haze is pushed out
 * over the open sea, where it reads as distance, the way the clouds do.
 *
 *   fog at       200 m   260 m   300 m   360 m   450 m   550 m
 *   old 140/380   16%     50%     74%     98%    100%    100%   (every look)
 *   day 260/660    0%      0%      3%     16%     46%     81%
 *   eve 240/640    0%      1%      6%     22%     54%     87%
 *   ngt 240/620    0%      1%      7%     24%     58%     91%
 *
 * THE ONE HARD LIMIT. `far` must stay inside the camera's far plane (700 m,
 * App.tsx) with room to spare, so the horizon sea is fully fogged -- the
 * same colour as the sky dome's horizon -- before it is clipped. Past that,
 * the clip line shows as a hard edge across the sea. The land itself is a
 * 270 x 340 m island inside open water (city/extent.ts), so there is no
 * terrain corner left for the fog to hide.
 */

export type FogRange = {
  /** Metres from the camera where fog begins. Clear inside this. */
  readonly near: number
  /** Metres where everything is the fog colour. Keep below CAMERA_FAR. */
  readonly far: number
}

/** The camera's far plane (App.tsx). `far` must stay under it. */
export const CAMERA_FAR = 700

/** Margin `far` keeps inside the camera's far plane. */
export const FAR_PLANE_MARGIN = 30

export const FOG: Readonly<Record<LookName, FogRange>> = {
  // By day the fog colour is the pale sky, so any fog reads as a white wash:
  // the clearest of the three.
  day: { near: 260, far: 660 },
  // The sunset keeps a little more of its orange haze; that IS the look.
  evening: { near: 240, far: 640 },
  // The night haze is lamp light in dust, lighter than the sky. Kept a touch
  // closer so the far sea still melts into it under the stars.
  night: { near: 240, far: 620 },
}

/** How fogged a surface `depth` metres away is, 0..1: three's linear fog. */
export function fogAt(range: FogRange, depth: number): number {
  const t = Math.min(Math.max((depth - range.near) / (range.far - range.near), 0), 1)
  return t * t * (3 - 2 * t)
}

/** The fog for a daylight preset, keyed by its hour (see look.ts). */
export function fogForHour(hour: number): FogRange {
  return FOG[lookForHour(hour)]
}

/**
 * How high above the horizon the sky dome is still the fog colour before it
 * has fully become the sky, as the y of a unit direction (0.35 ~ 20 deg).
 * Was 0.35: a pale band a fifth of the way up the sky that read as smoke
 * hanging over everything. 0.22 (~13 deg) keeps the seam between fogged sea
 * and sky invisible and leaves more clean sky above it.
 */
export const SKY_HAZE_TOP = 0.22
