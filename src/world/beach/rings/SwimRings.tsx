/**
 * THE SWIM RINGS, in the scene: every ring in one instanced draw call, the
 * "Get in the swim ring [E]" / "Lie on the sun lounger [E]" / "Get out"
 * prompts, and clicking a ring to get in.
 *
 * What a body does once in a ring or on a lounger is `../swim.ts`; this only
 * draws the rings where they are and offers them. Per frame: one matrix per
 * ring (about twenty), each riding the sea's swell. No lights, no shadows.
 */

import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { memo, useEffect, useMemo, useRef } from 'react'
import { Color, Euler, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three'

import { registerInteraction, type Interaction } from '../../interact/registry'
import { localPose } from '../../../player/localPose'
import { BEACH_WATER_Y, loungerLie } from '../plan'
import {
  LOUNGER_REACH,
  RING_REACH,
  beachPlan,
  beachRide,
  freeRingAt,
  remoteRiders,
  requestLeave,
  requestLounger,
  requestRing,
  rideFree,
  ringFloatLift,
  swellAt,
  swimRings,
} from '../swim'
import { REMOTE_RING_SLOTS, RING_INSTANCES, buildRingGeometry, createRingMaterial } from './geometry'

export type SwimRingsProps = {
  /** Animate the rings and offer them to the player. Off for a still map. */
  interactive?: boolean
}

const FAR_Y = -1000

function SwimRings({ interactive = true }: SwimRingsProps) {
  const mesh = useRef<InstancedMesh>(null)
  /**
   * The prompts whose place moves: one per ring, and the way out (at the
   * player). Moved EVERY FRAME, here. They used to be moved inside their own
   * `enabled()`, but the registry only asks `enabled()` of a spot already
   * within its radius -- so the way out, registered at (0, 0), never came
   * within 4 m of a player on the beach and "Get out" / "Get up" [E] never
   * showed; and a ring paddled away left its prompt behind where it had been.
   */
  const moving = useRef<{ rings: Interaction[]; exit: Interaction | null }>({ rings: [], exit: null })
  const built = useMemo(() => ({ geometry: buildRingGeometry(), material: createRingMaterial() }), [])
  useEffect(() => () => {
    built.geometry.dispose()
    built.material.dispose()
  }, [built])

  const scratch = useMemo(
    () => ({
      m: new Matrix4(),
      q: new Quaternion(),
      e: new Euler(0, 0, 0, 'YXZ'),
      p: new Vector3(),
      s: new Vector3(1, 1, 1),
      free: { x: 0, z: 0, yaw: 0 },
    }),
    [],
  )

  // Colours and the pile on the sand, once.
  useEffect(() => {
    const m = mesh.current
    if (m === null) return
    const plan = beachPlan()
    const c = new Color()
    const { q, e, p, s } = scratch
    let i = 0
    for (const r of plan.rings) m.setColorAt(i++, c.set(r.colour))
    for (const r of plan.ringStack.rings) {
      m.setColorAt(i, c.set(r.colour))
      e.set(r.tilt, r.yaw, r.tilt * 0.7)
      q.setFromEuler(e)
      p.set(r.x, r.y, r.z)
      scratch.m.compose(p, q, s)
      m.setMatrixAt(i++, scratch.m)
    }
    for (let k = 0; k < REMOTE_RING_SLOTS; k += 1) m.setColorAt(i + k, c.set(plan.rings[k % plan.rings.length].colour))
    if (m.instanceColor) m.instanceColor.needsUpdate = true
    m.instanceMatrix.needsUpdate = true
  }, [scratch])

  useFrame(({ clock }) => {
    const m = mesh.current
    if (m === null) return
    const time = interactive ? clock.elapsedTime : 0
    const rings = swimRings()
    const { q, e, p, s, free } = scratch
    const place = (index: number, x: number, z: number, yaw: number, tiltScale: number) => {
      const swell = interactive ? swellAt(x, z, time) : 0
      p.set(x, BEACH_WATER_Y + swell + ringFloatLift(), z)
      // A gentle rock on the swell; a rider's ring leans with them.
      e.set(Math.sin(time * 1.3 + x) * 0.06 * tiltScale, yaw, Math.cos(time * 1.1 + z) * 0.06 * tiltScale)
      q.setFromEuler(e)
      scratch.m.compose(p, q, s)
      m.setMatrixAt(index, scratch.m)
    }
    for (let i = 0; i < rings.length; i += 1) {
      const r = rings[i]
      if (r.rider === 0) {
        // The local player's: wherever the ride put it, tipped back a little under them.
        place(i, r.x, r.z, r.yaw, 1)
        continue
      }
      freeRingAt(r, time, free)
      r.x = free.x
      r.z = free.z
      place(i, free.x, free.z, free.yaw, 1)
    }
    const remote = remoteRiders()
    const base = rings.length + beachPlan().ringStack.rings.length
    for (let k = 0; k < REMOTE_RING_SLOTS; k += 1) {
      if (k < remote.count) {
        const rider = remote.list[k]
        place(base + k, rider.x, rider.z, rider.yaw, 1)
      } else {
        scratch.m.makeTranslation(0, FAR_Y, 0)
        m.setMatrixAt(base + k, scratch.m)
      }
    }
    m.instanceMatrix.needsUpdate = true

    // The prompts follow what they belong to.
    const spots = moving.current
    for (let i = 0; i < spots.rings.length && i < rings.length; i += 1) {
      spots.rings[i].x = rings[i].x
      spots.rings[i].z = rings[i].z
    }
    if (spots.exit !== null) {
      spots.exit.x = localPose.x
      spots.exit.z = localPose.z
    }
  })

  // The prompts: one per ring, one per lounger, and one to get out again.
  useEffect(() => {
    if (!interactive) return
    const rings = swimRings()
    const plan = beachPlan()
    const offs: (() => void)[] = []
    const ringSpots: Interaction[] = []
    for (let i = 0; i < rings.length; i += 1) {
      const r = rings[i]
      const spot: Interaction = {
        id: `beach-ring-${i}`,
        x: r.x,
        z: r.z,
        radius: RING_REACH,
        label: 'Get in the swim ring',
        // Moved with the ring every frame (`moving`, above).
        enabled: () => rideFree() && r.rider < 0,
        onUse: () => requestRing(i),
      }
      ringSpots.push(spot)
      offs.push(registerInteraction(spot))
    }
    for (let i = 0; i < plan.loungers.length; i += 1) {
      const lie = loungerLie(plan.loungers[i])
      offs.push(
        registerInteraction({
          id: `beach-lounger-${i}`,
          x: lie.x,
          z: lie.z,
          radius: LOUNGER_REACH,
          label: 'Lie on the sun lounger',
          enabled: () => rideFree(),
          onUse: () => requestLounger(i),
        }),
      )
    }
    const exit: Interaction = {
      id: 'beach-ride-exit',
      // At the player, moved every frame (`moving`, above).
      x: localPose.x,
      z: localPose.z,
      radius: 4,
      priority: 10,
      label: () => (beachRide.mode === 'ring' ? 'Get out of the swim ring' : 'Get up'),
      enabled: () => beachRide.mode !== 'none' && beachRide.request === null,
      onUse: () => requestLeave(),
    }
    offs.push(registerInteraction(exit))
    moving.current = { rings: ringSpots, exit }
    return () => {
      moving.current = { rings: [], exit: null }
      for (const off of offs) off()
    }
  }, [interactive])

  const onClick = (event: ThreeEvent<MouseEvent>) => {
    if (!interactive || event.delta > 6) return
    const i = event.instanceId
    const rings = swimRings()
    if (i === undefined || i >= rings.length) return
    event.stopPropagation()
    const r = rings[i]
    if (r.rider === 0) {
      requestLeave()
      return
    }
    if (rideFree() && r.rider < 0 && Math.hypot(r.x - localPose.x, r.z - localPose.z) <= RING_REACH + 1) requestRing(i)
  }

  return (
    <instancedMesh
      ref={mesh}
      args={[built.geometry, built.material, RING_INSTANCES]}
      frustumCulled={false}
      name="beach-swim-rings"
      onClick={onClick}
    />
  )
}

export default memo(SwimRings)
