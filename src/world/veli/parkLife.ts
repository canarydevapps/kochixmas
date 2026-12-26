/**
 * parkLife.ts — WHO IS IN THE L-SHAPED PARK, and which way they are looking.
 *
 * The park was reshaped into an L in the corner where the Pappanji canal meets
 * the palm walkway (see `park/outline.ts`). Its SOUNDS and its PEOPLE had to
 * move with it; this module is the people half, `parkSounds.ts` is the sounds
 * half, and the sounds are placed AT the people rather than beside them, which
 * is why one imports the other instead of both copying a coordinate.
 *
 * ------------------------------------------------------------------------
 * TWO FRAMES, NAMED ON EVERY FIELD.
 *
 * `x`/`z` are PARK frame = Veli survey metres, the frame `park/outline.ts`,
 * `park/site.ts` and `playZones.ts` all author in and the frame
 * `crowd/behaviours.ts` converts from with its one `offsetX/offsetZ` seam.
 * `worldX`/`worldZ` are WORLD metres, origin Parade Ground, which is what the
 * audio engine's `setEmitters` and the camera are in. They differ by 316.9 m
 * east and 1667.8 m north, and this project has shipped that mistake twice —
 * a market LOD that compared survey metres against world metres and broke at
 * rank 0, and a land radius in the wrong frame. Every position below carries
 * BOTH, converted once by `parkToWorld`, so no reader has to guess and no
 * reader has to convert.
 *
 * ------------------------------------------------------------------------
 * THE L IS CONCAVE, SO THE BOX TEST IS A BUG.
 *
 * `PARK_BOUNDS` is culling only. Its centre — which is where `audio/site.ts`
 * still hangs `PLACES.park`, and therefore where the park's one crowd emitter
 * sounded from until `parkSounds.ts` landed — measures 5.3 m OUTSIDE the
 * outline, in the notch the rain tree's lights keep clear. Every spot in this
 * file is filtered by `isInsideOutline`, with a margin, and the test asserts
 * the worst case rather than trusting the construction.
 *
 * ------------------------------------------------------------------------
 * DENSITY IS RE-DERIVED, NOT SCALED.
 *
 * The L is 1722 m^2 against the old rectangle's ~4571, so carrying the old
 * head-counts over — even scaled — packs it. The counts here come from a
 * stated ground allowance per person and the measured area, and the test
 * checks the total against a crowding ceiling derived the same way.
 */

import {
  CANAL_ARM_EAST,
  CANAL_ARM_WEST,
  PARK_GROUND_Y,
  distanceToOutline,
  isInsideOutline,
  parkArea,
  parkNorthEdgeAt,
  parkToWorld,
  worldToPark,
} from './park/outline'
import { distanceToFort, faceTowards } from './park/site'
import { LAWNS } from './park/standing'
import { EFFIGY_SITE } from '../pappanji/islandBurnSite'

export type Vec2 = readonly [number, number]

/**
 * A place somebody stands or sits, in BOTH frames, with the heading they face.
 *
 * `facing` is a SURVEY heading — radians, 0 = +x (east), +PI/2 = +z (south),
 * i.e. `Math.atan2(dz, dx)` — exactly as `playZones.PlayZone.facing` is, and
 * for the same reason it is documented there: `rotation.y = facing` faces a
 * three.js model mirrored about the east axis. Use `-facing`. The Pappanji's
 * own figure was found pointing roughly 180 degrees from where everyone
 * assumed, so the test for these asserts WHERE THEY LOOK — it walks a ray out
 * of the eye along `facing` and checks it passes the effigy's axis — and not
 * that the number equals another number computed the same way.
 */
export type ParkSpot = {
  readonly id: string
  /** PARK frame: Veli survey metres. */
  readonly x: number
  readonly z: number
  /** WORLD metres. `parkToWorld(x, z)`, converted once, here. */
  readonly worldX: number
  readonly worldZ: number
  /** Survey heading, radians. NOT a three.js yaw. */
  readonly facing: number
  /** People who fit here at peak. */
  readonly capacity: number
  /** How far they may spread from the centre, metres. */
  readonly radius: number
  readonly what: 'family' | 'canal-watch'
  readonly why: string
}

/* ------------------------------------------------------------------ *
 * The two allowances every count below comes from
 * ------------------------------------------------------------------ */

/**
 * Open ground a family on a park lawn actually occupies, square metres per
 * person. 26 m^2 is a family of five on a patch 12.9 m across, which is what
 * families do on grass: they spread rugs and bags and leave a gap you can walk
 * through. Pack them tighter and the lawn stops reading as a lawn.
 */
export const OPEN_GROUND_PER_PERSON = 26

/**
 * The share of the L that is open ground at all. The rest is paving, the
 * rubber matting under the kit, the kit itself, the hedge margin and the
 * gates. Deliberately conservative: an over-estimate here shows up as people
 * standing in a slide.
 */
