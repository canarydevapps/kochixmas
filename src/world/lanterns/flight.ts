/**
 * Where a sky lantern is, as a pure function of where it was let go, its seed
 * and how long ago.
 *
 * No integration and no per-frame state: the same three numbers give the same
 * flight on every screen in the room, a dropped frame cannot move a lantern,
 * and a player who joins a minute late sees a lantern already a minute up.
 *
 * THE FLIGHT, roughly as a real one goes:
 *   - it leaves the hands slowly (the hot air takes a moment to lift it), then
 *     climbs at a steady 0.7-0.95 m/s;
 *   - near the ground the air between the stalls is calm; higher up it meets
 *     the sea breeze and drifts out over the water, east and a little north;
 *   - it sways and wanders a little, more the higher it gets;
 *   - after about two minutes it is 100+ m up and 60-80 m out over the water,
 *     and its flame dims and goes out.
 */

import { RAIN_TREE as TREE, WALKWAY } from '../marine/composition'
import {
  CROWD_LANTERN_COUNT,
  CROWD_RELEASE_SPAN_S,
  HANDS_Y,
  LANTERN_LIFE_S,
  LANTERN_SEED_MAX,
} from './config'

export type LanternPose = {
  x: number
  y: number
  z: number
  /** Uniform scale. Grows a little with height so a far lantern stays readable. */
  scale: number
  /** 0..1 brightness (the flame), used by the shader. */
  alpha: number
  /** Small sway, radians, about x and z. */
  tiltX: number
  tiltZ: number
  /** The seed as 0..1, for per-lantern variation in the shader. */
  seed01: number
}

export function emptyPose(): LanternPose {
  return { x: 0, y: 0, z: 0, scale: 1, alpha: 0, tiltX: 0, tiltZ: 0, seed01: 0 }
}

