/**
 * The live water datum, and the reflector pool -- the two things every marine
 * module needs to agree on and that the Scene mounts as flat siblings.
 *
 * WHY THIS EXISTS, because a module-level registry deserves a defence.
 *
 * `Backwaters`, `Boats`, `Jetty` and `RainbowBridge` are mounted side by side
 * in `Scene.tsx`, so there is no React parent between them to carry a context
 * and no prop path from one to another. Two facts have to cross that gap or the
 * scene is quietly wrong:
 *
 *   1. WHERE THE WATER SURFACE IS. The water mesh is drawn at `level` metres,
 *      and `waterHeightAt` is measured from zero. A boat that floats at
 *      `waterHeightAt(...)` with no regard for `level` sits `level` metres off
 *      the surface -- and this is not hypothetical: the scene mounts the water
 *      at 0.06 and the fleet floated 6 cm UNDER it, which put every wake quad
 *      (drawn at +0.03) beneath an opaque, depth-writing water surface. The
 *      entire wake was invisible and nothing in the type system noticed.
 *
 *   2. WHICH LIGHTS ARE WORTH REFLECTING. The long gold columns running down
 *      the water are the whole look of this scene after dark, and they are
 *      drawn analytically from a list of point sources. Those sources belong to
 *      the walkway (its globes), the bridge (its arch) and the boats (their
 *      lanterns) -- three modules that cannot reach the water's props.
 *
 * So each module PUBLISHES what it owns here and READS what it needs. Every
 * prop still wins: pass `level` to `Boats` or `reflectors` to `Backwaters` and
 * this file is not consulted. It is the default, not the mechanism.
 *
 * Pure data, no three.js objects, no React -- so it runs and can be measured in
 * plain Node along with the rest of the marine maths.
 */

import { calmFactor } from './calm'
import type { Reflector } from './reflections'
import {
  SHORE_DAMP_DISTANCE,
  distanceToShore,
  SEA_INNER,
  seaExposure,
  seaHeightAt,
  seaSlopeAt,
  shoreDamping,
  shoreSegments,
  waterHeightAt,
  waterSlopeAt,
  type Vec2,
} from './waterSurface'

/* ------------------------------------------------------------------ *
 * The datum
 * ------------------------------------------------------------------ */

export type WaterDatum = {
  /** World y of still water -- the plane the mesh is drawn at. */
  level: number
  /** Live swell scale: `waterAmplitudeFor(night)` times the amplitude prop. */
  amplitude: number
  /** Added to elapsed time before evaluating the swell. From `seed`. */
  timeOffset: number
  /** Metres from the bank over which the swell fades to nothing. */
  shoreDamp: number
  /**
   * Open-water sea swell scale (`SEA_SWELLS`), the same number the shader's
   * uSea is given. Optional and 0 when absent, so a datum that never set it
   * is the plain lagoon.
   */
  sea?: number
  /** The water polygons, world metres, so anything can ask "am I afloat?". */
  shape: readonly (readonly Vec2[])[]
  /**
   * The real banks (`shoreSegments`), when the mesh has them. Distance to bank
   * is measured to these, exactly as the mesh's `aShore` is, so a seam between
   * two polygons or an edge with no land behind it damps nothing.
   */
  banks?: Float64Array
}

const DEFAULT_DATUM: WaterDatum = {
  level: 0,
  amplitude: 1,
  timeOffset: 0,
  shoreDamp: SHORE_DAMP_DISTANCE,
  shape: [],
}

let datum: WaterDatum = DEFAULT_DATUM

/**
 * Called by `Backwaters`. Everything else reads the result; nobody else writes.
 * Cheap enough to call every frame, which it is, because `amplitude` tracks the
 * night factor.
 */
export function publishWaterDatum(next: WaterDatum): void {
  datum = next
}

/** Forgets the datum. For a scene teardown, and for tests. */
export function clearWaterDatum(): void {
  datum = DEFAULT_DATUM
}

/** The live datum. Treat it as read-only. */
export function waterDatum(): Readonly<WaterDatum> {
  return datum
}

/**
 * Shortest distance from a point to the nearest bank, metres.
 *
 * `Infinity` when no shape has been published, which makes every caller
 * degenerate to "open water" rather than to "aground" -- the safe direction,
 * since the alternative sinks the whole fleet the moment the water unmounts.
 */
export function distanceToBank(x: number, z: number): number {
  return distanceToShore(datum.banks ?? seamlessBanks(datum.shape), x, z)
}

/** `shoreSegments` with no land test, built once per published shape. */
const bankCache = new WeakMap<object, Float64Array>()
function seamlessBanks(shape: WaterDatum['shape']): Float64Array {
  let banks = bankCache.get(shape)
  if (!banks) {
    banks = shoreSegments(shape)
    bankCache.set(shape, banks)
  }
  return banks
}

/** True when (x, z) is inside one of the published water polygons. */
export function pointOnWater(x: number, z: number): boolean {
  for (const ring of datum.shape) {
    let inside = false
    const n = ring.length
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = ring[i]
      const b = ring[j]
      if (
        a[1] > z !== b[1] > z &&
        x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1] || 1e-12) + a[0]
      ) {
        inside = !inside
      }
    }
    if (inside) return true
  }
  return false
}

/**
 * WORLD y of the water surface under a point -- the still-water level plus the
 * live swell, faded out near the bank exactly as the vertex shader fades it.
 *
 * This, and not `waterHeightAt`, is what anything floating should use.
 * `waterHeightAt` is the wave model; this is where the water actually is.
 */
