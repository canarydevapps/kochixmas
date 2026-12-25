/**
 * The Water Metro ferry, moored or under way, as instances (one boat today;
 * the timetable's FERRY_COUNT decides).
 *
 * Where each boat is comes from `ferryTimetable.ts`, a pure function of the shared
 * room clock (`serverNow()`), so every player sees the same boat leave at the
 * same moment. This file only turns those poses into instance matrices and
 * lays the swell on top.
 *
 * DRAW CALLS: one per entry in `parts` (the ferry's own meshes: hull and
 * cabin, glass and lights, whatever the ferry model provides), for ALL the
 * boats together. The terminal hands in the geometries and its own materials,
 * so the livery and the night lighting are exactly the terminal's.
 *
 * Per frame: one pose and one swell sample per boat, `parts.length` matrix
 * writes per boat.
 * Nothing allocates, nothing recompiles, no lights.
 *
 * INTERIOR DETAIL ONLY WHERE IT CAN BE SEEN. A part may declare `detailFrom`:
 * the vertex where its near-only detail starts (the cabin's benches, rails and
 * fittings, `ferryDetailStart`). While no camera is within `DETAIL_NEAR` of any
 * boat it is drawn with a draw range that stops there: the same draw call, the
 * same program, a fifth fewer triangles. Riding puts the camera well inside it.
 *
 * The trim each boat was drawn with (heave, pitch, roll) is published to
 * `ferryLive.ts`, so a player riding the deck stands on the deck as drawn.
 */

import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import {
  DynamicDrawUsage,
  Euler,
  InstancedMesh,
  Matrix4,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three'
import { serverNow } from '../../../net/serverClock'
import { surfaceHeightAt, waterDatum } from '../water/datum'
import { FERRY_COUNT, ferryFleetAt, makeFerryStates, type FerryState } from './ferryTimetable'
import { WM_WATER_Y } from './waterMetroSite'
import { FERRY_TRIM } from './ferryLive'

/** Metres from the camera to a ferry inside which its cabin furniture is drawn (and out past which it is dropped). */
export const DETAIL_NEAR = 45
const DETAIL_FAR = 52

export type FerryFleetPart = {
  /** In the boat's own frame: origin on the waterline at midships, +z the bow. */
  geometry: BufferGeometry
  material: Material
  receiveShadow?: boolean
  /** Vertex where this part's near-only detail starts; drawn only near a boat. */
  detailFrom?: number
}

export type FerryFleetProps = {
  parts: readonly FerryFleetPart[]
  /** The lagoon swell, metres from still water (as the terminal receives it). */
  waterHeightAt?: (x: number, z: number, timeSeconds: number) => number
}

const position = new Vector3()
const scale = new Vector3(1, 1, 1)
const quaternion = new Quaternion()
const euler = new Euler(0, 0, 0, 'YXZ')
const matrix = new Matrix4()

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

/** Timetable clock: the room server's, in seconds. */
const timetableNow = () => serverNow() / 1000

function pose(
  states: FerryState[],
  meshes: InstancedMesh[],
  swellTime: number,
  waterHeightAt: FerryFleetProps['waterHeightAt'],
) {
  ferryFleetAt(timetableNow(), states)
  for (let i = 0; i < FERRY_COUNT; i += 1) {
    const f = states[i]
    const phase = i * 1.73
    // She floats on the water AS IT IS DRAWN: `surfaceHeightAt` is the
    // swell with the shader's own shore damping and calm zones (the bare
    // `waterHeightAt` model is undamped, and at the canal landing, 4 m off
    // the bank where the drawn water is all but still, it lifted her twin
    // hulls clean out of it). Moored she rides it damped, clamped so she
    // can never climb the pontoon; under way she takes it whole.
    let heave = 0.05 * Math.sin(swellTime * 0.9 + phase)
    if (waterHeightAt) {
      const d = waterDatum()
      // Relative to still water, so an unpublished datum (level 0) cannot lift her.
      const h = d.level === 0 ? 0 : surfaceHeightAt(f.x, f.z, swellTime) - d.level
      heave = f.moored ? clamp(h * 0.7, -0.25, 0.25) : clamp(h, -0.6, 0.6)
    }
    // A slight heel out of each turn and a bow-up trim with speed.
    const roll = 0.012 * Math.sin(swellTime * 0.7 + 1.3 + phase) + clamp(-0.02 * f.lateral, -0.05, 0.05)
    const pitch = 0.006 * Math.sin(swellTime * 0.55 + phase) - 0.004 * f.speed
    const trim = FERRY_TRIM[i]
    if (trim) {
      trim.heave = heave
      trim.pitch = pitch
      trim.roll = roll
    }
    position.set(f.x, WM_WATER_Y + heave, f.z)
    euler.set(pitch, f.yaw, roll, 'YXZ')
    quaternion.setFromEuler(euler)
    matrix.compose(position, quaternion, scale)
    for (const mesh of meshes) mesh.setMatrixAt(i, matrix)
  }
  for (const mesh of meshes) mesh.instanceMatrix.needsUpdate = true
}

export default function FerryFleet({ parts, waterHeightAt }: FerryFleetProps) {
  const states = useMemo(() => makeFerryStates(), [])

  const meshes = useMemo(
    () =>
      parts.map((part) => {
        const mesh = new InstancedMesh(part.geometry, part.material, FERRY_COUNT)
        mesh.instanceMatrix.setUsage(DynamicDrawUsage)
        // The boat crosses to the far side of the channel; one instance is
        // cheaper to draw than a bounding sphere is to keep honest.
        mesh.frustumCulled = false
        mesh.receiveShadow = part.receiveShadow ?? false
        mesh.name = 'water-metro-fleet'
        return mesh
      }),
    [parts],
  )

  // Placed before the first paint, so a static render (the aerial map) is right too.
  useLayoutEffect(() => {
    pose(states, meshes, 0, waterHeightAt)
  }, [states, meshes, waterHeightAt])

  useEffect(() => () => meshes.forEach((m) => m.dispose()), [meshes])

  // Near-only detail: a draw range on the parts that declare one, flipped with
  // a little hysteresis so a camera on the boundary does not flicker it.
  const detailed = useRef(true)
  const setDetail = (on: boolean) => {
    detailed.current = on
    parts.forEach((part, i) => {
      if (part.detailFrom === undefined) return
      meshes[i].geometry.setDrawRange(0, on ? Infinity : part.detailFrom)
    })
  }
  useEffect(() => () => setDetail(true), [parts, meshes]) // eslint-disable-line react-hooks/exhaustive-deps

  useFrame((state) => {
    pose(states, meshes, state.clock.elapsedTime, waterHeightAt)
    const cam = state.camera.position
    let nearest = Infinity
    for (let i = 0; i < FERRY_COUNT; i += 1) {
      const d = Math.hypot(states[i].x - cam.x, states[i].z - cam.z)
      if (d < nearest) nearest = d
    }
    if (detailed.current && nearest > DETAIL_FAR) setDetail(false)
    else if (!detailed.current && nearest < DETAIL_NEAR) setDetail(true)
  })

  return (
    <group name="water-metro-fleet">
      {meshes.map((mesh, i) => (
        <primitive key={i} object={mesh} />
      ))}
    </group>
  )
}
