import {
  BRIDGE,
  CHANNEL,
  JETTY,
  OPEN_WATER,
  TREE,
  WALKWAY,
} from '../world/marine/composition'
import { inJettyFootprint } from '../world/marine/jetty/jettySite'
import {
  CANOPY_HALF_SPREAD,
  DANCE_ZONE_CENTRE,
  DANCE_ZONE_POLYGON,
  RAIN_TREE_CENTRE,
  RIG_FOOTPRINT,
  RIG_ORIGIN,
  SPEAKER_STACKS,
} from '../world/veli/dj/danceZone'
import { clamp, smoothstep } from './spatial'
import type { Surface } from './sources'

/**
 * WHERE EVERYTHING IS, for the ears.
 *
 * The scene composes two coordinate frames. `marine/composition.ts` is the
 * world frame the camera and the avatar live in; the whole Veli cluster — the
 * rain tree, the DJ rig, the dance floor, the stalls, the play park — was
 * built in the old Fort Kochi survey frame and is carried onto the site by one
 * translation in Scene.tsx. The audio used to be written against the Fort
 * Kochi frame directly, which put the PA emitter 1.7 km from the PA you can
 * see; this module is the single place that knows about the translation, and
 * everything audible is derived from it.
 *
 * Nothing here invents a position. Every number is read from the module that
 * actually renders the thing, so a nudge to the composition moves the sound
 * with it. The one exception is the park box, which is noted where it appears.
 *
 * Frame: 1 unit = 1 metre, +x east, +z south, origin = Marine Drive Ground.
 */

export type Vec2 = readonly [number, number]

/**
 * The offset Scene.tsx carries the Veli cluster by, recomputed from the two
 * numbers it is the difference of rather than copied. If either moves, this
 * follows; if someone deletes the transform, this is the one line to change.
 */
export const VELI_TO_WORLD: Vec2 = [TREE[0] - RAIN_TREE_CENTRE[0], TREE[1] - RAIN_TREE_CENTRE[1]]

/** A point in the old Veli frame, in world metres. */
export function fromVeli(p: Vec2): Vec2 {
  return [p[0] + VELI_TO_WORLD[0], p[1] + VELI_TO_WORLD[1]]
}

const speakerMid: Vec2 = [
  (SPEAKER_STACKS[0][0] + SPEAKER_STACKS[1][0]) / 2,
  (SPEAKER_STACKS[0][1] + SPEAKER_STACKS[1][1]) / 2,
]

/**
 * The park's extent, from `world/veli/park/site.ts` PARK.
 *
 * COPIED, not imported, and this is the one place in this module that does
 * that: park/site.ts pulls in three.js and BufferGeometryUtils, and the audio
 * engine is unlocked from a tap on the entry screen, before the 3D world's
 * module graph has to exist. Four numbers against a few hundred kilobytes of
 * geometry code in the audio chunk is the trade. `north` tracked the bridge
 * down-frame when the channel moved (1500 -> 1528); if these drift again the
 * park simply sounds slightly the wrong size.
 */
const PARK_VELI = { west: 318, east: 357, north: 1528, south: 1660 } as const

const parkNW = fromVeli([PARK_VELI.west, PARK_VELI.north])
const parkSE = fromVeli([PARK_VELI.east, PARK_VELI.south])

/** Everything the soundscape is hung on, in world metres. */
export const PLACES = {
  /** The rain tree's trunk. */
  tree: { x: TREE[0], z: TREE[1] } as const,
  /** The DJ rig's origin — the decks. */
  rig: { x: fromVeli(RIG_ORIGIN)[0], z: fromVeli(RIG_ORIGIN)[1] } as const,
  /** Between the two speaker stacks: where the PA actually radiates from. */
  pa: { x: fromVeli(speakerMid)[0], z: fromVeli(speakerMid)[1] } as const,
  /** Centroid of the dance floor. */
  danceFloor: { x: fromVeli(DANCE_ZONE_CENTRE)[0], z: fromVeli(DANCE_ZONE_CENTRE)[1] } as const,
  /** Centre of the play park. */
  park: { x: (parkNW[0] + parkSE[0]) / 2, z: (parkNW[1] + parkSE[1]) / 2 } as const,
  /** Mid-span of the arch bridge. */
  bridge: { x: BRIDGE[0], z: BRIDGE[1] } as const,
  /** The far end of the jetty, out over the water. */
  jetty: { x: JETTY[1][0], z: JETTY[1][1] } as const,
} as const

