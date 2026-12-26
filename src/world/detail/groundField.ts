/**
 * The ground field: one small baked texture that tells every ground shader in
 * the world what is happening on the dirt at a given point.
 *
 * WHY A TEXTURE AND NOT A SHADER. Everything in here is a distance field --
 * how far to the promenade kerb, to the waterline, to a desire line people
 * have worn across the lawn. Evaluated honestly in GLSL that is ~50 segment
 * tests per fragment (the walkway, the desire lines and the festival ground's
 * walking lanes, the park's paths and matting, the shoreline edges) plus two
 * area tests, call it 500 ALU on every pixel of ground in the frame. The
 * ground is most of the lower half of the screen at eye height, so on a
 * mid-range Android that is the whole frame budget spent on arithmetic whose
 * answer never changes. Baked once into a 256x256 RGBA texture it is ONE
 * bilinear fetch instead, 256 KiB of VRAM (341 KiB with mips), and the CPU
 * cost is a single pass at startup: measured in Node, 112 ms on the first call
 * and 34 ms once V8 has settled, for 65,536 texels. It runs once per session.
 *
 * The texture is deliberately COARSE -- 1.875 m per texel. It carries only
 * macro structure: where the wear is, where the water is, where it is damp.
 * Every metre-scale and centimetre-scale detail is noise added in the shader
 * on top, which is also what stops the bilinear interpolation from reading as
 * soft blobs: a smooth field dithered by hard noise looks like ground, a
 * smooth field alone looks like an out-of-focus photograph of ground.
 *
 * CHANNELS (all 0..1)
 *   R  wear       0 = undisturbed, 1 = bare trodden earth
 *   G  shore      1 at the waterline, 0 by ~9 m inland
 *   B  moisture   0 = dry, 1 = standing water after the evening's rain
 *   A  plantable  1 = soft ground grass can grow on, 0 = paving, mat or water
 *
 * FRAME: world metres, +x east, +z south, the same frame as marine/survey.ts.
 * Nothing in this file reads a clock, a camera or the renderer, so it runs and
 * can be measured in plain Node.
 */

import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RGBAFormat,
  UnsignedByteType,
} from 'three'
import { CHANNEL, OPEN_WATER, RAIN_TREE, TREE, WALKWAY } from '../marine/composition'
import { VELI_RING_RADIUS } from '../shops/stallLayout'
import {
  BRIDGE_FOOT,
  DANCE_ZONE_POLYGON,
  FLOOR,
  LANE_LENGTH,
  STALL_APRONS,
  rigToVeli,
} from '../veli/dj/danceZone'
import {
  LANE_CORE_HALF,
  LANE_WEAR,
  MAIDAN,
  MAIDAN_WEAR,
  MAIDAN_WEAR_FEATHER,
  frontageLineAt,
  maidanApron,
  maidanLanes,
} from '../veli/maidan/site'
import { EQUIPMENT, PATHS, TREE as PARK_TREE } from '../veli/park/site'
import { overlookSite } from '../marine/overlook/site'
import { BRIDGE_NAV } from '../navigation/festivalSolids'
import { distanceToCarnivalZone } from '../carnival/zone'
import { LAND_CENTRE, LAND_OUTER } from '../city/extent'

export type Vec2 = readonly [number, number]

/**
 * Centre of the baked square. Not the tree: the walkable world runs from the
 * DJ rig in the west to the open water in the east and from the park's north
 * fence down to the channel, and the field should spend its texels on that,
 * not on the empty quadrant behind the camera.
 *
 * DERIVED NOW, from `city/extent.ts`, rather than hand-placed at [20, -40] with
 * a 240 m half-extent. The two were chosen by eye to cover a 340 m land square
 * about the rain tree, and the land has since stopped being that square: it has
 * its own centre and its own shoreline, both computed from the footprints the
 * festival modules publish. A field centred on the old guess now spends texels
 * on open sea at one end and runs out of them before the shore at the other,
 * and nothing would say so -- it would just read as the macro wear quietly
 * stopping 20 m short of the water.
 *
 * The field is a SQUARE (one `STEP` for both axes) and the land is not, so the
 * half-extent is the furthest the land reaches from its own centre on either
 * axis. That is a little wasteful on the short axis and it is the cheap,
 * obviously-correct choice; packing the texels to a rectangle means two steps,
 * two uniforms and a shader change for about 15% of a 144 KiB texture.
 */
