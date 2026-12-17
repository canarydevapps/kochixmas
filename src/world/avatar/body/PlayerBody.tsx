import { useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import type { ReactNode, Ref } from 'react'
import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Matrix4,
  MeshStandardMaterial,
  SphereGeometry,
} from 'three'
import type { BufferGeometry, Material, Object3D } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import {
  ANKLE_HEIGHT,
  BALL_FORWARD,
  BASE_HEIGHT,
  FOREARM,
  JOINT_CHILDREN,
  JOINT_OFFSET,
  SHIN_LENGTH,
  THIGH_LENGTH,
  TOE_LENGTH,
  UPPER_ARM,
  applyPoseToJoints,
  createJointMap,
} from './skeleton'
import type { JointMap, JointName } from './skeleton'
import { BUILD_WIDTH, DEFAULT_OUTFIT, SLEEVE_LENGTH } from './wardrobe'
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
 * COST: parts are merged per joint per material, so the draw call count is the
 * number of (joint, material) pairs that have geometry — 27 for the man, 31 for
 * the woman, about 1.3k triangles. That is a lot for a crowd member and
 * nothing at all for the one body the camera is pointed at. Geometries and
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

/* ------------------------------------------------------------------ *
 * Geometry helpers.
 *
 * Each returns a geometry already placed in its JOINT's local frame, ready to
 * be merged with its siblings. Building them pre-transformed, rather than
 * positioning meshes in JSX, is what makes the merge possible.
 * ------------------------------------------------------------------ */

const placeMatrix = new Matrix4()
const rotMatrix = new Matrix4()

type Placement = {
  x?: number
  y?: number
  z?: number
  rx?: number
  ry?: number
  rz?: number
}

function place(geometry: BufferGeometry, at: Placement): BufferGeometry {
  placeMatrix.identity()
  if (at.rz) placeMatrix.multiply(rotMatrix.makeRotationZ(at.rz))
  if (at.ry) placeMatrix.multiply(rotMatrix.makeRotationY(at.ry))
  if (at.rx) placeMatrix.multiply(rotMatrix.makeRotationX(at.rx))
  placeMatrix.setPosition(at.x ?? 0, at.y ?? 0, at.z ?? 0)
  geometry.applyMatrix4(placeMatrix)
  return geometry
}

function box(w: number, h: number, d: number, at: Placement): BufferGeometry {
  return place(new BoxGeometry(w, h, d), at)
}

/** A tapered limb segment. 8 sides is plenty: at third-person distance the
 *  silhouette is what reads, not the shading. */
function limb(top: number, bottom: number, length: number, at: Placement, sides = 8) {
  return place(new CylinderGeometry(top, bottom, length, sides, 1), at)
}

/** An open tube — hems, collars, bangles. Half the triangles of a closed one. */
function tube(top: number, bottom: number, length: number, at: Placement, sides = 10) {
  return place(new CylinderGeometry(top, bottom, length, sides, 1, true), at)
}

function blob(
  rx: number,
  ry: number,
  rz: number,
  at: Placement,
  widthSeg = 10,
  heightSeg = 7,
): BufferGeometry {
  const sphere = new SphereGeometry(1, widthSeg, heightSeg)
  sphere.scale(rx, ry, rz)
  return place(sphere, at)
}

/** Merge a joint's parts into one geometry, disposing the pieces. Returns null
 *  for an empty list so the caller can skip the mesh entirely. */
function weld(parts: BufferGeometry[]): BufferGeometry | null {
  if (parts.length === 0) return null
  if (parts.length === 1) return parts[0] as BufferGeometry
  const merged = mergeGeometries(parts, false)
  for (const part of parts) part.dispose()
  return merged
}

function triangleCountOf(geometry: BufferGeometry): number {
  const index = geometry.getIndex()
  if (index) return index.count / 3
  const position = geometry.getAttribute('position')
  return position ? position.count / 3 : 0
}

/* ------------------------------------------------------------------ *
 * The body
 * ------------------------------------------------------------------ */

type MaterialName = 'skin' | 'hair' | 'shirt' | 'accent' | 'lower' | 'shoes' | 'eye' | 'metal'

