import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import type { Camera } from 'three'
import {
  AdditiveBlending,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  OctahedronGeometry,
  Vector3,
} from 'three'

import { ROOM_CAPACITY } from '../../net/protocol'
import type { RemotePlayerView } from '../../net/interpolation'
import { localPose } from '../../player/localPose'
import { RAIN_TREE as TREE } from '../marine/composition'
import { displayName } from '../social/nameTags'
import { socialBus } from '../social/bus'
import { emptyPlacement, formatDistance, placeOnEdge } from './edge'
import { MAX_FRIEND_POINTERS, MEET_POINTER_SLOT, hideAllPointers, hidePointer, showPointer } from './pointers'
import { FRIEND_POSITION_STALE_MS, MEET_POINTER_MS, friendStore } from './store'

/**
 * Friends, in the world: a small gold diamond over each friend's name tag, a
 * pointer at the screen edge for each friend you cannot see (or a pin over a
 * friend too far away to pick out), and — while someone has asked to meet — a
 * column of light at the rain tree with its own pointer.
 *
 * Costs nothing until you have a friend: one instanced draw call for every
 * marker, one more for the light column only while a meeting is on. Positions
 * come from the room's interpolated tracks when the friend is within the
 * interest radius, and from the server's 1 Hz friend positions beyond it.
 *
 * Mount OUTSIDE any offset group: like the room, this works in world metres.
 */

/** The same gold as the panel's accents. */
const FRIEND_GOLD = '#fbbf24'
/** Diamond above the name tag: the tag sits at height * 1.06 + 0.3. */
const MARKER_LIFT = 1.0
const MARKER_RADIUS = 0.13
/** Markers past this are too small to see; the pointer pin takes over. */
const MARKER_DISTANCE = 70
/** Inside this an on-screen friend has their own name tag and marker; no pin. */
const PIN_DISTANCE = 38
/** Close enough to the tree to call the meeting reached. */
const MEET_ARRIVED_M = 18
const BEACON_HEIGHT = 60
const EDGE_MARGIN = 64
const POINT_HEIGHT = 1.5

type FriendsLayerProps = {
  /** In the world (not the lobby orbit). */
  active: boolean
  /** The room's interpolated players; see useRoom. */
  sample: (out: RemotePlayerView[]) => number
  /** Ground height under a world position. The festival ground is flat. */
  groundHeight?: (x: number, z: number) => number
}

