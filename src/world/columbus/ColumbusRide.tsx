/**
 * The Columbus ride, drawn: the A-frames, the platform and the fence, the
 * pirate ship swinging on its arms, the lap bars, the boarding gates, the
 * festoon bulbs, and the ride's own visitors in the seats.
 *
 * Draw calls: six (`site.COLUMBUS_DRAW_CALLS`), plus the riders through the
 * people crowd (one per figure type in use). Night is colour only; nothing is
 * recompiled when the evening comes or while the boat swings (`materials.ts`).
 *
 * Per frame: the boat's one rotation, ten lap-bar matrices and four gate
 * matrices only when they move, and the chase uniform. The swing is stepped
 * by the player's nav (`nav.ts`) when there is one, so a rider is drawn on
 * their seat in the same frame order as the boat; `frameColumbus` hands the
 * meshes each step through `setColumbusApplier`.
 *
 * World frame: mount at the scene root. Replaces the plot marker
 * (`ColumbusPlot.tsx`), which draws nothing once the plot is 'built'.
 */

import { useFrame } from '@react-three/fiber'
import { memo, useEffect, useMemo, useRef } from 'react'
import { DynamicDrawUsage, Group, InstancedMesh, Object3D } from 'three'

import { serverNow } from '../../net/serverClock'
import { registerInteraction } from '../interact/registry'
import { loadPeople } from '../people/assets'
import { RemotePeople } from '../people/remotePeople'
import { BAR_OPEN, buildColumbusGeometry, gateHinge, lapBarHinge } from './geometry'
import { applyColumbusNight, createColumbusMaterials, disposeColumbusMaterials, stepColumbusChase } from './materials'
import { columbusRemotePose } from './nav'
import { secondsToBoarding } from './motion'
import {
  AXLE_Y,
  BOARD_GATES_U,
  COLUMBUS_RIDE,
  DECK_Y,
  ENTRY_POINT,
  ENTRY_REACH,
  MODEL_YAW,
  ROWS_PER_SIDE,
  SEAT_ANCHORS,
  SEAT_COUNT,
  seatHeading,
} from './site'
import {
  boardColumbus,
  columbusCrew,
  columbusSteppedWithin,
  frameColumbus,
  npcInSeat,
  pickSeat,
  ride,
  setColumbusApplier,
  swing,
} from './store'

const LAP_BARS = 2 * ROWS_PER_SIDE
const GATES = BOARD_GATES_U.length

function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** The entry gate's prompt. */
export function columbusPromptLabel(nowMs: number): string {
  const wait = secondsToBoarding(nowMs)
  if (wait <= 0) return pickSeat() >= 0 ? 'Ride the Columbus' : 'Columbus: queue for the next ride'
  return `Columbus: join the next ride (${clock(wait)})`
}

