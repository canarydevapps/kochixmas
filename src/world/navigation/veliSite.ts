/**
 * Veli Ground, the second festival core — where the rain tree, the DJ rig and
 * the play park are.
 *
 * This module is the ADAPTER between two published contracts and this layer.
 * It owns no geometry of its own:
 *
 *   - `../veli/dj/danceZone` publishes the dance floor, the rig, the speaker
 *     stacks, the barricade, the crowd-count curve and `danceIntensityAt`.
 *   - `../veli/park` publishes the play zones, the walkways, its arrival points
 *     and `activityAt`, the one busyness curve the park's
 *     equipment animation and its crowd must share. It publishes a boundary
 *     hedge again, as `hedgeRuns()`, broken at every one of those sides.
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

import { CARNIVAL_CORRIDOR_BOUNDS } from '../carnival/zone'
import { createRng } from '../layout'
import {
  BARRIER_LINE,
  BRIDGE_FOOT,
  BRIDGE_LANE,
  DANCE_ZONE_CENTRE,
  DANCE_ZONE_POLYGON,
  FLOOR,
  LANE_HALF_WIDTH,
  LANE_LENGTH,
  RIG_FOOTPRINT,
  RIG_FOOTPRINT_OBB,
  inRigFootprint,
  RIG_ORIGIN,
  SPEAKER_STACKS,
  STALL_APRONS,
  danceIntensityAt,
  isOnDanceFloor,
  rigToVeli,
  suggestedCrowdCount,
  veliToRig,
} from '../veli/dj/danceZone'
import { stallKeepOut, stallSites } from '../shops'
import { maidanLanes } from '../veli/maidan/site'
import { worldToVeli } from '../veli/frame'
import { APPROACH_PATHS, GATE, PARK, RAIN_TREE_AT, TREE, hedgeRuns } from '../veli/park/site'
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
 * polygon is x 220.5…368.2, z 1490.6…1752.0, the open festival ground's east
 * edge reaches x 361 at its southern end, the DJ rig's west face is at x 239.6,
 * and the
 * nearest surveyed road node is (230.3, 1598). A 190…395 by 1460…1775 box
 * holds all of it with ~25 m of approach on every side: 205 × 315 = 64 575
 * cells, about 11 % on top of the peninsula's 607 200. Widening it to the
 * north (Veli Park, the cemeteries) buys scenery nobody walks to and costs
 * another 24 000 cells, so it stops here.
 */
/**
 * Everything the DJ setup occupies, as one box in the Veli frame: the rig's
 * footprint, the dance floor, the clear lane out of the bridge and the stall
 * aprons flanking it.
 *
 * It exists because the setup has crossed the canal onto PARTY SIDE and sits
 * about 45 m up-frame of where this raster used to stop. A raster that does
 * not contain the floor is a raster in which the floor is clipped away without
 * a word — `buildDanceSlots` would then reject every slot on
 * `field.isWalkable` and the floor would be silently, completely empty, which
 * is the exact failure mode this project has already shipped once as a market
 * LOD that never drew a vendor.
 *
 * Derived from the published geometry, so the next time the setup moves this
 * follows instead of going stale.
 */
const DJ_BOX = (() => {
  let minX = Math.min(RIG_FOOTPRINT.minX, Infinity)
  let maxX = RIG_FOOTPRINT.maxX
  let minZ = RIG_FOOTPRINT.minZ
  let maxZ = RIG_FOOTPRINT.maxZ
  for (const ring of [DANCE_ZONE_POLYGON, BRIDGE_LANE, ...STALL_APRONS]) {
    for (const [x, z] of ring) {
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
    }
  }
  return { minX, maxX, minZ, maxZ }
})()

export const VELI_REGION = {
  minX: Math.min(190, Math.floor(PARK.west - 25), Math.floor(DJ_BOX.minX - 25)),
  maxX: Math.max(395, Math.ceil(PARK.eastApprox + 25), Math.ceil(DJ_BOX.maxX + 25)),
  /**
   * EXTENDED UP-FRAME, and by two separate things that have crossed the canal
   * onto Party Side at different times: the play park (which has since gone
   * back to Tree Side) and the DJ setup (which is there now). Both terms stay,
   * both derived from the module that owns the geometry, and `Math.min` means
   * neither has to know about the other.
   */
  minZ: Math.min(1460, Math.floor(PARK.north - 25), Math.floor(DJ_BOX.minZ - 25)),
  maxZ: 1775,
} as const

/** The core anchor: the rain tree, which everything here is arranged around. */
export const VELI_CORE = {
  x: TREE.x,
  z: TREE.z,
  /**
   * Reaches the dance floor's front row (53 m west), the park's east edge
   * (66 m east) and the southern lawn (80 m south) without spilling past the
   * ground's boundary into the Dhobi Khana works.
   */
  radius: 110,
} as const

/* ------------------------------------------------------------ barriers --- */

