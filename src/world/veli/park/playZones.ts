/**
 * The crowd contract for the Veli Ground play park.
 *
 * This module renders nothing. It publishes the places where people stand,
 * wait, watch and sit, so a separate crowd simulation can fill the park
 * without knowing anything about the geometry. Keep it free of three.js.
 *
 * COORDINATE FRAME — the same one the rest of the world uses:
 *   1 unit = 1 metre, origin = Parade Ground centre,
 *   +x = east, +z = south, y = 0 = ground level.
 *
 * HEADINGS — radians, 0 = facing +x (east), +PI/2 = facing +z (south),
 *   i.e. heading = Math.atan2(dz, dx). To turn a heading into a three.js
 *   rotation-y use `-heading` (see `yawForHeading` in ./site).
 */

import { distanceToPlayApproach } from './playClearance'
import {
  BENCHES,
  CANAL_WALK,
  CANOPIES,
  ENTRANCES,
  EQUIPMENT,
  PATH_ROUTES,
  WALKWAY_SPINE,
  faceTowards,
  isInsidePark,
  placePoint,
} from './site'
import { nearestFree } from './standing'

export type Vec2 = readonly [number, number]

export type PlayZoneKind =
  /** A line or huddle waiting for a turn on one piece of equipment. */
  | 'queue'
  /** Parents and grandparents standing back, watching the play. */
  | 'watch'
  /** A bench: people arrive, sit, and stay a long time. */
  | 'seat'
  /**
   * A way in. One of them — `gate-gate-corner` — now really is a gate: masonry
   * piers, a lintel and a "Park" sign, facing the bridge. The other nine are
   * open gaps in the boundary hedge. `gate` is
   * the string `crowd/behaviours` keys its behaviour record by and `crowdFlow`
   * branches on to build its entry ring, so the name covers both.
   */
  | 'gate'

export type PlayZone = {
  /** Stable id. Safe to key crowd agents by. */
  id: string
  kind: PlayZoneKind
  /** Equipment id from `EQUIPMENT` in ./site, or null for general areas. */
  equipment: string | null
  /** Centre of the standing area, world metres. y is always 0 (ground). */
  center: readonly [number, number, number]
  /** People may stand anywhere within this many metres of `center`. */
  radius: number
  /**
   * Heading people should face while they are here: radians, 0 = +x (east),
   * +PI/2 = +z (south), i.e. `Math.atan2(dz, dx)`.
   *
   * !! THIS IS NOT A THREE.JS ROTATION. `rotation-y` turns +x towards -z, so
   * an avatar set to `rotation.y = zone.facing` faces mirrored about the east
   * axis — it will stand with its back to the slide. Use `-facing`, or
   * `yawForHeading(zone.facing)` from ./site, which is the same thing and says
   * why. Getting this wrong is silent: the crowd looks plausible until you
   * notice nobody is watching the children.
   */
  facing: number
  /** Head-count this zone supports at peak, which is early evening. */
  capacity: number
  /**
   * Fraction of `capacity` still here at phase 1 (midnight). Queues empty as
   * children are taken home; benches actually get fuller, because the adults
   * stay for the countdown.
   */
  lateNight: number
}

/* ------------------------------------------------------------------ *
 * Where people wait and watch, MEASURED
 *
 * RE-LAID FOR THE L (2026-12-26). These were two tables of coordinates drawn
 * for the old 42 m wide rectangle, and when the park became a 14 m wide L they
 * stayed behind: 17 zones, 124 people, were centred outside it. So nothing
 * below is a coordinate. Each zone names the piece it belongs to and
 * `standing.nearestFree` finds the nearest ground that is not matting, paving,
 * planting, furniture or one of the walk-in lanes to the play places.
 *
 * THE COUNTS ARE THE L'S TOO. It is 1 722 m2 against the old 4 571, and
 * `parkLife.CROWDING_CEILING` holds everybody in it to one head per 14 m2.
 * ------------------------------------------------------------------ */

type StandingSpec = {
  id: string
  equipment: string
  at: Vec2
  radius: number
  capacity: number
}

/** Standing circles tried in turn, roomiest first: [radius, people it holds]. */
const CIRCLES: readonly (readonly [number, number])[] = [
  [1, 2],
  [0.75, 2],
  [0.5, 1],
]
/** Further than this and nobody would call it waiting for that piece, metres. */
const QUEUE_REACH = 6
/** Parents stand further back. */
const WATCH_REACH = 10

