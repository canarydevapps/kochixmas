/**
 * Everything standing on the Marine Drive Walkway: lamp posts and their light
 * pools, the water-edge railing, benches, coconut palms, vertical banners and
 * the planted beds that hold the road back.
 *
 * TWO RULES SHAPE THIS WHOLE FILE.
 *
 * NO REAL LIGHTS. The scene's light budget is already spent (sun, hemisphere,
 * ambient, and the rain tree). Seventy-odd lamp posts cannot each carry a point
 * light, so none of them does. What makes this read as a LIT promenade rather
 * than a dark one is three things: a warm emissive floor on every surface,
 * scaled by `night`; one additive Points cloud for the globes; and
 * `poolGeometry` -- an additive disc under every lamp and every palm, warm in
 * the middle and fading to pure black at the rim, so it needs no alpha channel
 * and no depth sorting, and two overlapping pools simply add. A line of those
 * pools receding up the curve is the whole look of this module.
 *
 * NOTHING IN THE WALKING CORRIDOR. Every placement here is pushed out into the
 * edge bands -- WATER_BAND metres in from the water edge, ROAD_BAND in from the
 * road edge -- and `buildFurniture` publishes what is left as
 * `FurnitureBuild.corridor`, so the crowd system can walk the middle without a
 * single collision test against any of this.
 *
 * Pure data and geometry: no React, no clock, no camera, no DOM (the globe
 * sprite is raw bytes, not a canvas), so all of it runs and can be measured in
 * plain Node. Walkway.tsx only renders what comes out.
 */

import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  RGBAFormat,
  UnsignedByteType,
} from 'three'
import { FESTIVE_COLORS, createRng } from '../../layout'
import {
  buildOffsetLine,
  emptySurface,
  hexToRgb,
  quad,
  ribbonPoint,
  sampleOffsetLine,
  toGeometry,
  type Ribbon,
  type Surface,
  type Vec2,
  type WaterSide,
} from './paving'

/* -------------------------------------------------------------- tuning --- */

/**
 * How wide a band at each edge belongs to the furniture.
 *
 * On a 12 m walkway this leaves 7.4 m clear down the middle -- wider than the
 * real thing's clear run, deliberately: the crowd simulation treats the
 * corridor as hard, and a person clipping through a bench looks worse than a
 * bench standing slightly closer to the railing than it does in Ernakulam.
 */
const WATER_BAND = 2.3
/**
 * Wider than the water band: the planted bed is the innermost thing on the
 * road side and it reaches 2.3 m in from the edge, so the band has to clear
 * it with a real margin rather than exactly. Verified numerically -- see the
 * corridor check -- because "nothing in the corridor" fails by centimetres.
 */
const ROAD_BAND = 2.5
/** The corridor never collapses below this, however narrow a path is passed. */
const MIN_CLEAR_HALF_WIDTH = 1.5

/** Half width of the planted bed either side of the hedge, metres. */
const BED_HALF = 0.95

/**
 * THE LAND-SIDE HEDGE IS A ROW OF SHORT PLANTERS, not a wall with a few
 * doors. It used to be 17.5 m runs broken every 24 m, and between the
 * promenade and the park (with the park's own hedge 4 m further in) that left
 * three places in 115 m where you could actually step off the paving. The
 * owner asked for the park and the tree's ground to be enterable "from
 * everywhere", so: 4 m of clipped box every 12 m, 8 m open between them.
 *
 * A STRICT SUBSET of the old planting — every metre that was open before is
 * still open (the old 17.5..24 gap sits inside the new 17.5..25.5 one), so
 * the maidan's measured lane openings (`maidan/site.LANE_PROMENADE_Z`,
 * `FAR_LANE_PROMENADE_Z`) stay openings by construction.
 *
 * ONE PREDICATE, read by the renderer here and by `navigation/festivalSolids`,
 * so the planter you see and the planter you walk into are the same one.
 */
export const HEDGE_PITCH = 12
/** Where along each pitch a planter starts and ends, metres of path arc. */
export const HEDGE_PLANTED_FROM = 1.5
export const HEDGE_PLANTED_TO = 5.5

/** Is the land-side hedge planted at this arc length along the path? */
export function isHedgePlanted(s: number): boolean {
  const m = ((s % HEDGE_PITCH) + HEDGE_PITCH) % HEDGE_PITCH
  return m >= HEDGE_PLANTED_FROM && m < HEDGE_PLANTED_TO
}

/** Lamp pitch, metres. Close -- that is what makes the line of pools read. */
const LAMP_PITCH = 11
/** Palms share the water band, offset along the path so they never collide. */
const PALM_PITCH = 13
const BENCH_PITCH = 29
const BANNER_PITCH = 37
/** Railing balusters. 1.5 m is the standard municipal spacing. */
const BALUSTER_PITCH = 1.5
/** Least gap allowed between a palm and a lamp post, metres. */
const PALM_CLEARANCE = 2.6

const LAMP_HEIGHT = 5.1
/** Twin globes on a crossarm, which is the Marine Drive fitting. */
const LAMP_ARM = 0.78
const GLOBE_Y = 4.86