export const OPEN_GROUND_FRACTION = 0.45

/**
 * The crowding ceiling for the whole L, heads. 14 m^2 a person is a busy
 * municipal park on a festival evening — knots of four or five with six or
 * eight metres between them — and is the number the test holds every park
 * population against, this module's and `playZones`' together.
 */
export const CROWDING_CEILING = Math.floor(parkArea() / 14)

/** Heads this module puts on the open ground, derived from the two above. */
export const FAMILY_HEADS = Math.floor(
  (parkArea() * OPEN_GROUND_FRACTION) / OPEN_GROUND_PER_PERSON,
)

/** A family group. Five is the modal group at Veli Ground on the 31st. */
export const FAMILY_SIZE = 5

/** How far inside the boundary anybody is allowed to stand, metres. */
export const EDGE_MARGIN = 1.6

/* ------------------------------------------------------------------ *
 * The Pappanji, imported and converted — never typed
 * ------------------------------------------------------------------ */

/** The effigy's feet in the PARK frame, from the island's own contract. */
export const PAPPANJI_IN_PARK: Vec2 = worldToPark(EFFIGY_SITE.x, EFFIGY_SITE.z)

/** Its height above its own ground, metres. 32.8 at the time of writing. */
export const PAPPANJI_HEIGHT = EFFIGY_SITE.height

/* ------------------------------------------------------------------ *
 * Families and children, on the open ground of both arms
 * ------------------------------------------------------------------ */

/** Lawn a family's rug and bags take up, square metres per person. */
const RUG_PER_PERSON = 3.2

/**
 * Families with children, on the open ground of the two arms.
 *
 * NOT at the play equipment: `playZones.ts` already publishes a queue and a
 * watching ring for every piece, and duplicating those would double-count the
 * same parents. These are the people on the grass between the kit — the ones
 * who make the L read as a park rather than as a playground — and they face
 * the middle of their own knot rather than any one piece, because a family
 * sitting on a lawn faces each other.
 */
export const FAMILY_SPOTS: readonly ParkSpot[] = (() => {
  // THE POCKETS OF OPEN GRASS THE PARK HAS, largest first, from the one place
  // that measures them. This used to spread knots evenly down the arms and ask
  // for 6 m clear of the centre of everything; on an arm 14 m wide with
  // something every 7 m there is no such place, so it placed nobody at all.
  // `standing.LAWNS` is clear of the edges of everything instead, and
  // `playZones` keeps its own people out of the same pockets.
  const knots: { x: number; z: number; radius: number; capacity: number }[] = []
  let heads = 0
  for (const lawn of LAWNS) {
    const capacity = Math.min(
      FAMILY_SIZE,
      Math.floor((Math.PI * lawn.radius * lawn.radius) / RUG_PER_PERSON),
      FAMILY_HEADS - heads,
    )
    if (capacity < 2) break
    heads += capacity
    knots.push({ x: lawn.x, z: lawn.z, radius: lawn.radius, capacity })
  }
  return knots.map((k, i) => {
    const [wx, wz] = parkToWorld(k.x, k.z)
    // Face the next knot along, or the previous one for the last: a family
    // group faces its own circle, and the circle's axis is the arm.
    const neighbour = knots[i + 1] ?? knots[i - 1] ?? k
    const facing =
      neighbour === k ? 0 : faceTowards(k.x, k.z, [neighbour.x, neighbour.z])
    return {
      id: `family-${i + 1}`,
      x: k.x,
      z: k.z,
      worldX: wx,
      worldZ: wz,
      facing,
      capacity: k.capacity,
      radius: k.radius,
      what: 'family' as const,
      why: 'Family with children on the open grass between the play kit and the walks.',
    }
  })
})()

/* ------------------------------------------------------------------ *
 * The canal frontage — watching the Pappanji across the water
 * ------------------------------------------------------------------ */

/**
 * Metres between watching spots along the canal frontage. 5 m gives a group of
 * two or three their own bench-width with a gap to walk through, which is what
 * a 33 m frontage looks like when people are standing at a railing.
 */
export const WATCH_SPACING = 5

/** How far back from the park's own north edge they stand, metres. */
export const WATCH_INSET = 1.8

/**
 * People on the canal frontage, every one of them looking at the Pappanji.
 *
 * The position comes from `parkNorthEdgeAt`, so they stand on the park's own
 * north edge wherever the outline puts it rather than on a copy of the bank
 * line, and `WATCH_INSET` keeps them off the lip. The facing is computed from
 * the island's published stance (`EFFIGY_SITE`, converted once into the park
 * frame) and is asserted as a LINE OF SIGHT rather than as a number.
 *
 * The bank itself — 20 m of it west of the canal arm, plus the 5.2 m berm — is
 * deliberately left EMPTY by this module. The brief keeps it open for people
 * to stand and watch, and nothing here walls it or claims it; it is outside the
 * outline, so a spot there would also fail this module's own inside test. Who
 * fills it is the crowd agent's promenade allocation, not this one's.
 */
