/**
 * A people-builder for figures that are seen up close: the band on stage and
 * the vendors behind the stall counters.
 *
 * These are not capsules. Each figure is a jointed skeleton — pelvis, spine,
 * shoulders, neck, head, arms with elbows and wrists, legs with knees and
 * ankles — posed with real two-bone IK so a hand can be told to land on a
 * drum head or a jog wheel and the elbow works out where it has to go.
 *
 * WHY it still costs almost nothing: every figure writes into three shared
 * instanced meshes (cylinders for bone segments, spheres for joints and head,
 * boxes for feet and hair). Twenty-four parts per figure, three draw calls for
 * the whole cast however many figures there are. The CPU work is 24 matrix
 * composes per figure per frame, which is nothing next to one extra draw call
 * on a phone.
 *
 * Shared between `Performers.tsx` and `shops/Stalls.tsx` on purpose: a vendor
 * leaning on a counter and a guitarist are the same problem, and two copies of
 * this would drift apart.
 */

import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three'

/** Parts emitted per figure. Fixed, so instance capacity is predictable. */
export const CYLINDERS_PER_FIGURE = 11
export const SPHERES_PER_FIGURE = 10
export const BOXES_PER_FIGURE = 3

/**
 * Segment lengths for a 1.70 m adult, measured from the floor. Roughly
 * anthropometric: shin 0.42, thigh 0.44, hip height 0.94, shoulder 1.42,
 * upper arm 0.30, forearm 0.27, eye line 1.60.
 */
export const BODY = {
  height: 1.7,
  ankleY: 0.085,
  shin: 0.42,
  thigh: 0.44,
  // A touch under the straight-leg height, so a standing figure always has a
  // little knee bend instead of locking out and stretching the shin.
  hipY: 0.93,
  hipHalfWidth: 0.095,
  abdomen: 0.24,
  chest: 0.22,
  shoulderY: 1.405,
  shoulderHalfWidth: 0.195,
  neck: 0.09,
  headRadius: 0.105,
  upperArm: 0.3,
  forearm: 0.27,
  handRadius: 0.052,
  thighRadius: 0.082,
  shinRadius: 0.058,
  upperArmRadius: 0.05,
  forearmRadius: 0.042,
  neckRadius: 0.048,
  abdomenRadius: 0.135,
  chestRadius: 0.165,
  bodyFlatten: 0.66,
} as const

export type Palette = {
  skin: string
  shirt: string
  trousers: string
  hair: string
  shoe: string
}

/** Skin tones and clothing you would actually see on a Kochi stage. */
export const SKIN_TONES = ['#8d5a3b', '#a9714a', '#6f4529', '#c08a5e', '#7d4e30'] as const
export const SHIRT_COLORS = [
  '#1c2742',
  '#c2342f',
  '#f2f2ef',
  '#1f6b4d',
  '#2b2b33',
  '#e0b23c',
  '#5b3a86',
] as const
export const TROUSER_COLORS = ['#20242e', '#38414f', '#15181f', '#6b5b45'] as const

/**
 * Joint positions in the figure's own frame: origin between the feet on the
 * ground, +Y up, +Z the way the figure faces, +X the figure's left.
 */
export type FigurePose = {
  pelvis: Vector3
  hipLeft: Vector3
  hipRight: Vector3
  kneeLeft: Vector3
  kneeRight: Vector3
  footLeft: Vector3
  footRight: Vector3
  chest: Vector3
  neck: Vector3
  head: Vector3
  shoulderLeft: Vector3
  shoulderRight: Vector3
  elbowLeft: Vector3
  elbowRight: Vector3
  handLeft: Vector3
  handRight: Vector3
  /** Extra lean of the upper body, radians, used for the head tilt. */
  headYaw: number
  headPitch: number
}