/**
 * Pool radius under a lamp, metres. Generous on purpose: at LAMP_PITCH = 11 a
 * radius below 5.5 leaves a dark band between consecutive pools, and a dotted
 * line of light reads as a fault rather than as lamps. 7.4 overlaps its
 * neighbours by 3.8 m and lays a continuous warm wash down the water side.
 */
const LAMP_POOL_RADIUS = 7.4
const PALM_POOL_RADIUS = 2.6

const PALETTE = {
  steel: '#3b3f46',
  railing: '#4a4e55',
  timber: '#6b4e35',
  trunk: '#7b6a52',
  frond: '#4f7a46',
  hedge: '#3f6b3c',
  bed: '#5d4a33',
  globe: '#ffdca8',
  pool: '#ffb463',
} as const

/* ----------------------------------------------------------- the shapes --- */

export type Placement = {
  position: [number, number, number]
  /** Rotation about +y, radians. */
  yaw: number
}

export type PalmTrunk = {
  position: [number, number, number]
  /** Euler XYZ for the instance: lean about local z, aimed by the y term. */
  rotation: [number, number, number]
  /** Uniform scale, which for this trunk geometry IS the height in metres. */
  height: number
}

export type Frond = {
  position: [number, number, number]
  rotation: [number, number, number]
  scale: number
}

export type Banner = {
  position: [number, number, number]
  yaw: number
  color: [number, number, number]
}

/**
 * The walkable corridor this module leaves clear, for the crowd system.
 *
 * `pavedRuns` is shaped to drop straight into the navigation layer's
 * `WalkableOptions.pavedRuns` -- same field names, same units, full width --
 * so the raster paints paving along here instead of whatever is underneath.
 * It is declared structurally rather than imported so this module does not
 * depend on that layer.
 */
export type WalkwayCorridor = {
  /** Even arc-length samples down the middle of the walkway, world metres. */
  centreline: readonly Vec2[]
  /** Half width of the unobstructed strip. Nothing is placed inside it. */
  clearHalfWidth: number
  /** Straight runs covering the corridor, for a walkable raster. */
  pavedRuns: readonly { from: Vec2; to: Vec2; width: number }[]
  /** Height of the walking surface. Flat, by design. */
  surfaceY: number
  /** Total length, metres. */
  length: number
}

/**
 * One globe, as the water module's `Reflector`. Declared structurally rather
 * than imported so this module keeps no dependency on the water.
 *
 * `y` is WORLD y, not height above the water: the water knows its own level and
 * subtracts it.
 */
export type GlobeReflector = {
  x: number
  z: number
  y: number
  color: string
  intensity: number
}

export type FurnitureBuild = {
  lampPosts: readonly Placement[]
  balusters: readonly Placement[]
  benches: readonly Placement[]
  banners: readonly Banner[]
  palmTrunks: readonly PalmTrunk[]
  fronds: readonly Frond[]
  /** Merged: both rails, the kick rail, and every banner pole. One call. */
  railGeometry: BufferGeometry
  /** Merged: the hedge runs and the beds they grow out of. One call. */
  plantingGeometry: BufferGeometry
  /** Merged additive discs: the pool under every lamp and every palm. */
  poolGeometry: BufferGeometry
  /** Every globe in the walkway, as one Points cloud. */
  bulbGeometry: BufferGeometry
  /**
   * The same globes as reflector sources, for the water.
   *
   * These are the lights whose columns run down the backwaters at night, and
   * they are the only warm ones in the scene standing low enough and close
   * enough to the bank to lay a bright column rather than a wash. The water
   * module keeps the nearest two dozen of whatever it is offered, so handing it
   * all of them is correct and costs one array.
   */
  globeReflectors: readonly GlobeReflector[]
  /** Instanced part geometries, one draw call each however many there are. */
  lampGeometry: BufferGeometry
  balusterGeometry: BufferGeometry
  benchGeometry: BufferGeometry
  bannerGeometry: BufferGeometry
  trunkGeometry: BufferGeometry
  frondGeometry: BufferGeometry
  corridor: WalkwayCorridor
  /** Triangles actually submitted, instances included. */
  triangles: number
}

/* ----------------------------------------------------------- primitives --- */

/** An axis-aligned box, for the instanced part geometries and the merged runs. */
function box(
  surface: Surface,
  cx: number,
  cy: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
  rgb: readonly [number, number, number],
): void {
  const x0 = cx - sx / 2
  const x1 = cx + sx / 2
  const y0 = cy - sy / 2
  const y1 = cy + sy / 2
  const z0 = cz - sz / 2
  const z1 = cz + sz / 2
  const corner = (x: number, y: number, z: number): [number, number, number] => [x, y, z]
  quad(surface, corner(x0, y1, z0), corner(x0, y1, z1), corner(x1, y1, z1), corner(x1, y1, z0), [0, 1, 0], rgb, 0.5)
  quad(surface, corner(x0, y0, z1), corner(x0, y0, z0), corner(x1, y0, z0), corner(x1, y0, z1), [0, -1, 0], rgb, 0.5)
  quad(surface, corner(x0, y0, z1), corner(x1, y0, z1), corner(x1, y1, z1), corner(x0, y1, z1), [0, 0, 1], rgb, 0.5)
  quad(surface, corner(x1, y0, z0), corner(x0, y0, z0), corner(x0, y1, z0), corner(x1, y1, z0), [0, 0, -1], rgb, 0.5)
  quad(surface, corner(x1, y0, z1), corner(x1, y0, z0), corner(x1, y1, z0), corner(x1, y1, z1), [1, 0, 0], rgb, 0.5)
  quad(surface, corner(x0, y0, z0), corner(x0, y0, z1), corner(x0, y1, z1), corner(x0, y1, z0), [-1, 0, 0], rgb, 0.5)
}