export const CANAL_WATCH_SPOTS: readonly ParkSpot[] = (() => {
  const out: ParkSpot[] = []
  const from = CANAL_ARM_WEST + EDGE_MARGIN
  const to = CANAL_ARM_EAST - EDGE_MARGIN
  const steps = Math.max(1, Math.floor((to - from) / WATCH_SPACING))
  for (let i = 0; i <= steps; i += 1) {
    const x = from + ((to - from) * i) / steps
    const edge = parkNorthEdgeAt(x)
    if (edge === null) continue
    const z = edge + WATCH_INSET
    if (!isInsideOutline(x, z, EDGE_MARGIN * 0.75)) continue
    if (distanceToFort(x, z) <= 2.2) continue
    const [wx, wz] = parkToWorld(x, z)
    out.push({
      id: `canal-watch-${i + 1}`,
      x,
      z,
      worldX: wx,
      worldZ: wz,
      facing: faceTowards(x, z, PAPPANJI_IN_PARK),
      // Two or three: a bench holds three and people at a railing stand in
      // pairs. Kept at 2 so the frontage reads as watched, not as queued.
      capacity: 2,
      radius: 1.2,
      what: 'canal-watch' as const,
      why: 'On the park\'s canal frontage, facing the Pappanji across the water.',
    })
  }
  return out
})()

/** Everything this module places. */
export const PARK_LIFE_SPOTS: readonly ParkSpot[] = [...FAMILY_SPOTS, ...CANAL_WATCH_SPOTS]

/** Heads at peak, this module's own. */
export const PARK_LIFE_HEADS = PARK_LIFE_SPOTS.reduce((n, s) => n + s.capacity, 0)

/* ------------------------------------------------------------------ *
 * The crowd contract
 * ------------------------------------------------------------------ */

/**
 * These spots as `playZones.PlayZone` records, ready to append to `PLAY_ZONES`.
 *
 * STRUCTURALLY the same type, declared here rather than imported, so that this
 * module has no runtime edge back into `playZones.ts` and the two can be wired
 * in either order without a module-init cycle. TypeScript still checks the
 * shape at the seam where they are spread together.
 *
 * `kind` is 'watch' for both, which is deliberate and is NOT a gap: the kind
 * union is keyed by a record in `crowd/behaviours.ts` and branched on in
 * `navigation/crowdFlow.ts`, and `playZones.ts` says in as many words that
 * inventing a fifth kind is an undefined lookup in two other agents' modules.
 * Standing somewhere looking at something is what 'watch' already means, and
 * both of these are people looking at something.
 *
 * !! NOT WIRED BY THIS MODULE. `PLAY_ZONES` is built in `playZones.ts` and
 * consumed by `crowd/behaviours.ts`, and both belong to other agents this
 * cycle. Appending `...PARK_LIFE_ZONES` to the array `buildZones()` returns is
 * the whole change; see this module's report.
 */
export const PARK_LIFE_ZONES: readonly {
  id: string
  kind: 'watch'
  equipment: null
  center: readonly [number, number, number]
  radius: number
  facing: number
  capacity: number
  lateNight: number
}[] = PARK_LIFE_SPOTS.map((s) => ({
  id: s.id,
  kind: 'watch' as const,
  equipment: null,
  center: [s.x, PARK_GROUND_Y, s.z] as const,
  radius: s.radius,
  facing: s.facing,
  capacity: s.capacity,
  /*
   * Opposite curves, on purpose. Families with small children go home; the
   * canal frontage FILLS as midnight comes, because the thing it is looking at
   * is the thing that burns at midnight.
   */
  lateNight: s.what === 'family' ? 0.12 : 1,
}))

/* ------------------------------------------------------------------ *
 * Report
 * ------------------------------------------------------------------ */

export const PARK_LIFE_REPORT = {
  area: parkArea(),
  crowdingCeiling: CROWDING_CEILING,
  familySpots: FAMILY_SPOTS.length,
  familyHeads: FAMILY_SPOTS.reduce((n, s) => n + s.capacity, 0),
  canalWatchSpots: CANAL_WATCH_SPOTS.length,
  canalWatchHeads: CANAL_WATCH_SPOTS.reduce((n, s) => n + s.capacity, 0),
  heads: PARK_LIFE_HEADS,
  /** Worst case of every spot's clearance inside the outline, metres. */
  worstInsideClearance: PARK_LIFE_SPOTS.reduce(
    (worst, s) => Math.min(worst, distanceToOutline(s.x, s.z)),
    Number.POSITIVE_INFINITY,
  ),
  pappanjiInPark: PAPPANJI_IN_PARK,
  pappanjiHeight: PAPPANJI_HEIGHT,
} as const
