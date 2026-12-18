/**
 * THE BERTH CONTRACT — where a boat comes alongside, and who says so.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS FILE EXISTS, AND WHAT TO DO IF YOU OWN THE JETTY
 *
 * The jetty and the fleet are two modules with no prop path between them: the
 * jetty is mounted as a flat sibling of the boats in the scene graph, exactly
 * as the water is, so there is nowhere for one to hand the other a position.
 * The water module already solved the same problem twice — `registerReflectors`
 * for the lanterns, `publishObstruction` for the bridge soffit — and this is
 * the third instance of that pattern, deliberately shaped the same way.
 *
 * SO: whoever builds the jetty calls `publishBerths('jetty', [...])` from an
 * effect on mount and `releaseBerths('jetty')` on unmount. The fleet reads
 * `allBerths()` and calls at whatever it finds. Publish nothing and the boats
 * simply never call anywhere, which is a quieter waterfront and not a crash.
 *
 * A berth is stated in WORLD METRES in the scene's own frame — x east, z south,
 * y up, y = 0 at ground. Still water is WHEREVER THE COMPOSITION PUTS IT and is
 * not assumed here -- in this composition it is y = -2.40, which is why
 * `stepRefusal` takes the water level as an argument rather than reading a
 * constant. It is NOT in
 * the jetty's local frame: a contract expressed in one module's local axes is
 * a contract the other module cannot check, and this project has already lost
 * one bridge-soffit assertion to exactly that.
 *
 * ---------------------------------------------------------------------------
 * WHAT THE FLEET DOES WITH IT
 *
 * A lane whose circuit passes within `standOff + ACCEPTABLE_SET` of a berth
 * gets a CALL POINT at the nearest such position along the circuit. A boat
 * reaching it takes the way off, lies there for `dwell` seconds with its music
 * playing, and goes on. Boats astern queue on the gap controller rather than
 * barging, and a boat that has just called will not call again until it has
 * been round.
 *
 * A lane that passes no berth never calls. That is reported once, with the
 * measured distance, because "the tour boats do not stop at the jetty" is
 * otherwise a silent omission rather than a visible fault.
 */

import type { CraftClass, Side } from './craft'

/**
 * One place a boat may lie alongside.
 *
 * `x`/`z` is where the boat's MIDSHIPS comes to rest — not the corner of the
 * finger, not the root of the pier. `heading` is the yaw the hull lies on
 * there, in the same convention as everything else in this directory: forward
 * is `(sin h, cos h)`. So a boat lying head-north along a deck that runs
 * east-west has `heading` pointing along the deck, not across it.
 */
export type Berth = {
  /** Stable identity. Used in the log line and to keep per-boat cooldowns. */
  readonly key: string
  /** World x of the midships point when alongside, metres. */
  readonly x: number
  /** World z of the midships point when alongside, metres. */
  readonly z: number
  /** Yaw the hull lies on when alongside, radians; forward is (sin h, cos h). */
  readonly heading: number
  /** Which side of the BOAT touches the deck. */
  readonly side: Side
  /**
   * World y of the deck edge a passenger steps onto, metres.
   *
   * Published so the fleet can say out loud when the step is wrong. A step up
   * of more than about 0.45 m from a thwart-height gunwale is a climb and not
   * a step, and a step DOWN onto a boat deck is what a low landing is for.
   */
  readonly deckY: number
  /** Usable length alongside, metres: the longest craft that may call here. */
  readonly length: number
  /** Clear water off the face, metres: the widest beam that may call here. */
  readonly clearWater: number
  /**
   * Metres from the deck face to the boat's centreline when alongside.
   *
   * Half a beam plus a fender plus the bit of water a boatman leaves, so it is
   * a property of the BERTH (how far off its fenders hold a hull) and the
   * fleet checks its own beam against it rather than assuming.
   */
  readonly standOff: number
  /** Seconds a boat lies here: passengers off, passengers on, lines gone. */
  readonly dwell: number
}

/**
 * How far off a published berth a lane's circuit may pass and still be treated
 * as calling there, metres.
 *
 * A circuit is a racetrack of fixed radius drawn from a polyline, so it cannot
 * be made to touch an arbitrary point exactly; this is the set a boatman takes
 * up by coming off the line for the last few metres. Wider than this is not a
 * call, it is a drive-past, and reporting it as a call would hide a lane that
 * needs moving.
 */
export const ACCEPTABLE_SET = 9

/* ------------------------------------------------------------------ *
 * The registry
 * ------------------------------------------------------------------ */

const published = new Map<string, readonly Berth[]>()

/**
 * Publish a structure's berths. Call from an effect on mount, keyed by the
 * structure ('jetty'), and release on unmount. Publishing again under the same
 * key REPLACES that structure's list, so a jetty that re-seats itself does not
 * leave a ghost berth behind in open water.
 */
export function publishBerths(key: string, berths: readonly Berth[]): void {
  published.set(key, berths)
}

export function releaseBerths(key: string): void {
  published.delete(key)
}

/** Every published berth, flattened. Allocates; read it once per fleet build. */
export function allBerths(): Berth[] {
  const out: Berth[] = []
  for (const list of published.values()) out.push(...list)
  return out
}

/** Clears the registry. For tests, so one suite cannot leak into the next. */
export function clearBerths(): void {
  published.clear()
}

/* ------------------------------------------------------------------ *
 * Checking a craft against a berth
 * ------------------------------------------------------------------ */

/** Why a craft may not call at a berth, or null when it may. */
export function berthRefusal(craft: CraftClass, berth: Berth): string | null {
  if (craft.length > berth.length) {
    return `${craft.label} is ${craft.length.toFixed(1)} m and berth ${berth.key} offers ` +
      `${berth.length.toFixed(1)} m alongside`
  }
  if (craft.beam > berth.clearWater) {
    return `${craft.label} has a ${craft.beam.toFixed(1)} m beam and berth ${berth.key} has ` +
      `${berth.clearWater.toFixed(1)} m of clear water off its face`
  }
  if (berth.standOff < craft.beam / 2 + 0.3) {
    return `berth ${berth.key} stands boats off ${berth.standOff.toFixed(2)} m, which puts a ` +
      `${craft.beam.toFixed(1)} m beam through the deck face`
  }
  return null
}

/**
 * Is the step between a berth's deck edge and this craft's gunwale one a
 * passenger can actually take? Returns null when it is, or what is wrong.
 *
 * `waterY` is the still-water level in world metres, because a gunwale is
 * measured from the waterline and a deck edge from the ground, and on this
 * project those two have differed by 6 cm with nothing to notice it.
 */
export function stepRefusal(
  craft: CraftClass,
  berth: Berth,
  waterY: number,
): string | null {
  const gunwaleY = waterY + craft.freeboard
  const rise = berth.deckY - gunwaleY
  if (rise > 0.45) {
    return `berth ${berth.key} stands ${(rise * 100).toFixed(0)} cm above the gunwale of a ` +
      `${craft.label}: that is a climb, not a step. A low landing is wanted here.`
  }
  if (rise < -0.5) {
    return `berth ${berth.key} is ${(-rise * 100).toFixed(0)} cm BELOW the gunwale of a ` +
      `${craft.label}: passengers would step down into the boat from under its own rail.`
  }
  return null
}
