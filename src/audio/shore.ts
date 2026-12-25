import { LAND_EDGE, onLand } from '../world/city/extent'
import { CHANNEL, OPEN_WATER } from '../world/marine/composition'
import { SOURCES } from './sources'
import { attenuation, dbToGain, smoothstep } from './spatial'
import { bedLevelAt } from './zones'

/**
 * THE SEA, THE CANAL AND THE WIND, BY HOW CLOSE YOU ARE.
 *
 * The owner: "Wind sound some reduce and ocean sound some reduce, in the
 * centre and all. Sound do proximity: when go nearer, increase."
 *
 * Before this the surf was a dozen `sea_waves` voices hung every 18 m along
 * the backwater edge, each reaching 110 m. Several of them were always in
 * range of the middle of the festival, and summed they read as a constant wash
 * under everything. The wind was one flat bed, the same at the dance floor as
 * on the sea wall.
 *
 * Now each water body is ONE voice, placed on the nearest point of its own
 * shoreline and moved as you walk, so:
 *
 *   - its level is a single smooth curve of "metres from the water's edge"
 *     (`seaLevelAt`, `canalLevelAt`), loud on the sea wall and the beach and
 *     gone by the middle of the ground;
 *   - it pans from the side the water is on, because it is positioned there,
 *     and the engine's own distance law, air absorption and pan do the rest;
 *   - it never restarts as you walk (one stable key), so there is nothing to
 *     click.
 *
 * The wind keeps its zone trims (zones.ts) but sits ~10 dB lower, and lifts a
 * little only where you are exposed: on the shoreline, over the water, out on
 * the bridge deck.
 *
 * Pure: no Web Audio, no React. `tests/unit/shoreAmbience.test.ts` checks the
 * curves in node.
 *
 * FRAME: world metres, +x east, +z south.
 */

export type Vec2 = readonly [number, number]

/** Spacing of the shoreline samples. The nearest one is within 2 m of the true nearest point. */
export const SHORE_SPACING = 4

/** How far either side of the edge we look to decide what is land and what is water. */
const PROBE = 3

function inRing(ring: readonly Vec2[], x: number, z: number): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]
    const b = ring[j]
    if (a[1] > z !== b[1] > z) {
      const cross = ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1] || 1e-9) + a[0]
      if (x < cross) inside = !inside
    }
  }
  return inside
}

/** Ground you can stand on: on the land and under neither water body. */
function isDry(x: number, z: number): boolean {
  return onLand(x, z) && !inRing(OPEN_WATER, x, z) && !inRing(CHANNEL, x, z)
}

/**
 * Sea: everything past the coast, and the open backwater cut into the land.
 * The canal is not sea, even where it runs out past the coast.
 */
export function isSeaAt(x: number, z: number): boolean {
  if (!onLand(x, z)) return true
  return inRing(OPEN_WATER, x, z) && !inRing(CHANNEL, x, z)
}

function isCanal(x: number, z: number): boolean {
  return onLand(x, z) && inRing(CHANNEL, x, z)
}

/**
 * Walk a ring and keep the samples that sit on a real waterline: dry land a
 * few metres one side, `wet` water the other. Edges between two water bodies
 * (the canal's mouth into the backwater) and edges between land and land are
 * dropped.
 */
function sampleShore(ring: readonly Vec2[], wet: (x: number, z: number) => boolean, into: Vec2[]): void {
  let carry = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const dx = b[0] - a[0]
    const dz = b[1] - a[1]
    const len = Math.hypot(dx, dz)
    if (len < 1e-6) continue
    const nx = -dz / len
    const nz = dx / len
    let t = carry
    while (t < len) {
      const x = a[0] + (dx * t) / len
      const z = a[1] + (dz * t) / len
      const lx = x + nx * PROBE
      const lz = z + nz * PROBE
      const rx = x - nx * PROBE
      const rz = z - nz * PROBE
      if ((isDry(lx, lz) && wet(rx, rz)) || (isDry(rx, rz) && wet(lx, lz))) into.push([x, z])
      t += SHORE_SPACING
    }
    carry = t - len
  }
}

let seaShoreCache: readonly Vec2[] | null = null
let canalShoreCache: readonly Vec2[] | null = null

/** Every point where dry land meets the sea or the backwater. */
export function seaShore(): readonly Vec2[] {
  if (!seaShoreCache) {
    const out: Vec2[] = []
    sampleShore(LAND_EDGE, isSeaAt, out)
    sampleShore(OPEN_WATER, isSeaAt, out)
    seaShoreCache = out
  }
  return seaShoreCache
}

/** Every point where dry land meets the canal. */
export function canalShore(): readonly Vec2[] {
  if (!canalShoreCache) {
    const out: Vec2[] = []
    sampleShore(CHANNEL, isCanal, out)
    canalShoreCache = out
  }
  return canalShoreCache
}

export interface ShoreFix {
  /** Where the water voice stands: the nearest point on the waterline. */
  x: number
  z: number
  /** Metres from the listener to that point; 0 when the listener is on the water. */
  d: number
}

