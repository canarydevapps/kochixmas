import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  BoxGeometry,
  type BufferGeometry,
  CylinderGeometry,
  Group,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three'
import { createRng } from '../../layout'
import type { BeatClock } from './beat'
import { createPainter } from './geometryKit'
import { createRealDj, placeRealDj } from './realDj'
import { loadPeople, type People } from '../../people/assets'
import { STAND_IN_RADIUS } from '../../people/standIns'

/**
 * The DJ actually working the decks.
 *
 * This is seen from two metres away over the barricade, so it is not a capsule:
 * it is a jointed figure with real proportions — 1.72 m, 0.39 m across the
 * shoulders, a 0.33 m upper arm and a 0.37 m forearm — and the hands are placed
 * by a two-bone IK solve onto the actual positions of the decks, the mixer and
 * his own headphone cup. Nothing is keyframed and no model is loaded; every pose
 * is solved from the beat clock, so he is on the same grid as the lights down to
 * the frame.
 *
 * `DjSetup` stands him 0.58 m behind the console's centre line. That number is
 * not arbitrary: any further back and the solver has to clamp the arms dead
 * straight to make the jog wheels, which is the single most obvious tell in a
 * posed figure; any closer and his chest goes through the table.
 *
 * Figure space: y = 0 at the soles, +x is forward (he faces the dance floor),
 * +z is the DJ's own right. The caller parks this group on the platform deck.
 *
 * DRAW CALLS: 7. Seven rigid pieces — legs, torso, head, and two bones per arm —
 * each a single merged vertex-coloured geometry, all seven sharing ONE material.
 * They cannot be instanced because each carries a different animated transform,
 * so seven is the floor for an articulated figure at this level of detail.
 *
 * NEAR THE CAMERA HE IS A REAL PERSON. Within `STAND_IN_RADIUS` a scanned,
 * motion-captured man stands here instead (`realDj.ts`) and this figure is
 * hidden: two draw calls (him and his contact shadow) in place of the seven.
 * Further out, until the real people have loaded, and for good if they fail
 * to, he is the figure built below.
 */

/* ------------------------------------------------------- proportions --- */

const HIP_Y = 0.92
const SHOULDER_Y = 1.42
/** Shoulder pivot in torso space (torso pivot sits at the hip). */
const SHOULDER_LOCAL_Y = SHOULDER_Y - HIP_Y
const SHOULDER_HALF_BREADTH = 0.195
/** Acromion to elbow. */
const UPPER_ARM = 0.33
/** Elbow to the centre of the hand — the IK's second bone. */
const FORE_ARM = 0.37
const NECK_LOCAL_Y = 0.575

const SKIN = '#8a5a39'
const SKIN_SHADE = '#7a4e31'
const HAIR = '#15110f'
const SHIRT = '#1b1d24'
const SHIRT_PRINT = '#c8ccd4'
const JEANS = '#242a38'
const SHOE = '#121214'
const GEAR = '#17181d'
const GEAR_TRIM = '#3c4049'

/* ---------------------------------------------------- reach targets ----- */

/**
 * Where his hands go, in figure space. These are the real positions of the
 * hardware on the console table — `DjSetup` places the table so that these are
 * reachable without the arms locking straight, which is why the figure stands
 * 0.70 m behind the table centre and not flush against it.
 */
const TARGET_DECK_LEFT = new Vector3(0.42, 1.07, -0.33)
const TARGET_DECK_RIGHT = new Vector3(0.42, 1.07, 0.33)
const TARGET_MIXER = new Vector3(0.44, 1.07, 0.02)
/**
 * Hand on the table beside the laptop, not on it. The laptop screen is 0.86 m
 * from his shoulder and a 0.70 m arm cannot reach it without locking straight
 * and leaving the hand hovering in mid-air — and in any case a DJ looks at the
 * laptop far more often than he touches it, so this pose is a lean and a glance.
 */
