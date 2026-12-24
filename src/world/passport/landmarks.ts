/**
 * The festival passport: the places a visitor collects a stamp at.
 *
 * FRAME: every coordinate here is WORLD metres -- the Marine Drive frame that
 * `localPose` is written in by the third-person controller. Anything authored
 * in the old Veli survey frame (stage, Pappanji, DJ, park, stalls) is carried
 * across with `veliToWorld`, the same single offset Scene.tsx mounts that
 * cluster with, so a stamp follows its landmark if the cluster is re-seated.
 *
 * Nothing is typed in that a module already publishes. Each landmark reads its
 * position from the module that owns it; the radii are ours.
 *
 * A landmark may have several SPOTS (any one counts): the food frontage is five
 * separate stall runs, for example. A spot is a disc; the player's centre has
 * to be inside it, for `dwellMs` without leaving, to earn the stamp.
 */

import { BRIDGE_NAV } from '../navigation/festivalSolids'
import { JETTY, RAIN_TREE as TREE, WALKWAY } from '../marine/composition'
import { WM_PASSPORT_SPOT } from '../marine/watermetro/waterMetroSite'
import { CHANNEL_SOUTH_BANK_Z, EFFIGY_STANCE } from '../marine/island/islandSite'
import { veliToWorld } from '../veli/frame'
import { STAGE_SITE } from '../stage/site'
import { DANCE_ZONE_CENTRE } from '../veli/dj/danceZone'
import { equipmentById } from '../veli/park/site'
import { stallBasis, stallSites } from '../shops/stallLayout'

export type StampIcon =
  | 'bridge'
  | 'effigy'
  | 'stage'
  | 'tree'
  | 'music'
  | 'food'
  | 'swing'
  | 'fort'
  | 'boat'
  | 'palm'

export type LandmarkSpot = {
  readonly x: number
  readonly z: number
  /** Metres. */
  readonly radius: number
}

export type Landmark = {
  readonly id: string
  /** On the stamp. Short: it is set round a 6 rem circle. */
  readonly name: string
  /** Shown on the empty stamp in the book. */
  readonly hint: string
  readonly icon: StampIcon
  /** Ink colour. */
  readonly ink: string
  readonly spots: readonly LandmarkSpot[]
  /** How long to stay inside before the stamp lands, ms. 0 = on arrival. */
  readonly dwellMs: number
  /** Where the faint marker floats in the world: x, y, z. */
  readonly marker: readonly [number, number, number]
}

type Vec2 = readonly [number, number]

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`passport: ${what} is not published`)
  return value
}

function equipmentWorld(id: string): Vec2 {
  const piece = must(equipmentById(id), `park equipment "${id}"`)
  return veliToWorld(piece.x, piece.z)
}

/* ------------------------------------------------------------ positions --- */

/** The middle of the bridge deck. Everything within 9 m of it is over water. */
const BRIDGE_MID: Vec2 = [BRIDGE_NAV.x, BRIDGE_NAV.z]

/** The effigy on its island. Nobody can stand on the island, so the stamp is
 *  a wide disc whose only dry ground is the two canal banks facing it. */
const EFFIGY: Vec2 = [EFFIGY_STANCE[0], EFFIGY_STANCE[1]]

/** The main stage deck, in world metres. */
const STAGE: Vec2 = veliToWorld(STAGE_SITE[0], STAGE_SITE[1])

const DANCE: Vec2 = veliToWorld(DANCE_ZONE_CENTRE[0], DANCE_ZONE_CENTRE[1])

/** Between the main swings and the roundabout, in the park's long arm. */
const PARK_PLAY: Vec2 = (() => {
  const a = equipmentWorld('swings-main')
  const b = equipmentWorld('roundabout')
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
})()

const FORT: Vec2 = equipmentWorld('play-fort')

/** Out on the pier, past the forecourt: every point within 12 m is deck. */
const JETTY_OUT: Vec2 = (() => {
  const [a, b] = [JETTY[0], JETTY[JETTY.length - 1]]
  const t = 0.65
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
})()

/** A point on the palm promenade's centreline, between two of its vertices. */
const PROMENADE: Vec2 = (() => {
  // Counted from the BRIDGE end, which does not move: the south end grew a
  // waterfront frontage and a corner (2026-12-24), and indexing from there
  // would have walked this spot round onto the bend.
  const a = WALKWAY[WALKWAY.length - 4]
  const b = WALKWAY[WALKWAY.length - 3]
  const t = 0.5
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
})()

/**
 * The food frontage on the festival ground: one spot in front of each run of
 * stalls (and the ice-cream van), 3 m out from the counters.
 */
const FOOD_SPOTS: readonly LandmarkSpot[] = (() => {
  const runs = new Map<number, { x: number; z: number; fx: number; fz: number; n: number }>()
  for (const site of stallSites()) {
    if (!site.ring.startsWith('veli-maidan')) continue
    const { forwardX, forwardZ } = stallBasis(site.yaw)
    const run = runs.get(site.runId) ?? { x: 0, z: 0, fx: 0, fz: 0, n: 0 }
    run.x += site.position.x
    run.z += site.position.z
    run.fx += forwardX
    run.fz += forwardZ
    run.n += 1
    runs.set(site.runId, run)
  }
  const spots: LandmarkSpot[] = []
  for (const run of runs.values()) {
    const fl = Math.hypot(run.fx, run.fz) || 1
    const [x, z] = veliToWorld(
      run.x / run.n + (run.fx / fl) * 3,
      run.z / run.n + (run.fz / fl) * 3,
    )
    spots.push({ x, z, radius: 6 })
  }
  return spots
})()