export default function FriendsLayer({ active, sample, groundHeight }: FriendsLayerProps) {
  const views = useRef<RemotePlayerView[]>([])
  const markers = useRef<InstancedMesh>(null)
  const beacon = useRef<Mesh>(null)

  const markerGeometry = useMemo(() => new OctahedronGeometry(MARKER_RADIUS, 0), [])
  const markerMaterial = useMemo(
    () => new MeshBasicMaterial({ color: FRIEND_GOLD, toneMapped: false }),
    [],
  )
  const beaconGeometry = useMemo(
    () => new CylinderGeometry(0.9, 0.9, BEACON_HEIGHT, 16, 1, true),
    [],
  )
  const beaconMaterial = useMemo(
    () =>
      new MeshBasicMaterial({
        color: FRIEND_GOLD,
        transparent: true,
        opacity: 0.3,
        blending: AdditiveBlending,
        depthWrite: false,
        side: DoubleSide,
        toneMapped: false,
      }),
    [],
  )

  useEffect(
    () => () => {
      markerGeometry.dispose()
      markerMaterial.dispose()
      beaconGeometry.dispose()
      beaconMaterial.dispose()
      hideAllPointers()
    },
    [markerGeometry, markerMaterial, beaconGeometry, beaconMaterial],
  )

  useEffect(() => {
    const mesh = markers.current
    if (mesh !== null) mesh.instanceMatrix.setUsage(DynamicDrawUsage)
  }, [])

  useFrame((state) => {
    const mesh = markers.current
    const column = beacon.current
    const list = friendStore.list
    const meet = friendStore.meet
    const hidden = !active || socialBus.photo.active

    if (hidden || (list.length === 0 && meet === null)) {
      if (mesh !== null && mesh.count !== 0) mesh.count = 0
      if (column !== null) column.visible = false
      hideAllPointers()
      return
    }

    const now = performance.now()
    const { camera, size, clock } = state
    camera.updateMatrixWorld()
    const selfX = localPose.x
    const selfZ = localPose.z
    const ground = groundHeight ?? flatGround

    // 1. Smooth positions for everyone the room is tracking.
    for (let i = 0; i < list.length; i++) list[i].tracked = false
    if (list.length > 0) {
      const count = sample(views.current)
      for (let i = 0; i < count; i++) {
        const view = views.current[i]
        const friend = friendStore.friends.get(view.id)
        if (friend === undefined) continue
        friend.x = view.x
        friend.z = view.z
        friend.seenAt = now
        friend.tracked = true
        friend.height = Math.min(2.1, Math.max(1.2, view.appearance[2] * 0.01))
      }
    }

    // 2. Markers and pointers.
    const time = clock.elapsedTime
    let drawn = 0
    let pointer = 0
    for (let i = 0; i < list.length; i++) {
      const friend = list[i]
      if (!Number.isFinite(friend.x) || !Number.isFinite(friend.z)) continue
      if (!friend.tracked && now - friend.seenAt > FRIEND_POSITION_STALE_MS) continue

      const dx = friend.x - selfX
      const dz = friend.z - selfZ
      const metres = Math.sqrt(dx * dx + dz * dz)
      const base = ground(friend.x, friend.z)

      if (mesh !== null && friend.tracked && metres <= MARKER_DISTANCE && drawn < mesh.instanceMatrix.count) {
        const dummy = scratch.dummy
        dummy.position.set(
          friend.x,
          base + friend.height * 1.06 + MARKER_LIFT + Math.sin(time * 2.4 + i) * 0.06,
          friend.z,
        )
        dummy.rotation.set(0, time * 1.8 + i, 0)
        // A touch bigger with distance, so it still reads at the back of a crowd.
        dummy.scale.setScalar(Math.min(2.4, 1 + metres * 0.03))
        dummy.updateMatrix()
        mesh.setMatrixAt(drawn, dummy.matrix)
        drawn++
      }

      if (pointer >= MAX_FRIEND_POINTERS) continue
      const placement = project(
        camera,
        friend.x,
        base + POINT_HEIGHT,
        friend.z,
        size.width,
        size.height,
        scratch,
      )
      // On screen and close: their own tag and marker say it all.
      if (placement.onScreen && metres <= PIN_DISTANCE && friend.tracked) continue
      const shown = Math.round(metres)
      if (shown !== friend.labelMetres) {
        friend.labelMetres = shown
        const name = displayName(friend.name)
        friend.label = `${name.length > 0 ? name : 'Friend'} · ${formatDistance(metres)}`
      }
      showPointer(pointer, placement, friend.label)
      pointer++
    }
    for (let p = pointer; p < MAX_FRIEND_POINTERS; p++) hidePointer(p)

    if (mesh !== null) {
      mesh.count = drawn
      if (drawn > 0) mesh.instanceMatrix.needsUpdate = true
    }

    // 3. The meeting.
    let meetShown = false
    if (meet !== null) {
      const tx = TREE[0]
      const tz = TREE[1]
      const dx = tx - selfX
      const dz = tz - selfZ
      const metres = Math.sqrt(dx * dx + dz * dz)
      if (now - meet.at > MEET_POINTER_MS || metres <= MEET_ARRIVED_M) {
        // Arrived, or it has been up long enough. A discrete change, so the
        // panel hears about it.
        friendStore.dismissMeet()
      } else {
        meetShown = true
        if (column !== null) {
          column.visible = true
          column.position.set(tx, ground(tx, tz) + BEACON_HEIGHT / 2, tz)
          const glow = column.material
          if (glow instanceof MeshBasicMaterial) glow.opacity = 0.22 + Math.sin(time * 2.2) * 0.08
        }
        const placement = project(camera, tx, ground(tx, tz) + 8, tz, size.width, size.height, scratch)
        const shown = Math.round(metres)
        if (shown !== scratch.treeLabel.metres) {
          scratch.treeLabel.metres = shown
          scratch.treeLabel.text = `Rain tree · ${formatDistance(metres)}`
        }
        showPointer(MEET_POINTER_SLOT, placement, scratch.treeLabel.text)
      }
    }
    if (!meetShown) {
      if (column !== null) column.visible = false
      hidePointer(MEET_POINTER_SLOT)
    }
  })

  return (
    <group>
      <instancedMesh
        ref={markers}
        args={[markerGeometry, markerMaterial, ROOM_CAPACITY]}
        count={0}
        frustumCulled={false}
        renderOrder={11}
      />
      <mesh
        ref={beacon}
        geometry={beaconGeometry}
        material={beaconMaterial}
        visible={false}
        frustumCulled={false}
        renderOrder={9}
      />
    </group>
  )
}

/** Reused every frame. Module scope: there is one friends layer. */
const scratch = {
  dummy: new Object3D(),
  view: new Vector3(),
  placement: emptyPlacement(),
  treeLabel: { text: '', metres: -1 },
}

function flatGround(): number {
  return 0
}

type ProjectScratch = { view: Vector3; placement: ReturnType<typeof emptyPlacement> }

/** World point -> edge placement, through the camera. No allocation. */
function project(
  camera: Camera,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  scratch: ProjectScratch,
) {
  const view = scratch.view
  view.set(x, y, z).applyMatrix4(camera.matrixWorldInverse)
  // The camera looks down -z in its own space: anything at or past the near
  // side of zero is behind it.
  const behind = view.z > -0.05
  view.applyMatrix4(camera.projectionMatrix)
  return placeOnEdge(view.x, view.y, behind, width, height, EDGE_MARGIN, scratch.placement)
}