/**
 * Everything solid at Veli that OSM never surveyed.
 *
 * The open festival maidan's only solid thing is the food frontage along its
 * east edge (added at the end of this function).
 *
 * The park, back on Tree Side as an L east of that frontage, has its BOUNDARY
 * carved here — see the note at the end of this function. It is a hedge now, not the 1.5 m compound wall this file
 * once carved and then stopped carving, and it is taken run by run from
 * `park/site.hedgeRuns()` so that its ten openings are openings in the raster
 * too.
 *
 * Besides that, the three things at Veli that are genuinely solid and that OSM
 * does not know about: the rain tree's trunk, the DJ rig, and the barricade
 * across the front of the dance floor.
 */
export function veliBarriers(): Barrier[] {
  const barriers: Barrier[] = []

  // The trunk and its buttress roots. The CROWN is not carved: see the file
  // header. A 4.5 m disc is what the park publishes as "walk nobody inside".
  barriers.push({ kind: 'disc', at: [RAIN_TREE_AT.x, RAIN_TREE_AT.z], radius: TREE.trunkKeepOut })

  // The rig deck, the two speaker stacks and the barricade in front of them.
  // The stage is TURNED (it faces the opening camera), and the raster's box
  // is axis-aligned, so the oriented footprint is laid as one-metre strips
  // running fore and aft: walls whose rounded ends overhang by half a metre.
  {
    const { x, z, hu, hv, cu, su } = RIG_FOOTPRINT_OBB
    for (let v = -hv + 0.5; v <= hv - 0.5 + 1e-6; v += 1) {
      const cx = x - su * v
      const cz = z + cu * v
      barriers.push({
        kind: 'wall',
        from: [cx - cu * (hu - 0.5), cz - su * (hu - 0.5)],
        to: [cx + cu * (hu - 0.5), cz + su * (hu - 0.5)],
        thickness: 1.0,
      })
    }
  }
  for (const stack of SPEAKER_STACKS) {
    barriers.push({ kind: 'disc', at: [stack[0], stack[1]], radius: 1.2 })
  }
  barriers.push({ kind: 'wall', from: BARRIER_LINE[0], to: BARRIER_LINE[1], thickness: 0.2 })

  // The festival ground's food frontage, which IS solid and is the only solid
  // thing on the 5 200 m2 that replaced the park. Taken as the stall kit's own
  // published footprints rather than rebuilt from the run geometry, so a pitch
  // the crowd walks round is a pitch `Stalls` actually draws.
  //
  // NOT A WALL, and the test sweeps for it: the four runs are three pitches
  // long with the three walking lanes between them, leaving 4.5 m of clear
  // ground at each lane once the raster has grown these by the body margin.
  for (const site of stallSites(['maidan'])) {
    const keepOut = stallKeepOut(site)
    barriers.push({ kind: 'disc', at: [keepOut.x, keepOut.z], radius: keepOut.radius })
  }

  /*
   * THE PARK HAS A BOUNDARY AGAIN, and it is carved here again
   * — but from the park's own `hedgeRuns()`, never from its extent.
   *
   * The history is worth three lines. This file once carved a compound wall,
   * because without it the crowd read open grass straight through a wall the
   * park rendered; the wall was deleted on the client's "accessible freely from
   * everywhere" and the carving went with it; the client has now asked, in
   * writing, for a "boundary wall or hedge" and a main gate facing the bridge.
   * The hedge is solid and its ten openings are not, and `hedgeRuns()` is the
   * one source for which is which — so a gap cannot exist in the planting and
   * not in the raster, which is the failure this park has had in both
   * directions already.
   */
  for (const run of hedgeRuns()) {
    barriers.push({
      kind: 'wall',
      from: [run.from[0], run.from[1]],
      to: [run.to[0], run.to[1]],
      thickness: 0.8,
    })
  }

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
  // And the walk from the bridge's Tree Side ramp foot to the gate.
  for (const run of APPROACH_PATHS) {
    runs.push({ from: run.from, to: run.to, width: run.width })
  }
  return runs
}

/**
 * The park walkways as graph ways.
 *
 * These have to be real edges rather than a lattice: a 12 m lattice over the
 * park's planting and equipment is connected only where its nodes happen to
 * miss both, so the paths the park publishes are the paths the crowd gets.
 *
 * THE PARK HAS A GATE AGAIN, so there IS an opening to line a way up with: the
 * approach way at the end of this function runs from the bridge's Tree Side ramp
 * foot straight to it. The park's other nine ways in are open gaps in the
 * hedge, and the walkway ends that reach them are stub enough.
 */