/** Pieces with a watching spot of their own, besides the benches and gazebos. */
const WATCHED: readonly string[] = [
  'slide-big',
  'swings-main',
  'roundabout',
  'climber',
  'play-fort',
  'slide-tots',
  'sandpit',
]

const STANDING: { queues: StandingSpec[]; watches: StandingSpec[] } = (() => {
  const taken: [number, number, number][] = []
  const find = (id: string, equipment: string, reach: number): StandingSpec | null => {
    const piece = EQUIPMENT.find((item) => item.id === equipment)
    if (!piece) return null
    for (const [radius, capacity] of CIRCLES) {
      const at = nearestFree([piece.x, piece.z], radius, taken)
      if (!at || Math.hypot(at[0] - piece.x, at[1] - piece.z) > reach) continue
      taken.push([at[0], at[1], radius])
      return { id, equipment, at, radius, capacity }
    }
    return null
  }
  const queues: StandingSpec[] = []
  for (const piece of EQUIPMENT) {
    const queue = find(`queue-${piece.id}`, piece.id, QUEUE_REACH)
    if (queue) queues.push(queue)
  }
  const watches: StandingSpec[] = []
  for (const id of WATCHED) {
    const watch = find(`watch-${id}`, id, WATCH_REACH)
    if (watch) watches.push(watch)
  }
  return { queues, watches }
})()

/* ------------------------------------------------------------------ *
 * The published zone list
 * ------------------------------------------------------------------ */

function buildZones(): PlayZone[] {
  const zones: PlayZone[] = []

  const facingPiece = (spec: StandingSpec): number => {
    const piece = EQUIPMENT.find((item) => item.id === spec.equipment)
    return piece ? faceTowards(spec.at[0], spec.at[1], [piece.x, piece.z]) : 0
  }

  for (const queue of STANDING.queues) {
    const toddler = EQUIPMENT.some((item) => item.id === queue.equipment && item.toddler)
    zones.push({
      id: queue.id,
      kind: 'queue',
      equipment: queue.equipment,
      center: [queue.at[0], 0, queue.at[1]],
      radius: queue.radius,
      facing: facingPiece(queue),
      capacity: queue.capacity,
      // Toddler kit empties first: the little ones go home before ten.
      lateNight: toddler ? 0.08 : 0.2,
    })
  }

  for (const watch of STANDING.watches) {
    zones.push({
      id: watch.id,
      kind: 'watch',
      equipment: null,
      center: [watch.at[0], 0, watch.at[1]],
      radius: watch.radius,
      facing: facingPiece(watch),
      capacity: watch.capacity,
      lateNight: 0.3,
    })
  }

  /**
   * Under each shade canopy. These are `watch` zones, deliberately — NOT a new
   * kind. `PLAY_BEHAVIOURS` in crowd/behaviours is a record keyed by
   * PlayZoneKind and crowdFlow branches on the same four strings, so inventing
   * a fifth would be an undefined lookup in two other agents' modules. Standing
   * in the shade looking at the play is what `watch` already means.
   */
  for (const canopy of CANOPIES) {
    zones.push({
      id: `shelter-${canopy.id}`,
      kind: 'watch',
      equipment: null,
      center: [canopy.x, 0, canopy.z],
      // Inside the posts, so nobody stands with a column through their chest,
      // and off the middle of a walk-in lane where one runs under the eaves.
      radius: Math.max(
        0.8,
        Math.min(canopy.radius - 1.1, distanceToPlayApproach(canopy.x, canopy.z) - 0.4),
      ),
      facing: faceTowards(canopy.x, canopy.z, canopy.lookAt),
      capacity: 2,
      // A roof is worth more as the night cools and the dew comes down.
      lateNight: 0.55,
    })
  }

  for (const bench of BENCHES) {
    zones.push({
      id: `seat-${bench.id}`,
      kind: 'seat',
      equipment: null,
      center: [bench.x, 0, bench.z],
      // Tight: people sit on the bench, they do not mill about it.
      radius: 0.9,
      facing: faceTowards(bench.x, bench.z, bench.lookAt),
      // A bench holds three; two is what the L has room for (see above).
      capacity: 2,
      // Benches fill up rather than empty — the adults stay for midnight.
      lateNight: 0.95,
    })
  }

  for (const entrance of ENTRANCES) {
    zones.push({
      id: `gate-${entrance.id}`,
      kind: 'gate',
      equipment: null,
      center: [entrance.x, 0, entrance.z],
      radius: entrance.width / 2,
      // Into the park, whichever side of it this one is on.
      facing: entrance.into,
      capacity: entrance.main ? 3 : 1,
      lateNight: 0.6,
    })
  }

  return zones
}

