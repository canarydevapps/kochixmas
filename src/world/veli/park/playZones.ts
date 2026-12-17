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

import {
  BENCHES,
  CANOPIES,
  EQUIPMENT,
  GATES,
  PARK,
  faceTowards,
  isInsidePark,
} from './site'

export type Vec2 = readonly [number, number]

export type PlayZoneKind =
  /** A line or huddle waiting for a turn on one piece of equipment. */
  | 'queue'
  /** Parents and grandparents standing back, watching the play. */
  | 'watch'
  /** A bench: people arrive, sit, and stay a long time. */
  | 'seat'
  /** A gate: people enter and leave the park here. */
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
 * Queue points — one per piece of equipment, placed on the approach
 * side so the waiting group never stands inside the moving parts.
 * ------------------------------------------------------------------ */

type QueueSpec = {
  equipment: string
  at: Vec2
  radius: number
  capacity: number
}

const QUEUES: readonly QueueSpec[] = [
  { equipment: 'swings-main', at: [328.6, 1521.2], radius: 1.7, capacity: 6 },
  { equipment: 'slide-big', at: [343.8, 1526.4], radius: 1.4, capacity: 5 },
  // At the foot of the fort's ladder, on the end of the approach path. The
  // fort is three times the size of anything else here, so it queues like it.
  { equipment: 'play-fort', at: [330.6, 1541.4], radius: 1.9, capacity: 9 },
  { equipment: 'climber', at: [328.2, 1613], radius: 1.8, capacity: 5 },
  { equipment: 'roundabout', at: [339.6, 1559.8], radius: 1.5, capacity: 5 },
  { equipment: 'seesaw-north', at: [330.2, 1552.4], radius: 1.2, capacity: 3 },
  { equipment: 'seesaw-south', at: [330.3, 1563.8], radius: 1.2, capacity: 3 },
  { equipment: 'rockers', at: [336.4, 1575.6], radius: 1.6, capacity: 4 },
  { equipment: 'swings-tots', at: [327.6, 1598.8], radius: 1.5, capacity: 5 },
  { equipment: 'slide-tots', at: [344.2, 1601.8], radius: 1.3, capacity: 4 },
  { equipment: 'rockers-lawn', at: [328.4, 1628.4], radius: 1.3, capacity: 3 },
  { equipment: 'sandpit', at: [333, 1633.6], radius: 1.7, capacity: 4 },
]

/* ------------------------------------------------------------------ *
 * Watching areas — the ring of adults around each court.
 * ------------------------------------------------------------------ */

type WatchSpec = {
  id: string
  at: Vec2
  lookAt: Vec2
  radius: number
  capacity: number
}

const WATCHES: readonly WatchSpec[] = [
  { id: 'watch-north-court', at: [335.5, 1513], lookAt: [334, 1521], radius: 4.5, capacity: 14 },
  { id: 'watch-slide', at: [346, 1521], lookAt: [341.5, 1523], radius: 3, capacity: 8 },
  // Three sides of the fort: the ladder end, and the mouth of each tube slide,
  // where a parent stands to catch whoever comes out of it.
  { id: 'watch-fort-west', at: [327.5, 1538], lookAt: [332, 1539], radius: 2.4, capacity: 7 },
  { id: 'watch-fort-north', at: [336, 1533], lookAt: [336.5, 1537], radius: 2.6, capacity: 8 },
  { id: 'watch-fort-south', at: [338, 1549], lookAt: [338, 1544], radius: 2.6, capacity: 8 },
  { id: 'watch-central-court', at: [336.5, 1552], lookAt: [340.5, 1558], radius: 5, capacity: 16 },
  { id: 'watch-seesaws', at: [324.5, 1558], lookAt: [327.5, 1558], radius: 2.6, capacity: 7 },
  { id: 'watch-toddler', at: [341, 1577.5], lookAt: [338.6, 1573], radius: 4.5, capacity: 14 },
  { id: 'watch-tot-swings', at: [333.5, 1592.5], lookAt: [330, 1596], radius: 4, capacity: 10 },
  { id: 'watch-lawn', at: [340, 1627], lookAt: [336, 1631], radius: 5, capacity: 12 },
]

/* ------------------------------------------------------------------ *
 * The published zone list
 * ------------------------------------------------------------------ */

function buildZones(): PlayZone[] {
  const zones: PlayZone[] = []

  for (const queue of QUEUES) {
    const piece = EQUIPMENT.find((item) => item.id === queue.equipment)
    if (!piece) continue
    zones.push({
      id: `queue-${piece.id}`,
      kind: 'queue',
      equipment: piece.id,
      center: [queue.at[0], 0, queue.at[1]],
      radius: queue.radius,
      facing: faceTowards(queue.at[0], queue.at[1], [piece.x, piece.z]),
      capacity: queue.capacity,
      // Toddler kit empties first: the little ones go home before ten.
      lateNight: piece.toddler ? 0.08 : 0.2,
    })
  }

  for (const watch of WATCHES) {
    zones.push({
      id: watch.id,
      kind: 'watch',
      equipment: null,
      center: [watch.at[0], 0, watch.at[1]],
      radius: watch.radius,
      facing: faceTowards(watch.at[0], watch.at[1], watch.lookAt),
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
      // Inside the posts, so nobody stands with a column through their chest.
      radius: Math.max(0.8, canopy.radius - 1.1),
      facing: faceTowards(canopy.x, canopy.z, canopy.lookAt),
      capacity: Math.round(canopy.radius * 2.4),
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
      capacity: 3,
      // Benches fill up rather than empty — the adults stay for midnight.
      lateNight: 0.95,
    })
  }

  for (const gate of GATES) {
    zones.push({
      id: `gate-${Math.round(gate.z)}`,
      kind: 'gate',
      equipment: null,
      center: [PARK.west + 0.4, 0, gate.z],
      radius: gate.width / 2,
      // Everyone at a gate faces into the park, which is east.
      facing: 0,
      capacity: gate.main ? 8 : 3,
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
 * is safe. The first is the north-south spine every visitor uses.
 */
export const PARK_WALKWAYS: readonly (readonly Vec2[])[] = [
  [
    [322.3, 1504],
    [322.3, 1577],
    [322.3, 1656],
  ],
  [
    [318.6, 1577],
    [327.5, 1577],
    [338, 1575],
    [345, 1575],
  ],
  [
    [322.3, 1516],
    [336, 1516],
    [345, 1524],
  ],
  // The fort blocks the old straight spur at z = 1541: the approach now dead
  // ends at its matting and the walkers go round, north or south. These three
  // mirror PATHS in ./site exactly — agents walk on paving that exists.
  [
    [322.3, 1541],
    [328.8, 1541],
  ],
  [
    [322.3, 1532],
    [348.5, 1530],
  ],
  [
    [322.3, 1550],
    [345, 1549],
  ],
  [
    [322.3, 1558],
    [346, 1558],
  ],
  [
    [322.3, 1598],
    [345, 1600],
  ],
  [
    [322.3, 1630],
    [342, 1632],
  ],
  [
    [348, 1512],
    [352, 1580],
    [356, 1650],
    [330, 1654],
  ],
]

/**
 * Where crowd agents should enter and leave. People arrive from the rain tree
 * and the DJ stage, both of which are west of here.
 */
export const PARK_ENTRANCES: readonly { at: Vec2; width: number; main: boolean }[] =
  GATES.map((gate) => ({
    at: [PARK.west, gate.z] as Vec2,
    width: gate.width,
    main: gate.main,
  }))

/** Re-exported so the crowd can keep its agents on the grass and off the wall. */
export { isInsidePark }
