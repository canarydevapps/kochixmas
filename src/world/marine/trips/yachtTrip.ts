/**
 * THE YACHT TRIPS: all five luxury yachts of the jetty (`yacht/yachtSite`)
 * work the landing's rotation (`./route.ts`: yacht, yacht, yacht, yacht,
 * yacht, then the Water Metro -- a boat leaves the landing every `SLOT` s),
 * each on the same trip:
 *
 *   from the jetty head's end (the flybridge's berth, which each uses in her
 *   turn) north through M8 into M7, west up the canal's north lane under the
 *   Rainbow Bridge (a fixed span, tall enough for them) to the
 *   Pappanji landing in F7, a stop, on west past the bay, the slow turn at
 *   D7/D8, back east along the south lane, and home.
 *
 * One clock for everyone: `serverNow() / 1000`, taken mod `ROTATION` (6 min).
 * Yacht `k` (0..4) leaves the landing at `slotDeparture(k)`; the ferry has
 * the sixth slot. Each trip takes exactly one rotation, so each yacht is
 * always back in her own slot, a minute behind the one before her.
 *
 * HOME. Each lies at the jetty head's end bow NORTH, port side to, her stern
 * where the flybridge's always was. She leaves briskly (`OUT_OPEN`) up the
 * berth line, north-west across the old moorings north of the jetty (empty
 * now all five work the rotation) and north across the canal's mouth at
 * x `OUT_X`; she comes home east along the south lane past the berth, south
 * down the water east of it, west along the berth's own line to a point
 * 18 m off, a quarter turn on the spot to bow north, and the last 18 m
 * sideways onto the fenders -- so the yacht coming in never crowds the one
 * before her, still crabbing on or pulling out.
 *
 * Her homecoming speed across the basin is SOLVED, not chosen: the one that
 * gets her home `JETTY_DWELL` before her rotation is up (the canal is run
 * at the loop's `CANAL_SPEED`, three times what it was).
 *
 * Pure arithmetic: no three.js, no React, no clock read here.
 */

import { gateOpenness, luxuryBoat, TRIP_BOAT_ID, type LuxuryBoat, type LuxuryBoatId } from '../yacht/yachtSite'
import {
  coursePose,
  crabLeg,
  holdLeg,
  makeCourse,
  pivotLeg,
  runLeg,
  trackEndYaw,
  wrap,
  type Course,
  type CoursePose,
  type Vec2,
} from './course'
import { LANDING_SITE, YACHT_GATE_X } from './landingSite'
import { CANAL_SPEED, LANDING_DWELL, loopLateral, loopSpeed, ROTATION, SLOT, slotDeparture, SOUTH_LANE_Z, turnPoints } from './route'

/** Every trip's cycle: one rotation. */
export const YACHT_CYCLE = ROTATION

/** The yachts, in rotation order (slots 0..4; the ferry has slot 5). */
export const TRIP_YACHT_IDS: readonly LuxuryBoatId[] = [TRIP_BOAT_ID, 'cruiser', 'modern', 'sport', 'main']
export const YACHT_COUNT = TRIP_YACHT_IDS.length

/** Seconds alongside the landing. */
export const YACHT_LANDING_DWELL = LANDING_DWELL
/**
 * Seconds alongside the jetty: the next yacht crabs onto the berth a minute
 * after this one did, so this leaves the one leaving time to get clear.
 */
export const JETTY_DWELL = SLOT - 14

/** Fender gap between a hull and the landing pontoon or the jetty head, metres. */
export const YACHT_FENDER = 0.45

const FLY = luxuryBoat(TRIP_BOAT_ID)
/** The jetty berth's stern line: where the flybridge's stern always lay (bow north: stern to +z). */
const BERTH_STERN_Z = FLY.centre[1] + FLY.length / 2

const mod = (a: number, m: number) => ((a % m) + m) % m

/**
 * Where she crosses the south lane going out, world x: just east of the
 * canal's mouth, so the yacht going out each minute crosses the lane about
 * well clear of the last one home going by there (the lane's homecoming
 * traffic and the outgoing are a slot apart each; `tripRoute.test.ts`
 * measures every pair of hulls). Far enough east of the Rainbow Bridge that
 * the longest yacht is straight in the north lane before her bow, which swings
 * wide in the turn, reaches the bridge.
 */
