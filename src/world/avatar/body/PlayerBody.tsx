import { useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import type { ReactNode, Ref } from 'react'
import type { Group, Object3D } from 'three'
import {
  BASE_HEIGHT,
  JOINT_CHILDREN,
  JOINT_OFFSET,
  applyPoseToJoints,
  createJointMap,
} from './skeleton'
import type { JointMap, JointName } from './skeleton'
import { buildBody, disposeBody } from './parts'
import { DEFAULT_OUTFIT } from './wardrobe'
import type { Outfit } from './wardrobe'
import type { AvatarPose } from './pose'

/**
 * The player's body: one articulated figure built from primitives, no GLTF, no
 * Mixamo, nothing to download and nothing to licence.
 *
 * WHY the hierarchy is generated from `JOINT_CHILDREN` rather than written out
 * as nested JSX: the numeric harness builds the same tree from the same table,
 * so a foot-slide measurement taken off the harness is a measurement of what
 * actually renders. Hand-written JSX would be a second, hopefully-identical
 * copy of the skeleton, and the first time the two drifted the measurements
 * would quietly stop meaning anything.
 *
 * COST: parts are merged per joint per material (see parts.ts), so the draw
 * call count is the number of (joint, material) pairs that have geometry.
 * `measureBody` reports it exactly. That is far too much for a crowd member and
 * nothing at all for the one body the camera is pointed at; geometries and
 * materials are built once per outfit and shared between left and right.
 *
 * LAYOUT: the root group's origin is BETWEEN THE FEET at ground level, so it
 * can be dropped straight onto a terrain height. The body faces -Z, the
 * three.js convention, so `group.rotation.y = heading` behaves like a camera
 * yaw. Authored at 1.70 m; `outfit.height` applies a uniform scale.
 */

export type PlayerBodyHandle = {
  /** Root group. Its position is the avatar's feet. Do not reparent. */
  group: Group | null
  /** Push a pose. Call it at the end of the frame that moved the body, so the
   *  pose and the position are from the same instant. */
  applyPose: (pose: AvatarPose) => void
  /** Uniform scale in force, from `outfit.height`. */
  scale: number
  /** Draw calls this body costs. */
  meshCount: number
  /** Triangles this body costs. */
  triangleCount: number
  /**
   * The live joint groups, for anything that needs to ride the body: a first
   * person camera on `head`, a held prop on `rightHand`, a name tag above
   * `neck`. Read their world matrices AFTER the pose has been applied for the
   * frame. Do not reparent them — the solver owns this hierarchy.
   */
  joints: JointMap
}

export type PlayerBodyProps = {
  outfit?: Partial<Outfit>
  castShadow?: boolean
  /** Rendered at the avatar's feet, inside the root group — name tags, props. */
  children?: ReactNode
  ref?: Ref<PlayerBodyHandle>
}

/** Uniform scale a given height is drawn at. The controller needs this too:
 *  stride lengths are rig-local metres, so world speed must be divided by it. */
export function bodyScaleFor(height: number): number {
  return Math.max(0.5, height) / BASE_HEIGHT
}

/**
 * One joint and everything below it. Recursive, driven by the skeleton table,
 * so the render hierarchy cannot disagree with the one the solver assumes.
 */
function Joint({
  name,
  joints,
  content,
}: {
  name: JointName
  joints: JointMap
  content: Partial<Record<JointName, ReactNode>>
}) {
  const [x, y, z] = JOINT_OFFSET[name]
  return (
    <group
      position={[x, y, z]}
      ref={(group: Object3D | null) => {
        joints[name] = group
      }}
    >
      {content[name]}
      {JOINT_CHILDREN[name].map((child) => (
        <Joint key={child} name={child} joints={joints} content={content} />
      ))}
    </group>
  )
}

export default function PlayerBody({ outfit, castShadow = true, children, ref }: PlayerBodyProps) {
  const look = useMemo<Outfit>(() => ({ ...DEFAULT_OUTFIT, ...outfit }), [outfit])
  const scale = bodyScaleFor(look.height)

  const kit = useMemo(() => buildBody(look), [look])

  // A rebuild happens every time the visitor flips between avatars in the
  // picker, so the old one has to go back. three.js does not free GPU buffers.
  useEffect(() => () => disposeBody(kit), [kit])

  const joints = useMemo(() => createJointMap(), [])
  const root = useRef<Group>(null)

  const content = useMemo(() => {
    const byJoint: Partial<Record<JointName, ReactNode[]>> = {}
    for (const piece of kit.pieces) {
      const list = (byJoint[piece.joint] ??= [])
      list.push(
        <mesh
          key={`${piece.joint}-${piece.material}`}
          geometry={piece.geometry}
          material={kit.materials[piece.material]}
          castShadow={castShadow}
        />,
      )
    }
    const nodes: Partial<Record<JointName, ReactNode>> = {}
    for (const joint of Object.keys(byJoint) as JointName[]) nodes[joint] = byJoint[joint]
    return nodes
  }, [kit, castShadow])

  const applyPose = useMemo(
    () => (pose: AvatarPose) => {
      applyPoseToJoints(joints, pose)
    },
    [joints],
  )

  useImperativeHandle(
    ref,
    () => ({
      group: root.current,
      applyPose,
      scale,
      meshCount: kit.meshCount,
      triangleCount: kit.triangleCount,
      joints,
    }),
    [applyPose, scale, kit, joints],
  )

  return (
    <group ref={root} scale={scale}>
      <Joint name="hips" joints={joints} content={content} />
      {children}
    </group>
  )
}

export { measureBody } from './parts'
export { BASE_HEIGHT }