/**
 * Which way the PA throws: the rig stands at RIG_YAW = 0 and faces its dance
 * floor, which is laid out along +x from the barricade. The cluster is carried
 * here by a translation, not a rotation, so the axis survives unchanged.
 * Checked below rather than asserted in a comment.
 */
export const PA_AXIS: Vec2 = (() => {
  const toFloor: Vec2 = [DANCE_ZONE_CENTRE[0] - speakerMid[0], DANCE_ZONE_CENTRE[1] - speakerMid[1]]
  const len = Math.hypot(toFloor[0], toFloor[1]) || 1
  return [toFloor[0] / len, toFloor[1] / len]
})()

/** The dance floor, in world metres. */
export const DANCE_FLOOR: readonly Vec2[] = DANCE_ZONE_POLYGON.map(fromVeli)

/* ------------------------------------------------------------------ *
 * Geometry helpers. All 2-D, all allocation-free in the hot paths.
 * ------------------------------------------------------------------ */

/** Squared distance from a point to a segment, and where along it that was. */
function closestOnSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { d2: number; t: number } {
  const dx = bx - ax
  const dz = bz - az
  const len2 = dx * dx + dz * dz
  const t = len2 < 1e-9 ? 0 : clamp(((px - ax) * dx + (pz - az) * dz) / len2, 0, 1)
  const cx = ax + dx * t
  const cz = az + dz * t
  const ex = px - cx
  const ez = pz - cz
  return { d2: ex * ex + ez * ez, t }
}

function distanceToPolyline(px: number, pz: number, points: readonly Vec2[], closed: boolean): number {
  let best = Infinity
  const last = closed ? points.length : points.length - 1
  for (let i = 0; i < last; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    const { d2 } = closestOnSegment(px, pz, a[0], a[1], b[0], b[1])
    if (d2 < best) best = d2
  }
  return Math.sqrt(best)
}

function pointInPolygon(px: number, pz: number, points: readonly Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]
    const b = points[j]
    if (a[1] > pz !== b[1] > pz) {
      const x = ((b[0] - a[0]) * (pz - a[1])) / (b[1] - a[1] || 1e-9) + a[0]
      if (px < x) inside = !inside
    }
  }
  return inside
}

/** Walk a path dropping a point every `spacing` metres. */
function samplePath(points: readonly Vec2[], spacing: number, closed: boolean, into: Vec2[]): void {
  let carry = 0
  const last = closed ? points.length : points.length - 1
  for (let i = 0; i < last; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    const dx = b[0] - a[0]
    const dz = b[1] - a[1]
    const len = Math.hypot(dx, dz)
    if (len < 1e-6) continue
    let t = carry
    while (t < len) {
      into.push([a[0] + (dx * t) / len, a[1] + (dz * t) / len])
      t += spacing
    }
    carry = t - len
  }
}

/* ------------------------------------------------------------------ *
 * Water
 * ------------------------------------------------------------------ */

/** Spacing of the water emitters along a bank, in metres. */
export const WATER_SPACING = 18

/**
 * How far from the festival a water emitter is still worth carrying. The open
 * backwater runs out to x = 560 and z = 470 and the far bank is pure backdrop;
 * carrying it would cost a distance test per tick for something 400 m away.
 */
const WATER_KEEP_RADIUS = 330

export type WaterKind = 'channel' | 'open'

