/**
 * The instanced crowd renderer.
 *
 * ONE InstancedMesh PER BODY PART, not per person. Every head in the crowd is
 * one instance of one head mesh, every thigh one instance of one thigh mesh,
 * and a per-instance matrix is written each frame. That is what buys fully
 * articulated limbs at a fixed ~14 draw calls no matter how many people are
 * out — a mesh per person would be hundreds of draw calls and would not run on
 * a phone at any crowd size.
 *
 * ---------------------------------------------------------------------------
 * PERFORMANCE BUDGET (the hard constraint: mid-range Android, 30 fps)
 *
 * Draw calls: 14, constant. 8 body-part meshes (torso, hips, head, hair,
 *   upper arm, forearm, thigh, shin), 5 accessory meshes (skirt, cap, glasses,
 *   prop, spark) and 1 contact-shadow disc.
 *
 * Triangles: ~945 per person — about 200 for the torso group, 180 for the
 *   head and hair, and roughly 60-70 for each of the eight limb segments. The
 *   figure that matters is not the crowd size but how many are DRAWN: everyone
 *   past LOD_CULL is parked at zero scale and costs no fill at all. MEASURED,
 *   at the default 880-strong crowd: from the framing camera 763 of 774 visible
 *   at phase 0.55 (~721k triangles) and 858 of 873 at phase 1 (~811k), in a
 *   single opaque pass. From the ground at the tree it is 745 drawn and at the
 *   bridge end 710, because the far half of the promenade is past the cull.
 *   That is ~1.6x what this crowd drew before the promenade was filled, and
 *   `count` is the knob: 580 puts it back on the old ~530k.
 *   Real shadow casting is deliberately off: the scene's shadow map covers
 *   260 m at 2048 px, so a 1.7 m person would get about eight pixels of
 *   mush, and the extra 14 passes cost far more than a cheap dark disc under
 *   each pair of feet, which is what actually grounds them.
 *
 * Matrix work: 13 instance matrices per person (torso, hips, head, hair,
 *   2 upper arms, 2 forearms, 2 thighs, 2 shins, disc) plus up to 5
 *   accessories, on top of 13 skeleton nodes. Call it ~40 matrix operations
 *   per fully posed person, around 8 microseconds. MAX_POSE_UPDATES caps that
 *   at 150 people per frame — about 1.2 ms — and a rotating cursor guarantees
 *   that nobody is starved when the cap bites.
 *
 * LOD: three bands by distance to the camera. Near (<28 m) poses every frame;
 *   mid (<65 m) every third frame; far every ninth. Past 190 m people are
 *   parked as zero-scale instances. A far person is about eight pixels tall,
 *   so a pose that is up to 0.3 s stale is invisible, while the cost of the
 *   crowd behind you falls by 9x.
 *
 * Buffer uploads: the whole instanceMatrix of each mesh is re-uploaded on any
 *   frame it changed — 200 people x 16 floats x 14 meshes is about 180 KB a
 *   frame, which is nothing next to the matrix maths itself.
 * ---------------------------------------------------------------------------
 */

