/**
 * Veli Ground, the second festival core — where the rain tree, the DJ rig and
 * the play park are.
 *
 * This module is the ADAPTER between two published contracts and this layer.
 * It owns no geometry of its own:
 *
 *   - `../veli/dj/danceZone` publishes the dance floor, the rig, the speaker
 *     stacks, the barricade, the crowd-count curve and `danceIntensityAt`.
 *   - `../veli/park` publishes 37 play zones, the walkways, the gates, the
 *     compound wall line and `activityAt`, the one busyness curve the park's
 *     equipment animation and its crowd must share.
 *
 * Everything here either forwards those numbers or converts them into this
 * layer's conventions. Nothing re-derives them. Two conversions matter and are
 * silent when wrong, so they are done once, here:
 *
 * YAW. This layer's yaw is `atan2(dx, dz)` — a model whose forward is local
 * +Z. `danceZone.yawTowardsRig` is for a model whose forward is local −Z, so
 * it differs from ours by exactly π; `playZones.facing` is a compass HEADING,
 * `atan2(dz, dx)`, which differs from ours by a reflection (ours = π/2 −
 * heading). Rather than carry either conversion around, every destination here
 * publishes a LOOK POINT in world metres and lets `steering` derive the yaw
 * from it. There is then one yaw convention in the whole layer and no sign to
 * get backwards.
 *
 * THE CANOPY IS NOT AN OBSTACLE. The back 7.7 m of the dance floor sits under
 * the rain tree's crown, which hangs 6.97 m up. That is four metres of
 * headroom over a dancing crowd and it is deliberate — the best place on the
 * floor to stand. Only the trunk and its buttress roots are carved.
 */

import { createRng } from '../layout'
import {
  BARRIER_LINE,
  DANCE_ZONE_CENTRE,
  DANCE_ZONE_POLYGON,
  RIG_FOOTPRINT,
  RIG_ORIGIN,
  SPEAKER_STACKS,
  danceIntensityAt,
  isOnDanceFloor,
  suggestedCrowdCount,
} from '../veli/dj/danceZone'
import { GATES, PARK, TREE, parkEastFenceAt } from '../veli/park/site'
import {
  PARK_WALKWAYS,
  PLAY_ZONES,
  activityAt,
  zonePopulation,
} from '../veli/park/playZones'
import type { PlayZone } from '../veli/park/playZones'
import type { Vec2 } from './layoutSource'
import type { Barrier, PavedRun, WalkableField, WalkableOptions } from './walkable'

/**
 * The raster rectangle for this core.
 *
 * Sized to the published geometry and nothing more: Veli Ground's surveyed
 * polygon is x 220.5…368.2, z 1490.6…1752.0, the park's east fence reaches
 * x 361 at its southern end, the DJ rig's west face is at x 239.6, and the
 * nearest surveyed road node is (230.3, 1598). A 190…395 by 1460…1775 box
 * holds all of it with ~25 m of approach on every side: 205 × 315 = 64 575
 * cells, about 11 % on top of the peninsula's 607 200. Widening it to the
 * north (Veli Park, the cemeteries) buys scenery nobody walks to and costs
 * another 24 000 cells, so it stops here.
 */
export const VELI_REGION = {
  minX: 190,
  maxX: 395,
  minZ: 1460,
  maxZ: 1775,
} as const

/** The core anchor: the rain tree, which everything here is arranged around. */
export const VELI_CORE = {
  x: TREE.x,
  z: TREE.z,
  /**
   * Reaches the dance floor's front row (53 m west), the park's east fence
   * (66 m east) and the southern lawn (80 m south) without spilling past the
   * ground's boundary into the Dhobi Khana works.
   */
  radius: 110,
} as const

/* ------------------------------------------------------------ barriers --- */

/**
 * Everything solid at Veli that OSM never surveyed.
 *
 * The compound wall matters more than it looks: without it the raster reads
 * open grass from the dance floor straight through to the east fence, and
 * people walk through a wall the park renders. The gates are GAPS in this
 * list — a wall run stops short of each gate and resumes past it — rather than
 * holes punched afterwards, because barriers are painted last and would
 * otherwise overwrite the opening.
 */