const FOOD_MARKER: Vec2 = (() => {
  let x = 0
  let z = 0
  for (const spot of FOOD_SPOTS) {
    x += spot.x
    z += spot.z
  }
  return [x / Math.max(1, FOOD_SPOTS.length), z / Math.max(1, FOOD_SPOTS.length)]
})()

/* ------------------------------------------------------------ the list --- */

export const LANDMARKS: readonly Landmark[] = [
  {
    id: 'bridge',
    name: 'Rainbow Bridge',
    hint: 'Cross the bridge with the rainbow lights',
    icon: 'bridge',
    ink: '#c0267d',
    // Forgiving on purpose: the bridge is being rebuilt and may change size.
    // Within 9 m of mid-deck there is only deck and water, and water is not
    // standable, so being inside this disc means being on the bridge.
    spots: [{ x: BRIDGE_MID[0], z: BRIDGE_MID[1], radius: 9 }],
    dwellMs: 0,
    marker: [BRIDGE_MID[0], 5.5, BRIDGE_MID[1]],
  },
  {
    id: 'pappanji',
    name: 'The Pappanji',
    hint: 'See the giant Pappanji on the island',
    icon: 'effigy',
    ink: '#c62828',
    spots: [{ x: EFFIGY[0], z: EFFIGY[1], radius: 20 }],
    dwellMs: 2000,
    // Over the near (Tree Side) bank, where people stand to watch.
    marker: [EFFIGY[0], 3.2, CHANNEL_SOUTH_BANK_Z + 4],
  },
  {
    id: 'stage',
    name: 'Main Stage',
    hint: 'Find the main stage over the bridge',
    icon: 'stage',
    ink: '#d9480f',
    spots: [{ x: STAGE[0], z: STAGE[1], radius: 14 }],
    dwellMs: 1000,
    marker: [STAGE[0], 11, STAGE[1]],
  },
  {
    id: 'raintree',
    name: 'Great Rain Tree',
    hint: 'Stand under the great rain tree',
    icon: 'tree',
    ink: '#2e7d32',
    spots: [{ x: TREE[0], z: TREE[1], radius: 14 }],
    dwellMs: 0,
    // Beside the trunk, under the crown, on the side you arrive from.
    marker: [TREE[0], 4.5, TREE[1] + 9],
  },
  {
    id: 'dancefloor',
    name: 'Veli DJ Floor',
    hint: 'Dance in front of the DJ across the bridge',
    icon: 'music',
    ink: '#1d4ed8',
    spots: [{ x: DANCE[0], z: DANCE[1], radius: 11 }],
    dwellMs: 1000,
    marker: [DANCE[0], 4, DANCE[1]],
  },
  {
    id: 'food',
    name: 'Food Stalls',
    hint: 'Grab a snack at the food stalls',
    icon: 'food',
    ink: '#b45309',
    spots: FOOD_SPOTS,
    dwellMs: 1500,
    marker: [FOOD_MARKER[0], 4.5, FOOD_MARKER[1]],
  },
  {
    id: 'park',
    name: "Children's Park",
    hint: 'Find the swings in the children’s park',
    icon: 'swing',
    ink: '#0e7490',
    spots: [{ x: PARK_PLAY[0], z: PARK_PLAY[1], radius: 9 }],
    dwellMs: 1500,
    marker: [PARK_PLAY[0], 4, PARK_PLAY[1]],
  },
  {
    id: 'fort',
    name: 'Play Fort',
    hint: 'Find the play fort with three towers',
    icon: 'fort',
    ink: '#7e22ce',
    spots: [{ x: FORT[0], z: FORT[1], radius: 7 }],
    dwellMs: 2000,
    marker: [FORT[0], 6.5, FORT[1]],
  },
  {
    id: 'jetty',
    name: 'Boat Jetty',
    hint: 'Walk out to the end of the boat jetty',
    icon: 'boat',
    ink: '#0369a1',
    spots: [{ x: JETTY_OUT[0], z: JETTY_OUT[1], radius: 12 }],
    dwellMs: 0,
    marker: [JETTY_OUT[0], 3.5, JETTY_OUT[1]],
  },
  {
    id: 'watermetro',
    name: 'Water Metro',
    hint: 'Walk down to the Kochi Water Metro ferry',
    icon: 'boat',
    ink: '#6a3d9a',
    spots: [{ x: WM_PASSPORT_SPOT.x, z: WM_PASSPORT_SPOT.z, radius: WM_PASSPORT_SPOT.radius }],
    dwellMs: 0,
    marker: [WM_PASSPORT_SPOT.x, 1.6, WM_PASSPORT_SPOT.z],
  },
  {
    id: 'promenade',
    name: 'Palm Promenade',
    hint: 'Stroll the palm walkway by the water',
    icon: 'palm',
    ink: '#047857',
    spots: [{ x: PROMENADE[0], z: PROMENADE[1], radius: 7 }],
    dwellMs: 0,
    marker: [PROMENADE[0], 3.5, PROMENADE[1]],
  },
]

export const STAMP_TOTAL = LANDMARKS.length

export function landmarkById(id: string): Landmark | undefined {
  return LANDMARKS.find((landmark) => landmark.id === id)
}

/** True if (x, z) is inside any of the landmark's spots. No allocation. */
export function insideLandmark(landmark: Landmark, x: number, z: number): boolean {
  for (const spot of landmark.spots) {
    const dx = x - spot.x
    const dz = z - spot.z
    if (dx * dx + dz * dz <= spot.radius * spot.radius) return true
  }
  return false
}