export const FIELD_CENTRE: Vec2 = LAND_CENTRE
/** Half-extent of the baked square, metres. Covers the whole land and no more. */
export const FIELD_HALF = Math.max(
  LAND_OUTER.maxX - LAND_CENTRE[0],
  LAND_CENTRE[0] - LAND_OUTER.minX,
  LAND_OUTER.maxZ - LAND_CENTRE[1],
  LAND_CENTRE[1] - LAND_OUTER.minZ,
)
/**
 * Texels on a side.
 *
 * 256 over the old 480 m square was 1.875 m per texel, and that number is the
 * one this module's header defends at length: coarse on purpose, macro
 * structure only, every finer detail added as noise in the shader. The land is
 * smaller now, so holding 256 would make the field FINER at the same cost --
 * which sounds free and is not what was asked for. The client asked to cut
 * load and for nothing inside the kept area to change, so the texel size is
 * held and the texture shrinks instead: whatever side length comes nearest to
 * 1.875 m per texel, rounded to a multiple of 32. At today's extent that is
 * 192, which is 1.90 m per texel -- a 1.1% difference nobody can see -- for
 * 36,864 texels instead of 65,536: 144 KiB of VRAM instead of 256, and a
 * startup bake cut in the same proportion.
 *
 * A multiple of 32 and not a power of two, deliberately. Rounding 194 to a
 * power of two lands on 256 (194 is above the geometric mean of 128 and 256),
 * which is the outcome this block exists to avoid; and the texture is a
 * `DataTexture` with clamped wrapping in a WebGL2 context, where non-power-of-
 * two mipmapping is a supported case and not the old desktop GL footgun.
 */
export const FIELD_TEXEL = 1.875
export const FIELD_SIZE = Math.max(64, Math.round((FIELD_HALF * 2) / FIELD_TEXEL / 32) * 32)

const STEP = (FIELD_HALF * 2) / FIELD_SIZE

/**
 * The Veli cluster -- park, DJ rig, stalls -- is built in the old Fort Kochi
 * survey frame and carried onto the Marine Drive site by one offset in the
 * scene. We need its paths and its dance floor in WORLD metres, so we derive
 * that same offset from the two modules' own constants rather than copying the
 * numbers: if the composition moves the tree, this moves with it.
 */
export const VELI_TO_WORLD: Vec2 = [TREE[0] - PARK_TREE.x, TREE[1] - PARK_TREE.z]

const toWorld = (p: Vec2): Vec2 => [p[0] + VELI_TO_WORLD[0], p[1] + VELI_TO_WORLD[1]]

/* ------------------------------------------------------------------ *
 * Small deterministic maths. No Math.random anywhere in this file: the
 * same build must give the same ground on every machine and every
 * reload, or two players standing in one spot see different dirt.
 * ------------------------------------------------------------------ */