const OUT_X = 73
/**
 * How far east of her pivot she comes down from the south lane: she turns
 * in to the pivot from the EAST, along the berth's own line, so she never
 * crowds the yacht before her still crabbing onto the berth -- and no
 * further, or her stern swings out at the ferry going by in the fairway.
 */
const APPROACH_OFF = 12
/** How far east of the berth she pivots on the way home, and crabs in from. */
const CRAB_IN = 18
/**
 * How far south of the berth's line (+z) her homecoming hook reaches before
 * she turns back north to the pivot, metres. It lengthens the basin run so
 * that her slot of the rotation is filled at >= `MIN_OPEN` instead of at a
 * crawl (the canal is run at 10 m/s now and leaves time over).
 */
const HOME_HOOK = 14
/** Lateral acceleration round the hook's tight bends, m/s^2. */
const HOOK_LATERAL = 0.45
const CRAB_TIME = 10
const PIVOT_RATE = 0.22

/** Her bends: the loop's lateral limit, a touch gentler in the open, so a 12 m bend never swings her faster than 0.3 rad/s. */
const yachtLateral = (x: number) => Math.min(loopLateral(x), 0.85)
const runOpts = (open: number, canal: number) => ({ radius: 12, vmax: loopSpeed(open, canal), aLat: yachtLateral, accel: 1.0, brake: 0.8, smooth: 1.2 })
/** Her open-water (jetty basin) speed is solved between these, m/s. */
const MIN_OPEN = 2.0
/** She leaves the jetty basin briskly, so the next yacht has the berth to herself. */
const OUT_OPEN = 2.5
const MAX_OPEN = 9
/** The longest she may stand off east of the pivot waiting her turn, seconds: any longer and the yacht behind her would come down on her there. */
const MAX_STAND_OFF = 20

export type YachtBerth = { readonly x: number; readonly z: number; readonly yaw: number }

export type TripYacht = {
  readonly id: LuxuryBoatId
  readonly boat: LuxuryBoat
  /** Her rotation slot, 0..4. */
  readonly index: number
  /** t mod cycle she leaves the jetty. */
  readonly departJetty: number
  /** Where a rider steps across, boat-local z (her cockpit / aft-deck station). */
  readonly doorZ: number
  readonly jettyBerth: YachtBerth
  readonly landingBerth: YachtBerth
  /** Where she pivots before crabbing onto the jetty berth. */
  readonly pivot: Vec2
  /** Her open-water cruise and her canal speed, m/s (both solved). */
  readonly cruise: number
  readonly canal: number
  /** Jetty to jetty, then her time at the jetty: exactly one rotation. */
  readonly course: Course
  /** Seconds after leaving the jetty: alongside the landing, leaving it, alongside the jetty again. */
  readonly arriveLanding: number
  readonly departLanding: number
  readonly arriveJetty: number
  readonly landingDwell: number
}

export type YachtTripPhase = 'jetty' | 'out' | 'landing' | 'back'

export type YachtTripState = CoursePose & {
  phase: YachtTripPhase
  /** Alongside and made fast: 0 at the jetty, 1 at the landing, -1 under way. */
  docked: number
}

/** Boat-local z of the spot riders cross at, by design (the fly's old cockpit station; the others' aft decks). */
export function yachtDoorZ(boat: LuxuryBoat): number {
  if (boat.design === 'fly') return -5.0 * (boat.length / 15)
  if (boat.design === 'main') return -6.2 * (boat.length / 18)
  return -1.3 * (boat.length / 10)
}