/**
 * A tapered tube up +y from `baseY`, with a gentle lateral S-curve that returns
 * to centre at the top -- so a leaning palm's crown is still exactly where the
 * lean maths puts it, but the trunk is not a broomstick.
 */
function taperedTube(
  surface: Surface,
  baseY: number,
  height: number,
  baseRadius: number,
  topRadius: number,
  sway: number,
  radialSegments: number,
  heightSegments: number,
  rgb: readonly [number, number, number],
): void {
  const ringAt = (t: number) => {
    const y = baseY + t * height
    // sin(pi t) is zero at both ends and one in the middle.
    const offset = Math.sin(Math.PI * t) * sway
    const radius = baseRadius + (topRadius - baseRadius) * t
    const ring: [number, number, number][] = []
    for (let r = 0; r <= radialSegments; r++) {
      const a = (r / radialSegments) * Math.PI * 2
      ring.push([offset + Math.cos(a) * radius, y, Math.sin(a) * radius])
    }
    return { ring, offset }
  }

  let lower = ringAt(0)
  for (let h = 1; h <= heightSegments; h++) {
    const upper = ringAt(h / heightSegments)
    for (let r = 0; r < radialSegments; r++) {
      const a = lower.ring[r]
      const b = lower.ring[r + 1]
      const c = upper.ring[r + 1]
      const d = upper.ring[r]
      // Outward normal: the face centre measured from the tube's own axis.
      const nx = (a[0] + b[0] + c[0] + d[0]) / 4 - (lower.offset + upper.offset) / 2
      const nz = (a[2] + b[2] + c[2] + d[2]) / 4
      // Tilt the normal slightly up so a taper catches the sky, then normalise
      // all three components -- a non-unit normal is a lighting bug that only
      // shows up as a faintly wrong shade, which is the hardest kind to spot.
      const ny = 0.1 * Math.hypot(nx, nz)
      const length = Math.hypot(nx, ny, nz) || 1
      quad(surface, a, b, c, d, [nx / length, ny / length, nz / length], rgb, 0.5)
    }
    lower = upper
  }
}

/* ------------------------------------------------------- part geometries --- */

/** Lamp post: plinth, collar, fluted shaft, crossarm and the two arm stubs the
 *  globes hang under. One geometry, so every post is one instanced call. */
function buildLampGeometry(): BufferGeometry {
  const surface = emptySurface()
  const steel = hexToRgb(PALETTE.steel)
  box(surface, 0, 0.18, 0, 0.5, 0.36, 0.5, steel)
  box(surface, 0, 0.52, 0, 0.34, 0.34, 0.34, steel)
  taperedTube(surface, 0.7, LAMP_HEIGHT - 0.7, 0.11, 0.075, 0, 8, 2, steel)
  box(surface, 0, LAMP_HEIGHT, 0, LAMP_ARM * 2, 0.07, 0.07, steel)
  box(surface, -LAMP_ARM, LAMP_HEIGHT - 0.11, 0, 0.1, 0.22, 0.1, steel)
  box(surface, LAMP_ARM, LAMP_HEIGHT - 0.11, 0, 0.1, 0.22, 0.1, steel)
  return toGeometry(surface)
}

/** One railing baluster, standing on the plinth top at y = 0.42. */
function buildBalusterGeometry(): BufferGeometry {
  const surface = emptySurface()
  const steel = hexToRgb(PALETTE.railing)
  box(surface, 0, 0.56, 0, 0.09, 0.28, 0.09, steel)
  taperedTube(surface, 0.66, 0.78, 0.038, 0.032, 0, 6, 1, steel)
  return toGeometry(surface)
}

/** A bench: two cast end frames, three seat slats, two back slats. Local +x
 *  runs along the bench, local -z faces the water. */
function buildBenchGeometry(): BufferGeometry {
  const surface = emptySurface()
  const frame = hexToRgb(PALETTE.steel)
  const timber = hexToRgb(PALETTE.timber)
  for (const side of [-0.78, 0.78]) {
    box(surface, side, 0.22, 0, 0.09, 0.44, 0.58, frame)
    box(surface, side, 0.62, 0.22, 0.08, 0.84, 0.09, frame)
  }
  for (const z of [-0.2, 0, 0.2]) box(surface, 0, 0.45, z, 1.72, 0.06, 0.17, timber)
  for (const y of [0.72, 0.92]) box(surface, 0, y, 0.25, 1.72, 0.14, 0.05, timber)
  return toGeometry(surface)
}