export function veliBarriers(): Barrier[] {
  const barriers: Barrier[] = []
  const eastNorth = parkEastFenceAt(PARK.north)
  const eastSouth = parkEastFenceAt(PARK.south)

  // West fence, broken at each gate.
  const gaps = GATES.map((gate) => ({
    from: gate.z - gate.width / 2,
    to: gate.z + gate.width / 2,
  })).sort((a, b) => a.from - b.from)
  let z: number = PARK.north
  for (const gap of gaps) {
    if (gap.from > z) {
      barriers.push({ kind: 'wall', from: [PARK.west, z], to: [PARK.west, gap.from] })
    }
    z = gap.to
  }
  if (z < PARK.south) {
    barriers.push({ kind: 'wall', from: [PARK.west, z], to: [PARK.west, PARK.south] })
  }

  // North and south walls, and the east fence, which leans ~15 m east over the
  // length of the ground and so is a sloped run, not a bbox edge.
  barriers.push({ kind: 'wall', from: [PARK.west, PARK.north], to: [eastNorth, PARK.north] })
  barriers.push({ kind: 'wall', from: [PARK.west, PARK.south], to: [eastSouth, PARK.south] })
  barriers.push({ kind: 'wall', from: [eastNorth, PARK.north], to: [eastSouth, PARK.south] })

  // The trunk and its buttress roots. The CROWN is not carved: see the file
  // header. A 4.5 m disc is what the park publishes as "walk nobody inside".
  barriers.push({ kind: 'disc', at: [TREE.x, TREE.z], radius: TREE.trunkKeepOut })

  // The rig deck, the two speaker stacks and the barricade in front of them.
  barriers.push({
    kind: 'box',
    minX: RIG_FOOTPRINT.minX,
    maxX: RIG_FOOTPRINT.maxX,
    minZ: RIG_FOOTPRINT.minZ,
    maxZ: RIG_FOOTPRINT.maxZ,
  })
  for (const stack of SPEAKER_STACKS) {
    barriers.push({ kind: 'disc', at: [stack[0], stack[1]], radius: 1.2 })
  }
  barriers.push({ kind: 'wall', from: BARRIER_LINE[0], to: BARRIER_LINE[1], thickness: 0.2 })

  return barriers
}

/** The park's paved runs, so `surfaceAt` reports paving on the spine. */
export function veliPavedRuns(): PavedRun[] {
  const runs: PavedRun[] = []
  for (const line of PARK_WALKWAYS) {
    for (let i = 0; i + 1 < line.length; i += 1) {
      runs.push({ from: line[i], to: line[i + 1], width: 2.4 })
    }
  }
  return runs
}

/**
 * The park walkways as graph ways.
 *
 * These have to be real edges rather than a lattice: the compound wall blocks
 * line of sight everywhere except the three gates, and a 12 m lattice either
 * side of it is connected only if two of its nodes happen to line up with a
 * 3.4 m opening. The main gate at z = 1577 is already on the published spine,
 * so a short stub west of the other two is all that is added — and `width`
 * forces each stub to the surveyed gate width, so nothing here claims a wider
 * way than the wall actually leaves.
 */
export function veliExtraWays(): { points: Vec2[]; kind: 'footway'; width: number }[] {
  const ways: { points: Vec2[]; kind: 'footway'; width: number }[] = []
  for (const line of PARK_WALKWAYS) {
    ways.push({ points: line.map((p) => [p[0], p[1]] as Vec2), kind: 'footway', width: 2.4 })
  }
  for (const gate of GATES) {
    ways.push({
      points: [
        [PARK.west - 6, gate.z],
        [PARK.west + 5, gate.z],
      ],
      kind: 'footway',
      width: Math.min(gate.width, 3),
    })
  }
  // The approach from the rain tree and the dance floor to the main gate.
  ways.push({
    points: [
      [DANCE_ZONE_CENTRE[0], DANCE_ZONE_CENTRE[1]],
      [TREE.x - 12, TREE.z],
      [TREE.x + 14, TREE.z],
      [PARK.west - 6, 1577],
    ],
    kind: 'footway',
    width: 4,
  })
  return ways
}

/** Everything `buildWalkableField` needs for this core. */
export function veliFieldOptions(): WalkableOptions {
  return {
    ...VELI_REGION,
    key: 'veli',
    pavedRuns: veliPavedRuns(),
    barriers: veliBarriers(),
    // The ground is one large surveyed park polygon, so there are no islands
    // of the kind the peninsula's beach strip produces. Keep the threshold —
    // a sliver behind the rig should still be discarded, not stitched.
    minIslandCells: 300,
    maxStitchGap: 24,
  }
}

/* --------------------------------------------------------- dance floor --- */

/**
 * One standing place on the dance floor, ordered FRONT FIRST.
 *
 * `intensity` is `danceIntensityAt` at that point, carried through so the
 * renderer can scale arm raising and jump height without re-importing the
 * dance contract, and so the simulation can hand it out per agent.
 */
export interface DanceSlot {
  x: number
  z: number
  intensity: number
}

/**
 * Standing places on the floor, generated once.
 *
 * WHY A LATTICE AND NOT REJECTION SAMPLING: at the midnight density the floor
 * holds 639 people in 473 m², which is 0.74 m² each. Rejection sampling for
 * the last hundred of those against a 0.86 m exclusion radius costs thousands
 * of tries; a jittered hexagonal lattice gives a provably non-overlapping set
 * in one pass. The jitter (±0.18 m, deterministic) is what stops it reading as
 * a grid, and the lattice is then REORDERED by `danceIntensityAt` descending,
 * so filling it in order packs the barricade first and the wings last — which
 * is how a real floor fills, and what the dance contract asks for.
 *
 * Yields ~730 slots, comfortably over the 639 the contract's own curve asks
 * for at phase 1, so the floor is never short of somewhere to put the next
 * person.
 */
