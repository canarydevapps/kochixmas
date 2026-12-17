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
import CrowdInstances from './CrowdInstances'
import { DEFAULT_CENTER, createCrowd, type CrowdPlacement } from './behaviours'

export type CrowdProps = {
  /** 0 = daylight, 1 = night. Lights phone screens and sparkler tips. */
  night?: number
  /** 0..1 — how full the ground is. Raise it towards midnight. */
  density?: number
  /**
   * 0..1 through the evening. This is what fills the dance floor (38 people at
   * 0, hundreds by 1, from the DJ module's own `suggestedCrowdCount`) and what
   * empties the children's park. Pass the scene's `phase`; the default below is
   * only a sensible still.
   */
  phase?: number
  /**
   * The landmark the crowd is arranged around: [x, z] in survey metres.
   * Defaults to the rain tree's surveyed trunk; anything else translates the
   * whole arrangement rigidly.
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
}

/**
 * Chosen so the dance floor's 57% share lands on ARTICULATED_BUDGET (320) — the
 * most dancers the DJ module's own contract says can be animated properly —
 * leaving ~100 for the play park and ~140 for the tree and the open ground.
 *
 * At ~945 triangles a person that is ~530k triangles in one opaque pass, which
 * is the binding constraint on a mid-range Android; the CPU side is already
 * capped by MAX_POSE_UPDATES. This is the knob to turn if a device struggles,
 * and the one to raise on a desktop — the floor goes on filling past 320, with
 * everyone past that point dropping to the cheap tier from the BACK.
 */
const DEFAULT_COUNT = 560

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
}: CrowdProps = {}): ReactElement {
  const [centerX, centerZ] = center

  const world = useMemo(
    () => createCrowd({ count, centerX, centerZ }),
    [count, centerX, centerZ],
  )

  const fallbackBeat = useMemo(() => createBeatClock(DJ_SEED), [])

  return createElement(CrowdInstances, {
    world,
    night,
    density,
    phase,
    beat: beat ?? fallbackBeat,
    placement,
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
export type { Behaviour, Pose } from './gait'
export type { Archetype, Garment, Person, PersonAppearance, PersonBody } from './person'
