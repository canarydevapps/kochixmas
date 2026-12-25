/**
 * THE RAINBOW BRIDGE'S LIFTING SPAN: when it is up, as a pure function of the
 * shared clock.
 *
 * The trip boats (the Water Metro ferry and the flybridge yacht,
 * `marine/trips`) run a loop up the canal to the Pappanji landing in F7 and
 * back, and the canal runs UNDER the Rainbow Bridge. Closed, the bridge gives
 * `navigationClearance()` = 5.98 m of air draft; the ferry's mast light stands
 * about 6.1 m and the yacht's arch 6.5 m, and a rider standing on the yacht's
 * sun deck (3.6 m) has a camera above that. So the middle of the deck is a
 * VERTICAL-LIFT SPAN: the 20 m of deck over the boat lanes (local |x| <=
 * `LIFT_HALF_LENGTH`, world z = BRIDGE z +- 10) rises `LIFT_HEIGHT` straight
 * up between the arches while a trip boat goes through, and comes back down
 * flush. The arches, the stairs and the two deck stubs over the banks never
 * move.
 *
 * WHEN. Derived, never typed: at load this module walks both trip boats over
 * one cycle (`TRIP_BOATS[i].poseAt`) and finds every interval in which a hull
 * is within `LEAD_M` of the deck's plan. Each interval becomes one lift:
 *
 *   gate closes  GATE_LEAD s before the span starts to rise (walkers held at
 *                the stub ends; anyone already on the span may walk off)
 *   rising       LIFT_TIME s, smoothly
 *   up           from before the bow arrives until after the stern clears
 *   lowering     LIFT_TIME s
 *   gate opens   the moment the span is down
 *
 * Intervals closer than the time a lift takes are merged into one. Move a
 * boat's timetable and the lifts follow; `tests/unit/tripRoute.test.ts` checks
 * that the span is fully up whenever any hull is under the deck.
 *
 * THE CLOCK is the world clock (`serverNow() / 1000`), so every client sees
 * the same lift. Pure functions take the clock; the `...Now()` helpers read
 * the one installed with `setBridgeLiftClock` (the scene installs the server
 * clock at mount). With no clock installed -- node, the tests -- the span is
 * DOWN, so navigation tests are deterministic.
 *
 * No three.js, no React.
 */

import { TRIP_BOATS, type TripPose } from '../trips/tripBoats'
import { BRIDGE } from '../composition'

/** Local |x| (world |z - BRIDGE[1]|) of the lifting span's two ends, metres. */
export const LIFT_HALF_LENGTH = 10
/** How far the span rises, metres: 5.98 m of air draft becomes 9.98 m. */
export const LIFT_HEIGHT = 4
/** Seconds to rise, and to lower. */
export const LIFT_TIME = 6
/** Seconds the gates close before the span starts to rise. */
export const GATE_LEAD = 6
/** The span is fully up while any hull is within this of the deck's plan, metres. */
export const LEAD_M = 6
/** One cycle of the boats' timetables, seconds (both run on 600 s). */
export const LIFT_CYCLE = 600

/** Deck half-width in world x at mid-span (out to out), plus the lead. */
const DECK_HALF_X = 5.2

export type LiftWindow = {
  /** t mod cycle the gates close. */
  readonly gate: number
  /** t mod cycle the span starts to rise (fully up at rise + LIFT_TIME). */
  readonly rise: number
  /** t mod cycle it starts to lower (fully down at lower + LIFT_TIME). */
  readonly lower: number
}

const mod = (a: number, n: number) => ((a % n) + n) % n

/** Does a hull at `p` come within `pad` of the deck's plan box? */
function nearDeck(p: TripPose, halfLength: number, halfBeam: number, pad: number): boolean {
  // The hull's plan, as its bounding circle's box is too coarse at the turn:
  // test the four corners and the centre against the padded deck box.
  const x0 = BRIDGE[0] - DECK_HALF_X - pad
  const x1 = BRIDGE[0] + DECK_HALF_X + pad
  const z0 = BRIDGE[1] - 16 - pad
  const z1 = BRIDGE[1] + 16 + pad
  const c = Math.cos(p.yaw)
  const s = Math.sin(p.yaw)
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const lx of [-halfBeam, halfBeam]) {
    for (const lz of [-halfLength, halfLength]) {
      const wx = p.x + lx * c + lz * s
      const wz = p.z - lx * s + lz * c
      minX = Math.min(minX, wx)
      maxX = Math.max(maxX, wx)
      minZ = Math.min(minZ, wz)
      maxZ = Math.max(maxZ, wz)
    }
  }
  return maxX >= x0 && minX <= x1 && maxZ >= z0 && minZ <= z1
}