function ColumbusRide({ night, live = true }: { night: number; live?: boolean }) {
  const geometry = useMemo(() => buildColumbusGeometry(), [])
  const materials = useMemo(() => createColumbusMaterials(), [])

  const boatRef = useRef<Group | null>(null)
  const groupRef = useRef<Group | null>(null)

  // The instanced pieces, built here (not as JSX) so their counts never change.
  const meshes = useMemo(() => {
    const bars = new InstancedMesh(geometry.lapBar, materials.body, LAP_BARS)
    const gates = new InstancedMesh(geometry.gate, materials.body, GATES)
    for (const m of [bars, gates]) {
      m.instanceMatrix.setUsage(DynamicDrawUsage)
      // They move about inside a swinging group: their bounds would be stale.
      m.frustumCulled = false
      m.castShadow = false
    }
    bars.name = 'columbus:lap-bars'
    gates.name = 'columbus:gates'
    return { bars, gates }
  }, [geometry, materials])

  // The ride's own visitors: real figures through the people crowd, sat in their seats.
  const npcRef = useRef<RemotePeople | null>(null)
  useEffect(() => {
    if (!live) return
    let alive = true
    let crowd: RemotePeople | null = null
    loadPeople().then(
      (people) => {
        if (!alive) return
        crowd = new RemotePeople(people, 20)
        const pose = { clip: 'sit', rate: 0.5, pitch: 0, heading: 0, x: 0, y: 0, z: 0 }
        crowd.bodyPose = (x, z, _motion, _heading, _speed, heightM) => (columbusRemotePose(x, z, heightM, pose) ? pose : null)
        npcRef.current = crowd
        groupRef.current?.parent?.add(crowd.group)
      },
      () => {
        // No figures: the seats ride empty. The crowd reports the failure.
      },
    )
    return () => {
      alive = false
      if (crowd !== null) {
        crowd.group.removeFromParent()
        crowd.dispose()
      }
      npcRef.current = null
    }
  }, [live])

  // The entry gate's prompt: a seat now while boarding, the queue while it swings.
  useEffect(() => {
    if (!live) return
    return registerInteraction({
      id: 'columbus-entry',
      x: ENTRY_POINT[0],
      z: ENTRY_POINT[1],
      radius: ENTRY_REACH,
      label: () => columbusPromptLabel(serverNow()),
      enabled: () => ride.seat < 0 && ride.pending === null && !ride.queued,
      priority: 1,
      onUse: () => {
        boardColumbus(serverNow())
      },
    })
  }, [live])

  // Each step onto the meshes.
  useEffect(() => {
    const o = new Object3D()
    let lastBars = -1
    let lastGates = -1
    const apply = (dt: number) => {
      const boat = boatRef.current
      if (boat !== null) boat.rotation.z = swing.angle
      if (swing.bars !== lastBars) {
        lastBars = swing.bars
        const turn = BAR_OPEN * (1 - swing.bars)
        let k = 0
        for (const sign of [1, -1]) {
          for (let row = 0; row < ROWS_PER_SIDE; row += 1) {
            const [hx, hy] = lapBarHinge(sign, row)
            o.position.set(hx, hy, 0)
            // The stern half's bars are the bow half's turned round.
            o.rotation.set(0, sign > 0 ? 0 : Math.PI, turn)
            o.updateMatrix()
            meshes.bars.setMatrixAt(k++, o.matrix)
          }
        }
        meshes.bars.instanceMatrix.needsUpdate = true
      }
      if (swing.gates !== lastGates) {
        lastGates = swing.gates
        for (let g = 0; g < GATES; g += 1) {
          const h = gateHinge(g)
          // Closed along the rail; open, swung 95 degrees out over the deck (-v).
          const closed = h.dir > 0 ? 0 : Math.PI
          const open = h.dir > 0 ? 1.66 : Math.PI - 1.66
          o.position.set(h.u, DECK_Y, h.v)
          o.rotation.set(0, closed + (open - closed) * swing.gates, 0)
          o.updateMatrix()
          meshes.gates.setMatrixAt(g, o.matrix)
        }
        meshes.gates.instanceMatrix.needsUpdate = true
      }
      stepColumbusChase(materials, dt, swing.omega)

      const npc = npcRef.current
      if (npc !== null) {
        const crew = columbusCrew()
        npc.begin()
        for (let i = 0; i < SEAT_COUNT; i += 1) {
          if (!npcInSeat(i)) continue
          const [x, z] = SEAT_ANCHORS[i]
          npc.place(`columbus-npc-${crew.cycle}-${i}`, null, x, 0, z, seatHeading(i), crew.height[i], 'idle', dt, true)
        }
        npc.end(dt)
      }
    }
    // Start from where the boat is now.
    apply(0)
    return setColumbusApplier(apply)
  }, [meshes, materials])

  useEffect(() => {
    applyColumbusNight(materials, night)
  }, [night, materials])

  useFrame(() => {
    // Nobody stepped the swing this frame (no player yet, the map): step it here.
    const perf = performance.now()
    if (!columbusSteppedWithin(perf, 30)) frameColumbus(serverNow(), perf)
  })

  useEffect(
    () => () => {
      for (const g of Object.values(geometry)) g.dispose()
      disposeColumbusMaterials(materials)
      meshes.bars.dispose()
      meshes.gates.dispose()
    },
    [geometry, materials, meshes],
  )

  return (
    <group ref={groupRef} name="columbus" position={[COLUMBUS_RIDE.x, 0, COLUMBUS_RIDE.z]} rotation={[0, MODEL_YAW, 0]}>
      <mesh geometry={geometry.frame} material={materials.body} castShadow receiveShadow />
      <mesh geometry={geometry.frameBulbs} material={materials.bulbs} />
      <primitive object={meshes.gates} />
      <group ref={boatRef} name="columbus:boat" position={[0, AXLE_Y, 0]}>
        <mesh geometry={geometry.boat} material={materials.body} castShadow receiveShadow />
        <mesh geometry={geometry.boatBulbs} material={materials.bulbs} />
        <primitive object={meshes.bars} />
      </group>
    </group>
  )
}

export default memo(ColumbusRide)