function hash2(ix: number, iz: number): number {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Value noise with a smoothstep interpolant. One unit = one cell. */
function valueNoise(x: number, z: number): number {
  const ix = Math.floor(x)
  const iz = Math.floor(z)
  const fx = x - ix
  const fz = z - iz
  const ux = fx * fx * (3 - 2 * fx)
  const uz = fz * fz * (3 - 2 * fz)
  const a = hash2(ix, iz)
  const b = hash2(ix + 1, iz)
  const c = hash2(ix, iz + 1)
  const d = hash2(ix + 1, iz + 1)
  return (a + (b - a) * ux) * (1 - uz) + (c + (d - c) * ux) * uz
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** 0 below `edge0`, 1 above `edge1`, smooth between. Handles edge0 > edge1. */
function smoothstep(edge0: number, edge1: number, v: number): number {
  if (edge0 === edge1) return v < edge0 ? 0 : 1
  const t = clamp01((v - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

/* ------------------------------------------------------------------ *
 * The sources
 * ------------------------------------------------------------------ */

/**
 * A line people walk along, with how wide the worn strip is and how bare it
 * gets. These are NOT surveyed and never could be -- nobody maps a footpath
 * that only exists because of where the stage is. Every one of them joins two
 * things a visitor actually goes to, and they are declared here rather than
 * guessed at in a shader so they can be read, argued with and moved.
 */
type DesireLine = {
  points: readonly Vec2[]
  /** Half-width of the fully bare core, metres. */
  core: number
  /** How bare the core gets, 0..1. */
  weight: number
}

/** Wear fades to nothing this far outside the bare core. */
const WEAR_FEATHER = 2.6

/**
 * Segments packed into one flat Float64Array, twelve numbers each.
 *
 * Not style for its own sake: the bake visits 65,536 texels and tests every
 * segment against each, so this is the hottest loop in the module. An array of
 * objects costs a property load per field and leaves V8 guessing at the shape;
 * a flat buffer is indexed arithmetic and nothing else. Measured: it took the
 * warmed bake from 153 ms to 34 ms.
 *
 *   0..3   influence AABB (minX, maxX, minZ, maxZ)
 *   4,5    start point
 *   6,7    start -> end vector
 *   8      1 / |v|^2, zero for a degenerate point segment
 *   9      core half-width      10  reach (core + feather)   11  weight
 */
const STRIDE = 12

function packSegments(lines: readonly DesireLine[], feather: number): Float64Array {
  let count = 0
  for (const line of lines) count += Math.max(1, line.points.length - 1)
  const out = new Float64Array(count * STRIDE)
  let o = 0
  for (const line of lines) {
    const reach = line.core + feather
    const spans = Math.max(1, line.points.length - 1)
    for (let i = 0; i < spans; i++) {
      const a = line.points[i]
      const b = line.points[Math.min(i + 1, line.points.length - 1)]
      const dx = b[0] - a[0]
      const dz = b[1] - a[1]
      const len2 = dx * dx + dz * dz
      out[o] = Math.min(a[0], b[0]) - reach
      out[o + 1] = Math.max(a[0], b[0]) + reach
      out[o + 2] = Math.min(a[1], b[1]) - reach
      out[o + 3] = Math.max(a[1], b[1]) + reach
      out[o + 4] = a[0]
      out[o + 5] = a[1]
      out[o + 6] = dx
      out[o + 7] = dz
      out[o + 8] = len2 > 1e-9 ? 1 / len2 : 0
      out[o + 9] = line.core
      out[o + 10] = reach
      out[o + 11] = line.weight
      o += STRIDE
    }
  }
  return out
}

/** Distance from (x, z) to the segment packed at `o`. */
function packedDistance(segs: Float64Array, o: number, x: number, z: number): number {
  const ax = segs[o + 4]
  const az = segs[o + 5]
  const vx = segs[o + 6]
  const vz = segs[o + 7]
  let t = ((x - ax) * vx + (z - az) * vz) * segs[o + 8]
  if (t < 0) t = 0
  else if (t > 1) t = 1
  const dx = x - (ax + vx * t)
  const dz = z - (az + vz * t)
  return Math.sqrt(dx * dx + dz * dz)
}

/**
 * Where the crowd goes, and so where the grass has stopped growing.
 *
 * The promenade's own trodden verge is NOT in this list and must not be: it is
 * derived from the distance to the walkway centreline, which the bake already
 * computes for the hard-surface mask. One distance, two uses.
 */
function desireLines(): DesireLine[] {
  const tree: Vec2 = [RAIN_TREE[0], RAIN_TREE[1]]
  const dance = DANCE_ZONE_POLYGON.map(toWorld)

  return [
    /*
     * TREE TO THE FOOD FRONTAGE -- the single busiest line in the scene, and
     * it had to be re-derived rather than left alone.
     *
     * It used to read `[tree, [2, -86], [20, -80], [38, -76]]`: four points in
     * WORLD metres, written by hand, running from the trunk out to the palm
     * walkway. Two of those four now land inside the children's park, which has
     * come back onto this ground as an L down the walkway edge -- (20, -80) is
     * 9 m inside its inner hedge and (38, -76) is in the middle of its lawn. A
     * 2.4 m band of bare earth worn across a park lawn and under a hedge is the
     * same defect this file already records twice below: a trodden track to
     * something that is no longer where the track was written.
     *
     * So it is a function of the frontage now, not of four remembered metres.
     * It runs from the trunk to the counter line at the trunk's own latitude,
     * which is where the crowd under the tree is actually walking to, and it
     * stops there -- the walk ONWARDS to the promenade is `maidanLanes()`
     * below, which goes round the park because it has to.
     */
    {
      points: [
        tree,
        toWorld([MAIDAN.west - 4, PARK_TREE.z]),
        toWorld([frontageLineAt(PARK_TREE.z) - QUEUE_STANDOFF, PARK_TREE.z]),
      ],
      core: 2.4,
      weight: 0.95,
    },
    /*
     * THE WORN PATH TO THE DJ IS GONE FROM TREE SIDE.
     *
     * It used to be `[tree, [-36, -92], [-50, -92]]` — two metres of bare
     * earth running 50 m west of the trunk to a rig that is now across the
     * canal. Leaving it would have been the most visible leftover of the whole
     * move: a trodden track worn into the grass, leading to nothing, on the
     * side of the water the brief says must read as calm and finished. The
     * dance floor's own bare patch is derived from `DANCE_ZONE_POLYGON` and
     * travelled with it; this line was hand-written in world metres and did
     * not.
     *
     * Its replacement is on PARTY SIDE and derived: the clear lane out of the
     * bridge's far foot into the back of the crowd, which is where every
     * single visitor to the stage now walks.
     */
    {
      points: [
        toWorld([BRIDGE_FOOT[0], BRIDGE_FOOT[1]]),
        toWorld([BRIDGE_FOOT[0], BRIDGE_FOOT[1] - LANE_LENGTH]),
        toWorld(rigToVeli(FLOOR.backForward + 1.5, 0)),
      ],
      core: 2.4,
      weight: 0.95,
    },
    // The three walking lanes across the open festival ground, from the
    // bazaar's east aisle out to the promenade. These REPLACE the single line
    // that used to run from the trunk to the park's west entrance: the park has
    // moved to Land 2 and that line, being anchored on `PARK.west`, would have
    // followed it and worn a path across the open water. The lanes are the
    // festival ground's own and are anchored on the trunk and on the ground's
    // east edge -- see `veli/maidan/site.maidanLanes`.
    //
    // Bare earth rather than merely trodden: a lane you cannot see is not a
    // lane, and the contrast against the apron below is what reads as one.
    ...maidanLanes().map((lane) => ({
      points: lane.map(toWorld),
      core: LANE_CORE_HALF,
      weight: LANE_WEAR,
    })),
    /*
     * ALSO GONE: "DJ rig to the promenade, round the south of the dance
     * floor", `[[-52, -74], [-20, -66], [10, -64], [36, -66]]`. Same defect,
     * same reason — it started at the old rig and ran 88 m east across ground
     * that is now plain open maidan, which the three `maidanLanes` above
     * already wear correctly.
     *
     * What replaces it is the fringe of trodden ground round the two stall
     * aprons flanking the lane, where the queues stand. Derived from the
     * aprons, so it cannot be left behind the next time the stage moves.
     */
    ...STALL_APRONS.map((apron) => ({
      points: [...apron.map((p) => toWorld([p[0], p[1]])), toWorld([apron[0][0], apron[0][1]])],
      core: 1.5,
      weight: 0.65,
    })),
    // The bank walk along the channel, down to the bridge approach.
    { points: [[-60, -166], [-20, -168], [16, -170], [36, -176]], core: 1.7, weight: 0.7 },
    // Round the edge of the dance floor, where people stand to watch.
    { points: [...dance, dance[0]], core: 1.4, weight: 0.6 },
  ]
}

/** Hard surfaces nothing grows through. `core` is the half width. */
function hardRuns(): DesireLine[] {
  const runs: DesireLine[] = [
    // The promenade is handled analytically, not here -- see WALK_HALF.
  ]
  for (const path of PATHS) {
    runs.push({
      points: [toWorld(path.from), toWorld(path.to)],
      core: path.width / 2 + 0.25,
      weight: 1,
    })
  }
  // The stone aprons at both ends of the Rainbow Bridge, in strips: one wide run
  // would round its ends off a whole half width out into the grass.
  for (const apron of overlookSite(BRIDGE_NAV).aprons) {
    const strips = Math.max(1, Math.ceil((apron.x1 - apron.x0) / 1.6))
    const half = (apron.x1 - apron.x0) / strips / 2
    for (let k = 0; k < strips; k += 1) {
      const x = apron.x0 + half * (2 * k + 1)
      runs.push({ points: [[x, apron.z0 + half], [x, apron.z1 - half]], core: half + 0.25, weight: 1 })
    }
  }
  // Rubber safety matting under every piece of play equipment.
  for (const piece of EQUIPMENT) {
    const at = toWorld([piece.x, piece.z])
    runs.push({ points: [at], core: piece.size * 1.35 + 0.6, weight: 1 })
  }
  return runs
}

/**
 * How far short of a counter the queue stands, metres. `STALL_STATIONS`'s
 * furthest customer is 1.62 m out from the stall centre; 2 m is that plus a
 * shoulder, which is where the grass actually stops.
 */
const QUEUE_STANDOFF = 2

/** Paved half-width of the promenade, plus its kerb and railing plinth. */
const WALK_HALF = 6.9
/** The trodden strip beside the stone reaches this far out. */
const WALK_VERGE = 11.6
/** Stalls ring the tree at this radius; the queue wears a band around it. */
// Imported, not copied. This was 19.5 against a market that now sits at 17.5,
// so the trodden band was worn 2 m outside the stalls people actually queue at.
const STALL_RING = VELI_RING_RADIUS

type Ring = {
  /** Flat x, z pairs. */
  points: Float64Array
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

function packRing(ring: readonly Vec2[]): Ring {
  const points = new Float64Array(ring.length * 2)
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (let i = 0; i < ring.length; i++) {
    points[i * 2] = ring[i][0]
    points[i * 2 + 1] = ring[i][1]
    minX = Math.min(minX, ring[i][0])
    maxX = Math.max(maxX, ring[i][0])
    minZ = Math.min(minZ, ring[i][1])
    maxZ = Math.max(maxZ, ring[i][1])
  }
  return { points, minX, maxX, minZ, maxZ }
}

function ringContains(ring: Ring, x: number, z: number): boolean {
  const p = ring.points
  const n = p.length / 2
  let inside = false
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = p[i * 2]
    const zi = p[i * 2 + 1]
    const xj = p[j * 2]
    const zj = p[j * 2 + 1]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

function ringEdgeDistance(ring: Ring, x: number, z: number): number {
  const p = ring.points
  const n = p.length / 2
  let best = Infinity
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = p[j * 2]
    const az = p[j * 2 + 1]
    const vx = p[i * 2] - ax
    const vz = p[i * 2 + 1] - az
    const len2 = vx * vx + vz * vz
    let t = len2 > 0 ? ((x - ax) * vx + (z - az) * vz) / len2 : 0
    if (t < 0) t = 0
    else if (t > 1) t = 1
    const dx = x - (ax + vx * t)
    const dz = z - (az + vz * t)
    const d2 = dx * dx + dz * dz
    if (d2 < best) best = d2
  }
  return Math.sqrt(best)
}

/* ------------------------------------------------------------------ *
 * The bake
 * ------------------------------------------------------------------ */

export type GroundFieldData = {
  data: Uint8Array
  size: number
  centre: Vec2
  half: number
  /** Milliseconds the bake took. Reported so a regression is visible. */
  buildMs: number
}

/**
 * Bakes the field. Pure, deterministic and free of anything that needs a GL
 * context, so every number in it can be checked in plain Node.
 */
export function bakeGroundField(): GroundFieldData {
  const started = Date.now()
  const size = FIELD_SIZE
  const data = new Uint8Array(size * size * 4)

  const wearSegs = packSegments(desireLines(), WEAR_FEATHER)
  const hardSegs = packSegments(hardRuns(), 0.9)
  const walkSegs = packSegments(
    [{ points: WALKWAY.map((p) => [p[0], p[1]] as Vec2), core: WALK_HALF, weight: 1 }],
    WALK_VERGE - WALK_HALF,
  )
  const dance = packRing(DANCE_ZONE_POLYGON.map(toWorld))
  // The open festival ground east of the tree -- 5 200 m2 of it, which is an
  // AREA and not a line, the same argument the dance floor makes above. One
  // ring with an AABB reject costs the bake a point-in-polygon and an edge
  // distance over four edges for the texels near it, against the ~70 segment
  // tests a hatching of parallel desire lines would have cost every texel.
  const maidan = packRing(maidanApron().map(toWorld))
  const waters = [
    packRing(CHANNEL.map((p) => [p[0], p[1]] as Vec2)),
    packRing(OPEN_WATER.map((p) => [p[0], p[1]] as Vec2)),
  ]
  const treeX = RAIN_TREE[0]
  const treeZ = RAIN_TREE[1]

  const x0 = FIELD_CENTRE[0] - FIELD_HALF
  const z0 = FIELD_CENTRE[1] - FIELD_HALF

  for (let j = 0; j < size; j++) {
    const z = z0 + (j + 0.5) * STEP
    for (let i = 0; i < size; i++) {
      const x = x0 + (i + 0.5) * STEP

      /* --- the promenade, once: hard mask and trodden verge together --- */
      let walkDist = Infinity
      for (let o = 0; o < walkSegs.length; o += STRIDE) {
        if (x < walkSegs[o] || x > walkSegs[o + 1]) continue
        if (z < walkSegs[o + 2] || z > walkSegs[o + 3]) continue
        const d = packedDistance(walkSegs, o, x, z)
        if (d < walkDist) walkDist = d
      }

      /* --- wear ---------------------------------------------------- */
      let wear = 0.62 * smoothstep(WALK_VERGE, WALK_HALF, walkDist)
      for (let o = 0; o < wearSegs.length; o += STRIDE) {
        if (x < wearSegs[o] || x > wearSegs[o + 1]) continue
        if (z < wearSegs[o + 2] || z > wearSegs[o + 3]) continue
        const d = packedDistance(wearSegs, o, x, z)
        const w = wearSegs[o + 11] * smoothstep(wearSegs[o + 10], wearSegs[o + 9], d)
        if (w > wear) wear = w
      }
      // The dance floor is not a line, it is 473 m2 of packed earth.
      if (ringContains(dance, x, z)) wear = Math.max(wear, 0.92)
      // The festival ground: dry December grass over packed earth, which is
      // the same surface recipe as the maidan around the tree and is what was
      // asked for in the park's place. Full value right to the edge and a
      // feather OUTSIDE it, so the ground does not announce a boundary that
      // nothing stands on.
      if (
        x >= maidan.minX - MAIDAN_WEAR_FEATHER &&
        x <= maidan.maxX + MAIDAN_WEAR_FEATHER &&
        z >= maidan.minZ - MAIDAN_WEAR_FEATHER &&
        z <= maidan.maxZ + MAIDAN_WEAR_FEATHER
      ) {
        const fade = ringContains(maidan, x, z)
          ? 1
          : smoothstep(MAIDAN_WEAR_FEATHER, 0, ringEdgeDistance(maidan, x, z))
        if (fade > 0) wear = Math.max(wear, MAIDAN_WEAR * fade)
      }
      const dTree = Math.sqrt((x - treeX) * (x - treeX) + (z - treeZ) * (z - treeZ))
      // Bare ground and surface roots inside the trunk's buttress.
      if (dTree < 9.5) wear = Math.max(wear, 0.9 * smoothstep(9.5, 4.0, dTree))
      // The stall ring: eleven stalls at 19 m, and the queue that wears a band
      // around them. An annulus, not eighteen chords of a polygon.
      const dRing = Math.abs(dTree - STALL_RING)
      if (dRing < 4.6) wear = Math.max(wear, 0.72 * smoothstep(4.6, 1.6, dRing))

      /* --- water, shore and plantability --------------------------- */
      let inWater = false
      let shoreDist = Infinity
      for (const ring of waters) {
        if (x < ring.minX - 10 || x > ring.maxX + 10) continue
        if (z < ring.minZ - 10 || z > ring.maxZ + 10) continue
        if (ringContains(ring, x, z)) inWater = true
        const d = ringEdgeDistance(ring, x, z)
        if (d < shoreDist) shoreDist = d
      }
      const shore = inWater ? 1 : smoothstep(9, 0, shoreDist)

      let plantable = inWater ? 0 : smoothstep(WALK_HALF, WALK_HALF + 0.9, walkDist)
      if (plantable > 0) {
        for (let o = 0; o < hardSegs.length; o += STRIDE) {
          if (x < hardSegs[o] || x > hardSegs[o + 1]) continue
          if (z < hardSegs[o + 2] || z > hardSegs[o + 3]) continue
          const d = packedDistance(hardSegs, o, x, z)
          const open = smoothstep(hardSegs[o + 9], hardSegs[o + 10], d)
          if (open < plantable) plantable = open
          if (plantable <= 0) break
        }
      }
      // Nor through the carnival's fairground floor (carnival/zone.ts).
      if (plantable > 0) plantable *= smoothstep(0, 1.5, distanceToCarnivalZone(x, z))
      // Nothing grows on a floor three hundred people are dancing on, and
      // nothing grows in the last two metres of beach before the water.
      plantable *= 1 - 0.95 * smoothstep(0.55, 0.9, wear)
      plantable *= smoothstep(1, 0.55, shore)

      /* --- moisture ------------------------------------------------ */
      // Blotches at ~24 m broken by a second octave at ~7 m: the evening's
      // rain has not dried evenly, which is what a Kochi December looks like.
      const m0 = valueNoise(x / 24 + 11.3, z / 24 - 4.7)
      const m1 = valueNoise(x / 7.5 - 3.1, z / 7.5 + 9.2)
      let moisture = clamp01(m0 * 0.78 + m1 * 0.3 - 0.18)
      // Wetter towards the water, and wetter where the ground is packed bare
      // and can no longer drain -- which is where puddles really do sit.
      moisture = clamp01(moisture + 0.3 * shore + 0.22 * smoothstep(0.5, 0.95, wear))
      // The canopy drip line: a rain tree sheds a ring of water off its rim.
      if (Math.abs(dTree - 31) < 5) {
        moisture = clamp01(moisture + 0.3 * smoothstep(5, 0, Math.abs(dTree - 31)))
      }

      const o = (j * size + i) * 4
      data[o] = Math.round(clamp01(wear) * 255)
      data[o + 1] = Math.round(clamp01(shore) * 255)
      data[o + 2] = Math.round(clamp01(moisture) * 255)
      data[o + 3] = Math.round(clamp01(plantable) * 255)
    }
  }

  return {
    data,
    size,
    centre: FIELD_CENTRE,
    half: FIELD_HALF,
    buildMs: Date.now() - started,
  }
}

/** Bilinear read of a baked field, in world metres. Mirrors the GPU fetch. */
export function sampleField(
  field: GroundFieldData,
  x: number,
  z: number,
): { wear: number; shore: number; moisture: number; plantable: number } {
  const n = field.size
  const span = field.half * 2
  const u = clamp01((x - (field.centre[0] - field.half)) / span) * n - 0.5
  const v = clamp01((z - (field.centre[1] - field.half)) / span) * n - 0.5
  const i0 = Math.max(0, Math.min(n - 1, Math.floor(u)))
  const j0 = Math.max(0, Math.min(n - 1, Math.floor(v)))
  const i1 = Math.min(n - 1, i0 + 1)
  const j1 = Math.min(n - 1, j0 + 1)
  const fx = clamp01(u - i0)
  const fz = clamp01(v - j0)

  const read = (i: number, j: number, c: number) => field.data[(j * n + i) * 4 + c] / 255
  const lerp2 = (c: number) =>
    (read(i0, j0, c) * (1 - fx) + read(i1, j0, c) * fx) * (1 - fz) +
    (read(i0, j1, c) * (1 - fx) + read(i1, j1, c) * fx) * fz

  return {
    wear: lerp2(0),
    shore: lerp2(1),
    moisture: lerp2(2),
    plantable: lerp2(3),
  }
}

let cached: { field: GroundFieldData; texture: DataTexture } | null = null

/**
 * The one field and the one texture, shared by the terrain materials and by
 * the near-field detail. Built on first use and never rebuilt: it depends on
 * nothing that changes at runtime.
 */
export function groundField(): { field: GroundFieldData; texture: DataTexture } {
  if (cached) return cached
  const field = bakeGroundField()
  const texture = new DataTexture(
    field.data,
    field.size,
    field.size,
    RGBAFormat,
    UnsignedByteType,
  )
  // Raw data, NOT colour: sRGB decoding these would bend every distance field
  // in the place. three defaults to NoColorSpace for a DataTexture, but say so
  // explicitly, because getting it wrong is silent.
  texture.colorSpace = NoColorSpace
  texture.wrapS = ClampToEdgeWrapping
  texture.wrapT = ClampToEdgeWrapping
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  cached = { field, texture }
  return cached
}