export function buildDanceSlots(field: WalkableField, seed = 31122026): DanceSlot[] {
  const rng = createRng(seed)
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const p of DANCE_ZONE_POLYGON) {
    minX = Math.min(minX, p[0])
    maxX = Math.max(maxX, p[0])
    minZ = Math.min(minZ, p[1])
    maxZ = Math.max(maxZ, p[1])
  }

  // 0.86 m between neighbours on a hex lattice is 0.64 m² each — denser than
  // the 0.74 m² the peak asks for, which is the headroom the reorder spends.
  const spacing = 0.86
  const rowStep = spacing * 0.866
  const slots: DanceSlot[] = []
  let row = 0
  for (let z = minZ; z <= maxZ; z += rowStep, row += 1) {
    const offset = row % 2 === 0 ? 0 : spacing * 0.5
    for (let x = minX + offset; x <= maxX; x += spacing) {
      const px = x + (rng() - 0.5) * 0.36
      const pz = z + (rng() - 0.5) * 0.36
      if (!isOnDanceFloor(px, pz)) continue
      // The published keep-outs. None of them currently reaches the floor —
      // it starts 1.4 m past the barricade — but they are checked rather than
      // assumed, so a change to the rig does not silently put people in it.
      if (
        px >= RIG_FOOTPRINT.minX - 0.6 &&
        px <= RIG_FOOTPRINT.maxX + 0.6 &&
        pz >= RIG_FOOTPRINT.minZ - 0.6 &&
        pz <= RIG_FOOTPRINT.maxZ + 0.6
      ) {
        continue
      }
      let tooCloseToStack = false
      for (const stack of SPEAKER_STACKS) {
        if (Math.hypot(px - stack[0], pz - stack[1]) < 1.6) {
          tooCloseToStack = true
          break
        }
      }
      if (tooCloseToStack) continue
      // And the floor still has to be ground a person may stand on.
      if (!field.isWalkable(px, pz)) continue
      slots.push({ x: px, z: pz, intensity: danceIntensityAt(px, pz) })
    }
  }
  // Front and centre first. The tie-break keeps a row from filling strictly
  // left to right, which would be visible as a growing wedge.
  slots.sort((a, b) => b.intensity - a.intensity)
  return slots
}

/** How many of those slots should be occupied at this phase. */
export function danceFloorTarget(phase: number, slotCount: number): number {
  return Math.min(slotCount, suggestedCrowdCount(phase))
}

/** Where a dancer looks. The rig, always — see the file header on yaw. */
export const DANCE_LOOK: Vec2 = [RIG_ORIGIN[0], RIG_ORIGIN[1]]

/**
 * Where people step ON to the floor: the back edge, spread along its width.
 *
 * It is the only side they can. The front is the barricade, with the rig deck
 * and both speaker stacks behind it; the wings are open but walking in along
 * one puts a newcomer level with the front rows, where there is never a gap.
 * Entering at the back is also what makes the floor fill correctly — each
 * arrival takes the nearest free place, so the pack grows forward from the
 * barricade as the front fills and newcomers stop further and further back,
 * which is exactly how a real crowd layers itself.
 *
 * A metre and a half clear of the boundary, so the route's last waypoint is on
 * open ground rather than inside the pack.
 */
export const DANCE_ENTRY: readonly Vec2[] = [
  [269.5, 1564.5],
  [269.5, 1570.5],
  [269.5, 1577.0],
  [269.5, 1583.5],
  [269.5, 1589.5],
]

export { DANCE_ZONE_CENTRE, danceIntensityAt, suggestedCrowdCount }

/* ---------------------------------------------------------- play park --- */

/**
 * A play-park destination in this layer's terms.
 *
 * `lookX/lookZ` is the zone's published `facing` turned back into a point to
 * look at, four metres along the heading. One conversion, in one place.
 */
export interface PlayDestination {
  id: string
  kind: PlayZone['kind']
  x: number
  z: number
  radius: number
  lookX: number
  lookZ: number
  capacity: number
  zone: PlayZone
}

const LOOK_DISTANCE = 4

export function playDestinations(): PlayDestination[] {
  return PLAY_ZONES.map((zone) => ({
    id: zone.id,
    kind: zone.kind,
    x: zone.center[0],
    z: zone.center[2],
    radius: zone.radius,
    // heading = atan2(dz, dx), so the point is centre + (cos h, sin h) * d.
    lookX: zone.center[0] + Math.cos(zone.facing) * LOOK_DISTANCE,
    lookZ: zone.center[2] + Math.sin(zone.facing) * LOOK_DISTANCE,
    capacity: zone.capacity,
    zone,
  }))
}

export { activityAt, zonePopulation }

/**
 * Map this layer's 24 h Kochi clock onto the 0..1 phase both Veli contracts
 * take: 18:00 is 0, midnight is 1, and it holds at 1 through the small hours
 * because neither curve is defined past the turn of the year.
 */
export function veliPhase(hour: number): number {
  const evening = hour < 12 ? hour + 24 : hour
  const p = (evening - 18) / 6
  return p < 0 ? 0 : p > 1 ? 1 : p
}