function buildYacht(id: LuxuryBoatId, index: number): TripYacht {
  const boat = luxuryBoat(id)
  const doorZ = yachtDoorZ(boat)
  // The flybridge's berth, port side to the quay face (to her west), stern on the old stern line.
  const jettyBerth: YachtBerth = {
    x: FLY.centre[0] - FLY.beam / 2 + boat.beam / 2,
    z: BERTH_STERN_Z - boat.length / 2,
    yaw: FLY.yaw,
  }
  // Alongside the pontoon's south face, bow WEST, starboard side to, her
  // boarding station opposite the landing's yacht gate (bow west: local z
  // runs to world -x, so the station is at centre - doorZ).
  const landingBerth: YachtBerth = {
    x: YACHT_GATE_X + doorZ,
    z: LANDING_SITE.faceZ + YACHT_FENDER + boat.beam / 2,
    yaw: -Math.PI / 2,
  }
  const j = jettyBerth
  const l = landingBerth
  const pivot: Vec2 = [j.x + CRAB_IN, j.z]

  const runs = (open: number, canal: number) => {
    const opts = runOpts(open, canal)
    // Ahead up her berth line clear of the head, north-west across the
    // water north of the jetty (the old moorings, empty now all five work
    // the rotation) to x 73, north across the canal's mouth and the south
    // lane there (`OUT_X`), round into the north lane and west up it.
    const out = runLeg([[j.x, j.z], [j.x, -128], [OUT_X, -140], [OUT_X, l.z], [l.x, l.z]], runOpts(OUT_OPEN, canal))
    // On west, the turn at D7/D8, east down the south lane under the bridge
    // past her berth's line, then south down the water east of the berth,
    // bow south.
    // ...then a hook south past the berth's line and back north up to the
    // pivot (`HOME_HOOK`): open water the old moorings left empty, run at
    // her basin cruise, so she comes home at a brisk walk-and-more instead
    // of the old 0.6 m/s crawl and still fills her slot of the rotation.
    // She stands off (if early) on the way down, abreast of the pivot and
    // `APPROACH_OFF` east of it (`standAt`), bow south: there she waits
    // while the yacht before her turns at the pivot and crabs onto the berth,
    // and only then runs the hook and comes up to the pivot herself.
    const hookZ = pivot[1] + HOME_HOOK
    const standAt: Vec2 = [pivot[0] + APPROACH_OFF, pivot[1]]
    const back = runLeg([[l.x, l.z], ...turnPoints(l.z), [pivot[0] + APPROACH_OFF, SOUTH_LANE_Z], standAt], opts)
    // The hook's two bends are 12 m apart, too close for her 12 m radius:
    // she takes them gentler (`HOOK_LATERAL`) so she never swings > 0.3 rad/s.
    const home = runLeg([standAt, [pivot[0] + APPROACH_OFF, hookZ], [pivot[0], hookZ], pivot], { ...opts, aLat: HOOK_LATERAL })
    return { out, back, home, standAt }
  }
  // Her canal speed: the loop's (three times what it was: the owner's "triple faster").
  const canal = CANAL_SPEED
  const build = (open: number) => {
    const { out, back, home, standAt } = runs(open, canal)
    const arriveYaw = trackEndYaw(home.track, 1, false)
    // Bow west -> bow north: a quarter turn on the spot.
    const turn = pivotLeg(pivot, arriveYaw, wrap(j.yaw - arriveYaw), PIVOT_RATE)
    const crab = crabLeg(pivot, [j.x, j.z], j.yaw, CRAB_TIME)
    const underway = out.duration + back.duration + home.duration + turn.duration + crab.duration
    return { out, back, home, standAt, turn, crab, underway }
  }
  // The open-water speed that gets her home JETTY_DWELL before the rotation
  // is up (the canal's speed is already set by the bridge).
  const target = YACHT_CYCLE - LANDING_DWELL - JETTY_DWELL
  let lo = MIN_OPEN
  let hi = MAX_OPEN
  if (build(hi).underway > target) throw new Error(`[yachtTrip] ${id} cannot make the rotation`)
  // Early even at the slowest: she stands off east of the pivot (bow south,
  // before the hook) for what is left.
  let standOff = 0
  if (build(lo).underway <= target) {
    hi = lo
    standOff = target - build(lo).underway
    if (standOff > MAX_STAND_OFF) throw new Error(`[yachtTrip] ${id} would stand off ${standOff.toFixed(1)} s`)
  } else {
    for (let i = 0; i < 20; i += 1) {
      const mid = (lo + hi) / 2
      if (build(mid).underway > target) lo = mid
      else hi = mid
    }
  }
  const legs = build(hi)
  const jettyDwell = YACHT_CYCLE - LANDING_DWELL - legs.underway - standOff
  const course = makeCourse([
    legs.out,
    holdLeg([l.x, l.z], l.yaw, LANDING_DWELL),
    legs.back,
    holdLeg(legs.standAt, trackEndYaw(legs.back.track, 1, false), standOff),
    legs.home,
    legs.turn,
    legs.crab,
    holdLeg([j.x, j.z], j.yaw, jettyDwell),
  ])
  const departLanding = course.starts[2]
  return {
    id,
    boat,
    index,
    departJetty: mod(slotDeparture(index) - departLanding, YACHT_CYCLE),
    doorZ,
    jettyBerth,
    landingBerth,
    pivot,
    cruise: hi,
    canal,
    course,
    arriveLanding: course.starts[1],
    departLanding,
    arriveJetty: course.starts[7],
    landingDwell: LANDING_DWELL,
  }
}