/** Every interval [a, b) (t mod cycle, b may exceed the cycle) a hull is near the deck. */
export function hullUnderDeckIntervals(step = 0.25): [number, number][] {
  const pose: TripPose = { x: 0, z: 0, yaw: 0, docked: -1, heading: 0 }
  const near = (t: number) => {
    for (const boat of TRIP_BOATS) {
      boat.poseAt(t, pose)
      if (nearDeck(pose, boat.halfLength, boat.halfBeam, LEAD_M)) return true
    }
    return false
  }
  // Start the scan where nothing is near, so no interval straddles the seam.
  let start = 0
  while (near(start) && start < LIFT_CYCLE) start += step
  const out: [number, number][] = []
  let open = -1
  for (let t = start; t <= start + LIFT_CYCLE; t += step) {
    const n = near(t)
    if (n && open < 0) open = t - step
    if (!n && open >= 0) {
      out.push([open, t])
      open = -1
    }
  }
  return out
}

function buildWindows(): LiftWindow[] {
  const raw = hullUnderDeckIntervals()
  // Merge intervals whose lifts would overlap (lower + LIFT_TIME + GATE_LEAD + LIFT_TIME > next rise).
  const merged: [number, number][] = []
  for (const [a, b] of raw) {
    const last = merged[merged.length - 1]
    if (last && a - last[1] < 2 * LIFT_TIME + GATE_LEAD + 4) last[1] = Math.max(last[1], b)
    else merged.push([a, b])
  }
  return merged.map(([a, b]) => ({
    gate: mod(a - LIFT_TIME - GATE_LEAD, LIFT_CYCLE),
    rise: mod(a - LIFT_TIME, LIFT_CYCLE),
    lower: mod(b, LIFT_CYCLE),
  }))
}

/** The lifts in one cycle, in time order of their gates. */
export const LIFT_WINDOWS: readonly LiftWindow[] = buildWindows()

/** Seconds from `from` forward to `to`, mod the cycle. */
const ahead = (from: number, to: number) => mod(to - from, LIFT_CYCLE)

const smooth = (k: number) => {
  const x = Math.min(Math.max(k, 0), 1)
  return x * x * x * (x * (x * 6 - 15) + 10)
}

/** The span's rise above its closed position at `clock` seconds, metres (0 .. LIFT_HEIGHT). */
export function bridgeLiftAt(clock: number): number {
  const t = mod(clock, LIFT_CYCLE)
  for (const w of LIFT_WINDOWS) {
    const upFor = ahead(w.rise, w.lower) // rise .. lower
    const since = ahead(w.rise, t)
    if (since <= upFor) return LIFT_HEIGHT * smooth(since / LIFT_TIME)
    const after = ahead(w.lower, t)
    if (after < LIFT_TIME) return LIFT_HEIGHT * (1 - smooth(after / LIFT_TIME))
  }
  return 0
}

/** True while walkers must keep off the span: from the gate closing until the span is back down. */
export function bridgeGateClosedAt(clock: number): boolean {
  const t = mod(clock, LIFT_CYCLE)
  for (const w of LIFT_WINDOWS) {
    const span = ahead(w.gate, w.lower) + LIFT_TIME
    if (ahead(w.gate, t) < span) return true
  }
  return false
}

/* --------------------------------------------------- the live clock --- */

let liveClock: (() => number) | null = null

/** Install the world clock (seconds), or null to hold the span down (node, tests). */
export function setBridgeLiftClock(clock: (() => number) | null): void {
  liveClock = clock
}

/** The span's rise now, metres; 0 with no clock installed. */
export function bridgeLiftNow(): number {
  return liveClock ? bridgeLiftAt(liveClock()) : 0
}

/** Gates closed now; false with no clock installed. */
export function bridgeGateClosedNow(): boolean {
  return liveClock ? bridgeGateClosedAt(liveClock()) : false
}