/** A banner: a shallow-curled cloth panel, hung from its pole edge, two-sided. */
function buildBannerGeometry(): BufferGeometry {
  const surface = emptySurface()
  const white: readonly [number, number, number] = [1, 1, 1]
  const segments = 3
  const width = 0.92
  const height = 2.3
  for (let i = 0; i < segments; i++) {
    const t0 = i / segments
    const t1 = (i + 1) / segments
    const x0 = t0 * width - width / 2
    const x1 = t1 * width - width / 2
    const z0 = Math.sin(t0 * Math.PI) * 0.09
    const z1 = Math.sin(t1 * Math.PI) * 0.09
    quad(surface, [x0, 0, z0], [x1, 0, z1], [x1, height, z1], [x0, height, z0], [0, 0, 1], white, 1)
    quad(surface, [x1, 0, z1], [x0, 0, z0], [x0, height, z0], [x1, height, z1], [0, 0, -1], white, 1)
  }
  return toGeometry(surface)
}

/** A coconut frond: a drooping V-section blade along local +x, length 1. */
function buildFrondGeometry(): BufferGeometry {
  const surface = emptySurface()
  const green = hexToRgb(PALETTE.frond)
  const segments = 5
  // Narrow at the stem, widest a third of the way out, tapering to a tip.
  const widthAt = (t: number) => 0.145 * Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.08))
  // Droop grows with the square of the distance out, as a cantilever does.
  const dropAt = (t: number) => -0.42 * t * t
  for (let i = 0; i < segments; i++) {
    const t0 = i / segments
    const t1 = (i + 1) / segments
    const w0 = widthAt(t0)
    const w1 = widthAt(t1)
    const y0 = dropAt(t0)
    const y1 = dropAt(t1)
    for (const sign of [-1, 1]) {
      quad(
        surface,
        [t0, y0, 0],
        [t1, y1, 0],
        [t1, y1 - w1 * 0.34, sign * w1],
        [t0, y0 - w0 * 0.34, sign * w0],
        [0, 1, 0],
        green,
        1,
      )
      quad(
        surface,
        [t1, y1, 0],
        [t0, y0, 0],
        [t0, y0 - w0 * 0.34, sign * w0],
        [t1, y1 - w1 * 0.34, sign * w1],
        [0, -1, 0],
        green,
        1,
      )
    }
  }
  return toGeometry(surface)
}

/** The palm trunk, nominal height 1 so the instance's uniform scale IS the
 *  height in metres and a taller palm is proportionally thicker, as it is. */
function buildTrunkGeometry(): BufferGeometry {
  const surface = emptySurface()
  taperedTube(surface, 0, 1, 0.023, 0.014, 0.022, 7, 5, hexToRgb(PALETTE.trunk))
  return toGeometry(surface)
}

/* ------------------------------------------------------------ the glows --- */

/**
 * One pool of light: a two-ring disc, warm at the centre and pure black at the
 * rim. Drawn additively, so the black rim contributes nothing, the disc has no
 * visible edge, and overlapping pools simply sum -- no alpha, no sorting, no
 * transparency seams.
 */
function addPool(
  surface: Surface,
  x: number,
  z: number,
  y: number,
  radius: number,
  brightness: number,
  tint: readonly [number, number, number],
): void {
  const segments = 14
  const core = [tint[0] * brightness, tint[1] * brightness, tint[2] * brightness] as const
  const mid = [core[0] * 0.42, core[1] * 0.42, core[2] * 0.42] as const
  const inner = radius * 0.34

  const tri = (
    p0: readonly [number, number, number],
    p1: readonly [number, number, number],
    p2: readonly [number, number, number],
    c0: readonly [number, number, number],
    c1: readonly [number, number, number],
    c2: readonly [number, number, number],
  ) => {
    for (const [p, c] of [
      [p0, c0],
      [p1, c1],
      [p2, c2],
    ] as const) {
      surface.positions.push(p[0], p[1], p[2])
      surface.normals.push(0, 1, 0)
      surface.colors.push(c[0], c[1], c[2])
      surface.uvs.push(0, 0)
    }
  }

  const black = [0, 0, 0] as const
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2
    const a1 = ((i + 1) / segments) * Math.PI * 2
    const i0 = [x + Math.cos(a0) * inner, y, z + Math.sin(a0) * inner] as const
    const i1 = [x + Math.cos(a1) * inner, y, z + Math.sin(a1) * inner] as const
    const o0 = [x + Math.cos(a0) * radius, y, z + Math.sin(a0) * radius] as const
    const o1 = [x + Math.cos(a1) * radius, y, z + Math.sin(a1) * radius] as const
    // Hot core fan, then the falloff annulus: inner hot, outer black.
    tri([x, y, z], i1, i0, core, mid, mid)
    tri(i0, o0, o1, mid, black, black)
    tri(i0, o1, i1, mid, black, mid)
  }
}

/**
 * A soft round sprite for the globes, built from raw bytes rather than a canvas
 * so this module still runs -- and can be verified -- outside a browser.
 * Without it `pointsMaterial` draws square bulbs, which is the single ugliest
 * thing a night promenade can do.
 */