export const TRIP_YACHTS: readonly TripYacht[] = TRIP_YACHT_IDS.map((id, i) => buildYacht(id, i))

const Y0 = TRIP_YACHTS[0]

/* --- yacht 0 (the flybridge) under the names the rest of the build already uses --- */

/** Yacht 0 leaves the jetty at this t mod cycle. */
export const YACHT_DEPART_JETTY = Y0.departJetty
export const YACHT_JETTY_BERTH = Y0.jettyBerth
export const YACHT_DOOR_Z = Y0.doorZ
export const YACHT_LANDING_BERTH = Y0.landingBerth
export const JETTY_PIVOT: Vec2 = Y0.pivot
export const YACHT_COURSE: Course = Y0.course
/** t (may run past the cycle's end) yacht 0 is alongside the landing, leaves it, and is home. */
export const YACHT_ARRIVE_LANDING = YACHT_DEPART_JETTY + Y0.arriveLanding
export const YACHT_DEPART_LANDING = YACHT_DEPART_JETTY + Y0.departLanding
export const YACHT_ARRIVE_JETTY = YACHT_DEPART_JETTY + Y0.arriveJetty
/** Seconds a yacht lies at the jetty each rotation. */
export const YACHT_JETTY_DWELL = YACHT_CYCLE - Y0.arriveJetty

export function makeYachtTripState(yacht: TripYacht = Y0): YachtTripState {
  const j = yacht.jettyBerth
  return { x: j.x, z: j.z, yaw: j.yaw, speed: 0, phase: 'jetty', docked: 0 }
}

/** Yacht `yacht` at `clock` seconds (any epoch, e.g. `serverNow() / 1000`). */
export function tripYachtAt(yacht: TripYacht, clock: number, out: YachtTripState): YachtTripState {
  // Seconds since she last left the jetty.
  const u = mod(mod(clock, YACHT_CYCLE) - yacht.departJetty, YACHT_CYCLE)
  coursePose(yacht.course, u, out)
  if (u >= yacht.arriveJetty) {
    out.phase = 'jetty'
    out.docked = 0
  } else if (u >= yacht.arriveLanding && u < yacht.departLanding) {
    out.phase = 'landing'
    out.docked = 1
  } else {
    out.phase = u < yacht.arriveLanding ? 'out' : 'back'
    out.docked = -1
  }
  return out
}

/**
 * How far open her boarding gates are at `clock` (0..1, `yachtSite.gateOpenness`):
 * opening once she is made fast at either stop, shut again before she leaves.
 */
export function tripYachtGateAt(yacht: TripYacht, clock: number): number {
  const u = mod(mod(clock, YACHT_CYCLE) - yacht.departJetty, YACHT_CYCLE)
  if (u >= yacht.arriveJetty) return gateOpenness(u - yacht.arriveJetty, YACHT_CYCLE - u)
  if (u >= yacht.arriveLanding && u < yacht.departLanding) return gateOpenness(u - yacht.arriveLanding, yacht.departLanding - u)
  // Before she leaves the jetty at u = 0 (the end of the last cycle's dwell).
  return 0
}

/** Clock seconds of her next departure (from wherever she lies) at or after `clock`. */
export function tripYachtNextDepartureAt(yacht: TripYacht, clock: number): number {
  const u = mod(clock - yacht.departJetty, YACHT_CYCLE)
  const base = clock - u
  if (u <= 0) return base
  if (u <= yacht.departLanding) return base + yacht.departLanding
  return base + YACHT_CYCLE
}

/** Clock seconds at which she is next alongside stop `stop` (0 jetty, 1 landing), at or after `clock`. */
export function tripYachtNextArrivalAt(yacht: TripYacht, stop: number, clock: number): number {
  const u = mod(clock - yacht.departJetty, YACHT_CYCLE)
  const base = clock - u
  const at = stop === 0 ? yacht.arriveJetty : yacht.arriveLanding
  return u <= at ? base + at : base + YACHT_CYCLE + at
}

/* Yacht 0, the old single-yacht API. */
export const yachtTripAt = (clock: number, out: YachtTripState) => tripYachtAt(Y0, clock, out)
export const yachtNextDepartureAt = (clock: number) => tripYachtNextDepartureAt(Y0, clock)
export const yachtNextArrivalAt = (stop: number, clock: number) => tripYachtNextArrivalAt(Y0, stop, clock)