export function veliExtraWays(): { points: Vec2[]; kind: 'footway'; width: number }[] {
  const ways: { points: Vec2[]; kind: 'footway'; width: number }[] = []
  for (const line of PARK_WALKWAYS) {
    ways.push({ points: line.map((p) => [p[0], p[1]] as Vec2), kind: 'footway', width: 2.4 })
  }
  /*
   * The walk past the rain tree, out onto the OPEN FESTIVAL GROUND east of it.
   *
   * IT USED TO START AT THE DANCE FLOOR, and that leg is gone. The DJ setup
   * has crossed the canal to Party Side, so a way from the floor to the trunk
   * would have claimed a 4 m footway running straight over 26 m of open water
   * — the same defect this comment already records the park's version of, one
   * move later and in the other direction. Nothing in the type system would
   * have noticed then either: `findRoute` would simply have walked people
   * across the channel.
   *
   * What is left is the Tree Side half, which is still a real edge: the trunk
   * to the festival ground's centre walking lane. Party Side gets its own way
   * below, and the two are joined by the bridge, which is where the brief
   * wants everybody to cross.
   *
   * ROUND THE TRUNK AND ROUND THE FUN-FAIR. The carnival's fence now stands
   * between the tree and the ground's middle lane, and the straight line cut
   * its north-east corner; it also ran through the trunk. North is the only
   * way past: Columbus and two club effigies close the west and south. So it
   * takes the corridor the carnival keeps free along its north fence, a metre
   * inside that corridor's outer edge, and drops to the lane's end east of it.
   */
  const lanes = maidanLanes()
  const fairNorth = CARNIVAL_CORRIDOR_BOUNDS.z0 + 1
  ways.push({
    points: [
      [RAIN_TREE_AT.x - 12, RAIN_TREE_AT.z],
      [RAIN_TREE_AT.x, RAIN_TREE_AT.z + 8],
      // South of the shelter that stands 11 m east of the trunk.
      [RAIN_TREE_AT.x + 14, RAIN_TREE_AT.z + 4],
      [worldToVeli(CARNIVAL_CORRIDOR_BOUNDS.x0, 0)[0], worldToVeli(0, fairNorth)[1]],
      [lanes[1][0][0], worldToVeli(0, fairNorth)[1]],
      ...lanes[1].map((p) => [p[0], p[1]] as Vec2),
    ],
    kind: 'footway',
    width: 4,
  })
  /*
   * PARTY SIDE: the clear lane from the bridge's far foot to the back of the
   * crowd, and on to the floor's own back edge.
   *
   * This is the brief's "clear lane from the bridge foot to the crowd" as the
   * router sees it. A real edge rather than a lattice for the same reason the
   * park's approach is one: the router would otherwise have to find its own
   * way across open ground between the crossing and a trapezoid it cannot
   * enter from the front, and this is the route the client asked to be
   * walkable end to end. Its width is the lane's own published width, so the
   * paved run and the clearance sweep cannot describe different lanes.
   */
  ways.push({
    points: [
      [BRIDGE_FOOT[0], BRIDGE_FOOT[1]] as Vec2,
      [BRIDGE_FOOT[0], BRIDGE_FOOT[1] - LANE_LENGTH] as Vec2,
      [DANCE_ENTRY[2][0], DANCE_ENTRY[2][1]] as Vec2,
      [DANCE_ZONE_CENTRE[0], DANCE_ZONE_CENTRE[1]] as Vec2,
    ],
    kind: 'footway',
    width: 2 * LANE_HALF_WIDTH,
  })
  // The other two lanes across the festival ground, each from the bazaar's east
  // aisle to the promenade. Real edges rather than a lattice, for the same
  // reason the park's walkways are: a lattice over open ground that a frontage
  // of stalls stands on one edge of is connected only where its nodes happen to
  // miss them.
  for (const lane of [lanes[0], lanes[2]]) {
    ways.push({
      points: lane.map((p) => [p[0], p[1]] as Vec2),
      kind: 'footway',
      width: 4,
    })
  }
  /* The walk from the bridge's Tree Side ramp foot to the park gate. A real
   * edge, not a lattice, because this is the route the client asked to be
   * walkable end to end. */
  ways.push({
    points: [
      ...APPROACH_PATHS.map((run) => [run.from[0], run.from[1]] as Vec2),
      [GATE.at[0], GATE.at[1]] as Vec2,
    ],
    kind: 'footway',
    width: APPROACH_PATHS[0].width,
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
      if (inRigFootprint(px, pz, 0.6)) {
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
 * The loose ring that watches the decks over the heads of the people dancing:
 * 24 m further out from the stage than the floor's centroid, on the rig's own
 * axis.
 *
 * Published here, in the rig's frame, because `crowdFlow` used to write
 * `DANCE_ZONE_CENTRE[0] + 24` — correct while the rig faced east and 24 m
 * sideways across the floor the moment it was turned. It is the one place
 * "behind the floor" is defined.
 */
export const DANCE_BEHIND: Vec2 = (() => {
  const centre = veliToRig(DANCE_ZONE_CENTRE[0], DANCE_ZONE_CENTRE[1])
  const [x, z] = rigToVeli(centre.forward + 24, centre.lateral)
  return [x, z]
})()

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
export const DANCE_ENTRY: readonly Vec2[] = [-12.5, -6.5, 0, 6.5, 12.5].map((lateral) => {
  // 1.5 m past the back edge, in the RIG's frame. These were five world
  // coordinates on x = 269.5 while the rig faced east; the rig has been turned
  // a quarter turn and those five points are now a line across the floor's
  // middle, which would have had newcomers materialise inside the pack.
  const [x, z] = rigToVeli(FLOOR.backForward + 1.5, lateral)
  return [x, z] as Vec2
})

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
