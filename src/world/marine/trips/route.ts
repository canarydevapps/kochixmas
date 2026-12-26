/**
 * THE TRIP LOOP: where the Water Metro ferry and the trip yacht go, and how
 * fast, on the owner's route (aerial map, grid of `map/grid.ts`):
 *
 *   "the boat moves through M9, M8, M7, L7, J7, I7, G7, then F7 stops and
 *    rounding and returning like going E7, D7 and turn slowly D8, then E8,
 *    F8 to J8, L8, M8, M9 like to the jetty of the corresponding boat for the
 *    next user"
 *
 * So each boat leaves its own berth (the yacht her jetty in L/M 9-10, the
 * ferry its terminal further south, up the old fairway), comes north through
 * M8 into M7, turns WEST into the canal's NORTH LANE (row 7, z ~ -163) under
 * the Rainbow Bridge (fixed, tall enough to pass under), stops at
 * the Pappanji landing in F7 (`./landingSite.ts`), carries on west past the
 * Pappanji's bay to D7, turns slowly south across the canal into D8, and
 * comes back EAST along the SOUTH LANE (row 8, z -153.3) under the bridge
 * again, out through L8/M8 and home. One way round: out on the north side,
 * back on the south, so nothing ever meets head-on.
 *
 * THE CANAL IS 26 m (z -171..-145). Two lanes and the turn have to fit it:
 *
 *   north lane  each boat's berth line at the landing: the hull lies 0.6 m
 *               (ferry) / 0.45 m (yacht) off the pontoon's face at z -166.4,
 *               so the ferry runs at z -162.8 and the yacht at -163.95;
 *   south lane  z -153.3 for both, 1.7 m of water to the south bank past an
 *               18 m x 6 m ferry's side (and her corners clear the bank by a
 *               metre at the top of the turn);
 *   the turn    a semicircle from one lane to the other about x = TURN_X +
 *               r: radius 4.75 m for the ferry, 5.3 m for the yacht, run
 *               at ~1 m/s (a lateral 0.22 m/s^2): about 15 s for the half
 *               turn. An 18 m hull swinging on that radius sweeps a circle
 *               of 11.9 m about the turn's centre, so its corners stay a
 *               metre inside both banks; the test measures it.
 *
 * Nothing else is in the way: the Thoppumpady bridge is at x -126.5, 34 m
 * west of the turn; the launches' canal lane now turns back east of the
 * canal's mouth (`composition.BOAT_LANES[0]`, x >= 135), leaving the canal to
 * the trip boats; the fish pen's fence (z -172.5) is north of the bank.
 *
 * FOUR BOATS run it now (two Water Metro ferries, two trip yachts), each
 * pair half a cycle apart and the yachts phased between the ferries' calls
 * at the landing, so a boat lies at the landing most of the time;
 * `tests/unit/tripRoute.test.ts` checks every pair of hulls stays apart.
 *
 * Pure numbers: no three.js, no React.
 */

import type { Vec2 } from './course'

/* ------------------------------------------------------- the rotation --- */
/*
 * THE SERVICE PATTERN (owner, 2026-12-25): "yacht boat ok, metro boat comes
 * one after 5 yacht boats, and each boat moves in 1 min, so at that time
 * another boat comes, the boat in the station moves".
 *
 * SIX boats in rotation, one slot each: five luxury yachts, then the Water
 * Metro ferry. A boat leaves the Pappanji landing every `SLOT` seconds, as
 * the next one comes in behind it, so there is always one boat at the
 * landing; the order repeats Y Y Y Y Y M every `ROTATION` seconds. Every
 * boat runs its whole trip (home -> the canal loop and the landing -> home)
 * in exactly one rotation, so it is always back in its own slot.
 *
 * Owner, later the same day: "yacht and boat move triple faster than now".
 * So the boats run the canal three times faster (`CANAL_SPEED`), and with a
 * quicker loop the minute became `SLOT` seconds: the hand-over at the landing
 * (one boat pulling out as the next pulls in behind it) is `SLOT -
 * LANDING_DWELL`, and a yacht's minute at the jetty is what is left once the
 * next has room to crab on (`yachtTrip.ts`).
 *
 * Owner, 2026-12-25 again: "move the boat some more faster". The canal is run
 * at 10 m/s (was 7), the D7/D8 U-turn at ~1.6 m/s (was ~1.1), the boats get
 * up to speed and brake harder (1.0 / 0.8 m/s^2), and the yachts come home
 * across the basin at >= 2 m/s (was a 0.6 m/s crawl) round a short hook south
 * of their berth's line. The rotation is now set by the Water Metro's long
 * run to its terminal: a boat leaves F7 every 33 s (was 40), 22.5 s alongside
 * and a 10.5 s hand-over (was 12), 198 s round. The hand-over cannot be
 * shorter at these accelerations: at 9 s the bow of the yacht coming in was
 * level with the stern of the one still pulling out.
 */

/** Seconds between departures from the landing. */
export const SLOT = 33
/** Boats in the rotation (five yachts, then the ferry). */
export const ROTATION_BOATS = 6
/** One rotation: every boat's whole cycle, seconds. */
export const ROTATION = SLOT * ROTATION_BOATS
/** Seconds each boat lies alongside the landing; the rest of its slot is the hand-over. */
export const LANDING_DWELL = 22.5
/** The landing departure of rotation slot `slot`, t mod ROTATION. */
export function slotDeparture(slot: number): number {
  return (slot * SLOT) % ROTATION
}

/** The canal's south lane, both boats, world z. */
export const SOUTH_LANE_Z = -153.3
/** Westmost point of the turn's centreline, world x (grid column D, x -100..-80). */
export const TURN_X = -92
/** West of this the boats are in the canal and keep to its speed. */
export const CANAL_MOUTH_X = 62
/**
 * South of this (world z) is the jetty basin and the fairway, where a boat
 * keeps to its own open-water speed; north of it, the canal's mouth and both
 * lanes, it runs at the canal's speed -- so the yachts cross the lanes
 * briskly even when they idle across the basin.
 */
export const BASIN_Z = -143
/** The Rainbow Bridge's x (a fixed span now: the boats pass under it at speed). */
export const BRIDGE_X = 46

/** Speeds, m/s. */
export const CANAL_SPEED = 10.0
/** Lateral acceleration in a turn in the canal, m/s^2: the turn at D7/D8 comes out at ~1 m/s. */
export const TURN_LATERAL = 0.35
/** ...and out in the open water, where the fairway's wide bends are taken at speed. */
export const OPEN_LATERAL = 1.0

/** The lateral acceleration allowed at a point: gentle in the canal, brisker in the open. */
export function loopLateral(x: number): number {
  return x < CANAL_MOUTH_X ? TURN_LATERAL : OPEN_LATERAL
}

/**
 * The speed limit at a point, for a boat whose open-water cruise is `open`
 * and whose canal speed is `canal` (either may be the faster: a yacht idles
 * across the jetty basin slower than she runs the canal).
 */
export function loopSpeed(open: number, canal = CANAL_SPEED): (x: number, z: number) => number {
  return (x, z) => (x < CANAL_MOUTH_X || z < BASIN_Z ? canal : open)
}

/** The turn at D7 -> D8, as the two polyline corners a fillet rounds into a semicircle. */
export function turnPoints(northZ: number): Vec2[] {
  return [
    [TURN_X, northZ],
    [TURN_X, SOUTH_LANE_Z],
  ]
}
