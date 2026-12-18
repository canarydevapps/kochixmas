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
  ENTRANCES,
  EQUIPMENT,
  faceTowards,
  isInsidePark,
  placePoint,
} from './site'

export type Vec2 = readonly [number, number]

export type PlayZoneKind =
  /** A line or huddle waiting for a turn on one piece of equipment. */
  | 'queue'
  /** Parents and grandparents standing back, watching the play. */
  | 'watch'
  /** A bench: people arrive, sit, and stay a long time. */
  | 'seat'
  /**
   * A way in. One of them — `gate-main-gate` — now really is a gate: masonry
   * piers, a lintel and a "Park" sign, facing the bridge. The other nine are
   * open gaps in the boundary hedge where a path reaches the edge. `gate` is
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
 * Queue points — one per piece of equipment, placed on the approach
 * side so the waiting group never stands inside the moving parts.
 * ------------------------------------------------------------------ */

type QueueSpec = {
  equipment: string
  at: Vec2
  radius: number
  capacity: number
}

/**
 * IN THE PARK'S LAYOUT FRAME, like every table in `./site`, and placed by
 * `placePoint` where they are read. The park has moved across the canal; its
 * layout has not changed, and neither have these.
 */
const QUEUES_LAYOUT: readonly QueueSpec[] = [
  { equipment: 'swings-main', at: [345, 1639], radius: 1.7, capacity: 6 },
  { equipment: 'slide-big', at: [341.2, 1533.2], radius: 1.4, capacity: 5 },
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

const QUEUES: readonly QueueSpec[] = QUEUES_LAYOUT.map((queue) => ({
  ...queue,
  at: placePoint(queue.at[0], queue.at[1]),
}))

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

/** Also layout-frame; placed below. */
const WATCHES_LAYOUT: readonly WatchSpec[] = [
  /* The north court is now a 10 m band between the channel bank and the fort's
   * matting, so its two watching areas are smaller and both face the one piece
   * left in it. `watch-north-court` stands on the riverside walk. */
  { id: 'watch-north-court', at: [334, 1530.3], lookAt: [343.5, 1533], radius: 2.8, capacity: 9 },
  { id: 'watch-slide', at: [346.5, 1537], lookAt: [343.5, 1533], radius: 2.2, capacity: 6 },
  // And the big swings took their watchers with them to the south-east lawn.
  { id: 'watch-big-swings', at: [340, 1644.5], lookAt: [345, 1644], radius: 2.6, capacity: 9 },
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

const WATCHES: readonly WatchSpec[] = WATCHES_LAYOUT.map((watch) => ({
  ...watch,
  at: placePoint(watch.at[0], watch.at[1]),
  lookAt: placePoint(watch.lookAt[0], watch.lookAt[1]),
}))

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

  for (const entrance of ENTRANCES) {
    zones.push({
      id: `gate-${entrance.id}`,
      kind: 'gate',
      equipment: null,
      center: [entrance.x, 0, entrance.z],
      radius: entrance.width / 2,
      // Into the park, whichever side of it this one is on.
      facing: entrance.into,
      capacity: entrance.main ? 8 : 3,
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
const PARK_WALKWAYS_LAYOUT: readonly (readonly Vec2[])[] = [
  [
    [322.3, 1529],
    [322.3, 1577],
    [322.3, 1656],
  ],
  /* FIXED: the third point used to be (338, 1575), which is 0.795 m off the
   * centre line of the single straight PATH run it mirrors — only 0.505 m of
   * paving was left on the near side, so the 0.8 m corridor this file promises
   * overhung the grass for about 6 m. z = 1575.8 is where that centre line
   * actually passes at x = 338, which makes all four points collinear with it. */
  [
    [318.6, 1577],
    [327.5, 1577],
    [338, 1575.8],
    [345, 1575],
  ],
  // The riverside walk along the channel bank.
  [
    [322.3, 1530],
    [351, 1529.8],
  ],
  // The fort blocks the old straight spur at z = 1541: the approach now dead
  // ends at its matting and the walkers go round, north or south. These three
  // mirror PATHS in ./site exactly — agents walk on paving that exists.
  [
    [322.3, 1541],
    [328.8, 1541],
  ],
  [
    [322.3, 1533.2],
    [340, 1532.8],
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
    [349, 1637],
  ],
  [
    [351, 1529.8],
    [352, 1580],
    [356, 1650],
    [330, 1654],
  ],
  /* The main gate's apron, from the gate line out to the spine. Mirrors the
   * `PATHS` run of the same name exactly — agents walk on paving that exists. */
  [
    [318.8, 1650],
    [322.3, 1650],
  ],
]

/** The walkways, placed. */
export const PARK_WALKWAYS: readonly (readonly Vec2[])[] = PARK_WALKWAYS_LAYOUT.map((line) =>
  line.map((p) => placePoint(p[0], p[1])),
)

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