import { useFrame } from '@react-three/fiber'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import {
  BoxGeometry,
  BufferAttribute,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DynamicDrawUsage,
  IcosahedronGeometry,
  Matrix4,
  Object3D,
  SphereGeometry,
  type BufferGeometry,
  type InstancedMesh,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { BeatClock } from '../veli/dj/beat'
import {
  diagnoseCrowdPlacement,
  effectiveBehaviour,
  simulatedPlacement,
  type CrowdPlacement,
  type CrowdWorld,
} from './behaviours'
import { createPose, poseBody, type PoseInput } from './gait'
import {
  REF,
  forearmColor,
  hipColor,
  shinColor,
  thighColor,
  upperArmColor,
  type PersonAppearance,
  type PersonBody,
} from './person'
import { updatePlayerPresence, type PlayerPose } from './player'

/* -------------------------------------------------------------------------- */
/* Geometry                                                                    */
/* -------------------------------------------------------------------------- */

/** Flat vertex colour on a geometry, so one mesh can be two-tone. */
function paint(geometry: BufferGeometry, hex: string): BufferGeometry {
  const color = new Color(hex)
  const count = geometry.attributes.position.count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    colors[i * 3] = color.r
    colors[i * 3 + 1] = color.g
    colors[i * 3 + 2] = color.b
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
  return geometry
}

/**
 * The chest, built in a normalised box: y runs 0 (waist) to 1 (shoulder line)
 * and the cross-section is a unit circle, so the per-person scale
 * (shoulderWidth, chestLength, chestDepth) turns it into a torso that is WIDE
 * AND SHALLOW — 0.40 m across by 0.21 m deep for an adult male. That flattened
 * cross-section, plus the taper to a 75% waist, is the first reason the figure
 * stops reading as a cylinder.
 *
 * The deltoid caps and the trapezius bridge are baked in with pre-corrected
 * radii, so that after the anisotropic body scale they come out round rather
 * than as flat discs. They matter: a horizontal shoulder line terminated by
 * two round bulges is the most recognisable thing about a human outline.
 */
/**
 * The ribcage is baked NARROWER than the shoulder line — 0.37 m across against
 * a 0.49 m shoulder span — precisely so the deltoid caps stand proud of it.
 * If the chest fills the full shoulder width the caps are swallowed and the
 * outline goes back to being a tube with a bump on top.
 */
const TORSO_CHEST_RATIO = 0.95
const TORSO_DEPTH_RATIO = 0.84

function makeTorsoGeometry(): BufferGeometry {
  // The per-person scale this geometry is written for, at the reference adult.
  // Baked spheres are pre-divided by it so they come out round rather than as
  // flat discs once the anisotropic body scale is applied.
  const SX = 0.4 / TORSO_CHEST_RATIO
  const SY = 0.337
  const SZ = 0.211 / TORSO_DEPTH_RATIO

  // Tapers from the shoulder line to a waist 75% as wide.
  const chest = new CylinderGeometry(0.42, 0.315, 1, 10)
  chest.translate(0, 0.5, 0)

  const parts: BufferGeometry[] = [chest]

  const deltoid = 0.055
  for (const side of [-1, 1]) {
    const cap = new SphereGeometry(1, 6, 4)
    cap.scale(deltoid / SX, deltoid / SY, deltoid / SZ)
    cap.translate(side * 0.45, 0.93, 0)
    parts.push(cap)
  }

  // Trapezius: a flattened lens bridging the two caps, which turns a flat
  // shoulder "table" into the sloped line real shoulders have.
  const traps = new SphereGeometry(1, 8, 3)
  traps.scale(0.18 / SX, 0.035 / SY, 0.075 / SZ)
  traps.translate(0, 0.9, 0)
  parts.push(traps)

  const neckRadius = 0.056
  const neck = new CylinderGeometry(1, 1, 1, 8, 1, true)
  neck.scale(neckRadius / SX, 0.33, neckRadius / SZ)
  neck.translate(0, 1.09, 0)
  parts.push(neck)

  return mergeGeometries(parts)
}

/**
 * The pelvis block: widest at the trochanters, narrowing up to the waist. Set
 * below the chest it puts a visible notch in the middle of the silhouette,
 * which is the second reason the figure stops reading as a single tube.
 */
function makeHipsGeometry(): BufferGeometry {
  const block = new CylinderGeometry(0.44, 0.5, 1, 10)
  block.translate(0, 0.5, 0)
  const seat = new SphereGeometry(0.5, 8, 2, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2)
  return mergeGeometries([block, seat])
}

/**
 * One limb segment, hanging from its joint at y = 0 down to y = -length. The
 * taper (thigh 0.095 -> 0.068 m) and the joint bulge at the top are what make
 * a leg read as a leg; a uniform capsule reads as a pipe.
 */
function makeLimbGeometry(
  rTop: number,
  rBottom: number,
  length: number,
  end: BufferGeometry | null,
): BufferGeometry {
  const shaft = new CylinderGeometry(rTop, rBottom, length, 6, 1, true)
  shaft.translate(0, -length / 2, 0)
  const joint = new SphereGeometry(rTop, 6, 3)
  const parts: BufferGeometry[] = [shaft, joint]
  if (end) {
    parts.push(end)
  } else {
    const tip = new SphereGeometry(rBottom, 6, 2)
    tip.translate(0, -length, 0)
    parts.push(tip)
  }
  return mergeGeometries(parts)
}

function makeForearmGeometry(): BufferGeometry {
  // The hand: a flattened ellipsoid, longer than it is thick, hanging off the
  // wrist. Hands are small but they close the end of the arm; without them the
  // forearm looks amputated at anything closer than twenty metres.
  const hand = new SphereGeometry(REF.handRadius, 6, 3)
  hand.scale(1, 1.45, 0.6)
  hand.translate(0, -(REF.forearmLength + REF.handRadius * 0.9), 0)
  return makeLimbGeometry(REF.forearmTop, REF.forearmBottom, REF.forearmLength, hand)
}

function makeShinGeometry(): BufferGeometry {
  // The foot is baked into the shin rather than given its own instance: it
  // saves two matrices per person, and because the shin is near vertical at
  // footfall the foot lands flat anyway, while during swing it points — which
  // is what a real foot does.
  const foot = new BoxGeometry(REF.footWidth, REF.footHeight, REF.footLength)
  foot.translate(
    0,
    -(REF.shinLength + REF.footHeight * 0.45),
    REF.footLength * 0.5 - REF.shinBottom * 1.3,
  )
  return makeLimbGeometry(REF.shinTop, REF.shinBottom, REF.shinLength, foot)
}

/** Mundu, saree or kameez: an open cone hanging from the waist. */
function makeSkirtGeometry(): BufferGeometry {
  const skirt = new CylinderGeometry(0.5, 0.78, 1, 14, 1, true)
  skirt.translate(0, -0.5, 0)
  return skirt
}

/** Santa cap — red cone, white brim and bobble, baked as vertex colours. */
function makeCapGeometry(): BufferGeometry {
  const cone = new ConeGeometry(1, 1.55, 10)
  cone.translate(0, 0.775, 0)
  const brim = new CylinderGeometry(1.1, 1.1, 0.26, 12)
  brim.translate(0, 0.07, 0)
  const bobble = new SphereGeometry(0.26, 6, 4)
  bobble.translate(0, 1.56, 0)
  return mergeGeometries([paint(cone, '#c42a32'), paint(brim, '#f3f1ec'), paint(bobble, '#f3f1ec')])
}

/** A phone, a paper cone of snacks or a sparkler stick — dark body, lit face. */
function makePropGeometry(): BufferGeometry {
  const body = new BoxGeometry(1, 1, 0.8)
  const face = new BoxGeometry(0.84, 0.86, 0.3)
  face.translate(0, 0, 0.3)
  return mergeGeometries([paint(body, '#17191d'), paint(face, '#cfe4ff')])
}

/** Flat disc under the feet. Cheaper and more legible than a real shadow map. */
function makeShadowGeometry(): BufferGeometry {
  const disc = new CircleGeometry(1, 12)
  // Baked flat so the per-person offset needs no rotation.
  disc.rotateX(-Math.PI / 2)
  return disc
}

/* -------------------------------------------------------------------------- */
/* Skeleton                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * One reusable skeleton, posed and read for every person in turn. Using real
 * Object3D nodes rather than hand-rolled matrix chains costs nothing (three's
 * compose/multiply is the same code either way) and removes a whole class of
 * forward-kinematics bugs.
 *
 * The person faces +z in their own frame, so with y up their LEFT side is +x.
 * Index 0 is always the left side.
 */
const SIDE_SIGN = [1, -1] as const

function makeSkeleton() {
  const root = new Object3D()
  const pelvis = new Object3D()
  const torso = new Object3D()
  const head = new Object3D()
  const hip = [new Object3D(), new Object3D()]
  const knee = [new Object3D(), new Object3D()]
  const shoulder = [new Object3D(), new Object3D()]
  const elbow = [new Object3D(), new Object3D()]

  root.add(pelvis)
  pelvis.add(torso)
  torso.add(head)
  for (let s = 0; s < 2; s++) {
    pelvis.add(hip[s])
    hip[s].add(knee[s])
    torso.add(shoulder[s])
    shoulder[s].add(elbow[s])
  }

  // Yaw-first for the spine so turning the head does not roll it; roll-first
  // for the arms so abduction happens in the body's frame and the swing then
  // rides on top of it.
  root.rotation.order = 'YXZ'
  pelvis.rotation.order = 'YXZ'
  torso.rotation.order = 'YXZ'
  head.rotation.order = 'YXZ'
  for (let s = 0; s < 2; s++) shoulder[s].rotation.order = 'ZXY'

  return { root, pelvis, torso, head, hip, knee, shoulder, elbow }
}

/* -------------------------------------------------------------------------- */
/* Per-person part offsets                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Where each part sits relative to its skeleton joint, and how big it is.
 * Baked once per person: the whole per-frame cost of a part is then one
 * matrix multiply against its joint's world matrix.
 */
type Offsets = {
  torso: Matrix4
  hips: Matrix4
  head: Matrix4
  hair: Matrix4
  upperArm: Matrix4
  forearm: Matrix4
  thigh: Matrix4
  shin: Matrix4
  shadow: Matrix4
  skirt: Matrix4 | null
  cap: Matrix4 | null
  glasses: Matrix4 | null
  prop: Matrix4 | null
  spark: Matrix4 | null
}

function scaled(sx: number, sy: number, sz: number, ty = 0, tz = 0): Matrix4 {
  const m = new Matrix4().makeScale(sx, sy, sz)
  m.setPosition(0, ty, tz)
  return m
}

function buildOffsets(body: PersonBody, look: PersonAppearance): Offsets {
  const hh = body.headHeight
  const g = body.girth
  // The head node sits 3 cm below the chin, so the skull is offset up from it.
  const headRise = 0.03 + hh * 0.5

  // Hair: one ellipsoidal cap, varied by style. A bun pushes back, long hair
  // drops down the back — enough to tell two women apart in a silhouette.
  let hairSX = 0.37
  let hairSY = 0.52
  let hairSZ = 0.45
  let hairZ = -0.01
  let hairY = headRise + hh * 0.03
  if (look.hairStyle === 'bun') {
    hairSZ = 0.58
    hairZ = -0.1
  } else if (look.hairStyle === 'long') {
    hairSY = 0.78
    hairSZ = 0.5
    hairZ = -0.07
    hairY = headRise - hh * 0.14
  }

  const offsets: Offsets = {
    // Divided by the bake ratios so that `shoulderWidth` and `chestDepth` stay
    // the true body breadths once the narrower ribcage is scaled up to them.
    torso: scaled(
      body.shoulderWidth / TORSO_CHEST_RATIO,
      body.chestLength,
      body.chestDepth / TORSO_DEPTH_RATIO,
    ),
    // 5.5 cm of overlap below the hip joint, so pelvis and thighs meet.
    hips: scaled(body.hipWidth, body.pelvisLength, body.hipDepth, -0.055),
    head: scaled(hh * 0.34, hh * 0.5, hh * 0.42, headRise, hh * 0.015),
    hair:
      look.hairStyle === 'bald'
        ? scaled(0, 0, 0)
        : scaled(hh * hairSX, hh * hairSY, hh * hairSZ, hairY, hh * hairZ),
    upperArm: scaled(g, body.upperArmScale, g),
    forearm: scaled(g, body.forearmScale, g),
    thigh: scaled(g, body.thighScale, g),
    shin: scaled(g, body.shinScale, g),
    shadow: scaled(0.3 * g, 1, 0.26 * g, 0.014),
    skirt: null,
    cap: null,
    glasses: null,
    prop: null,
    spark: null,
  }

  if (look.skirt) {
    offsets.skirt = scaled(
      look.skirt.width,
      look.skirt.length,
      look.skirt.depth,
      look.skirt.top,
    )
  }

  if (look.hasCap) {
    const cap = new Matrix4().makeScale(hh * 0.38, hh * 0.33, hh * 0.45)
    // Worn tipped back, as caps actually are.
    cap.premultiply(new Matrix4().makeRotationX(-0.2))
    cap.setPosition(0, 0.03 + hh * 0.78, -hh * 0.05)
    offsets.cap = cap
  }

  if (look.hasGlasses) {
    offsets.glasses = scaled(hh * 0.78, hh * 0.17, 0.02, 0.03 + hh * 0.55, hh * 0.4)
  }

  // Props hang off the elbow node, a forearm's length down at the hand.
  const hand = body.forearmLength + REF.handRadius * body.girth
  if (look.prop === 'phone') {
    const phone = new Matrix4().makeScale(0.07, 0.142, 0.012)
    phone.premultiply(new Matrix4().makeRotationX(-0.45))
    phone.setPosition(0, -(hand + 0.03), 0.035)
    offsets.prop = phone
    // The screen glow, which at night is often the only thing you can see of
    // a person at the back of the crowd.
    offsets.spark = scaled(0.03, 0.055, 0.004, -(hand + 0.035), 0.05)
  } else if (look.prop === 'snack') {
    offsets.prop = scaled(0.08, 0.1, 0.08, -(hand + 0.04), 0.02)
  } else if (look.prop === 'sparkler') {
    offsets.prop = scaled(0.01, 0.3, 0.01, -(hand + 0.17))
    offsets.spark = scaled(0.05, 0.05, 0.05, -(hand + 0.33))
  }

  return offsets
}

/* -------------------------------------------------------------------------- */
/* LOD                                                                         */
/* -------------------------------------------------------------------------- */

/**
 * LOD band edges, in metres from the camera. Four bands, because the world is
 * now 250 m of surveyed ground rather than a 20 m promenade: the orbit camera
 * sits ~148 m back from the tree and the far end of the play park is 225 m from
 * it, so a 190 m cull used to erase a third of the crowd.
 */
const LOD_BANDS = [28, 65, 150] as const
/** Frames between pose refreshes, per band. */
const LOD_STRIDE = [1, 3, 9, 20] as const
/**
 * Past this, people are parked as zero-scale instances. Matched to
 * OrbitControls' own `maxDistance` of 320 so the crowd never pops while
 * someone is pulling the camera back.
 */
export const LOD_CULL = 320
/**
 * Hard cap on fully posed people per frame. See the budget note at the top; a
 * rotating cursor means exceeding it costs staleness, never starvation.
 */
const MAX_POSE_UPDATES = 170
/**
 * The cheapest band a `cheap`-tier agent may use. The dance-floor contract is
 * explicit: keep the density, cheapen the BACK. These are the people past
 * ARTICULATED_BUDGET, who are by construction the furthest from the barricade.
 */
const CHEAP_TIER_BAND = 2

/**
 * Past this there is nothing left to cheapen: an agent beyond the second LOD
 * band is already on the cheap stride, so the reserve controller's radius never
 * needs to grow further than this.
 */
const RESERVE_RADIUS_MAX: number = LOD_BANDS[CHEAP_TIER_BAND - 1]
/**
 * The reserve radius never shrinks below this. Whoever is within ten metres of
 * the camera is articulated whatever the budget says — they are the people
 * filling a quarter of the screen, and cheapening them to save a figure three
 * hundred metres away would be exactly backwards.
 */
const RESERVE_RADIUS_MIN = 10
/**
 * How close to the PLAYER a cheap-tier dancer has to be before it is promoted
 * back to full articulation, in metres.
 *
 * The dance floor ranks its people by depth from the barricade and cheapens
 * everything past FLOOR_ARTICULATED_CAP, which at the default phase is the back
 * third of the floor. That is exactly right for a camera at the front of the
 * crush and exactly wrong for a PLAYER standing in the back rows, who is
 * surrounded by the people the floor decided nobody could see — re-posed every
 * ninth frame, two metres from their face.
 *
 * Seven metres is about as far as a figure still reads as a person rather than
 * a shape, and the promotions are charged to `articulatedReserve` like any
 * other, so this cannot overspend the device budget: it only changes who gets
 * it, which is the whole job of the reserve.
 */
const PLAYER_ARTICULATE = 7
/** How fast the reserve radius chases its target. One frame's correction. */
const RESERVE_TRACK = 0.08

const ZERO = new Matrix4().makeScale(0, 0, 0)

type PartKey =
  | 'torso'
  | 'hips'
  | 'head'
  | 'hair'
  | 'upperArm'
  | 'forearm'
  | 'thigh'
  | 'shin'
  | 'skirt'
  | 'cap'
  | 'glasses'
  | 'prop'
  | 'spark'
  | 'shadow'

type CrowdInstancesProps = {
  world: CrowdWorld
  /** 0 = daylight, 1 = night. Only used to light props, never to drive time. */
  night: number
  density: number
  /** 0..1 through the evening. Fills the dance floor and empties the park. */
  phase: number
  /**
   * The DJ's beat clock. Pass the very same object `VeliDj` was given and the
   * floor bounces on exactly the kick the lights flash on — which is the whole
   * point of that module having one clock. Without it we run a private clock on
   * the same seed, which is plausible but will sit a few beats off the rig.
   */
  beat: BeatClock
  /**
   * Who decides where people stand. Defaults to the built-in simulation; pass a
   * navigation-backed source to drive these same bodies from the street
   * network. See the seam contract in behaviours.ts.
   */
  placement?: CrowdPlacement
  /**
   * Where the player is standing, if they are in the world. A STABLE MUTABLE
   * OBJECT read every frame — `src/player/localPose` is exactly one — never a
   * fresh `{x, z}`, which would re-render the whole crowd sixty times a second.
   * See ./player.ts for the seam.
   */
  player?: PlayerPose | null
}

export default function CrowdInstances({
  world,
  night,
  density,
  phase,
  beat,
  placement = simulatedPlacement,
  player = null,
}: CrowdInstancesProps) {
  const meshes = useRef<Partial<Record<PartKey, InstancedMesh>>>({})

  const geometry = useMemo(
    () => ({
      torso: makeTorsoGeometry(),
      hips: makeHipsGeometry(),
      head: new SphereGeometry(1, 9, 6),
      hair: new SphereGeometry(1, 9, 4, 0, Math.PI * 2, 0, Math.PI * 0.62),
      upperArm: makeLimbGeometry(REF.upperArmTop, REF.upperArmBottom, REF.upperArmLength, null),
      forearm: makeForearmGeometry(),
      thigh: makeLimbGeometry(REF.thighTop, REF.thighBottom, REF.thighLength, null),
      shin: makeShinGeometry(),
      skirt: makeSkirtGeometry(),
      cap: makeCapGeometry(),
      glasses: new BoxGeometry(1, 1, 1),
      prop: makePropGeometry(),
      spark: new IcosahedronGeometry(1, 0),
      shadow: makeShadowGeometry(),
    }),
    [],
  )

  /**
   * Instance slots. Body parts use a FIXED slot per person (index i, or 2i+side
   * for the paired limbs), which means per-instance colours are written exactly
   * once at mount instead of being churned as people cross LOD bands.
   * Accessories are compacted, because only a fraction of the crowd wears one.
   */
  const layout = useMemo(() => {
    const n = world.agents.length
    const skirt = new Int32Array(n).fill(-1)
    const cap = new Int32Array(n).fill(-1)
    const glasses = new Int32Array(n).fill(-1)
    const prop = new Int32Array(n).fill(-1)
    const spark = new Int32Array(n).fill(-1)
    const offsets: Offsets[] = []
    let skirtCount = 0
    let capCount = 0
    let glassesCount = 0
    let propCount = 0
    let sparkCount = 0

    for (let i = 0; i < n; i++) {
      const { body, look } = world.agents[i].person
      const off = buildOffsets(body, look)
      offsets.push(off)
      if (off.skirt) skirt[i] = skirtCount++
      if (off.cap) cap[i] = capCount++
      if (off.glasses) glasses[i] = glassesCount++
      if (off.prop) prop[i] = propCount++
      if (off.spark) spark[i] = sparkCount++
    }

    return {
      n,
      offsets,
      slot: { skirt, cap, glasses, prop, spark },
      counts: {
        skirt: Math.max(1, skirtCount),
        cap: Math.max(1, capCount),
        glasses: Math.max(1, glassesCount),
        prop: Math.max(1, propCount),
        spark: Math.max(1, sparkCount),
      },
    }
  }, [world])

  // Scratch state, allocated once. Nothing in the frame loop allocates.
  const scratch = useMemo(() => {
    const input: PoseInput = {
      phase: 0,
      speed: 0,
      behaviour: 'idle',
      seed: 0,
      time: 0,
      seatHeight: 0,
      lookYaw: 0,
      lookPitch: 0,
      intensity: 0,
      beatPhase: 0,
      punch: 0,
      drop: false,
    }
    return {
      skeleton: makeSkeleton(),
      pose: createPose(),
      matrix: new Matrix4(),
      input,
      needsPose: new Uint8Array(layout.n).fill(1),
      // Last spawnVersion whose colours we wrote, per slot.
      colorVersion: new Uint16Array(layout.n),
      cursor: 0,
      diagnosed: false,
      /**
       * How far from the camera a non-dancer may be and still be articulated.
       *
       * This is the whole of the "cheapen the back, never the front" rule for
       * everybody who is not on the dance floor. The floor can rank its people
       * by depth from the barricade once, at build time, because dancers never
       * move; a crowd strung along 600 m of promenade cannot, because which of
       * them is "at the front" changes every time the camera does.
       *
       * So instead of a ranking we keep a radius and correct it by one frame's
       * worth each frame: too many articulated and it shrinks, too few and it
       * grows. It converges in a handful of frames, costs one comparison per
       * agent, and is exactly right while the camera moves — which a ranking
       * recomputed per frame would also be, at the price of sorting a thousand
       * agents sixty times a second.
       */
      reserveRadius: RESERVE_RADIUS_MAX,
    }
  }, [layout])

  /**
   * Writes one person's per-instance colours into their fixed slot.
   *
   * Normally this runs once at mount and never again, which is the point of
   * fixed slots. It is a named function rather than inline so the frame loop
   * can call it for a single slot when `spawnVersion` bumps — the signal a
   * navigation-backed placement sends when it recycles a slot for someone new.
   */
  const writeColors = useCallback(
    (i: number) => {
      const m = meshes.current
      const look = world.agents[i].person.look
      m.torso?.setColorAt(i, look.shirt)
      m.hips?.setColorAt(i, hipColor(look))
      m.head?.setColorAt(i, look.skin)
      m.hair?.setColorAt(i, look.hair)
      for (let s = 0; s < 2; s++) {
        m.upperArm?.setColorAt(i * 2 + s, upperArmColor(look))
        m.forearm?.setColorAt(i * 2 + s, forearmColor(look))
        m.thigh?.setColorAt(i * 2 + s, thighColor(look))
        m.shin?.setColorAt(i * 2 + s, shinColor(look))
      }
      if (layout.slot.skirt[i] >= 0) m.skirt?.setColorAt(layout.slot.skirt[i], look.lower)
      if (layout.slot.glasses[i] >= 0) m.glasses?.setColorAt(layout.slot.glasses[i], look.glasses)
      if (layout.slot.prop[i] >= 0) m.prop?.setColorAt(layout.slot.prop[i], look.propColor)
    },
    [layout, world],
  )

  useEffect(() => {
    const m = meshes.current
    for (let i = 0; i < layout.n; i++) writeColors(i)
    for (const mesh of Object.values(m)) {
      if (!mesh) continue
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      // Instances are spread over 250 m of surveyed ground, far outside the
      // base geometry's bounds, so per-object frustum culling would be wrong.
      mesh.frustumCulled = false
      // Start every instance collapsed. The per-frame budget means not everyone
      // is posed on frame one, and an unposed instance would otherwise sit at
      // identity — a heap of body parts at the world origin for a frame or two.
      for (let s = 0; s < mesh.count; s++) mesh.setMatrixAt(s, ZERO)
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
  }, [layout, world, writeColors])

  /**
   * A floor-level fill on the bodies themselves.
   *
   * WHY: at night the crowd is lit only by the rig, the tree's point light and
   * a low ambient, and anyone between those pools was rendering as a black
   * cut-out — the client's note was "in night nothing visible". This is a small
   * warm emissive that stops a person ever reaching pure black, so the
   * silhouette survives wherever they are standing. It is deliberately tiny:
   * raising it any further flattens the lighting the DJ rig is there to make.
   */
  const nightFill = useMemo(
    () => new Color('#2b2219').multiplyScalar(0.38 + 0.62 * night),
    [night],
  )

  // Props glow by night and go dark by day; the scene owns the clock.
  const sparkColor = useMemo(
    () => new Color().setScalar(0.1 + 0.9 * night).multiply(new Color('#fff0cf')),
    [night],
  )

  useFrame((state, rawDelta) => {
    const m = meshes.current
    const torso = m.torso
    if (!torso) return

    const delta = Math.min(rawDelta, 0.05)
    world.night = night
    world.density = density
    world.phase = phase

    // Advanced BEFORE anything that might bail out. `advance` integrates beats
    // from frame deltas, so a clock that misses frames drifts off the grid for
    // good; it early-returns on a repeated timestamp, so calling it here is
    // safe whatever order R3F runs the DJ's own useFrame in.
    const beatState = beat.advance(state.clock.elapsedTime, phase)

    // Resolved BEFORE the placement steps, so the avoidance, the articulation
    // reserve below and any navigation-backed placement that replaces the
    // built-in one all read the same answer on the same frame.
    updatePlayerPresence(world.player, player, delta)

    if (!placement.ready) return
    placement.step(world, delta)

    if (import.meta.env.DEV && !scratch.diagnosed) {
      scratch.diagnosed = true
      const complaint = diagnoseCrowdPlacement(
        world,
        { x: state.camera.position.x, y: state.camera.position.y, z: state.camera.position.z },
        LOD_CULL,
      )
      // eslint-disable-next-line no-console
      if (complaint) console.warn(complaint)
    }

    const { agents } = world
    const { offsets, slot, n } = layout
    const sk = scratch.skeleton
    const pose = scratch.pose
    const input = scratch.input
    const mat = scratch.matrix
    const needsPose = scratch.needsPose
    const frame = world.frame

    const camX = state.camera.position.x
    const camY = state.camera.position.y
    const camZ = state.camera.position.z

    /**
     * WHO "THE FRONT" IS WHEN THERE IS A PLAYER.
     *
     * The articulation reserve is spent on whoever is nearest, and until now
     * "nearest" meant nearest the CAMERA. In third person the camera sits four
     * to six metres behind and above the avatar, which is enough to put the
     * person you are standing face to face with further from the camera than
     * two people behind you — so the figure filling a quarter of the screen was
     * competing for the reserve on the strength of a distance measured from
     * somewhere you are not. Keyed to the player instead, the reserve is spent
     * on the people you are among.
     *
     * Culling and the LOD bands stay on the camera, because those are about how
     * big somebody is on screen and that is the camera's question, not the
     * player's.
     */
    const playerActive = world.player.active
    const focusX = world.player.x
    const focusZ = world.player.z

    let budget = MAX_POSE_UPDATES
    let stopped = -1
    let colorsDirty = false
    // Articulated slots handed out to non-dancers this frame, against the
    // reserve `applyVisibility` left after the dance floor took its share.
    let reserveUsed = 0
    const reserveRadiusSq = scratch.reserveRadius * scratch.reserveRadius

    for (let k = 0; k < n; k++) {
      const i = (scratch.cursor + k) % n
      const agent = agents[i]
      const { body, look, seed } = agent.person

      const dx = agent.x - camX
      const dz = agent.z - camZ
      const dy = agent.groundY + body.height * 0.5 - camY
      const distSq = dx * dx + dy * dy + dz * dz
      const hide = !agent.visible || distSq > LOD_CULL * LOD_CULL

      if (hide) {
        if (!agent.parked) {
          // Park as zero-scale instances. Degenerate triangles are discarded
          // after the vertex stage, so a parked person costs no fill at all.
          torso.setMatrixAt(i, ZERO)
          m.hips?.setMatrixAt(i, ZERO)
          m.head?.setMatrixAt(i, ZERO)
          m.hair?.setMatrixAt(i, ZERO)
          m.shadow?.setMatrixAt(i, ZERO)
          for (let s = 0; s < 2; s++) {
            m.upperArm?.setMatrixAt(i * 2 + s, ZERO)
            m.forearm?.setMatrixAt(i * 2 + s, ZERO)
            m.thigh?.setMatrixAt(i * 2 + s, ZERO)
            m.shin?.setMatrixAt(i * 2 + s, ZERO)
          }
          if (slot.skirt[i] >= 0) m.skirt?.setMatrixAt(slot.skirt[i], ZERO)
          if (slot.cap[i] >= 0) m.cap?.setMatrixAt(slot.cap[i], ZERO)
          if (slot.glasses[i] >= 0) m.glasses?.setMatrixAt(slot.glasses[i], ZERO)
          if (slot.prop[i] >= 0) m.prop?.setMatrixAt(slot.prop[i], ZERO)
          if (slot.spark[i] >= 0) m.spark?.setMatrixAt(slot.spark[i], ZERO)
          agent.parked = true
          needsPose[i] = 1
        }
        continue
      }

      if (agent.parked) {
        agent.parked = false
        needsPose[i] = 1
      }

      // A recycled slot is a different person wearing different clothes.
      if (scratch.colorVersion[i] !== agent.spawnVersion) {
        scratch.colorVersion[i] = agent.spawnVersion
        writeColors(i)
        colorsDirty = true
      }

      // LOD band. Offsetting the stride test by the person's index spreads the
      // mid and far bands evenly across frames instead of spiking every third.
      let band = 3
      for (let b = 0; b < LOD_BANDS.length; b++) {
        if (distSq < LOD_BANDS[b] * LOD_BANDS[b]) {
          band = b
          break
        }
      }
      // Cheapening the back of the dance floor happens here, and ONLY here: the
      // agent keeps its place in the crowd at full density and simply re-poses
      // less often. Thinning it instead would strip the floor from the back and
      // then, inevitably, from the front.
      if (agent.tier === 'cheap' && band < CHEAP_TIER_BAND) {
        // See PLAYER_ARTICULATE: the back of the floor is only "the back" from
        // the barricade, and the player can walk round behind it.
        let promoted = false
        if (playerActive && reserveUsed < world.articulatedReserve) {
          const fx = agent.x - focusX
          const fz = agent.z - focusZ
          if (fx * fx + fz * fz < PLAYER_ARTICULATE * PLAYER_ARTICULATE) {
            reserveUsed++
            promoted = true
          }
        }
        if (!promoted) band = CHEAP_TIER_BAND
      } else if (!agent.dancer && band < CHEAP_TIER_BAND) {
        // Everyone else competes for the reserve by distance to the camera. The
        // nearest keep their every-frame pose; the rest drop to the cheap
        // stride. Same rule as the floor, different definition of "the back".
        let focusSq = distSq
        if (playerActive) {
          const fx = agent.x - focusX
          const fz = agent.z - focusZ
          focusSq = fx * fx + fz * fz
        }
        if (focusSq > reserveRadiusSq) band = CHEAP_TIER_BAND
        else reserveUsed++
      }
      if (needsPose[i] === 0 && (frame + i) % LOD_STRIDE[band] !== 0) continue

      /* ---- pose -------------------------------------------------------- */
      input.phase = agent.gaitPhase
      input.speed = agent.speed
      input.behaviour = effectiveBehaviour(agent)
      input.seed = seed
      input.time = world.time
      input.seatHeight = agent.seatHeight
      input.lookYaw = agent.lookYaw
      input.lookPitch = agent.lookPitch
      input.intensity = agent.intensity
      input.beatPhase = beatState.beatPhase
      input.punch = beatState.punch
      input.drop = beatState.drop
      poseBody(pose, body, input)

      /* ---- forward kinematics ------------------------------------------ */
      sk.root.position.set(agent.x, agent.groundY, agent.z)
      sk.root.rotation.y = agent.yaw

      sk.pelvis.position.set(pose.pelvisX, pose.hipY, pose.pelvisZ)
      sk.pelvis.rotation.set(pose.pelvisPitch, pose.pelvisYaw, pose.pelvisRoll)

      sk.torso.position.set(0, body.waistY - body.hipJointY, 0)
      sk.torso.rotation.set(pose.torsoPitch, pose.torsoYaw, pose.torsoRoll)

      sk.head.position.set(0, body.chinY - body.waistY - 0.03, 0)
      // Negated: the head's gaze is +z, so a positive pitch (looking up) is a
      // negative rotation about x, unlike the torso which points +y.
      sk.head.rotation.set(-pose.headPitch, pose.headYaw, pose.headRoll)

      for (let s = 0; s < 2; s++) {
        const sign = SIDE_SIGN[s]
        // Limbs point down (-y), so swinging one forward (+z) is a NEGATIVE
        // rotation about x; abduction pushes the left limb to +x.
        sk.hip[s].position.set(sign * body.hipWidth * 0.27, 0, 0)
        sk.hip[s].rotation.set(-pose.hipPitch[s], 0, sign * pose.hipAbduct[s])
        sk.knee[s].position.set(0, -body.thighLength, 0)
        // Knees bend backwards: positive x. Elbows bend forwards: negative x.
        sk.knee[s].rotation.x = pose.knee[s]

        sk.shoulder[s].position.set(
          sign * body.shoulderWidth * 0.455,
          body.shoulderY - body.waistY - 0.025,
          0,
        )
        sk.shoulder[s].rotation.set(
          -pose.armPitch[s],
          pose.armYaw[s],
          sign * pose.armAbduct[s],
        )
        sk.elbow[s].position.set(0, -body.upperArmLength, 0)
        sk.elbow[s].rotation.x = -pose.elbow[s]
      }

      sk.root.updateMatrixWorld(true)

      /* ---- write instance matrices -------------------------------------- */
      const off = offsets[i]
      mat.multiplyMatrices(sk.torso.matrixWorld, off.torso)
      torso.setMatrixAt(i, mat)
      if (m.hips) {
        mat.multiplyMatrices(sk.pelvis.matrixWorld, off.hips)
        m.hips.setMatrixAt(i, mat)
      }
      if (m.head) {
        mat.multiplyMatrices(sk.head.matrixWorld, off.head)
        m.head.setMatrixAt(i, mat)
      }
      if (m.hair) {
        mat.multiplyMatrices(sk.head.matrixWorld, off.hair)
        m.hair.setMatrixAt(i, mat)
      }
      if (m.shadow) {
        mat.multiplyMatrices(sk.root.matrixWorld, off.shadow)
        m.shadow.setMatrixAt(i, mat)
      }
      for (let s = 0; s < 2; s++) {
        if (m.upperArm) {
          mat.multiplyMatrices(sk.shoulder[s].matrixWorld, off.upperArm)
          m.upperArm.setMatrixAt(i * 2 + s, mat)
        }
        if (m.forearm) {
          mat.multiplyMatrices(sk.elbow[s].matrixWorld, off.forearm)
          m.forearm.setMatrixAt(i * 2 + s, mat)
        }
        if (m.thigh) {
          mat.multiplyMatrices(sk.hip[s].matrixWorld, off.thigh)
          m.thigh.setMatrixAt(i * 2 + s, mat)
        }
        if (m.shin) {
          mat.multiplyMatrices(sk.knee[s].matrixWorld, off.shin)
          m.shin.setMatrixAt(i * 2 + s, mat)
        }
      }

      if (off.skirt && m.skirt) {
        mat.multiplyMatrices(sk.torso.matrixWorld, off.skirt)
        m.skirt.setMatrixAt(slot.skirt[i], mat)
      }
      if (off.cap && m.cap) {
        mat.multiplyMatrices(sk.head.matrixWorld, off.cap)
        m.cap.setMatrixAt(slot.cap[i], mat)
      }
      if (off.glasses && m.glasses) {
        mat.multiplyMatrices(sk.head.matrixWorld, off.glasses)
        m.glasses.setMatrixAt(slot.glasses[i], mat)
      }
      const propElbow = sk.elbow[look.propSide].matrixWorld
      if (off.prop && m.prop) {
        mat.multiplyMatrices(propElbow, off.prop)
        m.prop.setMatrixAt(slot.prop[i], mat)
      }
      if (off.spark && m.spark) {
        mat.multiplyMatrices(propElbow, off.spark)
        m.spark.setMatrixAt(slot.spark[i], mat)
      }

      needsPose[i] = 0
      budget--
      if (budget <= 0) {
        // Out of budget: resume here next frame, so nobody is starved.
        stopped = i
        break
      }
    }

    scratch.cursor = stopped >= 0 ? (stopped + 1) % n : 0

    // Correct the reserve radius, but only on a frame that visited everybody:
    // when the pose budget runs out the loop breaks early and `reserveUsed` is
    // a count of part of the crowd, which would send the radius wandering.
    if (stopped < 0) {
      const target = world.articulatedReserve
      if (reserveUsed > target) {
        scratch.reserveRadius = Math.max(
          RESERVE_RADIUS_MIN,
          scratch.reserveRadius * (1 - RESERVE_TRACK),
        )
      } else if (reserveUsed < target * 0.85) {
        scratch.reserveRadius = Math.min(
          RESERVE_RADIUS_MAX,
          scratch.reserveRadius * (1 + RESERVE_TRACK),
        )
      }
    }

    for (const mesh of Object.values(m)) {
      if (!mesh) continue
      mesh.instanceMatrix.needsUpdate = true
      if (colorsDirty && mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
  })

  const n = layout.n
  const bind = (key: PartKey) => (node: InstancedMesh | null) => {
    if (node) meshes.current[key] = node
  }

  return (
    <group>
      {/* Bodies. One material per mesh; colour comes from instanceColor. */}
      <instancedMesh ref={bind('torso')} args={[geometry.torso, undefined, n]}>
        <meshStandardMaterial roughness={0.92} emissive={nightFill} />
      </instancedMesh>
      <instancedMesh ref={bind('hips')} args={[geometry.hips, undefined, n]}>
        <meshStandardMaterial roughness={0.9} emissive={nightFill} />
      </instancedMesh>
      <instancedMesh ref={bind('head')} args={[geometry.head, undefined, n]}>
        <meshStandardMaterial roughness={0.66} emissive={nightFill} />
      </instancedMesh>
      <instancedMesh ref={bind('hair')} args={[geometry.hair, undefined, n]}>
        <meshStandardMaterial roughness={0.95} emissive={nightFill} />
      </instancedMesh>
      <instancedMesh ref={bind('upperArm')} args={[geometry.upperArm, undefined, n * 2]}>
        <meshStandardMaterial roughness={0.85} emissive={nightFill} />
      </instancedMesh>
      <instancedMesh ref={bind('forearm')} args={[geometry.forearm, undefined, n * 2]}>
        <meshStandardMaterial roughness={0.8} emissive={nightFill} />
      </instancedMesh>
      <instancedMesh ref={bind('thigh')} args={[geometry.thigh, undefined, n * 2]}>
        <meshStandardMaterial roughness={0.9} emissive={nightFill} />
      </instancedMesh>
      <instancedMesh ref={bind('shin')} args={[geometry.shin, undefined, n * 2]}>
        <meshStandardMaterial roughness={0.88} emissive={nightFill} />
      </instancedMesh>

      {/* Mundu, saree and kameez cones — open cylinders, so double sided. */}
      <instancedMesh ref={bind('skirt')} args={[geometry.skirt, undefined, layout.counts.skirt]}>
        <meshStandardMaterial roughness={0.95} side={2} emissive={nightFill} />
      </instancedMesh>

      {/* Santa caps: two-tone from baked vertex colours, no instance colour. */}
      <instancedMesh ref={bind('cap')} args={[geometry.cap, undefined, layout.counts.cap]}>
        <meshStandardMaterial roughness={0.9} vertexColors emissive={nightFill} />
      </instancedMesh>

      {/* LED party glasses — drawn unlit so they read at night. */}
      <instancedMesh
        ref={bind('glasses')}
        args={[geometry.glasses, undefined, layout.counts.glasses]}
      >
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>

      <instancedMesh ref={bind('prop')} args={[geometry.prop, undefined, layout.counts.prop]}>
        <meshStandardMaterial roughness={0.6} vertexColors emissive={nightFill} />
      </instancedMesh>

      {/* Phone screens and sparkler tips. */}
      <instancedMesh
        ref={bind('spark')}
        args={[geometry.spark, undefined, layout.counts.spark]}
        visible={night > 0.1}
      >
        <meshBasicMaterial color={sparkColor} toneMapped={false} />
      </instancedMesh>

      {/* Contact shadows. Without these everyone appears to hover. */}
      <instancedMesh ref={bind('shadow')} args={[geometry.shadow, undefined, n]}>
        <meshBasicMaterial color="#000000" transparent opacity={0.26} depthWrite={false} />
      </instancedMesh>
    </group>
  )
}