export function createPose(): FigurePose {
  return {
    pelvis: new Vector3(),
    hipLeft: new Vector3(),
    hipRight: new Vector3(),
    kneeLeft: new Vector3(),
    kneeRight: new Vector3(),
    footLeft: new Vector3(),
    footRight: new Vector3(),
    chest: new Vector3(),
    neck: new Vector3(),
    head: new Vector3(),
    shoulderLeft: new Vector3(),
    shoulderRight: new Vector3(),
    elbowLeft: new Vector3(),
    elbowRight: new Vector3(),
    handLeft: new Vector3(),
    handRight: new Vector3(),
    headYaw: 0,
    headPitch: 0,
  }
}

const POLE_FORWARD = new Vector3(0, 0, 1)
const ANKLE_LEFT = new Vector3()
const ANKLE_RIGHT = new Vector3()
const ikDelta = new Vector3()
const ikAxis = new Vector3()
const ikBend = new Vector3()

/**
 * Two-bone IK. Places `out` (the elbow or knee) so that a bone of length
 * `lenA` from `root` and a bone of length `lenB` to `target` meet there, with
 * the joint pushed toward `pole`.
 *
 * This is the whole reason the figures read as people: you animate the *hand*
 * — on the snare, on the fader, on the mic — and the arm follows.
 */
export function solveTwoBone(
  root: Vector3,
  target: Vector3,
  lenA: number,
  lenB: number,
  pole: Vector3,
  out: Vector3,
): void {
  ikDelta.subVectors(target, root)
  const reach = lenA + lenB
  let distance = ikDelta.length()
  if (distance < 1e-5) {
    // Degenerate: hand on top of the shoulder. Point the limb at the pole.
    out.copy(root).addScaledVector(pole, lenA)
    return
  }
  // Never fully straighten; a locked-out limb looks broken.
  distance = Math.min(distance, reach * 0.995)
  ikAxis.copy(ikDelta).divideScalar(ikDelta.length())

  const along = (lenA * lenA - lenB * lenB + distance * distance) / (2 * distance)
  const offset = Math.sqrt(Math.max(lenA * lenA - along * along, 0))

  // Project the pole hint perpendicular to the limb axis.
  ikBend.copy(pole).addScaledVector(ikAxis, -pole.dot(ikAxis))
  if (ikBend.lengthSq() < 1e-6) {
    ikBend.set(ikAxis.z, 0, -ikAxis.x)
    if (ikBend.lengthSq() < 1e-6) ikBend.set(1, 0, 0)
  }
  ikBend.normalize()

  out.copy(root).addScaledVector(ikAxis, along).addScaledVector(ikBend, offset)
}

/**
 * Fill the legs and spine of a standing figure from a pelvis position and
 * planted feet. Hands are left for the caller — that is the interesting part.
 */