const TARGET_LAPTOP = new Vector3(0.48, 1.1, -0.05)
/** His own left headphone cup — where the hand goes to cue the next track. */
const TARGET_CUE = new Vector3(-0.02, 1.57, -0.15)
/** Overhead. Beyond arm's length on purpose: the IK clamps it to a straight arm. */
const TARGET_UP_RIGHT = new Vector3(0.26, 2.2, 0.44)
/** Pointing out over the crowd. Also deliberately out of reach. */
const TARGET_POINT_RIGHT = new Vector3(0.9, 1.66, 0.3)

/* ------------------------------------------------------------ geometry -- */

type DjParts = {
  legs: BufferGeometry
  torso: BufferGeometry
  head: BufferGeometry
  upperLeft: BufferGeometry
  foreLeft: BufferGeometry
  upperRight: BufferGeometry
  foreRight: BufferGeometry
}

/** One leg plus its shoe, in figure space. Legs barely move, so both are baked. */
function buildLegs() {
  const painter = createPainter()
  // Feet planted a shoulder apart with the right foot back — the stance someone
  // takes when they have been standing at a table for three hours.
  const sides = [
    { z: -0.105, back: 0.0, splay: 0.05 },
    { z: 0.105, back: -0.08, splay: -0.07 },
  ]
  for (const side of sides) {
    painter.add(
      new CylinderGeometry(0.085, 0.072, 0.44, 8),
      JEANS,
      [side.back * 0.4, 0.7, side.z],
      [0, 0, side.splay * 0.5],
    )
    painter.add(new SphereGeometry(0.072, 8, 6), JEANS, [side.back * 0.6, 0.48, side.z])
    painter.add(
      new CylinderGeometry(0.068, 0.05, 0.42, 7),
      JEANS,
      [side.back * 0.85, 0.27, side.z],
      [0, 0, side.splay * 0.2],
    )
    // Turn-up at the ankle, then the shoe.
    painter.add(new CylinderGeometry(0.058, 0.056, 0.05, 7), JEANS, [side.back, 0.085, side.z])
    painter.add(
      new BoxGeometry(0.265, 0.062, 0.102),
      SHOE,
      [side.back + 0.045, 0.034, side.z],
      [0, side.splay, 0],
    )
    painter.add(
      new BoxGeometry(0.12, 0.055, 0.1),
      SHOE,
      [side.back - 0.03, 0.072, side.z],
      [0, side.splay, 0],
    )
  }
  return painter.build()
}

/** Pelvis up to the neck. Pivot at the hip, so the whole thing can lean. */
function buildTorso() {
  const painter = createPainter()
  painter.add(new BoxGeometry(0.215, 0.2, 0.3), JEANS, [0, 0.0, 0])
  // Belt.
  painter.add(new BoxGeometry(0.222, 0.035, 0.307), '#15161b', [0, 0.095, 0])
  painter.add(new BoxGeometry(0.205, 0.17, 0.285), SHIRT, [0, 0.19, 0])
  // Chest, broader than the waist — the one proportion that reads as male from
  // across a dance floor.
  painter.add(new BoxGeometry(0.235, 0.27, 0.355), SHIRT, [0, 0.355, 0])
  // Bevel across the top of the chest so the shoulders are not a cliff edge.
  painter.add(new BoxGeometry(0.2, 0.1, 0.31), SHIRT, [0, 0.49, 0])
  // Shoulder yoke: a cylinder laid across, which is what gives the deltoids
  // something to hang off.
  painter.add(
    new CylinderGeometry(0.078, 0.078, 0.4, 10),
    SHIRT,
    [0, SHOULDER_LOCAL_Y, 0],
    [Math.PI / 2, 0, 0],
  )
  // A faded print on the front of the tee.
  painter.add(new BoxGeometry(0.012, 0.13, 0.17), SHIRT_PRINT, [0.123, 0.36, 0])
  painter.add(new CylinderGeometry(0.053, 0.058, 0.12, 8), SKIN, [0, NECK_LOCAL_Y, 0])
  // Collar.
  painter.add(
    new CylinderGeometry(0.072, 0.072, 0.03, 10),
    '#121419',
    [0, NECK_LOCAL_Y - 0.045, 0],
  )
  return painter.build()
}