type BodyKit = {
  materials: Record<MaterialName, MeshStandardMaterial>
  /** One entry per (joint, material) pair that has geometry. */
  pieces: { joint: JointName; material: MaterialName; geometry: BufferGeometry }[]
  meshCount: number
  triangleCount: number
}

function buildBody(outfit: Outfit): BodyKit {
  const w = BUILD_WIDTH[outfit.build]
  const sleeve = SLEEVE_LENGTH[outfit.sleeve]
  const parts: Partial<Record<JointName, Partial<Record<MaterialName, BufferGeometry[]>>>> = {}

  const add = (joint: JointName, material: MaterialName, geometry: BufferGeometry): void => {
    const byJoint = (parts[joint] ??= {})
    const list = (byJoint[material] ??= [])
    list.push(geometry)
  }

  /* ---- pelvis and lower torso ---- */

  add('hips', 'lower', box(0.3 * w, 0.19, 0.21 * w, { y: 0.02 }))
  add('hips', 'lower', box(0.26 * w, 0.1, 0.225 * w, { y: -0.055, z: 0.012 }))

  // Hem. A shirt tail or a kurta skirt hangs from its own joint so it can swing
  // against the legs instead of being welded to the pelvis.
  if (outfit.hem === 'untucked') {
    add('hem', 'shirt', tube(0.175 * w, 0.205 * w, 0.2, { y: -0.1 }))
  } else if (outfit.hem === 'kurta') {
    add('hem', 'shirt', tube(0.185 * w, 0.255 * w, 0.42, { y: -0.21 }, 12))
    add('hem', 'accent', tube(0.256 * w, 0.258 * w, 0.03, { y: -0.405 }, 12))
  }

  add('spine', 'shirt', box(0.31 * w, 0.18, 0.2 * w, { y: 0.08 }))

  /* ---- chest, collar, drape ---- */

  add('chest', 'shirt', box(0.35 * w, 0.2, 0.22 * w, { y: 0.09 }))
  add('chest', 'shirt', box(0.33 * w, 0.075, 0.2 * w, { y: 0.2 }))
  add('chest', 'shirt', tube(0.072, 0.082, 0.055, { y: 0.215 }))
  if (outfit.drape === 'stole') {
    // A dupatta over the left shoulder, falling across the back to the right
    // hip. One flat strip, tilted — it only has to read as cloth in motion.
    add('chest', 'accent', box(0.1, 0.5, 0.03, { x: -0.095, y: 0.0, z: 0.06, rz: 0.26, rx: -0.1 }))
    add('chest', 'accent', box(0.13, 0.16, 0.035, { x: -0.11, y: 0.2, z: 0.0, rz: 0.5 }))
  }

  add('neck', 'skin', limb(0.052, 0.062, 0.1, { y: 0.035 }))

  /* ---- head ---- */

  add('head', 'skin', blob(0.078, 0.105, 0.092, { y: 0.095 }, 12, 9))
  // Jaw and chin, so the profile is not a perfect egg.
  add('head', 'skin', box(0.098, 0.07, 0.095, { y: 0.032, z: -0.01 }))
  add('head', 'skin', box(0.022, 0.032, 0.028, { y: 0.082, z: -0.092 }))
  add('head', 'skin', box(0.012, 0.045, 0.03, { x: 0.079, y: 0.088, z: 0.004 }))
  add('head', 'skin', box(0.012, 0.045, 0.03, { x: -0.079, y: 0.088, z: 0.004 }))
  // Lips: one flat sliver, a shade darker than skin would be nice but not worth
  // a ninth material, so it rides the hair material instead.
  add('head', 'hair', box(0.034, 0.008, 0.012, { y: 0.049, z: -0.088 }))
  add('head', 'hair', box(0.03, 0.009, 0.014, { x: 0.033, y: 0.117, z: -0.082 }))
  add('head', 'hair', box(0.03, 0.009, 0.014, { x: -0.033, y: 0.117, z: -0.082 }))
  add('head', 'eye', blob(0.014, 0.012, 0.01, { x: 0.033, y: 0.104, z: -0.08 }, 6, 5))
  add('head', 'eye', blob(0.014, 0.012, 0.01, { x: -0.033, y: 0.104, z: -0.08 }, 6, 5))

  // Hair cap, sitting just proud of the skull and pushed back off the brow.
  add('head', 'hair', blob(0.085, 0.092, 0.098, { y: 0.112, z: 0.008 }, 12, 8))
  if (outfit.hairStyle !== 'crop') {
    // Longer styles close in at the sides and cover the nape.
    add('head', 'hair', box(0.175, 0.13, 0.11, { y: 0.095, z: 0.048 }))
  }

  if (outfit.hairStyle === 'ponytail') {
    add('hair', 'hair', limb(0.036, 0.018, 0.28, { y: -0.14, z: 0.015 }))
    add('hair', 'accent', tube(0.033, 0.033, 0.016, { y: -0.012 }))
  } else if (outfit.hairStyle === 'bun') {
    add('hair', 'hair', blob(0.055, 0.05, 0.05, { y: -0.015, z: 0.015 }, 8, 6))
  }

  /* ---- arms ---- */

  for (const side of [1, -1] as const) {
    const clavicle: JointName = side === 1 ? 'rightClavicle' : 'leftClavicle'
    const upper: JointName = side === 1 ? 'rightUpperArm' : 'leftUpperArm'
    const fore: JointName = side === 1 ? 'rightForearm' : 'leftForearm'
    const hand: JointName = side === 1 ? 'rightHand' : 'leftHand'
    const armX = JOINT_OFFSET[upper][0]

    // Deltoid. On the clavicle, so a shrug moves it.
    add(clavicle, 'shirt', blob(0.068, 0.07, 0.075, { x: armX, y: -0.01 }, 8, 6))

    if (sleeve > 0.01) {
      add(upper, 'shirt', limb(0.054 * w, 0.049 * w, sleeve + 0.01, { y: -sleeve / 2 }))
    }
    const bare = UPPER_ARM - sleeve
    if (bare > 0.01) {
      add(upper, 'skin', limb(0.044, 0.039, bare + 0.01, { y: -(sleeve + bare / 2) }))
    }

    add(fore, 'skin', limb(0.041, 0.031, FOREARM, { y: -FOREARM / 2 }))
    if (outfit.wrist === 'watch' && side === -1) {
      add(fore, 'metal', box(0.046, 0.024, 0.03, { y: -0.225 }))
    } else if (outfit.wrist === 'bangles') {
      for (let i = 0; i < 3; i++) {
        add(fore, 'accent', tube(0.037, 0.037, 0.007, { y: -0.2 - i * 0.014 }))
      }
    }

    // Hand: palm, four fingers curled together, thumb across.
    add(hand, 'skin', box(0.046, 0.082, 0.028, { y: -0.041 }))
    for (let i = 0; i < 4; i++) {
      add(
        hand,
        'skin',
        box(0.0105, 0.058, 0.022, {
          x: (i - 1.5) * 0.0115,
          y: -0.108,
          z: -0.008,
          rx: 0.38,
        }),
      )
    }
    add(
      hand,
      'skin',
      box(0.017, 0.046, 0.021, { x: side * -0.027, y: -0.052, z: -0.008, rz: side * 0.42 }),
    )
  }

  /* ---- legs ---- */

  for (const side of [1, -1] as const) {
    const thigh: JointName = side === 1 ? 'rightThigh' : 'leftThigh'
    const shin: JointName = side === 1 ? 'rightShin' : 'leftShin'
    const foot: JointName = side === 1 ? 'rightFoot' : 'leftFoot'
    const toe: JointName = side === 1 ? 'rightToe' : 'leftToe'

    add(thigh, 'lower', limb(0.076 * w, 0.058 * w, THIGH_LENGTH + 0.01, { y: -THIGH_LENGTH / 2 }))
    add(shin, 'lower', limb(0.055 * w, 0.038 * w, SHIN_LENGTH, { y: -SHIN_LENGTH / 2 }))

    if (outfit.footwear === 'sandals') {
      // Sole, heel wedge, and two straps over the bridge of the foot.
      add(foot, 'shoes', box(0.082, 0.02, 0.165, { y: -ANKLE_HEIGHT + 0.01, z: -0.035 }))
      add(foot, 'shoes', box(0.072, 0.03, 0.062, { y: -ANKLE_HEIGHT + 0.035, z: 0.046 }))
      add(foot, 'shoes', box(0.078, 0.014, 0.022, { y: -0.03, z: -0.055, rx: -0.22 }))
      add(foot, 'shoes', box(0.07, 0.012, 0.02, { y: -0.014, z: 0.01 }))
      add(foot, 'skin', box(0.07, 0.036, 0.13, { y: -0.042, z: -0.03 }))
      add(toe, 'skin', box(0.072, 0.026, TOE_LENGTH, { z: -TOE_LENGTH / 2 + 0.006 }))
      add(toe, 'shoes', box(0.08, 0.016, TOE_LENGTH, { y: -0.012, z: -TOE_LENGTH / 2 + 0.006 }))
    } else {
      add(foot, 'shoes', box(0.086, 0.056, 0.17, { y: -ANKLE_HEIGHT + 0.028, z: -0.035 }))
      add(foot, 'shoes', box(0.076, 0.03, 0.064, { y: -ANKLE_HEIGHT + 0.04, z: 0.048 }))
      add(toe, 'shoes', box(0.082, 0.03, TOE_LENGTH + 0.01, { z: -TOE_LENGTH / 2 }))
    }
  }

  /* ---- fold it all down ---- */

  const pieces: BodyKit['pieces'] = []
  let triangleCount = 0
  for (const joint of Object.keys(parts) as JointName[]) {
    const byMaterial = parts[joint]
    if (!byMaterial) continue
    for (const material of Object.keys(byMaterial) as MaterialName[]) {
      const geometry = weld(byMaterial[material] ?? [])
      if (!geometry) continue
      triangleCount += triangleCountOf(geometry)
      pieces.push({ joint, material, geometry })
    }
  }

  const materials: Record<MaterialName, MeshStandardMaterial> = {
    skin: new MeshStandardMaterial({ color: outfit.skin, roughness: 0.78 }),
    hair: new MeshStandardMaterial({ color: outfit.hair, roughness: 0.92 }),
    // Cotton and linen: rough, with just enough sheen to catch a rim light.
    shirt: new MeshStandardMaterial({ color: outfit.shirt, roughness: 0.82 }),
    accent: new MeshStandardMaterial({ color: outfit.accent, roughness: 0.6 }),
    lower: new MeshStandardMaterial({ color: outfit.lower, roughness: 0.88 }),
    shoes: new MeshStandardMaterial({ color: outfit.shoes, roughness: 0.65 }),
    eye: new MeshStandardMaterial({ color: '#17120f', roughness: 0.25 }),
    metal: new MeshStandardMaterial({ color: '#9aa0a6', roughness: 0.32, metalness: 0.7 }),
  }

  return { materials, pieces, meshCount: pieces.length, triangleCount }
}