export function poseStanding(
  pose: FigurePose,
  options: {
    pelvisY: number
    pelvisX?: number
    pelvisZ?: number
    footLeft: Vector3
    footRight: Vector3
    /** Forward lean of the whole torso, radians. */
    lean?: number
    /** Twist of the shoulders relative to the hips, radians. */
    twist?: number
    /** Sideways tilt of the shoulders, radians. */
    sway?: number
    /**
     * Which way the knee is pushed. Standing figures bend forward (the
     * default); a seated figure's knees go forward AND up, so the drummer
     * passes a different hint rather than ending up with the shins folded
     * through the thighs.
     */
    kneePole?: Vector3
  },
): void {
  const lean = options.lean ?? 0
  const twist = options.twist ?? 0
  const sway = options.sway ?? 0

  pose.pelvis.set(options.pelvisX ?? 0, options.pelvisY, options.pelvisZ ?? 0)
  pose.footLeft.copy(options.footLeft)
  pose.footRight.copy(options.footRight)

  pose.hipLeft.set(
    pose.pelvis.x + BODY.hipHalfWidth,
    pose.pelvis.y,
    pose.pelvis.z,
  )
  pose.hipRight.set(
    pose.pelvis.x - BODY.hipHalfWidth,
    pose.pelvis.y,
    pose.pelvis.z,
  )

  // Knees bend forward, so the pole hint is straight ahead of the figure.
  if (options.kneePole) POLE_FORWARD.copy(options.kneePole)
  else POLE_FORWARD.set(0, 0, 1)
  const ankleLeft = ANKLE_LEFT.set(
    pose.footLeft.x,
    pose.footLeft.y + BODY.ankleY,
    pose.footLeft.z,
  )
  solveTwoBone(pose.hipLeft, ankleLeft, BODY.thigh, BODY.shin, POLE_FORWARD, pose.kneeLeft)
  const ankleRight = ANKLE_RIGHT.set(
    pose.footRight.x,
    pose.footRight.y + BODY.ankleY,
    pose.footRight.z,
  )
  solveTwoBone(
    pose.hipRight,
    ankleRight,
    BODY.thigh,
    BODY.shin,
    POLE_FORWARD,
    pose.kneeRight,
  )

  // Spine: abdomen then chest, leaning forward and tilting sideways.
  const spineLength = BODY.abdomen + BODY.chest
  pose.chest.set(
    pose.pelvis.x - Math.sin(sway) * spineLength,
    pose.pelvis.y + Math.cos(lean) * Math.cos(sway) * spineLength,
    pose.pelvis.z + Math.sin(lean) * spineLength,
  )
  pose.neck.set(
    pose.chest.x,
    pose.chest.y + BODY.neck * Math.cos(lean),
    pose.chest.z + BODY.neck * Math.sin(lean) * 0.5,
  )
  pose.head.set(
    pose.neck.x,
    pose.neck.y + BODY.headRadius * 1.05,
    pose.neck.z + Math.sin(lean) * 0.03,
  )

  const cos = Math.cos(twist)
  const sin = Math.sin(twist)
  const half = BODY.shoulderHalfWidth
  // Shoulders sit just under the neck, rotated about the spine by `twist`.
  pose.shoulderLeft.set(
    pose.chest.x + half * cos,
    pose.chest.y + BODY.neck * 0.35,
    pose.chest.z - half * sin,
  )
  pose.shoulderRight.set(
    pose.chest.x - half * cos,
    pose.chest.y + BODY.neck * 0.35,
    pose.chest.z + half * sin,
  )
}

/** Scratch poles for arm IK, so callers do not allocate. */
export const ARM_POLE_LEFT = new Vector3()
export const ARM_POLE_RIGHT = new Vector3()

const ARM_REACH = (BODY.upperArm + BODY.forearm) * 0.985
const reachDelta = new Vector3()

/**
 * Pull a hand target back to within arm's reach of its shoulder. Without this
 * an over-ambitious gesture silently stretches the forearm, because two-bone
 * IK keeps the end effector where it was told and lengthens the last bone.
 * Clamping the target instead keeps every figure's proportions honest.
 */
function clampToReach(shoulder: Vector3, hand: Vector3): void {
  reachDelta.subVectors(hand, shoulder)
  const distance = reachDelta.length()
  if (distance <= ARM_REACH || distance < 1e-5) return
  hand.copy(shoulder).addScaledVector(reachDelta, ARM_REACH / distance)
}

/**
 * Resolve both arms from hand targets. The pole hints point back and out from
 * the body, which is where a human's elbows actually sit.
 */
export function poseArms(pose: FigurePose, elbowOut = 0.75, elbowBack = 0.6): void {
  clampToReach(pose.shoulderLeft, pose.handLeft)
  clampToReach(pose.shoulderRight, pose.handRight)
  ARM_POLE_LEFT.set(elbowOut, -0.35, -elbowBack).normalize()
  ARM_POLE_RIGHT.set(-elbowOut, -0.35, -elbowBack).normalize()
  solveTwoBone(
    pose.shoulderLeft,
    pose.handLeft,
    BODY.upperArm,
    BODY.forearm,
    ARM_POLE_LEFT,
    pose.elbowLeft,
  )
  solveTwoBone(
    pose.shoulderRight,
    pose.handRight,
    BODY.upperArm,
    BODY.forearm,
    ARM_POLE_RIGHT,
    pose.elbowRight,
  )
}