export function surfaceHeightAt(x: number, z: number, timeSeconds: number): number {
  const bank = distanceToBank(x, z)
  const damp = shoreDamping(bank, datum.shoreDamp)
  const t = timeSeconds + datum.timeOffset
  const h = waterHeightAt(x, z, t, datum.amplitude * damp) + seaHeightAt(x, z, t, seaScale(x, z, bank))
  return datum.level + (Number.isFinite(h) ? h : 0)
}

/** Same as the vertex shader: shore damping x inner/open mix x pontoon calm. */
function seaScale(x: number, z: number, bank: number): number {
  const sea = datum.sea ?? 0
  if (!(sea > 0)) return 0
  const exposure = seaExposure(bank)
  return (
    sea *
    shoreDamping(bank, datum.shoreDamp) *
    (SEA_INNER + (1 - SEA_INNER) * exposure) *
    calmFactor(x, z)
  )
}

/**
 * The open-water sea swell alone at a point, metres from still water -- what
 * to ADD to the lagoon `waterHeightAt` for anything that is handed that bare
 * model (the Scene passes it to the fleet) so its hull rides the sea too.
 */
export function seaSwellAt(x: number, z: number, timeSeconds: number): number {
  const scale = seaScale(x, z, distanceToBank(x, z))
  if (scale === 0) return 0
  const h = seaHeightAt(x, z, timeSeconds + datum.timeOffset, scale)
  return Number.isFinite(h) ? h : 0
}

/** Surface gradient [dH/dx, dH/dz] at a point, matching `surfaceHeightAt`. */
export function surfaceSlopeAt(
  x: number,
  z: number,
  timeSeconds: number,
): [number, number] {
  const bank = distanceToBank(x, z)
  const damp = shoreDamping(bank, datum.shoreDamp)
  const t = timeSeconds + datum.timeOffset
  const [sx, sz] = waterSlopeAt(x, z, t, datum.amplitude * damp)
  const scale = seaScale(x, z, bank)
  if (scale === 0) return [sx, sz]
  const [ex, ez] = seaSlopeAt(x, z, t, scale)
  return [sx + ex, sz + ez]
}

/* ------------------------------------------------------------------ *
 * The lowest thing over the water
 * ------------------------------------------------------------------ */

export type Obstruction = {
  /** WORLD y of the lowest steel or concrete over the navigable water. */
  soffitY: number
  /** Where it is, for the message when something does not fit. */
  x: number
  z: number
  /** What to call it in that message. */
  label: string
}

const obstructions = new Map<string, Obstruction>()

/**
 * Published by the bridge, read by the boats.
 *
 * The air-draft check used to compare the fleet against a NUMBER the bridge
 * module exports -- its clearance measured from its own local origin. That is
 * only the real clearance if the bridge is mounted exactly at the waterline,
 * and on this project it was mounted at y = 0 with the water at 0.06, so the
 * number the boats were checking was 6 cm optimistic and nothing said so.
 * Publishing the WORLD height of the soffit makes the check immune to that:
 * the bridge reads its own `matrixWorld`, so a mis-mounted bridge is caught by
 * the same assertion as an over-tall boat.
 */
export function publishObstruction(key: string, obstruction: Obstruction): void {
  obstructions.set(key, obstruction)
}

export function releaseObstruction(key: string): void {
  obstructions.delete(key)
}

/**
 * Visit every published obstruction. For anything that has to know WHICH
 * water is restricted rather than only how low the lowest thing is: the boats
 * decide which of their lanes passes under a bridge by measuring, and one
 * global minimum cannot answer that — it would close the whole basin because
 * one channel has a bridge over it.
 *
 * Read-only by construction: the visitor is handed the stored record, so do
 * not keep a reference to it past the call.
 */
export function eachObstruction(visit: (obstruction: Obstruction) => void): void {
  for (const obstruction of obstructions.values()) visit(obstruction)
}

/** The lowest published obstruction, or null if nothing has published one. */
export function lowestObstruction(): Obstruction | null {
  let lowest: Obstruction | null = null
  for (const obstruction of obstructions.values()) {
    if (!lowest || obstruction.soffitY < lowest.soffitY) lowest = obstruction
  }
  return lowest
}

/* ------------------------------------------------------------------ *
 * The reflector pool
 * ------------------------------------------------------------------ */

const sources = new Map<string, readonly Reflector[]>()

/**
 * Offer a set of lights for the water to reflect, under a stable key.
 *
 * Position is WORLD metres including y: the water knows its own level and
 * subtracts it, so a caller never has to. Lists may be reused and mutated in
 * place between frames (the boats do exactly that); the water reads them during
 * its own frame callback and keeps no reference.
 */
export function registerReflectors(key: string, list: readonly Reflector[]): void {
  sources.set(key, list)
}

export function releaseReflectors(key: string): void {
  sources.delete(key)
}

/** How many lights are on offer right now, across every source. */
export function reflectorCount(): number {
  let total = 0
  for (const list of sources.values()) total += list.length
  return total
}

/**
 * Walks every registered light. The callback is handed each reflector; it must
 * not keep a reference, for the reason above.
 */
export function eachReflector(visit: (reflector: Reflector) => void): void {
  for (const list of sources.values()) {
    for (const reflector of list) visit(reflector)
  }
}