/* ------------------------------------------------------------------ *
 * The component
 * ------------------------------------------------------------------ */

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

  // three.js does not free GPU buffers for us, and a rebuild happens every time
  // the visitor flips between avatars in the picker.
  useEffect(() => {
    return () => {
      for (const piece of kit.pieces) piece.geometry.dispose()
      for (const material of Object.values(kit.materials) as Material[]) material.dispose()
    }
  }, [kit])

  const joints = useMemo(createJointMap, [])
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
    }),
    [applyPose, scale, kit],
  )

  return (
    <group ref={root} scale={scale}>
      <Joint name="hips" joints={joints} content={content} />
      {children}
    </group>
  )
}

/** The exact cost of an outfit, without mounting it. Used by the harness and
 *  worth having in a performance overlay. */
export function measureBody(outfit: Partial<Outfit>): { meshes: number; triangles: number } {
  const kit = buildBody({ ...DEFAULT_OUTFIT, ...outfit })
  const result = { meshes: kit.meshCount, triangles: kit.triangleCount }
  for (const piece of kit.pieces) piece.geometry.dispose()
  for (const material of Object.values(kit.materials) as Material[]) material.dispose()
  return result
}

/** Re-exported so callers do not have to reach into the skeleton for it. */
export { BASE_HEIGHT, BALL_FORWARD }