/** Instanced sinks a figure writes its parts into. */
export type FigureSink = {
  /** Bone segment: a cylinder from `from` to `to`. */
  bone: (from: Vector3, to: Vector3, radius: number, color: Color, flatten?: number) => void
  /** Joint or head: a sphere. */
  ball: (at: Vector3, radius: number, color: Color, flattenZ?: number) => void
  /** Foot, hair cap, instrument block: an oriented box. */
  block: (
    at: Vector3,
    yaw: number,
    sizeX: number,
    sizeY: number,
    sizeZ: number,
    color: Color,
  ) => void
  /** Transform applied to every subsequent part: the figure's place in the world. */
  setPlacement: (x: number, y: number, z: number, yaw: number) => void
}

export type FigureParts = {
  group: Group
  sink: FigureSink
  /** Call once at the start of a frame. */
  begin: () => void
  /** Call once at the end of a frame to flush the instance buffers. */
  end: () => void
  dispose: () => void
}

/**
 * Allocate the three instanced meshes for `figures` figures' worth of parts.
 * `extraCylinders` / `extraBoxes` leave room for instruments drawn by the
 * caller through the same sink (a guitar neck, a drum stick, a cash box).
 */
export function createFigureParts(
  figures: number,
  extra: { cylinders?: number; spheres?: number; boxes?: number } = {},
): FigureParts {
  const cylinderCapacity = figures * CYLINDERS_PER_FIGURE + (extra.cylinders ?? 0)
  const sphereCapacity = figures * SPHERES_PER_FIGURE + (extra.spheres ?? 0)
  const boxCapacity = figures * BOXES_PER_FIGURE + (extra.boxes ?? 0)

  const cylinderGeometry = new CylinderGeometry(1, 1, 1, 8, 1)
  const sphereGeometry = new SphereGeometry(1, 10, 7)
  const boxGeometry = new BoxGeometry(1, 1, 1)

  // One material each. Per-instance colour carries skin, cloth and hair, so a
  // whole band is three draw calls and three materials.
  const makeMaterial = () =>
    new MeshStandardMaterial({ roughness: 0.82, metalness: 0.02 })

  const cylinders = new InstancedMesh(cylinderGeometry, makeMaterial(), cylinderCapacity)
  const spheres = new InstancedMesh(sphereGeometry, makeMaterial(), sphereCapacity)
  const boxes = new InstancedMesh(boxGeometry, makeMaterial(), boxCapacity)

  for (const mesh of [cylinders, spheres, boxes]) {
    mesh.instanceColor = new InstancedBufferAttribute(
      new Float32Array(mesh.count * 3).fill(1),
      3,
    )
    // No cast: the shadow map is drawn once for the fixed look and refreshed
    // only every few seconds (grade/StaticShadows.tsx), so a moving performer
    // would leave a shadow standing where they were.
    mesh.castShadow = false
    // The cast is always close to the camera it matters for; culling by the
    // union bounds of a moving instanced mesh is more trouble than it saves.
    mesh.frustumCulled = false
  }

  const group = new Group()
  group.name = 'figures'
  group.add(cylinders, spheres, boxes)

  let cylinderCursor = 0
  let sphereCursor = 0
  let boxCursor = 0

  const placement = new Matrix4()
  const matrix = new Matrix4()
  const quaternion = new Quaternion()
  const scale = new Vector3()
  const from = new Vector3()
  const to = new Vector3()
  const mid = new Vector3()
  const direction = new Vector3()
  const up = new Vector3(0, 1, 0)
  const point = new Vector3()

  // Every part is composed in the figure's OWN frame and then premultiplied by
  // the placement. Doing it the other way round would flatten torsos along
  // world Z, so a figure facing east would be squashed front-to-back the wrong
  // way; this keeps "depth" meaning the figure's depth whatever its heading.
  const sink: FigureSink = {
    setPlacement(x, y, z, yaw) {
      placement.makeRotationY(yaw)
      placement.setPosition(x, y, z)
    },
    bone(a, b, radius, color, flatten = 1) {
      if (cylinderCursor >= cylinderCapacity) return
      from.copy(a)
      to.copy(b)
      direction.subVectors(to, from)
      const length = direction.length()
      if (length < 1e-5) return
      direction.divideScalar(length)
      quaternion.setFromUnitVectors(up, direction)
      mid.addVectors(from, to).multiplyScalar(0.5)
      scale.set(radius, length, radius * flatten)
      matrix.compose(mid, quaternion, scale)
      matrix.premultiply(placement)
      cylinders.setMatrixAt(cylinderCursor, matrix)
      cylinders.setColorAt(cylinderCursor, color)
      cylinderCursor++
    },
    ball(at, radius, color, flattenZ = 1) {
      if (sphereCursor >= sphereCapacity) return
      point.copy(at)
      quaternion.identity()
      scale.set(radius, radius, radius * flattenZ)
      matrix.compose(point, quaternion, scale)
      matrix.premultiply(placement)
      spheres.setMatrixAt(sphereCursor, matrix)
      spheres.setColorAt(sphereCursor, color)
      sphereCursor++
    },
    block(at, yaw, sizeX, sizeY, sizeZ, color) {
      if (boxCursor >= boxCapacity) return
      point.copy(at)
      quaternion.setFromAxisAngle(up, yaw)
      scale.set(sizeX, sizeY, sizeZ)
      matrix.compose(point, quaternion, scale)
      matrix.premultiply(placement)
      boxes.setMatrixAt(boxCursor, matrix)
      boxes.setColorAt(boxCursor, color)
      boxCursor++
    },
  }

  return {
    group,
    sink,
    begin() {
      cylinderCursor = 0
      sphereCursor = 0
      boxCursor = 0
    },
    end() {
      // Hide the unused tail by shrinking the draw count rather than moving
      // instances out of view.
      cylinders.count = cylinderCursor
      spheres.count = sphereCursor
      boxes.count = boxCursor
      cylinders.instanceMatrix.needsUpdate = true
      spheres.instanceMatrix.needsUpdate = true
      boxes.instanceMatrix.needsUpdate = true
      if (cylinders.instanceColor) cylinders.instanceColor.needsUpdate = true
      if (spheres.instanceColor) spheres.instanceColor.needsUpdate = true
      if (boxes.instanceColor) boxes.instanceColor.needsUpdate = true
    },
    dispose() {
      cylinderGeometry.dispose()
      sphereGeometry.dispose()
      boxGeometry.dispose()
      cylinders.material.dispose()
      spheres.material.dispose()
      boxes.material.dispose()
    },
  }
}

