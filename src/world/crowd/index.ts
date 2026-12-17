/**
 * Public entry point for the crowd.
 *
 * This file is deliberately JSX-free (it is a `.ts`, not a `.tsx`) — it only
 * owns the crowd's lifetime: it builds the simulation once with `createCrowd`
 * and hands it to the instanced renderer. Rebuilding is expensive and would
 * teleport everybody, so the world is memoised on the things that genuinely
 * change its shape (`count` and `center`) and NOT on `night` or `density`,
 * which are read live inside the frame loop.
 */

import { createElement, useMemo, type ReactElement } from 'react'
import CrowdInstances from './CrowdInstances'
import { createCrowd } from './behaviours'

export type CrowdProps = {
  /** 0 = daylight, 1 = night. Lights the phone screens and sparkler tips. */
  night?: number
  /** 0..1 — how full the waterfront is. Raise it towards midnight. */
  density?: number
  /** The landmark the crowd gathers round: [x, z]. Defaults to the rain tree. */
  center?: [number, number]
  /** People simulated. Visible people are `count` scaled by `density`. */
  count?: number
}

/**
 * 200 people is roughly 190k triangles and 14 draw calls — see the budget note
 * in CrowdInstances. This is the knob to turn if a device struggles.
 */
const DEFAULT_COUNT = 200

/** The rain tree at Veli Ground, which Scene.tsx places at z = 52. */
const DEFAULT_CENTER: [number, number] = [0, 52]

export function Crowd({
  night = 1,
  density = 1,
  center = DEFAULT_CENTER,
  count = DEFAULT_COUNT,
}: CrowdProps = {}): ReactElement {
  const [centerX, centerZ] = center

  const world = useMemo(
    () => createCrowd({ count, centerX, centerZ }),
    [count, centerX, centerZ],
  )

  return createElement(CrowdInstances, { world, night, density })
}

export default Crowd

export type { Agent, CrowdWorld, Zone } from './behaviours'
export type { Behaviour, Pose } from './gait'
export type { Archetype, Garment, Person, PersonAppearance, PersonBody } from './person'