/**
 * Head, hair, trimmed beard and the headphones.
 *
 * The headphones are the point of the whole figure: the left cup is ON the ear,
 * the right cup is pushed off and sitting behind it. That one asymmetry is what
 * says "beat-matching" rather than "listening to music", and it is baked into
 * the head geometry because it never moves relative to the skull.
 */
function buildHead() {
  const painter = createPainter()
  const y = 0.105
  painter.add(new SphereGeometry(0.097, 14, 10), SKIN, [0, y, 0], undefined, [1, 1.08, 0.93])
  painter.add(new BoxGeometry(0.15, 0.095, 0.145), SKIN, [0.018, y - 0.06, 0])
  painter.add(new BoxGeometry(0.036, 0.046, 0.034), SKIN, [0.1, y - 0.012, 0])
  painter.add(new BoxGeometry(0.028, 0.022, 0.15), SKIN_SHADE, [0.082, y + 0.022, 0])
  for (const side of [-1, 1]) {
    painter.add(
      new SphereGeometry(0.028, 6, 5),
      SKIN,
      [-0.012, y - 0.005, side * 0.093],
      undefined,
      [0.6, 1.1, 0.5],
    )
  }
  // Hair: a cap, not a sphere, so the hairline sits where a hairline sits.
  painter.add(
    new SphereGeometry(0.102, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.62),
    HAIR,
    [-0.008, y + 0.012, 0],
    undefined,
    [1, 1.06, 0.97],
  )
  painter.add(new BoxGeometry(0.05, 0.03, 0.17), HAIR, [0.072, y + 0.072, 0])
  // Trimmed beard and moustache.
  painter.add(new BoxGeometry(0.152, 0.06, 0.148), '#1d1611', [0.02, y - 0.098, 0])
  painter.add(new BoxGeometry(0.03, 0.016, 0.07), '#1d1611', [0.098, y - 0.045, 0])

  // Headband arcing over the crown. The torus is built in XY, so turning it a
  // quarter about Y stands it up across the head.
  painter.add(
    new TorusGeometry(0.118, 0.013, 5, 14, Math.PI),
    GEAR,
    [-0.01, y + 0.01, 0],
    [0, Math.PI / 2, 0],
  )
  // Left cup: on the ear.
  painter.add(
    new CylinderGeometry(0.054, 0.054, 0.032, 10),
    GEAR,
    [-0.01, y - 0.005, -0.112],
    [Math.PI / 2, 0, 0],
  )
  painter.add(
    new CylinderGeometry(0.048, 0.048, 0.022, 10),
    '#2b2e35',
    [-0.01, y - 0.005, -0.126],
    [Math.PI / 2, 0, 0],
  )
  // Right cup: shoved off the ear and parked behind it.
  painter.add(
    new CylinderGeometry(0.054, 0.054, 0.032, 10),
    GEAR,
    [-0.075, y - 0.02, 0.1],
    [Math.PI / 2, 0, -0.35],
  )
  painter.add(
    new CylinderGeometry(0.016, 0.016, 0.06, 6),
    GEAR_TRIM,
    [-0.055, y + 0.055, 0.108],
    [0, 0, 0.6],
  )
  return painter.build()
}

/** Upper arm, hanging down -Y from the shoulder pivot. */
function buildUpperArm(side: number) {
  const painter = createPainter()
  painter.add(new SphereGeometry(0.057, 8, 6), SHIRT, [0, 0, 0])
  // Short sleeve over the top third.
  painter.add(new CylinderGeometry(0.06, 0.055, 0.14, 8), SHIRT, [0, -0.065, 0])
  painter.add(new CylinderGeometry(0.05, 0.043, 0.28, 8), SKIN, [0, -0.2, 0])
  // A thread bangle, which most men here wear on the right wrist or bicep.
  if (side > 0) painter.add(new TorusGeometry(0.048, 0.004, 4, 8), '#a8352c', [0, -0.12, 0], [Math.PI / 2, 0, 0])
  return painter.build()
}