function nearest(points: readonly Vec2[], x: number, z: number, out: ShoreFix): ShoreFix {
  let best = Infinity
  let bx = x
  let bz = z
  for (const p of points) {
    const dx = p[0] - x
    const dz = p[1] - z
    const d2 = dx * dx + dz * dz
    if (d2 < best) {
      best = d2
      bx = p[0]
      bz = p[1]
    }
  }
  out.x = bx
  out.z = bz
  out.d = Number.isFinite(best) ? Math.sqrt(best) : Infinity
  return out
}

/**
 * The nearest sea waterline. Out ON the sea -- swimming off the beach, at the
 * jetty head over the backwater, on a boat -- the sea is all round you, so the
 * voice stands on the listener: full level, centred.
 */
export function nearestSea(x: number, z: number, out: ShoreFix = { x: 0, z: 0, d: 0 }): ShoreFix {
  if (isSeaAt(x, z)) {
    out.x = x
    out.z = z
    out.d = 0
    return out
  }
  return nearest(seaShore(), x, z, out)
}

/**
 * The nearest canal bank. Deliberately no "on the water" rule: the bridge deck
 * stands over the canal and should hear the banks, not sit inside the lapping.
 */
export function nearestCanal(x: number, z: number, out: ShoreFix = { x: 0, z: 0, d: 0 }): ShoreFix {
  return nearest(canalShore(), x, z, out)
}

/* ------------------------------------------------------------ levels --- */

/**
 * The sea's level at `d` metres from the waterline: exactly what the engine
 * plays for one `sea_waves` voice stood on that waterline (its near/far/gain
 * row in sources.ts, through `spatial.attenuation`). One source of truth: tune
 * the row, not this.
 */
export function seaLevel(d: number): number {
  const def = SOURCES.sea_waves
  return attenuation(d, def.near, def.far) * def.gain
}

/** The canal's lapping at `d` metres from the bank. Same rule, `water_lap`'s row. */
export function canalLevel(d: number): number {
  const def = SOURCES.water_lap
  return attenuation(d, def.near, def.far) * def.gain
}

export function seaLevelAt(x: number, z: number): number {
  return seaLevel(nearestSea(x, z).d)
}

export function canalLevelAt(x: number, z: number): number {
  return canalLevel(nearestCanal(x, z).d)
}

/** The wind sits this far under where it used to be, everywhere. */
export const WIND_BASE_DB = -10
/** ...and comes back up by this much at the water's edge, where you are exposed. */
export const WIND_EXPOSED_DB = 4
/** Exposure is full inside this many metres of the sea... */
const WIND_EXPOSED_NEAR = 6
/** ...and gone by this many. */
const WIND_EXPOSED_FAR = 45

/** 0 inland, 1 at the waterline or out over the sea. Smooth, and only ever rises towards the sea. */
export function windExposure(seaDistance: number): number {
  return smoothstep(WIND_EXPOSED_FAR, WIND_EXPOSED_NEAR, seaDistance)
}

/**
 * The trim on the wind bed (`bed_open`, passed as the emitter's `gain`).
 *
 * The zone trims still apply (hushed under the tree, almost gone on the dance
 * floor, up on the bridge deck); the whole bed is `WIND_BASE_DB` lower; and it
 * lifts by up to `WIND_EXPOSED_DB` approaching the sea. In the middle of the
 * ground it is a faint background.
 */
export function windTrim(x: number, z: number, seaDistance: number): number {
  const lift = dbToGain(WIND_EXPOSED_DB * windExposure(seaDistance))
  return bedLevelAt(x, z) * dbToGain(WIND_BASE_DB) * lift
}

export function windTrimAt(x: number, z: number): number {
  return windTrim(x, z, nearestSea(x, z).d)
}

/** The wind's real level (bed gain x trim), for reports and the dev console. */
export function windLevelAt(x: number, z: number): number {
  return SOURCES.bed_open.gain * windTrimAt(x, z)
}

/* ----------------------------------------------------------- tracker --- */

/** How often the nearest-shore search runs. The engine ramps everything in between. */
export const SHORE_REFRESH_MS = 100

export interface ShoreState {
  readonly sea: ShoreFix
  readonly canal: ShoreFix
  /** Trim for the wind bed at the last refresh. */
  wind: number
}

/**
 * Throttled nearest-shore search for the audio tick: at most every
 * `SHORE_REFRESH_MS`, into objects allocated once.
 */
export function createShoreTracker(): { update: (x: number, z: number, nowMs: number) => ShoreState } {
  const state: ShoreState = {
    sea: { x: 0, z: 0, d: Infinity },
    canal: { x: 0, z: 0, d: Infinity },
    wind: 0,
  }
  let lastMs = -Infinity
  let lastX = NaN
  let lastZ = NaN
  return {
    update(x, z, nowMs) {
      const moved = x !== lastX || z !== lastZ
      if (nowMs - lastMs < SHORE_REFRESH_MS && !Number.isNaN(lastX)) return state
      lastMs = nowMs
      if (moved) {
        lastX = x
        lastZ = z
        nearestSea(x, z, state.sea)
        nearestCanal(x, z, state.canal)
        state.wind = windTrim(x, z, state.sea.d)
      }
      return state
    },
  }
}