/** Reusable scratch so writing a figure allocates nothing. */
const ankle = new Vector3()
const spineMid = new Vector3()
const hairAt = new Vector3()

const skinColor = new Color()
const shirtColor = new Color()
const trouserColor = new Color()
const hairColor = new Color()
const shoeColor = new Color()

/**
 * Emit one posed figure into the sink: 11 bone cylinders, 10 joint spheres,
 * 3 boxes. Call `sink.setPlacement` first.
 */
export function writeFigure(sink: FigureSink, pose: FigurePose, palette: Palette): void {
  skinColor.set(palette.skin)
  shirtColor.set(palette.shirt)
  trouserColor.set(palette.trousers)
  hairColor.set(palette.hair)
  shoeColor.set(palette.shoe)

  // Legs
  sink.bone(pose.hipLeft, pose.kneeLeft, BODY.thighRadius, trouserColor)
  sink.bone(pose.hipRight, pose.kneeRight, BODY.thighRadius, trouserColor)
  ankle.set(pose.footLeft.x, pose.footLeft.y + BODY.ankleY, pose.footLeft.z)
  sink.bone(pose.kneeLeft, ankle, BODY.shinRadius, trouserColor)
  ankle.set(pose.footRight.x, pose.footRight.y + BODY.ankleY, pose.footRight.z)
  sink.bone(pose.kneeRight, ankle, BODY.shinRadius, trouserColor)

  // Torso: an elliptical cross-section reads far more human than a box.
  spineMid.lerpVectors(pose.pelvis, pose.chest, 0.52)
  sink.bone(pose.pelvis, spineMid, BODY.abdomenRadius, shirtColor, BODY.bodyFlatten)
  sink.bone(spineMid, pose.chest, BODY.chestRadius, shirtColor, BODY.bodyFlatten)
  sink.bone(pose.chest, pose.neck, BODY.neckRadius, skinColor)

  // Arms
  sink.bone(pose.shoulderLeft, pose.elbowLeft, BODY.upperArmRadius, shirtColor)
  sink.bone(pose.elbowLeft, pose.handLeft, BODY.forearmRadius, skinColor)
  sink.bone(pose.shoulderRight, pose.elbowRight, BODY.upperArmRadius, shirtColor)
  sink.bone(pose.elbowRight, pose.handRight, BODY.forearmRadius, skinColor)

  // Joints: shoulders and hips in cloth, elbows/knees/hands bare.
  sink.ball(pose.shoulderLeft, BODY.upperArmRadius * 1.45, shirtColor)
  sink.ball(pose.shoulderRight, BODY.upperArmRadius * 1.45, shirtColor)
  sink.ball(pose.elbowLeft, BODY.upperArmRadius * 1.05, skinColor)
  sink.ball(pose.elbowRight, BODY.upperArmRadius * 1.05, skinColor)
  sink.ball(pose.handLeft, BODY.handRadius, skinColor, 0.75)
  sink.ball(pose.handRight, BODY.handRadius, skinColor, 0.75)
  sink.ball(pose.kneeLeft, BODY.shinRadius * 1.15, trouserColor)
  sink.ball(pose.kneeRight, BODY.shinRadius * 1.15, trouserColor)
  sink.ball(pose.pelvis, BODY.abdomenRadius * 0.95, trouserColor, BODY.bodyFlatten)
  sink.ball(pose.head, BODY.headRadius, skinColor, 0.92)

  // Hair cap and shoes. The shoe box is lifted half its own height so it sits
  // on the ground rather than half-buried in it.
  hairAt.set(pose.head.x, pose.head.y + BODY.headRadius * 0.38, pose.head.z - 0.012)
  sink.block(hairAt, pose.headYaw, 0.185, 0.085, 0.19, hairColor)
  hairAt.set(pose.footLeft.x, pose.footLeft.y + 0.0275, pose.footLeft.z + 0.02)
  sink.block(hairAt, pose.headYaw * 0.2, 0.085, 0.055, 0.21, shoeColor)
  hairAt.set(pose.footRight.x, pose.footRight.y + 0.0275, pose.footRight.z + 0.02)
  sink.block(hairAt, pose.headYaw * 0.2, 0.085, 0.055, 0.21, shoeColor)
}

/** Deterministic palette for a figure index. */
export function paletteFor(rng: () => number): Palette {
  return {
    skin: SKIN_TONES[Math.floor(rng() * SKIN_TONES.length)],
    shirt: SHIRT_COLORS[Math.floor(rng() * SHIRT_COLORS.length)],
    trousers: TROUSER_COLORS[Math.floor(rng() * TROUSER_COLORS.length)],
    hair: rng() > 0.88 ? '#3b3b40' : '#17171c',
    shoe: rng() > 0.5 ? '#1a1a1e' : '#43372c',
  }
}