/** Forearm and hand, hanging down -Y from the elbow pivot. */
function buildForeArm(side: number) {
  const painter = createPainter()
  painter.add(new SphereGeometry(0.046, 8, 6), SKIN, [0, 0, 0])
  painter.add(new CylinderGeometry(0.044, 0.031, 0.27, 8), SKIN, [0, -0.14, 0])
  painter.add(new CylinderGeometry(0.034, 0.034, 0.028, 8), '#20232a', [0, -0.278, 0])
  // Hand: palm, thumb and a suggestion of fingers. Centred at -0.37, which is
  // the length the IK solves against.
  painter.add(new BoxGeometry(0.052, 0.088, 0.076), SKIN, [0, -0.335, 0])
  painter.add(new BoxGeometry(0.044, 0.07, 0.072), SKIN, [0.004, -0.4, 0])
  painter.add(
    new BoxGeometry(0.03, 0.055, 0.026),
    SKIN,
    [0.016, -0.345, side * -0.044],
    [0, 0, side * 0.35],
  )
  return painter.build()
}

/* ------------------------------------------------------------- solver --- */

const DOWN = new Vector3(0, -1, 0)
const MAX_REACH = (UPPER_ARM + FORE_ARM) * 0.995

/**
 * Two-bone analytic IK, solved in torso space.
 *
 * WHY analytic and not just keyframed angles: the hands have to land ON the
 * hardware. A hand floating 4 cm above a jog wheel is the single most obvious
 * tell in a hand-posed figure, and it changes every time the table moves. Given
 * the shoulder and a target, the law of cosines gives the only two angles that
 * put the hand exactly there, and the pole vector decides which way the elbow
 * flares — outwards and down, which is how a person stands at a table.
 */
function solveArm(
  shoulder: Vector3,
  target: Vector3,
  pole: Vector3,
  scratchDir: Vector3,
  scratchAxis: Vector3,
  scratchElbow: Vector3,
  scratchQuat: Quaternion,
  outUpper: Quaternion,
  outFore: Quaternion,
): void {
  scratchDir.subVectors(target, shoulder)
  const distance = Math.min(Math.max(scratchDir.length(), 0.08), MAX_REACH)
  scratchDir.normalize()

  // Angle between the upper arm and the straight line to the target.
  const cosShoulder =
    (UPPER_ARM * UPPER_ARM + distance * distance - FORE_ARM * FORE_ARM) /
    (2 * UPPER_ARM * distance)
  const shoulderAngle = Math.acos(Math.min(1, Math.max(-1, cosShoulder)))

  // Rotate the aim towards the pole by that angle to get the upper arm.
  scratchAxis.crossVectors(scratchDir, pole)
  if (scratchAxis.lengthSq() < 1e-8) scratchAxis.set(0, 0, 1)
  scratchAxis.normalize()
  scratchDir.applyAxisAngle(scratchAxis, shoulderAngle)

  outUpper.setFromUnitVectors(DOWN, scratchDir)

  // The forearm simply points from the resulting elbow to the target.
  scratchElbow.copy(shoulder).addScaledVector(scratchDir, UPPER_ARM)
  scratchDir.subVectors(target, scratchElbow).normalize()
  outFore.setFromUnitVectors(DOWN, scratchDir)
  // The forearm hangs off the upper arm, so strip the parent's rotation out.
  outFore.premultiply(scratchQuat.copy(outUpper).invert())
}

/* ---------------------------------------------------------- component --- */

type ArmMode = 'deck' | 'mixer' | 'cue' | 'laptop' | 'up' | 'point'

export type DjProps = {
  /** 0 = daylight, 1 = night. Never read the clock here. */
  night: number
  /** 0 = early evening, 1 = packed. Decides how hard he is working. */
  phase: number
  /** The rig's beat clock. Shared, so he is on the lights' grid exactly. */
  clock: BeatClock
  /** Seeds his idle jitter, so two DJs would not fidget identically. */
  seed?: number
}