export interface WaterPoint {
  readonly x: number
  readonly z: number
  readonly kind: WaterKind
}

/**
 * Where the water meets the land, sampled.
 *
 * A point source at "the water" is wrong in the two ways that matter: it pans
 * to one place while you walk along a bank that is in front of you the whole
 * time, and it gets quieter as you walk parallel to it. So both water bodies
 * are sampled along their edges and the engine's nearest-and-loudest culling
 * picks the handful either side of the avatar.
 *
 * The two bodies get different sounds. The channel under the bridge is 26 m of
 * enclosed water that laps; the open backwater has fetch enough to wash.
 */
function buildWaterPoints(): WaterPoint[] {
  const out: WaterPoint[] = []
  const centre = PLACES.tree
  const take = (ring: readonly Vec2[], kind: WaterKind) => {
    const samples: Vec2[] = []
    samplePath(ring, WATER_SPACING, true, samples)
    for (const s of samples) {
      if (Math.hypot(s[0] - centre.x, s[1] - centre.z) > WATER_KEEP_RADIUS) continue
      out.push({ x: s[0], z: s[1], kind })
    }
  }
  take(CHANNEL, 'channel')
  take(OPEN_WATER, 'open')
  return out
}

let waterCache: readonly WaterPoint[] | null = null

export function waterPoints(): readonly WaterPoint[] {
  if (!waterCache) waterCache = buildWaterPoints()
  return waterCache
}

/* ------------------------------------------------------------------ *
 * Ground cover, for footsteps
 * ------------------------------------------------------------------ */

/** Half the walkway's paved width — `Walkway width={12}` in Scene.tsx. */
const WALKWAY_HALF_WIDTH = 6
/** Half the bridge deck's width and its length along the walkway's axis. */
const BRIDGE_HALF_WIDTH = 2.6
const BRIDGE_HALF_LENGTH = 16
/**
 * How far back from the water's edge the ground is still wet sand. Also what
 * slows the avatar down: Scene.tsx reads `surfaceAt(...) === 'sand'`.
 */
const SAND_BAND = 5.5

/**
 * What is under the avatar's feet.
 *
 * Ordered by what overrides what, most specific first: a deck beats paving,
 * paving beats the sand at the water's edge, and the edge beats the ground.
 *
 * The default is grass, not stone: this is a ground and a park, not a street.
 * There is no tar anywhere in the composed scene — the street network is not
 * mounted — so `tar` is reachable only if roads come back, which is why its
 * recipe is still in footstepSynth.
 */
export function surfaceAt(x: number, z: number): Surface {
  // The bridge deck, which runs across the channel along the walkway's axis.
  if (Math.abs(x - BRIDGE[0]) <= BRIDGE_HALF_WIDTH && Math.abs(z - BRIDGE[1]) <= BRIDGE_HALF_LENGTH) {
    return 'bridge'
  }
  // The jetty, out over the water. Asked of the jetty module rather than
  // measured from the centreline: the deck is 6 m but the forecourt, the head
  // and the pontoon are 12, 12 and 3 m across, and a 3 m band down the middle
  // had two thirds of the structure sounding like grass.
  if (inJettyFootprint(x, z)) return 'wood'
  // The promenade.
  if (distanceToPolyline(x, z, WALKWAY, false) <= WALKWAY_HALF_WIDTH) return 'stone'
  // The strip the water has wetted, on either bank.
  for (const ring of [CHANNEL, OPEN_WATER]) {
    if (distanceToPolyline(x, z, ring, true) <= SAND_BAND) return 'sand'
  }
  // The park's own paths are stone, but at this scale the park reads as grass.
  return 'grass'
}

/** True when the point is in the water at all — useful for debug overlays. */
export function isOverWater(x: number, z: number): boolean {
  return pointInPolygon(x, z, CHANNEL) || pointInPolygon(x, z, OPEN_WATER)
}