export const PLAY_ZONES: readonly PlayZone[] = buildZones()

export function zonesOfKind(kind: PlayZoneKind): PlayZone[] {
  return PLAY_ZONES.filter((zone) => zone.kind === kind)
}

export function zoneById(id: string): PlayZone | undefined {
  return PLAY_ZONES.find((zone) => zone.id === id)
}

/* ------------------------------------------------------------------ *
 * How busy the park is
 * ------------------------------------------------------------------ */

/**
 * Overall liveliness of the park, 0..1, from `phase` (0 = early evening,
 * 1 = midnight). Families with small children drift away through the night,
 * so this falls off steeply rather than linearly.
 *
 * !! CALL THIS — do not derive your own busyness from `phase`. It is the one
 * number shared by the crowd simulation and the equipment animation, and that
 * sharing is the whole point: the swings have to slow down at exactly the rate
 * the children leave. A second curve fitted somewhere else gives you empty
 * swings still being pumped at full arc, or a queue of twenty around a seat
 * nobody is sitting in. `VeliPark` passes this straight to `PlayEquipment`;
 * the crowd should pass the same value to its own spawner.
 */
export function activityAt(phase: number): number {
  const p = Math.min(1, Math.max(0, phase))
  return 0.18 + 0.82 * Math.pow(1 - p, 1.6)
}

/** How many people this zone should hold at a given phase. */
export function zonePopulation(zone: PlayZone, phase: number): number {
  const p = Math.min(1, Math.max(0, phase))
  // Ease so the early evening stays full and the emptying happens late.
  const t = p * p
  const factor = 1 + (zone.lateNight - 1) * t
  return Math.round(zone.capacity * factor)
}

/** Total heads the park expects at a given phase — handy for budgeting. */
export function parkPopulation(phase: number): number {
  return PLAY_ZONES.reduce((total, zone) => total + zonePopulation(zone, phase), 0)
}

/* ------------------------------------------------------------------ *
 * Walkable routes, for agents moving between zones
 * ------------------------------------------------------------------ */

/**
 * Ordered polylines of paved route, world metres. Agents may walk along these
 * freely; they are 2 m or wider, so a 0.8 m corridor either side of the line
 * is safe.
 *
 * READ OFF `site.PATH_ROUTES`, which is the paving itself, so agents walk on
 * paving that exists: the canal walk, the spine down the walkway arm (which
 * starts on the canal walk), then the gate aprons.
 * The paving's own first three routes overlap round the corner, to lay one
 * unbroken surface; walked as three lanes they would put three patrols on one
 * path, so the walk and the spine are published once each instead.
 */
const PAVING_OVERLAPS = 3
/** The gates' aprons, next in the list. The spur after them ends at the seesaw, so nobody patrols it. */
const GATE_APRONS = 3
/**
 * How far to the tree side of the spine's centre line people walk, metres. The
 * paving's straight run between two vertices comes 0.63 m from the end of the
 * fort's slide; this keeps the 0.8 m corridor off it, still well on the 3 m walk.
 */
const SPINE_KEEP_OFF_FORT = 0.25
export const PARK_WALKWAYS: readonly (readonly Vec2[])[] = [
  CANAL_WALK.map((p) => placePoint(p[0], p[1])),
  WALKWAY_SPINE.map((p) => placePoint(p[0] - SPINE_KEEP_OFF_FORT, p[1])),
  ...PATH_ROUTES.slice(PAVING_OVERLAPS, PAVING_OVERLAPS + GATE_APRONS).map((route) => route.line),
]

/**
 * Where crowd agents should enter and leave.
 *
 * All four sides still: the boundary hedge is broken at every one of them, and
 * `main` marks the built gate off the bridge. See `ENTRANCES` in ./site.
 * `into` is the heading a newcomer walks on arrival, so a caller does not have
 * to work out which edge this one is on.
 */
export const PARK_ENTRANCES: readonly {
  at: Vec2
  width: number
  into: number
  main: boolean
}[] = ENTRANCES.map((entrance) => ({
  at: [entrance.x, entrance.z] as Vec2,
  width: entrance.width,
  into: entrance.into,
  main: entrance.main,
}))

/** Re-exported so the crowd can keep its agents on the grass and off the wall. */
export { isInsidePark }