export function buildGlobeSprite(size = 48): DataTexture {
  const data = new Uint8Array(size * size * 4)
  const centre = (size - 1) / 2
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x - centre, y - centre) / centre
      // A hot disc out to 0.3 of the radius, then a wide quadratic halo.
      const core = Math.max(0, 1 - Math.max(0, r - 0.3) / 0.22)
      const halo = Math.max(0, 1 - r)
      const alpha = Math.min(1, core * 0.95 + halo * halo * 0.5)
      const index = (y * size + x) * 4
      data[index] = 255
      data[index + 1] = 255
      data[index + 2] = 255
      data[index + 3] = Math.round(alpha * 255)
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType)
  texture.needsUpdate = true
  return texture
}

/* ---------------------------------------------------------------- build --- */

/** Yaw that aims a model's local -z at the given direction (the scene's
 *  convention, matching `atan2(dx, dz)` elsewhere in the world). */
function yawFacing(dx: number, dz: number): number {
  return Math.atan2(dx, dz)
}

function emptyBuild(corridor: WalkwayCorridor): FurnitureBuild {
  return {
    lampPosts: [],
    balusters: [],
    benches: [],
    banners: [],
    palmTrunks: [],
    fronds: [],
    railGeometry: toGeometry(emptySurface()),
    plantingGeometry: toGeometry(emptySurface()),
    poolGeometry: toGeometry(emptySurface()),
    bulbGeometry: toGeometry(emptySurface()),
    globeReflectors: [],
    lampGeometry: buildLampGeometry(),
    balusterGeometry: buildBalusterGeometry(),
    benchGeometry: buildBenchGeometry(),
    bannerGeometry: buildBannerGeometry(),
    trunkGeometry: buildTrunkGeometry(),
    frondGeometry: buildFrondGeometry(),
    corridor,
    triangles: 0,
  }
}