/** Integer hash to 0..1. Deterministic across browsers (integer maths only). */
export function hashUnit(seed: number, salt: number): number {
  let h = Math.imul((seed | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((salt | 0) + 0x27d4eb2f, 0xc2b2ae35)
  h ^= h >>> 15
  h = Math.imul(h, 0x2c1b3c6d)
  h ^= h >>> 12
  h = Math.imul(h, 0x297a2d39)
  h ^= h >>> 15
  return (h >>> 0) / 4294967296
}

/** Clamp anything to a valid wire seed. */
export function clampSeed(seed: number): number {
  if (!Number.isFinite(seed)) return 0
  return Math.min(LANTERN_SEED_MAX, Math.max(0, Math.round(seed)))
}

/** The breeze off the land: out over the water (east, +x) and a little north (-z). */
const BREEZE_LEN = Math.hypot(1, 0.35)
export const BREEZE_X = 1 / BREEZE_LEN
export const BREEZE_Z = -0.35 / BREEZE_LEN

/** Seconds for the climb to reach full rate. */
const LIFT_TAU = 2.5
/** Seconds for the breeze to take hold as it climbs out of the calm. */
const WIND_TAU = 14
/** Fraction of the life after which the flame starts to die. */
const FADE_FROM = 0.78

/**
 * Pose of a lantern `elapsedS` after release from (ox, oy, oz). Writes `out`
 * and returns true while it is in the air; returns false (and writes nothing)
 * before release or after it has gone out.
 */
export function lanternPoseAt(
  ox: number,
  oy: number,
  oz: number,
  seed: number,
  elapsedS: number,
  out: LanternPose,
): boolean {
  if (!(elapsedS >= 0) || elapsedS >= LANTERN_LIFE_S) return false
  const s = elapsedS
  const u1 = hashUnit(seed, 1)
  const u2 = hashUnit(seed, 2)
  const u3 = hashUnit(seed, 3)
  const p1 = hashUnit(seed, 4) * Math.PI * 2
  const p2 = hashUnit(seed, 5) * Math.PI * 2

  // Climb: starts at zero speed in the hands, settles at `rise`.
  const rise = 0.72 + 0.22 * u1
  const climb = rise * (s - LIFT_TAU * (1 - Math.exp(-s / LIFT_TAU)))

  // Drift: zero at first, building to `wind` once clear of the calm.
  const wind = 0.42 + 0.18 * u2
  const along = wind * (s - WIND_TAU * (1 - Math.exp(-s / WIND_TAU)))
  const spread = (u3 - 0.5) * 0.45
  const cs = Math.cos(spread)
  const sn = Math.sin(spread)
  const dirX = BREEZE_X * cs - BREEZE_Z * sn
  const dirZ = BREEZE_X * sn + BREEZE_Z * cs

  // Wander: two incommensurate periods per axis, so no two lanterns move in
  // step and none repeats within its flight. Eased in from zero, so the
  // lantern starts exactly where it was let go.
  const settle = 1 - Math.exp(-s / 4)
  const amp = (0.25 + Math.min(1, s / 40) * 1.4) * settle
  const wx = amp * (Math.sin(0.23 * s + p1) - Math.sin(p1) + 0.5 * (Math.sin(0.091 * s + p2) - Math.sin(p2)))
  const wz = amp * (Math.cos(0.19 * s + p2) - Math.cos(p2) + 0.5 * (Math.cos(0.077 * s + p1) - Math.cos(p1)))

  const t = s / LANTERN_LIFE_S
  const sway = Math.min(1, s / 6)

  out.x = ox + dirX * along + wx
  out.z = oz + dirZ * along + wz
  out.y = oy + climb + 0.05 * Math.sin(1.1 * s + p1) * sway
  out.scale = 1 + 1.1 * t
  // Lit in the hands already; the flame catches fully in half a second, holds,
  // then dies over the last fifth -- it goes out up high rather than vanishing.
  const ignite = 0.65 + 0.35 * Math.min(1, s / 0.5)
  const fade = t <= FADE_FROM ? 1 : 1 - smooth((t - FADE_FROM) / (1 - FADE_FROM))
  out.alpha = ignite * fade
  out.tiltX = 0.07 * Math.sin(0.6 * s + p1) * sway
  out.tiltZ = 0.07 * Math.cos(0.47 * s + p2) * sway
  out.seed01 = hashUnit(seed, 6)
  return true
}

function smooth(x: number): number {
  const c = Math.min(1, Math.max(0, x))
  return c * c * (3 - 2 * c)
}

/**
 * The flame's flicker, as the shader computes it (kept identical by hand; the
 * shader is in `mesh.ts`). Two slow sines well under `MAX_FLICKER_HZ` (1.5 Hz,
 * src/world/flashSafety.ts): a candle wavering, never a strobe.
 */
export const FLICKER_HZ_A = 1.3
export const FLICKER_HZ_B = 0.71
export const FLICKER_DEPTH = 0.14

export function lanternFlicker(timeS: number, seed01: number, depth = FLICKER_DEPTH): number {
  return (
    1 +
    depth *
      (0.6 * Math.sin(Math.PI * 2 * FLICKER_HZ_A * timeS + seed01 * 37) +
        0.4 * Math.sin(Math.PI * 2 * FLICKER_HZ_B * timeS + seed01 * 91))
  )
}

/* ------------------------------------------------------------------------ *
 * The crowd's lanterns at midnight
 * ------------------------------------------------------------------------ */

export type CrowdLantern = {
  x: number
  z: number
  seed: number
  /** Seconds after the moment that this one is let go. */
  releaseS: number
}

/** Total length of the walkway centreline, metres. */
function polylineLength(points: readonly (readonly [number, number])[]): number {
  let total = 0
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
  }
  return total
}

const WALKWAY_LENGTH = polylineLength(WALKWAY)

/** Point and unit normal at `distance` along the walkway centreline. */
function walkwayAt(distance: number, out: { x: number; z: number; nx: number; nz: number }): void {
  let remaining = Math.max(0, Math.min(WALKWAY_LENGTH, distance))
  for (let i = 1; i < WALKWAY.length; i++) {
    const ax = WALKWAY[i - 1][0]
    const az = WALKWAY[i - 1][1]
    const dx = WALKWAY[i][0] - ax
    const dz = WALKWAY[i][1] - az
    const len = Math.hypot(dx, dz)
    if (remaining <= len || i === WALKWAY.length - 1) {
      const f = len > 0 ? Math.min(1, remaining / len) : 0
      out.x = ax + dx * f
      out.z = az + dz * f
      out.nx = len > 0 ? -dz / len : 1
      out.nz = len > 0 ? dx / len : 0
      return
    }
    remaining -= len
  }
}

/**
 * Crowd lantern `index` (0..CROWD_LANTERN_COUNT-1). Pure: every screen puts
 * the same lantern in the same place at the same second.
 *
 * Six in ten go up from the promenade (people at the rail), the rest from the
 * ground around the rain tree. Releases bunch at the start -- the moment
 * itself -- and thin out over the following minute.
 */
export function crowdLantern(index: number, out: CrowdLantern): CrowdLantern {
  const seed = (index * 7919 + 1361) % (LANTERN_SEED_MAX + 1)
  const zone = hashUnit(index, 11)
  const a = hashUnit(index, 12)
  const b = hashUnit(index, 13)
  if (zone < 0.6) {
    const point = { x: 0, z: 0, nx: 0, nz: 0 }
    walkwayAt(a * WALKWAY_LENGTH, point)
    const across = (b - 0.5) * 9
    out.x = point.x + point.nx * across
    out.z = point.z + point.nz * across
  } else {
    const r = 8 + 28 * Math.sqrt(a)
    const angle = b * Math.PI * 2
    out.x = TREE[0] + Math.cos(angle) * r
    out.z = TREE[1] + Math.sin(angle) * r
  }
  const q = (index + 0.5) / CROWD_LANTERN_COUNT
  out.releaseS = CROWD_RELEASE_SPAN_S * Math.pow(q, 1.6) + hashUnit(index, 14) * 0.6
  out.seed = seed
  return out
}

/** All crowd lanterns, precomputed once: x, z, seed, releaseS per index. */
export const CROWD = (() => {
  const x = new Float32Array(CROWD_LANTERN_COUNT)
  const z = new Float32Array(CROWD_LANTERN_COUNT)
  const seed = new Uint16Array(CROWD_LANTERN_COUNT)
  const releaseS = new Float32Array(CROWD_LANTERN_COUNT)
  const scratch: CrowdLantern = { x: 0, z: 0, seed: 0, releaseS: 0 }
  for (let i = 0; i < CROWD_LANTERN_COUNT; i++) {
    crowdLantern(i, scratch)
    x[i] = scratch.x
    z[i] = scratch.z
    seed[i] = scratch.seed
    releaseS[i] = scratch.releaseS
  }
  return { x, z, seed, releaseS }
})()

/** Whether any crowd lantern could be in the air at sequence time `t` (s after the moment). */
export function crowdWindowOpen(t: number): boolean {
  return t >= 0 && t < CROWD_RELEASE_SPAN_S + 1 + LANTERN_LIFE_S
}

/** Crowd lantern `index` at sequence time `t`. False when not in the air. */
export function crowdPoseAt(index: number, t: number, out: LanternPose): boolean {
  const elapsed = t - CROWD.releaseS[index]
  return lanternPoseAt(CROWD.x[index], HANDS_Y, CROWD.z[index], CROWD.seed[index], elapsed, out)
}