/* ------------------------------------------------------------------ *
 * Occlusion
 * ------------------------------------------------------------------ */

/**
 * The composed scene has no buildings in it — Scene.tsx mounts FortKochiCity
 * with `buildings={false}` — so the segment-crossing index in spatial.ts has
 * nothing to index and every source would be permanently in clear line of
 * sight. What actually stands between you and the PA here is the tree, the rig
 * itself and the LED wall behind it, all of which are round-ish masses rather
 * than walls.
 *
 * So occlusion here is a field of soft circular absorbers. Two reasons it is
 * better than a wall test for this scene, beyond having something to test:
 *
 *  - It is CONTINUOUS. A segment-crossing test flips between integers as you
 *    walk, and the engine's 0.16 s smoothing then turns a step into a swell;
 *    a depth-of-penetration test already varies smoothly, so the muffling
 *    comes on as you move behind the trunk rather than snapping on.
 *  - A tree is not a wall. Half-blocked by a canopy is a real acoustic state
 *    and the right answer is somewhere between 0 and 1, not either of them.
 */
interface Absorber {
  readonly x: number
  readonly z: number
  readonly r: number
  /** How much of the 6-10 dB occlusion budget a full pass through this costs. */
  readonly strength: number
}

function buildAbsorbers(): Absorber[] {
  const out: Absorber[] = []

  // The rain tree. The trunk and the dense inner crown are what you can hear
  // being in the way; the thin outer canopy is not. CANOPY_HALF_SPREAD is
  // 34.6 m, and a third of it is the part with wood in it.
  out.push({ x: PLACES.tree.x, z: PLACES.tree.z, r: CANOPY_HALF_SPREAD / 3, strength: 0.75 })

  // The rig: its keep-out box is the platform, the stacks and the banner, and
  // the LED wall stands in the middle of it, 13.2 m wide and 7.2 m tall. Three
  // absorbers along the box's long axis cover it without a polygon test.
  const w = fromVeli([RIG_FOOTPRINT.minX, RIG_FOOTPRINT.minZ])
  const e = fromVeli([RIG_FOOTPRINT.maxX, RIG_FOOTPRINT.maxZ])
  const cx = (w[0] + e[0]) / 2
  for (let i = 0; i < 3; i++) {
    const t = (i + 0.5) / 3
    out.push({ x: cx, z: w[1] + (e[1] - w[1]) * t, r: 2.6, strength: 1 })
  }

  return out
}

let absorberCache: readonly Absorber[] | null = null

/**
 * A line-of-sight probe in the shape `AudioEngine.setOcclusionProbe` wants:
 * 0 is clear, 1 is as blocked as this engine ever goes (10 dB and a 700 Hz
 * cutoff — see `occlusionDb`, which deliberately never silences anything).
 */
export function occlusionBetween(ax: number, az: number, bx: number, bz: number): number {
  if (!absorberCache) absorberCache = buildAbsorbers()
  let blocked = 0
  for (const o of absorberCache) {
    const { d2, t } = closestOnSegment(o.x, o.z, ax, az, bx, bz)
    // Only count it if it is BETWEEN the two, not behind either of them. The
    // clamped t lands on an endpoint when the absorber is off the end of the
    // ray, and an absorber you are standing inside blocks nothing: you are on
    // its near side, and both t = 0 and t = 1 mean exactly that.
    if (t <= 0.001 || t >= 0.999) continue
    const d = Math.sqrt(d2)
    if (d >= o.r) continue
    // Chord depth, normalised: grazing the edge is nothing, through the middle
    // is everything. Smoothstepped so there is no corner at the rim either.
    blocked += smoothstep(1, 0.15, d / o.r) * o.strength
  }
  return clamp(blocked, 0, 1)
}

/** Count, for the dev overlay and for the tests. */
export function absorberCount(): number {
  if (!absorberCache) absorberCache = buildAbsorbers()
  return absorberCache.length
}