export function buildFurniture(
  ribbon: Ribbon,
  width: number,
  waterSide: WaterSide,
  seed: number,
  /**
   * Where the water-edge railing is OPEN, as a world-metre predicate.
   *
   * Handed in rather than imported, which is the same rule `marine/overlook`
   * keeps: this module lays a generic promenade and must not know what a jetty
   * is. The one caller that has a structure joining the kerb hands its own
   * footprint test down.
   *
   * IT EXISTS BECAUSE THE RENDERED RAIL AND THE COLLIDER HAD DRIFTED.
   * `navigation/festivalSolids` has always opened the railing CAPSULES over the
   * jetty gate -- otherwise the one structure built to be walked onto is the one
   * you bounce off -- but nothing opened the rail GEOMETRY, so a visitor walked
   * through a railing they could see standing across the pier's entrance. This
   * project has shipped that mismatch in both directions and calls both of them
   * bugs; one predicate, used by the renderer and matching the solids', is the
   * fix. Rails AND balusters, since a gap with its posts still in it is a fence.
   */
  railGap?: (x: number, z: number) => boolean,
): FurnitureBuild {
  const rng = createRng(seed)
  const halfWidth = width / 2
  const waterSign = waterSide === 'left' ? 1 : -1
  const stations = ribbon.stations

  const clearHalfWidth = Math.max(
    MIN_CLEAR_HALF_WIDTH,
    halfWidth - Math.max(WATER_BAND, ROAD_BAND),
  )
  const corridor: WalkwayCorridor = {
    centreline: stations.map((station) => [station.x, station.z] as Vec2),
    clearHalfWidth,
    pavedRuns: [],
    surfaceY: 0,
    length: ribbon.length,
  }
  if (stations.length < 2) return emptyBuild(corridor)

  const lampPosts: Placement[] = []
  const balusters: Placement[] = []
  const benches: Placement[] = []
  const banners: Banner[] = []
  const palmTrunks: PalmTrunk[] = []
  const fronds: Frond[] = []

  const rail = emptySurface()
  const planting = emptySurface()
  const pools = emptySurface()
  const bulbPositions: number[] = []
  const bulbColors: number[] = []
  const globeReflectors: GlobeReflector[] = []

  const total = ribbon.length
  const globeTint = hexToRgb(PALETTE.globe)
  const poolTint = hexToRgb(PALETTE.pool)
  const railTone = hexToRgb(PALETTE.railing)
  const hedgeTone = hexToRgb(PALETTE.hedge)
  const bedTone = hexToRgb(PALETTE.bed)
  const festive = FESTIVE_COLORS.map(hexToRgb)

  // Offsets inside the edge bands: furniture lives between the clear corridor
  // and the edge and never crosses that line. Signed so that positive is the
  // water side whichever hand the water is on.
  const lampOffset = waterSign * (halfWidth - 1.25)
  const palmOffset = waterSign * (halfWidth - 1.6)
  const benchOffset = waterSign * (halfWidth - 1.95)
  const railOffset = waterSign * (halfWidth - 0.2)
  const bannerOffset = -waterSign * (halfWidth - 0.85)
  const hedgeOffset = -waterSign * (halfWidth - 1.35)

  // Each run of furniture is spaced along the line it actually stands on, not
  // along the centreline -- see buildOffsetLine for why that distinction is
  // worth a whole type.
  const lampLine = buildOffsetLine(ribbon, lampOffset, halfWidth)
  const palmLine = buildOffsetLine(ribbon, palmOffset, halfWidth)
  const benchLine = buildOffsetLine(ribbon, benchOffset, halfWidth)
  const bannerLine = buildOffsetLine(ribbon, bannerOffset, halfWidth)
  const railLine = buildOffsetLine(ribbon, railOffset, halfWidth)

  /* --- lamps, their globes, and the pools they throw --- */
  const lampArcs: number[] = []
  for (let s = LAMP_PITCH * 0.5; s <= lampLine.length; s += LAMP_PITCH) {
    const at = sampleOffsetLine(lampLine, s)
    lampArcs.push(s)
    // Never in a pier's gateway: the furniture is spaced from the START of the
    // path, so lengthening the path at that end (the south frontage,
    // 2026-12-24) slides every lamp along, and one landed in the Water Metro's
    // mouth. The gate is the same opening the railing leaves.
    if (railGap?.(at.x, at.z)) continue
    // Yawed so the crossarm lies across the walkway and the globes straddle it.
    lampPosts.push({ position: [at.x, 0, at.z], yaw: yawFacing(at.tx, at.tz) })
    for (const side of [-1, 1]) {
      const gx = at.x + at.nx * LAMP_ARM * side
      const gz = at.z + at.nz * LAMP_ARM * side
      bulbPositions.push(gx, GLOBE_Y, gz)
      bulbColors.push(globeTint[0], globeTint[1], globeTint[2])
      // The water reflects the OUTBOARD globe of each pair at full weight and
      // the inboard one at a little less: the inboard globe is behind the post
      // from the water's point of view, and two coincident columns 1.56 m apart
      // read as one anyway.
      globeReflectors.push({
        x: gx,
        z: gz,
        y: GLOBE_Y,
        color: PALETTE.globe,
        intensity: side === waterSign ? 1 : 0.6,
      })
    }
    addPool(pools, at.x, at.z, 0.02, LAMP_POOL_RADIUS, 1, poolTint)
  }

  /* --- palms, offset along the path from the lamps, uplit from the base --- */
  const lampScale = lampLine.length > 0 ? palmLine.length / lampLine.length : 1
  for (let raw = PALM_PITCH * 0.5 + 5.5; raw <= palmLine.length; raw += PALM_PITCH) {
    // 11 m lamps against 13 m palms beat slowly, and every so often the two
    // land within half a metre of each other -- measured, the closest pair was
    // 0.61 m, a palm growing out of a lamp post. Nudge the palm clear. On a
    // 13 m pitch a shift of up to 2.6 m is invisible; a palm inside a lamp is
    // not.
    let s = raw
    let nearest = Infinity
    for (const lamp of lampArcs) {
      const delta = raw - lamp * lampScale
      if (Math.abs(delta) < Math.abs(nearest)) nearest = delta
    }
    if (Math.abs(nearest) < PALM_CLEARANCE) {
      s = raw + (nearest >= 0 ? 1 : -1) * (PALM_CLEARANCE - Math.abs(nearest))
    }
    const at = sampleOffsetLine(palmLine, s)
    // Same rule as the lamps: nothing grows in a pier's gateway.
    if (railGap?.(at.x, at.z)) continue
    const height = 8.6 + rng() * 5.4
    // Waterfront palms lean seaward. Bias the lean at the water but spread it
    // +/- 26 degrees and vary the angle, or the line looks stamped.
    const lean = 0.045 + rng() * 0.1
    const bearing = rng() * 0.9 - 0.45
    const waterX = at.nx * waterSign
    const waterZ = at.nz * waterSign
    const leanX = waterX * Math.cos(bearing) - waterZ * Math.sin(bearing)
    const leanZ = waterX * Math.sin(bearing) + waterZ * Math.cos(bearing)
    // The instance rotation is Euler XYZ [0, yaw, lean]. Applied to the trunk
    // tip (0, 1, 0) that lands at h*(-sin(lean)cos(yaw), cos(lean),
    // sin(lean)sin(yaw)), i.e. it leans along (-cos yaw, sin yaw) -- so pick
    // yaw to put that on the bearing we want.
    const yaw = Math.atan2(leanZ, -leanX)
    palmTrunks.push({ position: [at.x, 0, at.z], rotation: [0, yaw, lean], height })

    const crownX = at.x - Math.sin(lean) * Math.cos(yaw) * height
    const crownY = Math.cos(lean) * height
    const crownZ = at.z + Math.sin(lean) * Math.sin(yaw) * height

    const frondCount = 8
    const spin = rng() * Math.PI * 2
    for (let f = 0; f < frondCount; f++) {
      fronds.push({
        position: [crownX, crownY, crownZ],
        rotation: [
          0,
          spin + (f / frondCount) * Math.PI * 2 + (rng() - 0.5) * 0.28,
          // Upper fronds reach up and lower ones hang; the mix is the palm.
          -0.42 + (f / frondCount) * 1.25 + (rng() - 0.5) * 0.22,
        ],
        scale: height * (0.33 + rng() * 0.1),
      })
    }
    addPool(pools, at.x, at.z, 0.03, PALM_POOL_RADIUS, 1.5, poolTint)
  }

  /* --- benches, facing the water --- */
  for (let s = BENCH_PITCH * 0.5 + 3; s <= benchLine.length; s += BENCH_PITCH) {
    const at = sampleOffsetLine(benchLine, s)
    // Never in front of a pier's gateway either: a bench 2 m in from the rail
    // stood square in the walk onto the luxury jetty (owner, 2026-12-25: "it
    // makes it hard to reach the boat"). Asked at the bench and 2.5 m on
    // towards the water, where the gate's opening is.
    if (railGap) {
      const wx = at.nx * waterSign
      const wz = at.nz * waterSign
      if (railGap(at.x, at.z) || railGap(at.x + wx * 2.5, at.z + wz * 2.5)) continue
    }
    benches.push({
      position: [at.x, 0, at.z],
      // Local -z faces the water, so aim -z down the water normal.
      yaw: yawFacing(-at.nx * waterSign, -at.nz * waterSign),
    })
  }

  /* --- banners on the road side, poles merged into the steel --- */
  for (let s = BANNER_PITCH * 0.5 + 8; s <= bannerLine.length; s += BANNER_PITCH) {
    const at = sampleOffsetLine(bannerLine, s)
    box(rail, at.x, 2.1, at.z, 0.1, 4.2, 0.1, railTone)
    const colour = festive[Math.floor(rng() * festive.length)]
    banners.push({
      position: [at.x, 1.5, at.z],
      // Hung along the path, so it is readable from both approaches.
      yaw: yawFacing(at.tx, at.tz),
      color: [colour[0], colour[1], colour[2]],
    })
  }

  /* --- railing: three continuous rails plus the balusters --- */
  const RAILS: readonly (readonly [number, number])[] = [
    [1.36, 0.075],
    [0.95, 0.045],
    [0.7, 0.04],
  ]
  for (let i = 0; i < stations.length - 1; i++) {
    const a = ribbonPoint(ribbon, i, railOffset, halfWidth)
    const b = ribbonPoint(ribbon, i + 1, railOffset, halfWidth)
    // Tested at the MIDPOINT, the same rule `festivalSolids.pushRun` uses for
    // the collider, so the two open over the same stations rather than within a
    // station of each other.
    if (railGap?.((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)) continue
    const station = stations[i]
    const nx = station.nx * waterSign
    const nz = station.nz * waterSign
    for (const [y, thickness] of RAILS) {
      // Each rail run as a square tube: top face plus both side faces. The
      // underside is never visible from the walkway or the water.
      const h = thickness / 2
      const ox = nx * h
      const oz = nz * h
      quad(
        rail,
        [a[0] + ox, y + h, a[1] + oz],
        [b[0] + ox, y + h, b[1] + oz],
        [b[0] - ox, y + h, b[1] - oz],
        [a[0] - ox, y + h, a[1] - oz],
        [0, 1, 0],
        railTone,
        1,
      )
      quad(
        rail,
        [a[0] + ox, y - h, a[1] + oz],
        [a[0] + ox, y + h, a[1] + oz],
        [b[0] + ox, y + h, b[1] + oz],
        [b[0] + ox, y - h, b[1] + oz],
        [nx, 0, nz],
        railTone,
        1,
      )
      quad(
        rail,
        [b[0] - ox, y - h, b[1] - oz],
        [b[0] - ox, y + h, b[1] - oz],
        [a[0] - ox, y + h, a[1] - oz],
        [a[0] - ox, y - h, a[1] - oz],
        [-nx, 0, -nz],
        railTone,
        1,
      )
    }
  }
  for (let s = 0; s <= railLine.length; s += BALUSTER_PITCH) {
    const at = sampleOffsetLine(railLine, s)
    if (railGap?.(at.x, at.z)) continue
    balusters.push({ position: [at.x, 0, at.z], yaw: yawFacing(at.tx, at.tz) })
  }

  /* --- planting: a clipped hedge with gaps, and the bed it grows out of --- */
  const hedgeInner = hedgeOffset + waterSign * 0.55
  const hedgeOuter = hedgeOffset - waterSign * 0.55
  for (let i = 0; i < stations.length - 1; i++) {
    const station = stations[i]
    // Short planters with wide gaps, so the land side is open almost
    // everywhere — see `isHedgePlanted`.
    if (!isHedgePlanted(station.s)) continue

    const a0 = ribbonPoint(ribbon, i, hedgeInner, halfWidth)
    const a1 = ribbonPoint(ribbon, i + 1, hedgeInner, halfWidth)
    const b0 = ribbonPoint(ribbon, i, hedgeOuter, halfWidth)
    const b1 = ribbonPoint(ribbon, i + 1, hedgeOuter, halfWidth)
    const nx = station.nx * waterSign
    const nz = station.nz * waterSign
    // A clipped hedge top is never level; two sines read as foliage.
    const top = 0.78 + Math.sin(station.s * 0.7) * 0.07 + Math.sin(station.s * 2.3) * 0.04
    const shade = 0.86 + ((Math.imul(i, 0x9e3779b1) >>> 26) / 64) * 0.3
    const leaf = [hedgeTone[0] * shade, hedgeTone[1] * shade, hedgeTone[2] * shade] as const
    quad(planting, [a0[0], top, a0[1]], [a1[0], top, a1[1]], [b1[0], top, b1[1]], [b0[0], top, b0[1]], [0, 1, 0], leaf, 1)
    quad(planting, [a0[0], 0.12, a0[1]], [a0[0], top, a0[1]], [a1[0], top, a1[1]], [a1[0], 0.12, a1[1]], [-nx, 0, -nz], leaf, 1)
    quad(planting, [b1[0], 0.12, b1[1]], [b1[0], top, b1[1]], [b0[0], top, b0[1]], [b0[0], 0.12, b0[1]], [nx, 0, nz], leaf, 1)
    // End faces where a planter starts or stops: with a gap every 12 m the
    // ends are seen from everywhere, and an open end shows the hedge hollow.
    const tx = station.tx
    const tz = station.tz
    if (i === 0 || !isHedgePlanted(stations[i - 1].s)) {
      quad(planting, [a0[0], 0.12, a0[1]], [a0[0], top, a0[1]], [b0[0], top, b0[1]], [b0[0], 0.12, b0[1]], [-tx, 0, -tz], leaf, 1)
    }
    if (i + 1 >= stations.length - 1 || !isHedgePlanted(stations[i + 1].s)) {
      quad(planting, [a1[0], 0.12, a1[1]], [a1[0], top, a1[1]], [b1[0], top, b1[1]], [b1[0], 0.12, b1[1]], [tx, 0, tz], leaf, 1)
    }

    // The bed: soil either side of the hedge, 0.12 m proud of the paving.
    const e0 = ribbonPoint(ribbon, i, hedgeOffset - waterSign * BED_HALF, halfWidth)
    const e1 = ribbonPoint(ribbon, i + 1, hedgeOffset - waterSign * BED_HALF, halfWidth)
    const f0 = ribbonPoint(ribbon, i, hedgeOffset + waterSign * BED_HALF, halfWidth)
    const f1 = ribbonPoint(ribbon, i + 1, hedgeOffset + waterSign * BED_HALF, halfWidth)
    quad(planting, [f0[0], 0.12, f0[1]], [f1[0], 0.12, f1[1]], [e1[0], 0.12, e1[1]], [e0[0], 0.12, e0[1]], [0, 1, 0], bedTone, 1)
  }

  /* --- the corridor, as straight runs a walkable raster can paint --- */
  const stationPitch = total / (stations.length - 1)
  const runStep = Math.max(1, Math.round(6 / Math.max(0.25, stationPitch)))
  const runs: { from: Vec2; to: Vec2; width: number }[] = []
  for (let i = 0; i < stations.length - 1; i += runStep) {
    const j = Math.min(stations.length - 1, i + runStep)
    runs.push({
      from: [stations[i].x, stations[i].z],
      to: [stations[j].x, stations[j].z],
      width: clearHalfWidth * 2,
    })
  }
  corridor.pavedRuns = runs

  const bulbGeometry = new BufferGeometry()
  bulbGeometry.setAttribute('position', new BufferAttribute(new Float32Array(bulbPositions), 3))
  bulbGeometry.setAttribute('color', new BufferAttribute(new Float32Array(bulbColors), 3))
  bulbGeometry.computeBoundingSphere()

  const railGeometry = toGeometry(rail)
  const plantingGeometry = toGeometry(planting)
  const poolGeometry = toGeometry(pools)
  const lampGeometry = buildLampGeometry()
  const balusterGeometry = buildBalusterGeometry()
  const benchGeometry = buildBenchGeometry()
  const bannerGeometry = buildBannerGeometry()
  const trunkGeometry = buildTrunkGeometry()
  const frondGeometry = buildFrondGeometry()

  const tris = (geometry: BufferGeometry) => geometry.getAttribute('position').count / 3
  const triangles =
    tris(railGeometry) +
    tris(plantingGeometry) +
    tris(poolGeometry) +
    tris(lampGeometry) * lampPosts.length +
    tris(balusterGeometry) * balusters.length +
    tris(benchGeometry) * benches.length +
    tris(bannerGeometry) * banners.length +
    tris(trunkGeometry) * palmTrunks.length +
    tris(frondGeometry) * fronds.length

  return {
    lampPosts,
    balusters,
    benches,
    banners,
    palmTrunks,
    fronds,
    railGeometry,
    plantingGeometry,
    poolGeometry,
    bulbGeometry,
    globeReflectors,
    lampGeometry,
    balusterGeometry,
    benchGeometry,
    bannerGeometry,
    trunkGeometry,
    frondGeometry,
    corridor,
    triangles,
  }
}

/**
 * Brightness multiplier for everything emissive here. Never zero: a globe at
 * dusk still has a filament in it, and the pools fade up rather than snap on.
 */
export function walkwayGlow(night: number): number {
  return 0.06 + 0.94 * Math.min(1, Math.max(0, night))
}
