/**
 * Public entry point for the crowd.
 *
 * This file is deliberately JSX-free (it is a `.ts`, not a `.tsx`) — it only
 * owns the crowd's lifetime: it builds the people once and hands them to the
 * instanced renderer. Rebuilding is expensive and would teleport everybody, so
 * the world is memoised on the things that genuinely change its shape (`count`
 * and `center`) and NOT on `night`, `density` or `phase`, which are read live
 * inside the frame loop.
 *
 * MOUNT IT WITH NO TRANSFORM. Every agent is positioned in surveyed world
 * metres, the same frame the camera is in, which is what makes the renderer's
 * distance LOD correct. Wrapping this in a positioned group moves the bodies
 * but not the arithmetic, and the crowd silently vanishes. Use `center` to move
 * the arrangement instead; it translates the dance floor, the walkway lanes,
 * the play zones and every bounds clamp together.
 *
 * WHO DECIDES WHERE PEOPLE STAND: not this module, necessarily. Placement sits
 * behind the `CrowdPlacement` seam — see the contract in behaviours.ts. The
 * built-in `simulatedPlacement` is the default; pass `placement` to drive the
 * same bodies from `src/world/navigation` instead.
 */

import { createElement, useMemo, type ReactElement } from 'react'
import { createBeatClock, type BeatClock } from '../veli/dj/beat'
import { serverNow } from '../../net/serverClock'
import CrowdInstances from './CrowdInstances'
import { DEFAULT_CENTER, createCrowd, type CrowdPlacement } from './behaviours'
import type { PlayerPose } from './player'

export type CrowdProps = {
  /** 0 = daylight, 1 = night. Lights phone screens and sparkler tips. */
  night?: number
  /** 0..1 — how full the ground is. Raise it towards midnight. */
  density?: number
  /**
   * 0..1 through the evening. This is what fills the dance floor (38 people at
   * 0, hundreds by 1, from the DJ module's own `suggestedCrowdCount`), what
   * fills the promenade (104 people at 0, 324 at 1, spread evenly over its
   * whole length at every value in between) and what empties the children's
   * park. Pass the scene's `phase`; the default below is only a sensible still.
   */
  phase?: number
  /**
   * The landmark the crowd is arranged around: [x, z] in survey metres.
   * Defaults to the rain tree's surveyed trunk; anything else translates the
   * dance floor, the canopy ring, the lawn, the park's play zones and the
   * park's paths rigidly, together.
   *
   * It does NOT move the Marine Drive promenade. The promenade is not part of
   * the Veli cluster `center` carries: it is published in absolute world metres
   * by `marine/composition` and walked on the corridor `marine/walkway`
   * publishes, and it has to stay on the pavement the walkway actually renders.
   * See ./promenade.ts.
   */
  center?: [number, number]
  /** People simulated. How many are visible is a function of density and phase. */
  count?: number
  /**
   * The DJ's beat clock, so the dance floor bounces on the same kick the lights
   * flash on. Pass the object `VeliDj` was given. Omitted, we run a private
   * clock on the DJ's default seed: plausible, but a few beats off the rig.
   */
  beat?: BeatClock
  /** Swap the placement layer. See `CrowdPlacement` in behaviours.ts. */
  placement?: CrowdPlacement
  /**
   * Where the player is standing, so the crowd can notice them.
   *
   * PASS `localPose` FROM `src/player/localPose` — it is already an object of
   * this shape, already written every frame by the third-person controller, and
   * already read on their own schedules by the room socket, proximity voice and
   * spatial audio:
   *
   *     import { localPose } from '../player/localPose'
   *     <Crowd ... player={localPose} />
   *
   * It must be a STABLE MUTABLE OBJECT, not a fresh `{x, z}` per frame: a new
   * object is a new prop, and a new prop re-renders the entire crowd sixty times
   * a second for a number nothing displays. World survey metres, the same frame
   * as `agent.x` and `camera.position`.
   *
   * Left out, the crowd behaves exactly as it did before anybody could walk
   * into it: no avoidance, no head turns, and not one extra arithmetic
   * operation per agent. `setCrowdPlayer()` is the other way in, for a
   * controller that would rather push than be read, and for the numeric checks.
   */
  player?: PlayerPose | null
}