export default function Dj({ night, phase, clock, seed = 4411 }: DjProps) {
  const root = useRef<Group>(null)
  const torso = useRef<Group>(null)
  const head = useRef<Group>(null)
  const upperLeft = useRef<Group>(null)
  const foreLeft = useRef<Group>(null)
  const upperRight = useRef<Group>(null)
  const foreRight = useRef<Group>(null)

  const parts = useMemo<DjParts>(
    () => ({
      legs: buildLegs(),
      torso: buildTorso(),
      head: buildHead(),
      upperLeft: buildUpperArm(-1),
      foreLeft: buildForeArm(-1),
      upperRight: buildUpperArm(1),
      foreRight: buildForeArm(1),
    }),
    [],
  )

  const material = useMemo(
    () => new MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.02 }),
    [],
  )

  // Scratch state. Allocated once: the solver runs twice a frame.
  const rig = useMemo(() => {
    const rng = createRng(seed)
    return {
      /** Personal fidget offsets, so he is not a metronome. */
      jitter: [rng(), rng(), rng(), rng()] as const,
      shoulderLeft: new Vector3(0, SHOULDER_LOCAL_Y, -SHOULDER_HALF_BREADTH),
      shoulderRight: new Vector3(0, SHOULDER_LOCAL_Y, SHOULDER_HALF_BREADTH),
      poleLeft: new Vector3(-0.3, -0.62, -0.72).normalize(),
      poleRight: new Vector3(-0.3, -0.62, 0.72).normalize(),
      // Hand targets are lerped, never snapped, so a change of task reads as a
      // move of the arm rather than a cut.
      handLeft: TARGET_DECK_LEFT.clone(),
      handRight: TARGET_MIXER.clone(),
      wantLeft: new Vector3(),
      wantRight: new Vector3(),
      localTarget: new Vector3(),
      dir: new Vector3(),
      axis: new Vector3(),
      elbow: new Vector3(),
      inverseTorso: new Quaternion(),
      qScratch: new Quaternion(),
      qUpper: new Quaternion(),
      qFore: new Quaternion(),
    }
  }, [seed])

  useEffect(
    () => () => {
      for (const part of Object.values(parts)) part.dispose()
      material.dispose()
    },
    [parts, material],
  )

  /**
   * The real person. He loads after the world is up, so until he arrives --
   * and for good if he fails to -- `real` is null and the built figure plays.
   */
  const [loaded, setLoaded] = useState<People | null>(null)
  useEffect(() => {
    let alive = true
    loadPeople().then(
      (people) => {
        if (alive) setLoaded(people)
      },
      (error: unknown) => {
        // eslint-disable-next-line no-console
        console.warn('[dj] real people did not load; keeping the built figure.', error)
      },
    )
    return () => {
      alive = false
    }
  }, [])
  const real = useMemo(() => (loaded ? createRealDj(loaded, seed) : null), [loaded, seed])
  useEffect(() => () => real?.set.dispose(), [real])

  /** The group both figures stand in, and the camera brought into it. */
  const spot = useRef<Group>(null)
  const camLocal = useMemo(() => new Vector3(), [])

  useFrame((state, rawDelta) => {
    const beat = clock.advance(state.clock.elapsedTime, phase)

    /*
     * Real or built, decided each frame by how far the camera is from where he
     * stands -- measured in THIS group's frame, through the scene graph, so the
     * rig's placement, its quarter turn and the cluster offset are all undone
     * by the one matrix that cannot disagree with them.
     */
    let stoodIn = false
    if (real && spot.current) {
      spot.current.updateWorldMatrix(true, false)
      spot.current.worldToLocal(camLocal.copy(state.camera.position))
      real.set.setFill(night)
      real.set.begin()
      if (Math.hypot(camLocal.x, camLocal.z) <= STAND_IN_RADIUS) {
        stoodIn = placeRealDj(real, beat, night, state.clock.elapsedTime)
      }
      real.set.end()
    }
    if (root.current) root.current.visible = !stoodIn
    // Nobody can see the built figure, so there is nothing to solve.
    if (stoodIn) return

    const delta = Math.min(rawDelta, 0.05)
    const energy = beat.energy
    const t = (beat.beats * 60) / beat.bpm

    /* ---- what he is doing right now, decided by the music, not a timer ---- */
    let modeLeft: ArmMode = 'deck'
    let modeRight: ArmMode = 'mixer'
    if ((beat.drop && beat.phrasePhase < 0.3) || beat.dropImpact > 0.15) {
      // First two bars of a drop: one hand stays on the deck, the other goes up.
      modeRight = energy > 0.55 ? 'up' : 'point'
    } else if (beat.build) {
      // The mix itself, which is the two bars where a DJ actually looks busy:
      // left hand up to the headphone cup, right hand nudging the incoming
      // deck to line the beats up, then across to the fader to bring it in.
      modeLeft = 'cue'
      modeRight = beat.phrasePhase < 0.88 ? 'deck' : 'mixer'
    } else if (beat.phraseIndex % 3 === 1 && beat.phrasePhase > 0.55) {
      modeLeft = 'laptop'
    }

    rig.wantLeft.copy(
      modeLeft === 'cue'
        ? TARGET_CUE
        : modeLeft === 'laptop'
          ? TARGET_LAPTOP
          : TARGET_DECK_LEFT,
    )
    rig.wantRight.copy(
      modeRight === 'up'
        ? TARGET_UP_RIGHT
        : modeRight === 'point'
          ? TARGET_POINT_RIGHT
          : modeRight === 'deck'
            ? TARGET_DECK_RIGHT
            : TARGET_MIXER,
    )

    /* ---- micro-motion, so neither hand is ever actually still ---- */
    if (modeLeft === 'deck') {
      // Nudging the jog wheel to hold the beat in.
      rig.wantLeft.x += Math.sin(t * 2.3 + rig.jitter[0] * 6.28) * 0.014
      rig.wantLeft.y += beat.punch * 0.012
    } else if (modeLeft === 'cue') {
      rig.wantLeft.y += Math.sin(t * 1.4) * 0.008
    }
    if (modeRight === 'mixer') {
      // Riding a fader across the mixer and leaning on the EQ.
      rig.wantRight.z += Math.sin(t * 0.72 + rig.jitter[1] * 6.28) * 0.055
      rig.wantRight.y += Math.sin(t * 1.9) * 0.01 - beat.punch * 0.015
      if (beat.build) rig.wantRight.y += beat.phrasePhase * 0.08
    } else if (modeRight === 'up') {
      // Arm up and pumping on the beat.
      rig.wantRight.y += beat.punch * 0.09
      rig.wantRight.z += Math.sin(t * 2.0) * 0.06
    } else if (modeRight === 'point') {
      rig.wantRight.z += Math.sin(t * 0.9) * 0.22
    } else if (modeRight === 'deck') {
      // Short, sharp nudges on the jog wheel, not a smooth wave.
      rig.wantRight.x += Math.sin(t * 3.1 + rig.jitter[1] * 6.28) * 0.018
      rig.wantRight.y += beat.punch * 0.014
    }

    // Approach the target rather than teleporting to it. Frame-rate independent.
    const blend = 1 - Math.exp(-7 * delta)
    rig.handLeft.lerp(rig.wantLeft, blend)
    rig.handRight.lerp(rig.wantRight, blend)

    /* ---- body ---- */
    if (root.current) {
      // A knee dip on every kick. This is the whole-body groove; everything else
      // is layered on top of it.
      root.current.position.y = -0.045 * beat.punch * (0.4 + 0.6 * energy)
      root.current.rotation.y = Math.sin(t * 0.31 + rig.jitter[2] * 6.28) * 0.05
    }

    if (torso.current) {
      // Leaning in over the console, straightening up when his arm goes up.
      const leanTarget = modeRight === 'up' ? -0.07 : modeLeft === 'laptop' ? 0.19 : 0.1
      torso.current.rotation.x +=
        (leanTarget + beat.punch * 0.05 * energy - torso.current.rotation.x) * blend
      torso.current.rotation.y = Math.sin(t * 0.52 + rig.jitter[3] * 6.28) * 0.07
      torso.current.rotation.z = Math.sin(t * 0.26) * 0.025
    }

    if (head.current) {
      // The nod. Sharp on the beat, with a slow sway underneath it.
      const nodBase = modeRight === 'up' ? -0.2 : modeLeft === 'cue' ? 0.3 : 0.2
      head.current.rotation.x = nodBase - 0.22 * beat.punch * (0.35 + 0.65 * energy)
      // Head cocked towards the cup he is listening on while he cues.
      const cockTarget = modeLeft === 'cue' ? -0.3 : 0
      head.current.rotation.z += (cockTarget - head.current.rotation.z) * blend
      head.current.rotation.y =
        modeLeft === 'cue'
          ? -0.2
          : modeRight === 'up' || modeRight === 'point'
            ? Math.sin(t * 0.6) * 0.45
            : Math.sin(t * 0.37) * 0.16
    }

    /* ---- arms ---- */
    if (torso.current) {
      rig.inverseTorso.copy(torso.current.quaternion).invert()

      if (upperLeft.current && foreLeft.current) {
        // Targets live in figure space; the arms hang off the torso, so the
        // target has to be brought into torso space before solving.
        rig.localTarget
          .copy(rig.handLeft)
          .sub(torso.current.position)
          .applyQuaternion(rig.inverseTorso)
        solveArm(
          rig.shoulderLeft,
          rig.localTarget,
          rig.poleLeft,
          rig.dir,
          rig.axis,
          rig.elbow,
          rig.qScratch,
          rig.qUpper,
          rig.qFore,
        )
        upperLeft.current.quaternion.copy(rig.qUpper)
        foreLeft.current.quaternion.copy(rig.qFore)
      }

      if (upperRight.current && foreRight.current) {
        rig.localTarget
          .copy(rig.handRight)
          .sub(torso.current.position)
          .applyQuaternion(rig.inverseTorso)
        solveArm(
          rig.shoulderRight,
          rig.localTarget,
          rig.poleRight,
          rig.dir,
          rig.axis,
          rig.elbow,
          rig.qScratch,
          rig.qUpper,
          rig.qFore,
        )
        upperRight.current.quaternion.copy(rig.qUpper)
        foreRight.current.quaternion.copy(rig.qFore)
      }
    }

    // In daylight he is setting up rather than performing, so flatten the groove:
    // he should read as working, not raving, at four in the afternoon.
    if (root.current) root.current.position.y *= 0.25 + 0.75 * night
  })

  return (
    <group ref={spot}>
      {/* Same group, same origin, as the figure he stands in for. */}
      {real && <primitive object={real.set.group} />}
      {/* No castShadow: he moves, and the shadow map is static (grade/StaticShadows.tsx). */}
      <group ref={root}>
        <mesh geometry={parts.legs} material={material} />
        <group ref={torso} position={[0, HIP_Y, 0]}>
          <mesh geometry={parts.torso} material={material} />
          <group ref={head} position={[0, NECK_LOCAL_Y + 0.02, 0]}>
            <mesh geometry={parts.head} material={material} />
          </group>
          <group ref={upperLeft} position={[0, SHOULDER_LOCAL_Y, -SHOULDER_HALF_BREADTH]}>
            <mesh geometry={parts.upperLeft} material={material} />
            <group ref={foreLeft} position={[0, -UPPER_ARM, 0]}>
              <mesh geometry={parts.foreLeft} material={material} />
            </group>
          </group>
          <group ref={upperRight} position={[0, SHOULDER_LOCAL_Y, SHOULDER_HALF_BREADTH]}>
            <mesh geometry={parts.upperRight} material={material} />
            <group ref={foreRight} position={[0, -UPPER_ARM, 0]}>
              <mesh geometry={parts.foreRight} material={material} />
            </group>
          </group>
        </group>
      </group>
    </group>
  )
}