/**
 * How many people are simulated, which is NOT how many are drawn.
 *
 * The split at this count, as built: 322 on the dance floor, 264 walking the
 * Marine Drive promenade, 86 on the open lawn, 77 spread over the play park's
 * 47 zones, 60 at the promenade railing, 51 under the tree's canopy and 20 on
 * the park's own paths, in 223 groups.
 *
 * The lawn gained and the canopy ring lost because placement now keeps groups
 * clear of each other, of the park's zones, of the park's paving, of the Marine
 * Drive walkway and of the bazaar's 25 pitches: the ring is a 35 m annulus with
 * a market in the middle of it, so the families that no longer fit stand
 * further out. Nobody is standing in anybody, or in a stall, which is the
 * trade, and up close it is not a close call.
 *
 * It went up from 560 because the reference image has people EVERYWHERE and our
 * render had them only round the tree and the decks. BE HONEST ABOUT WHAT THAT
 * COSTS: measured from the framing camera, 858 of the 873 visible agents are
 * drawn at phase 1, which is ~811k triangles in one opaque pass against the
 * ~530k this module used to claim as its ceiling. The 619 m promenade does not
 * pay for itself through the 320 m cull the way you would hope, because the
 * scene's fog starts at 320 m too and the whole composed frame sits inside it.
 * From the ground it is cheaper — 745 drawn at the tree, 710 at the bridge.
 *
 * So this is the knob, in both directions. `count={580}` puts the triangle load
 * back on the old ~530k at the price of a thinner promenade and a thinner lawn;
 * a desktop will take 1400 without noticing. The CPU side is capped separately
 * by MAX_POSE_UPDATES and the articulated figures by ARTICULATED_BUDGET, so
 * raising it buys bodies rather than animation.
 */
// 2026-12-24: cut by 90% (880 -> 88) at the owner's request, to take the lag
// out of the opening and of play on ordinary laptops. Raise it here again
// once the world runs smoothly.
const DEFAULT_COUNT = 88

/**
 * Mid-to-late evening: the floor in front of the decks is busy and the park is
 * thinning but still populated. A default of 0 would be honest about the clock
 * and would also render an almost empty dance floor, which is the one thing
 * this crowd exists to avoid.
 */
const DEFAULT_PHASE = 0.55

/** The DJ setup's own default seed, so a private clock matches its grid. */
const DJ_SEED = 7701

export function Crowd({
  night = 1,
  density = 1,
  phase = DEFAULT_PHASE,
  center = DEFAULT_CENTER as [number, number],
  count = DEFAULT_COUNT,
  beat,
  placement,
  player,
}: CrowdProps = {}): ReactElement {
  const [centerX, centerZ] = center

  const world = useMemo(
    () => createCrowd({ count, centerX, centerZ }),
    [count, centerX, centerZ],
  )

  const fallbackBeat = useMemo(() => createBeatClock(DJ_SEED, { timeline: serverNow }), [])

  return createElement(CrowdInstances, {
    world,
    night,
    density,
    phase,
    beat: beat ?? fallbackBeat,
    placement,
    player,
  })
}

export default Crowd

export {
  DEFAULT_CENTER,
  crowdBounds,
  diagnoseCrowdPlacement,
  simulatedPlacement,
  type Agent,
  type CrowdPlacement,
  type CrowdWorld,
  type Tier,
  type Zone,
} from './behaviours'
export { LOD_CULL } from './CrowdInstances'
export {
  clearCrowdPlayer,
  setCrowdPlayer,
  type PlayerPose,
  type PlayerPresence,
} from './player'
export {
  promenadeBands,
  promenadeFlowWindow,
  promenadePath,
  type PromenadePath,
  type PromenadeWindow,
} from './promenade'
export { closestPairDistance } from './spacing'
export type { Behaviour, Pose } from './gait'
export type { Archetype, Garment, Person, PersonAppearance, PersonBody } from './person'
