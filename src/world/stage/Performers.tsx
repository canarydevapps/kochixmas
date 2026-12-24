import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Color, Vector3, type Group } from 'three'
import { createRng } from '../layout'
import {
  advanceBeatClock,
  strikeEnvelope,
  subdivisionIndex,
  subdivisionPhase,
  type BeatState,
} from './beatClock'
import {
  BODY,
  createFigureParts,
  createPose,
  paletteFor,
  poseArms,
  poseStanding,
  writeFigure,
  type FigurePose,
  type FigureSink,
  type Palette,
} from './humanRig'
import { STAGE_DECK_HEIGHT } from './audienceZones'
import type { PerformerRole } from './programme'
import { createRealPerformers, placeRealPerformer } from './realPerformers'
import { loadPeople, type People } from '../people/assets'
import { STAND_IN_RADIUS } from '../people/standIns'

/**
 * The team actually performing on the Parade Ground stage.
 *
 * Six roles share one rig: a DJ at a console, a singer on a stand mic, a
 * drummer behind a kit, a guitarist, a keyboard player and a chenda
 * percussionist. Nothing here is a loaded model — every figure is the jointed
 * primitive skeleton from `humanRig.ts`, posed by hand-written IK each frame.
 *
 * WHY it looks like playing rather than like idling: the animation drives the
 * *contact points*, not the joint angles. The drummer's stick tip is told to be
 * on the snare head at the instant beat 2 arrives and the arm is solved
 * backwards from there, so the strike always lands with the music no matter
 * what the tempo is doing. Same for the strumming hand crossing the strings,
 * the fingers pressing keys, the palm on the jog wheel and the fist that goes
 * up on the first beat of a phrase.
 *
 * Everything reads the shared beat clock, so the band, the lights and the LED
 * wall are on the same bar.
 *
 * NEAR THE CAMERA THEY ARE REAL PEOPLE. Within `STAND_IN_RADIUS` each performer
 * is a scanned, motion-captured person (`realPerformers.ts`) standing on the
 * same spot at the same gear, and the jointed figure is not written for them.
 * Further out, and until the real people have loaded, and for good if they
 * fail to, the band is exactly the rig described above.
 */

/** Deck surface — all performer coordinates are relative to it. */
const DECK = STAGE_DECK_HEIGHT

/** Drum riser, so the kit sits above the heads of the front line. */
const RISER = 0.4

type Placement = {
  role: PerformerRole
  x: number
  z: number
  /** Figure yaw in the stage frame; 0 faces the crowd (+Z). */
  yaw: number
  /** Deck height under this performer's feet. */
  floor: number
}

/**
 * Stage positions. The deck is 12 m × 6 m, so local x runs −6…6 and z −3…3,
 * with +z downstage toward the crowd. This is a normal festival plot: drums
 * on a riser upstage centre, keys and guitar either side, vocal downstage
 * centre, and the DJ booth replacing the band gear when the DJ takes over.
 */
const PLACEMENTS: Record<PerformerRole, Placement> = {
  drummer: { role: 'drummer', x: 0.1, z: -2.15, yaw: 0, floor: DECK + RISER },
  keyboardist: { role: 'keyboardist', x: -3.7, z: -1.0, yaw: 0.28, floor: DECK },
  guitarist: { role: 'guitarist', x: 3.3, z: 0.1, yaw: -0.2, floor: DECK },
  singer: { role: 'singer', x: 0, z: 1.9, yaw: 0, floor: DECK },
  dj: { role: 'dj', x: 0, z: -1.75, yaw: 0, floor: DECK + RISER },
  percussionist: { role: 'percussionist', x: 2.1, z: -1.6, yaw: -0.12, floor: DECK },
}

const ROLES: readonly PerformerRole[] = [
  'drummer',
  'keyboardist',
  'guitarist',
  'singer',
  'dj',
  'percussionist',
]

/** Per-performer mutable state that has to survive between frames. */
type FootRig = {
  left: Vector3
  right: Vector3
  leftFrom: Vector3
  rightFrom: Vector3
  stepIndex: number
  swingLeft: boolean
}

type Performer = {
  role: PerformerRole
  placement: Placement
  pose: FigurePose
  palette: Palette
  feet: FootRig
  /** Resting stance, in figure-local space. */
  stanceLeft: Vector3
  stanceRight: Vector3
  /** Random phase so two performers never nod in lockstep. */
  phase: number
}

function makeFootRig(stance: number): FootRig {
  return {
    left: new Vector3(stance, 0, 0),
    right: new Vector3(-stance, 0, 0),
    leftFrom: new Vector3(stance, 0, 0),
    rightFrom: new Vector3(-stance, 0, 0),
    stepIndex: -1,
    swingLeft: false,
  }
}

/**
 * Shuffle the feet: on every step boundary one foot swings to its target with
 * a small lift while the other stays planted. Two bars of this reads as
 * someone shifting their weight to the music rather than sliding about.
 */
function updateFeet(
  rig: FootRig,
  beat: BeatState,
  targetLeft: Vector3,
  targetRight: Vector3,
  division: number,
): void {
  const index = subdivisionIndex(beat.beat, division)
  if (index !== rig.stepIndex) {
    rig.stepIndex = index
    rig.swingLeft = !rig.swingLeft
    if (rig.swingLeft) rig.leftFrom.copy(rig.left)
    else rig.rightFrom.copy(rig.right)
  }
  const t = subdivisionPhase(beat.beat, division)
  const lift = Math.sin(Math.PI * t) * 0.055
  if (rig.swingLeft) {
    rig.left.lerpVectors(rig.leftFrom, targetLeft, t)
    rig.left.y = lift
  } else {
    rig.right.lerpVectors(rig.rightFrom, targetRight, t)
    rig.right.y = lift
  }
}

/** Scratch, reused every frame by every performer. */
const target = new Vector3()
const targetB = new Vector3()
const stickTip = new Vector3()
const tmp = new Vector3()

const STICK = new Color('#e4cfa4')
const BRASS = new Color('#c9a03a')
const SHELL = new Color('#5a1f22')
const HEAD = new Color('#efe7d6')
const HARDWARE = new Color('#2a2c32')
const GUITAR_BODY = new Color('#8c3a1c')
const GUITAR_NECK = new Color('#3b2718')
const PLASTIC = new Color('#1a1c22')
const CHENDA_WOOD = new Color('#6b4426')

/**
 * Kit geometry in the drummer's own frame, where +X is the figure's LEFT.
 * Laid out for a right-handed player: hi-hat out to the left, snare just left
 * of centre (so the right hand crosses over to the hats — the standard grip),
 * ride and floor tom to the right, crash over the floor tom.
 */
const KIT = {
  snare: new Vector3(0.14, 0.74, 0.62),
  hihat: new Vector3(0.58, 0.88, 0.52),
  kick: new Vector3(0, 0.3, 0.9),
  tomHigh: new Vector3(0.12, 0.95, 0.88),
  tomLow: new Vector3(-0.2, 0.92, 0.9),
  floorTom: new Vector3(-0.62, 0.55, 0.74),
  crash: new Vector3(-0.86, 1.38, 0.7),
  ride: new Vector3(-0.78, 1.16, 0.82),
  // Real throne height. Sitting lower than this straightens the legs out and
  // the seated knee bend disappears.
  seat: 0.56,
} as const

function drawDrumKit(sink: FigureSink): void {
  // Kick drum, lying on its side and facing the crowd.
  target.set(KIT.kick.x, KIT.kick.y, KIT.kick.z - 0.24)
  targetB.set(KIT.kick.x, KIT.kick.y, KIT.kick.z + 0.24)
  sink.bone(target, targetB, 0.3, SHELL)
  targetB.set(KIT.kick.x, KIT.kick.y, KIT.kick.z + 0.26)
  tmp.set(KIT.kick.x, KIT.kick.y, KIT.kick.z + 0.285)
  sink.bone(targetB, tmp, 0.3, HEAD)

  // Snare on its stand.
  target.copy(KIT.snare).setY(KIT.snare.y - 0.07)
  sink.bone(target, KIT.snare, 0.185, SHELL)
  target.copy(KIT.snare).setY(KIT.snare.y + 0.005)
  sink.bone(KIT.snare, target, 0.19, HEAD)
  target.set(KIT.snare.x, 0.02, KIT.snare.z)
  targetB.copy(KIT.snare).setY(KIT.snare.y - 0.07)
  sink.bone(target, targetB, 0.022, HARDWARE)

  // Rack toms and the floor tom.
  for (const tom of [KIT.tomHigh, KIT.tomLow, KIT.floorTom] as const) {
    const radius = tom === KIT.floorTom ? 0.21 : 0.15
    target.copy(tom).setY(tom.y - 0.18)
    sink.bone(target, tom, radius, SHELL)
    target.copy(tom).setY(tom.y + 0.005)
    sink.bone(tom, target, radius + 0.004, HEAD)
  }

  // Cymbals: a cylinder 12 mm tall is a convincing disc and costs one instance.
  for (const cymbal of [KIT.crash, KIT.ride] as const) {
    target.copy(cymbal).setY(cymbal.y + 0.012)
    sink.bone(cymbal, target, cymbal === KIT.crash ? 0.23 : 0.26, BRASS)
    target.set(cymbal.x, 0.02, cymbal.z)
    targetB.copy(cymbal).setY(cymbal.y - 0.01)
    sink.bone(target, targetB, 0.02, HARDWARE)
  }

  // Hi-hat: two discs with a gap, on a pedal stand.
  target.copy(KIT.hihat).setY(KIT.hihat.y + 0.01)
  sink.bone(KIT.hihat, target, 0.175, BRASS)
  target.copy(KIT.hihat).setY(KIT.hihat.y - 0.05)
  targetB.copy(KIT.hihat).setY(KIT.hihat.y - 0.04)
  sink.bone(target, targetB, 0.175, BRASS)
  target.set(KIT.hihat.x, 0.02, KIT.hihat.z)
  targetB.copy(KIT.hihat).setY(KIT.hihat.y - 0.06)
  sink.bone(target, targetB, 0.02, HARDWARE)

  // Throne.
  target.set(0, KIT.seat - 0.04, 0)
  targetB.set(0, KIT.seat, 0)
  sink.bone(target, targetB, 0.19, PLASTIC)
  target.set(0, 0.02, 0)
  sink.bone(target, targetB, 0.03, HARDWARE)
}

function poseDrummer(performer: Performer, beat: BeatState): void {
  const pose = performer.pose
  const energy = beat.energy

  // Busier hands as the night gets going: quarters early, eighths later.
  const hatDivision = energy > 0.55 ? 2 : 1
  const hatPhase = subdivisionPhase(beat.beat, hatDivision)
  // Snare on 2 and 4 — shift the beat by one so the cycle lands there.
  const snarePhase = subdivisionPhase(beat.beat - 1, 0.5)
  const kickPhase = subdivisionPhase(beat.beat, 0.5)
  const useRide = energy > 0.75 && beat.bar % 8 >= 4
  const crashing = beat.phraseStart || (beat.downbeat && energy > 0.8 && beat.bar % 4 === 0)

  // Seated: the pelvis rides just above the throne and bounces with the kick.
  const bounce = Math.pow(beat.pulse, 2) * 0.018
  pose.pelvis.set(0, KIT.seat + 0.055 - bounce, -0.02)
  // +X is the figure's LEFT: the left foot works the hi-hat pedal out to the
  // left, the right foot sits on the kick pedal just right of centre.
  pose.footLeft.set(0.3, 0.0, 0.56)
  pose.footRight.set(-0.12, 0.0, 0.6)
  // The kick foot rocks on the pedal rather than lifting off it.
  pose.footRight.y = 0.012 + 0.05 * (1 - strikeEnvelope(kickPhase))
  pose.footLeft.y = 0.012 + 0.035 * (1 - strikeEnvelope(snarePhase))

  poseStanding(pose, {
    pelvisY: pose.pelvis.y,
    pelvisZ: pose.pelvis.z,
    footLeft: pose.footLeft,
    footRight: pose.footRight,
    lean: 0.16 + bounce,
    twist: Math.sin(beat.beat * Math.PI) * 0.06,
    kneePole: SEATED_KNEE_POLE,
  })

  // Right hand leads: hats, the ride once the set is busy, or the crash that
  // opens a new phrase.
  const onCrash = crashing && beat.barPhase < 0.25
  const rightPoint = onCrash ? KIT.crash : useRide ? KIT.ride : KIT.hihat
  const rightPhase = onCrash ? Math.min(beat.barPhase * 4, 1) : hatPhase
  const rightLift = onCrash ? 0.24 : useRide ? 0.1 : 0.14
  target
    .copy(rightPoint)
    .setY(rightPoint.y + 0.07 + rightLift * (1 - strikeEnvelope(rightPhase)))
  pose.handRight.copy(target)

  // Left hand keeps the backbeat on the snare.
  target
    .copy(KIT.snare)
    .setY(KIT.snare.y + 0.09 + 0.2 * (1 - strikeEnvelope(snarePhase)))
  pose.handLeft.copy(target)

  poseArms(pose, 0.95, 0.15)

  // Head: nods with the hat, drops on the big hits.
  pose.headYaw = Math.sin(beat.beat * 0.7) * 0.18
  pose.headPitch = 0.12 + beat.pulse * 0.14
}

function drawSticks(sink: FigureSink, pose: FigurePose): void {
  // A stick runs from the hand to the drum it is heading for, which is simply
  // "down and forward" from the wrist — good enough at stage distance and it
  // keeps the hands reading as holding something.
  for (const hand of [pose.handLeft, pose.handRight]) {
    stickTip.set(hand.x, hand.y - 0.19, hand.z + 0.22)
    sink.bone(hand, stickTip, 0.009, STICK)
  }
}

function poseGuitarist(performer: Performer, beat: BeatState): void {
  const pose = performer.pose
  const energy = beat.energy
  const strumDivision = energy > 0.5 ? 2 : 1
  const strumPhase = subdivisionPhase(beat.beat, strumDivision)

  // Weight shift and a small knee dip on every beat.
  const dip = Math.pow(beat.pulse, 1.6) * 0.045 * (0.4 + energy)
  const sway = Math.sin(beat.beat * Math.PI * 0.5 + performer.phase * 6) * 0.07

  target.copy(performer.stanceLeft)
  targetB.copy(performer.stanceRight)
  updateFeet(performer.feet, beat, target, targetB, 0.5)

  // A real hop on the biggest downbeats, once the set is loud. The lift is
  // written into the pose, never back into `performer.feet`, which persists
  // between frames and would otherwise climb a little every bar.
  const hop =
    energy > 0.78 && beat.barPhase < 0.18 && beat.bar % 4 === 0
      ? Math.sin((beat.barPhase / 0.18) * Math.PI) * 0.1
      : 0
  pose.footLeft.copy(performer.feet.left)
  pose.footRight.copy(performer.feet.right)
  pose.footLeft.y += hop
  pose.footRight.y += hop

  poseStanding(pose, {
    pelvisY: BODY.hipY - dip + hop,
    pelvisX: sway * 0.25,
    footLeft: pose.footLeft,
    footRight: pose.footRight,
    lean: 0.1 + energy * 0.08,
    twist: -0.18 + Math.sin(beat.beat * Math.PI * 0.25) * 0.1,
    sway,
  })

  // Guitar hangs on the strap: body in front of the right hip, neck up-left.
  guitarBody.set(pose.chest.x - 0.03, pose.chest.y - 0.3, pose.chest.z + 0.17)
  guitarNeckEnd.set(guitarBody.x + 0.62, guitarBody.y + 0.3, guitarBody.z + 0.04)

  // Strumming hand sweeps across the strings; down-strokes on the beat.
  const stroke = Math.cos(strumPhase * Math.PI * 2)
  pose.handRight.set(
    guitarBody.x - 0.1,
    guitarBody.y + stroke * 0.12 + 0.02,
    guitarBody.z + 0.1,
  )

  // Fretting hand slides to a new chord each bar.
  const fret = 0.3 + ((beat.bar * 5) % 7) * 0.045
  pose.handLeft.lerpVectors(guitarBody, guitarNeckEnd, fret)
  pose.handLeft.y += 0.03
  pose.handLeft.z += 0.03

  poseArms(pose, 0.6, 0.55)

  pose.headYaw = Math.sin(beat.beat * 0.45 + performer.phase * 5) * 0.3
  pose.headPitch = 0.05 + beat.pulse * 0.1 * energy
}

const guitarBody = new Vector3()
const guitarNeckEnd = new Vector3()
const SEATED_KNEE_POLE = new Vector3(0, 0.55, 1).normalize()

function drawGuitar(sink: FigureSink, pose: FigurePose): void {
  // Body: a flattened ellipsoid, which is a guitar at any distance you will
  // ever see this from.
  sink.ball(guitarBody, 0.185, GUITAR_BODY, 0.36)
  sink.bone(guitarBody, guitarNeckEnd, 0.022, GUITAR_NECK)
  target.copy(guitarNeckEnd).addScaledVector(tmp.set(1, 0.48, 0.06).normalize(), 0.075)
  sink.block(target, 0, 0.09, 0.055, 0.03, GUITAR_NECK)
  // Strap over the shoulder.
  sink.bone(pose.shoulderRight, guitarBody, 0.016, PLASTIC)
}

function poseKeyboardist(performer: Performer, beat: BeatState): void {
  const pose = performer.pose
  const press = subdivisionPhase(beat.beat, beat.energy > 0.5 ? 2 : 1)
  const dip = 0.018 * (1 - strikeEnvelope(press))

  target.copy(performer.stanceLeft)
  targetB.copy(performer.stanceRight)
  updateFeet(performer.feet, beat, target, targetB, 1)

  poseStanding(pose, {
    pelvisY: BODY.hipY - Math.pow(beat.pulse, 2) * 0.02,
    footLeft: performer.feet.left,
    footRight: performer.feet.right,
    lean: 0.18,
    twist: Math.sin(beat.beat * Math.PI * 0.25) * 0.08,
  })

  // Hands walk along the keys: left hand holds the bass end, right hand moves
  // to a new voicing every bar.
  const keyY = KEYBOARD_Y - dip
  const chord = ((beat.bar * 3) % 5) / 5
  pose.handLeft.set(0.34 - chord * 0.1, keyY, KEYBOARD_Z)
  pose.handRight.set(-0.18 - chord * 0.3, keyY + 0.004, KEYBOARD_Z - 0.02)

  // One hand off the keys on the phrase change, when the set is loud enough.
  if (beat.energy > 0.7 && beat.barPhase < 0.3 && beat.bar % 8 === 0) {
    const lift = Math.sin((beat.barPhase / 0.3) * Math.PI)
    pose.handRight.y += lift * 0.75
    pose.handRight.z += lift * 0.12
  }

  poseArms(pose, 0.7, 0.45)
  pose.headYaw = Math.sin(beat.beat * 0.6 + performer.phase * 4) * 0.2
  pose.headPitch = 0.22 + beat.pulse * 0.08
}

const KEYBOARD_Y = 0.96
const KEYBOARD_Z = 0.44

function drawKeyboard(sink: FigureSink): void {
  target.set(0, KEYBOARD_Y - 0.03, KEYBOARD_Z)
  sink.block(target, 0, 1.3, 0.075, 0.33, PLASTIC)
  target.set(0, KEYBOARD_Y + 0.012, KEYBOARD_Z + 0.04)
  sink.block(target, 0, 1.18, 0.012, 0.16, HEAD)
  // X-stand legs.
  target.set(-0.4, 0.02, KEYBOARD_Z - 0.12)
  targetB.set(0.4, KEYBOARD_Y - 0.08, KEYBOARD_Z + 0.08)
  sink.bone(target, targetB, 0.018, HARDWARE)
  target.set(0.4, 0.02, KEYBOARD_Z - 0.12)
  targetB.set(-0.4, KEYBOARD_Y - 0.08, KEYBOARD_Z + 0.08)
  sink.bone(target, targetB, 0.018, HARDWARE)
}

function poseSinger(performer: Performer, beat: BeatState): void {
  const pose = performer.pose
  const energy = beat.energy

  // Steps side to side across a metre of stage, in time.
  // Capped at 0.28 m: the mic is on a stand at the figure's origin and the arm
  // only reaches 0.57 m, so wandering further would lock the elbow straight.
  const wander = Math.sin(beat.bar * 0.5 + performer.phase * 6) * 0.28 * (0.3 + energy)
  target.set(performer.stanceLeft.x + wander, 0, performer.stanceLeft.z)
  targetB.set(performer.stanceRight.x + wander, 0, performer.stanceRight.z)
  updateFeet(performer.feet, beat, target, targetB, energy > 0.6 ? 0.5 : 0.25)

  const pelvisX = (performer.feet.left.x + performer.feet.right.x) / 2
  const lean = 0.12 + Math.pow(beat.pulse, 2) * 0.1 * energy

  poseStanding(pose, {
    pelvisY: BODY.hipY - Math.pow(beat.pulse, 2) * 0.035 * energy,
    pelvisX,
    footLeft: performer.feet.left,
    footRight: performer.feet.right,
    lean,
    twist: Math.sin(beat.beat * Math.PI * 0.5) * 0.14,
    sway: Math.sin(beat.beat * Math.PI * 0.25 + 1) * 0.08,
  })

  // Right hand stays on the mic, which is on its stand in front of the singer.
  micHead.set(MIC_X, MIC_Y, MIC_Z)
  pose.handRight.set(micHead.x - 0.06, micHead.y - 0.1, micHead.z - 0.06)

  // Left hand works the crowd: points out on the beat, up on the phrase.
  const phrase = beat.phrasePhase
  if (phrase < 0.2 && energy > 0.5) {
    // Arm straight up, pumping with the beat.
    const raise = Math.min(phrase / 0.08, 1)
    pose.handLeft.set(
      pose.shoulderLeft.x + 0.1,
      pose.shoulderLeft.y + 0.5 * raise + beat.pulse * 0.06,
      pose.shoulderLeft.z + 0.04,
    )
  } else {
    // Pointing into the crowd, swinging with the bar.
    const swing = Math.sin(beat.barPhase * Math.PI * 2)
    pose.handLeft.set(
      pose.shoulderLeft.x + 0.22 + swing * 0.14,
      pose.shoulderLeft.y - 0.1 + beat.pulse * 0.1,
      pose.shoulderLeft.z + 0.42,
    )
  }

  poseArms(pose, 0.75, 0.4)
  pose.headYaw = Math.sin(beat.beat * 0.35 + performer.phase * 3) * 0.4
  pose.headPitch = -0.08 - beat.pulse * 0.1
}

const micHead = new Vector3()
const MIC_X = 0
const MIC_Y = 1.46
const MIC_Z = 0.36

function drawMicStand(sink: FigureSink): void {
  target.set(MIC_X, 0.015, MIC_Z + 0.04)
  targetB.set(MIC_X, MIC_Y - 0.14, MIC_Z + 0.04)
  sink.bone(target, targetB, 0.014, HARDWARE)
  target.set(MIC_X, 0.02, MIC_Z + 0.04)
  sink.ball(target, 0.11, HARDWARE, 0.25)
  // Boom and the mic itself.
  targetB.set(MIC_X, MIC_Y - 0.14, MIC_Z + 0.04)
  target.set(MIC_X, MIC_Y, MIC_Z)
  sink.bone(targetB, target, 0.012, HARDWARE)
  sink.ball(target, 0.032, PLASTIC)
}

function poseDj(performer: Performer, beat: BeatState): void {
  const pose = performer.pose
  const energy = beat.energy
  // Hard knee bounce — the single most recognisable thing a DJ does.
  const bounce = Math.pow(beat.pulse, 1.4) * 0.07 * (0.4 + energy)

  target.copy(performer.stanceLeft)
  targetB.copy(performer.stanceRight)
  updateFeet(performer.feet, beat, target, targetB, 1)

  poseStanding(pose, {
    pelvisY: BODY.hipY - bounce,
    footLeft: performer.feet.left,
    footRight: performer.feet.right,
    lean: 0.14,
    twist: Math.sin(beat.beat * Math.PI * 0.5) * 0.1,
    sway: Math.sin(beat.beat * Math.PI * 0.25) * 0.05,
  })

  // Last two bars of every eight: hand in the air, working the crowd.
  const showboat = energy > 0.65 && beat.bar % 8 >= 6
  const jog = beat.beat * Math.PI * 2

  // Right hand rides the right-hand player's jog wheel in a small circle.
  // The figure's right is −X, so that is the deck it reaches for.
  pose.handRight.set(
    -DECK_JOG_X + Math.cos(jog) * 0.045,
    CONSOLE_TOP + 0.05,
    DECK_JOG_Z + Math.sin(jog) * 0.03,
  )

  if (showboat) {
    const raise = Math.min((beat.bar % 8 === 6 ? beat.barPhase : 1) / 0.3, 1)
    pose.handLeft.set(
      pose.shoulderLeft.x + 0.12,
      pose.shoulderLeft.y + (0.46 + beat.pulse * 0.1) * raise,
      pose.shoulderLeft.z + 0.05,
    )
  } else if (energy > 0.5 && beat.bar % 4 === 3) {
    // Cueing the next track: one ear cup pulled to the head.
    pose.handLeft.set(
      pose.head.x + 0.14,
      pose.head.y + 0.02,
      pose.head.z - 0.01,
    )
  } else {
    // On the mixer faders, nudging with the bar.
    pose.handLeft.set(
      0.06 + Math.sin(beat.barPhase * Math.PI * 2) * 0.06,
      CONSOLE_TOP + 0.04,
      DECK_JOG_Z - 0.02,
    )
  }

  poseArms(pose, 0.8, 0.35)
  pose.headYaw = Math.sin(beat.beat * 0.5) * 0.22
  pose.headPitch = 0.1 + beat.pulse * 0.22
}

const CONSOLE_TOP = 0.97
const DECK_JOG_X = 0.38
const DECK_JOG_Z = 0.5

function drawDjConsole(sink: FigureSink): void {
  // Table.
  target.set(0, CONSOLE_TOP - 0.04, DECK_JOG_Z)
  sink.block(target, 0, 1.9, 0.08, 0.68, PLASTIC)
  for (const x of [-0.85, 0.85]) {
    target.set(x, 0.02, DECK_JOG_Z)
    targetB.set(x, CONSOLE_TOP - 0.08, DECK_JOG_Z)
    sink.bone(target, targetB, 0.03, HARDWARE)
  }
  // Two players and a mixer, with the jog wheels as flattened discs.
  for (const x of [-DECK_JOG_X, DECK_JOG_X]) {
    target.set(x, CONSOLE_TOP + 0.015, DECK_JOG_Z)
    sink.block(target, 0, 0.42, 0.04, 0.52, HARDWARE)
    target.set(x, CONSOLE_TOP + 0.045, DECK_JOG_Z + 0.06)
    sink.ball(target, 0.11, new Color('#9aa3b2'), 0.95)
  }
  target.set(0, CONSOLE_TOP + 0.015, DECK_JOG_Z)
  sink.block(target, 0, 0.3, 0.04, 0.5, HARDWARE)
}

function posePercussionist(performer: Performer, beat: BeatState): void {
  const pose = performer.pose
  // Chenda is played fast — sixteenths, alternating hands.
  const division = 4
  const phase = subdivisionPhase(beat.beat, division)
  const index = subdivisionIndex(beat.beat, division)
  const rightTurn = index % 2 === 0

  target.copy(performer.stanceLeft)
  targetB.copy(performer.stanceRight)
  updateFeet(performer.feet, beat, target, targetB, 0.5)

  poseStanding(pose, {
    pelvisY: BODY.hipY - Math.pow(beat.pulse, 2) * 0.02,
    footLeft: performer.feet.left,
    footRight: performer.feet.right,
    lean: 0.06,
    twist: Math.sin(beat.beat * Math.PI * 0.5) * 0.09,
  })

  const headY = CHENDA_Y + 0.3
  const strike = 1 - strikeEnvelope(phase)
  pose.handRight.set(
    0.12,
    headY + 0.1 + (rightTurn ? strike * 0.26 : 0.1),
    CHENDA_Z + 0.02,
  )
  pose.handLeft.set(
    -0.14,
    headY + 0.1 + (rightTurn ? 0.1 : strike * 0.26),
    CHENDA_Z + 0.04,
  )

  poseArms(pose, 0.85, 0.3)
  pose.headYaw = Math.sin(beat.beat * 0.8) * 0.12
  pose.headPitch = 0.26
}

const CHENDA_Y = 0.78
const CHENDA_Z = 0.3

/** The drum itself: the shell and its head. Belongs to nobody's hands. */
function drawChendaDrum(sink: FigureSink): void {
  target.set(0, CHENDA_Y, CHENDA_Z)
  targetB.set(0, CHENDA_Y + 0.3, CHENDA_Z)
  sink.bone(target, targetB, 0.19, CHENDA_WOOD)
  target.set(0, CHENDA_Y + 0.3, CHENDA_Z)
  targetB.set(0, CHENDA_Y + 0.312, CHENDA_Z)
  sink.bone(target, targetB, 0.195, HEAD)
}

function drawChenda(sink: FigureSink, pose: FigurePose): void {
  drawChendaDrum(sink)
  // Sling round the neck.
  target.set(0, CHENDA_Y + 0.3, CHENDA_Z)
  sink.bone(pose.neck, target, 0.012, HEAD)
  // Two short sticks.
  for (const hand of [pose.handLeft, pose.handRight]) {
    stickTip.set(hand.x * 0.4, hand.y - 0.16, hand.z + 0.04)
    sink.bone(hand, stickTip, 0.008, STICK)
  }
}

export type PerformersProps = {
  /** 0 = day, 1 = night. Dims the gear's indicator lights. */
  night: number
  /** Who is on stage, from `programme.ts`. */
  cast: readonly PerformerRole[]
  /** Tempo for the shared beat clock. */
  bpm: number
  /** 0..1 programme energy. */
  energy: number
  seed?: number
}

export default function Performers({
  night,
  cast,
  bpm,
  energy,
  seed = 1231,
}: PerformersProps) {
  // Six figures' worth of parts, plus headroom for every instrument on the
  // deck. Three draw calls for the whole band regardless of who is playing.
  const parts = useMemo(
    () => createFigureParts(6, { cylinders: 56, spheres: 14, boxes: 14 }),
    [],
  )

  const performers = useMemo(() => {
    const rng = createRng(seed)
    return ROLES.map<Performer>((role) => {
      const placement = PLACEMENTS[role]
      const stance = role === 'drummer' ? 0.28 : 0.13 + rng() * 0.05
      return {
        role,
        placement,
        pose: createPose(),
        palette: paletteFor(rng),
        feet: makeFootRig(stance),
        stanceLeft: new Vector3(stance, 0, rng() * 0.04),
        stanceRight: new Vector3(-stance, 0, -rng() * 0.04),
        phase: rng(),
      }
    })
  }, [seed])

  useEffect(() => parts.dispose, [parts])

  /**
   * The real people. They load after the world is up, so until they arrive --
   * and for good if they fail to -- `real` is null and the band is jointed.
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
        console.warn('[stage] real people did not load; keeping the built figures.', error)
      },
    )
    return () => {
      alive = false
    }
  }, [])
  const real = useMemo(() => (loaded ? createRealPerformers(loaded) : null), [loaded])
  useEffect(() => () => real?.set.dispose(), [real])

  /** The group the band is drawn in, and the camera brought into it. */
  const deck = useRef<Group>(null)
  const camLocal = useMemo(() => new Vector3(), [])

  useFrame((state) => {
    const now = state.clock.elapsedTime
    const beat = advanceBeatClock(now, bpm, energy)
    const sink = parts.sink
    parts.begin()

    /*
     * The camera, in the STAGE's own frame, by the scene graph: this group sits
     * inside the stage's placed-and-turned group inside the cluster offset, and
     * the inverse of its own world matrix undoes all three whatever they are.
     * Comparing `state.camera.position` against `PLACEMENTS` directly would be
     * the market's old bug -- every performer 1.7 km away, nobody ever real.
     */
    let near = false
    if (real && deck.current) {
      deck.current.updateWorldMatrix(true, false)
      deck.current.worldToLocal(camLocal.copy(state.camera.position))
      real.set.setFill(night)
      real.set.begin()
      near = true
    }

    for (const performer of performers) {
      if (!cast.includes(performer.role)) continue
      const { x, z, yaw, floor } = performer.placement
      sink.setPlacement(x, floor, z, yaw)

      // A real person on this spot, if they are near enough to be worth one.
      // When there is, the gear is still drawn and the jointed figure is not.
      const stoodIn =
        near &&
        real !== null &&
        Math.hypot(x - camLocal.x, z - camLocal.z) <= STAND_IN_RADIUS &&
        placeRealPerformer(real, performer.role, x, floor, z, yaw, beat.bar, beat.energy, now, KIT.seat)

      switch (performer.role) {
        case 'drummer':
          drawDrumKit(sink)
          if (stoodIn) break
          poseDrummer(performer, beat)
          writeFigure(sink, performer.pose, performer.palette)
          drawSticks(sink, performer.pose)
          break
        case 'guitarist':
          if (stoodIn) break
          poseGuitarist(performer, beat)
          writeFigure(sink, performer.pose, performer.palette)
          drawGuitar(sink, performer.pose)
          break
        case 'keyboardist':
          drawKeyboard(sink)
          if (stoodIn) break
          poseKeyboardist(performer, beat)
          writeFigure(sink, performer.pose, performer.palette)
          break
        case 'singer':
          drawMicStand(sink)
          if (stoodIn) break
          poseSinger(performer, beat)
          writeFigure(sink, performer.pose, performer.palette)
          break
        case 'dj':
          drawDjConsole(sink)
          if (stoodIn) break
          poseDj(performer, beat)
          writeFigure(sink, performer.pose, performer.palette)
          break
        case 'percussionist':
          if (stoodIn) {
            drawChendaDrum(sink)
            break
          }
          posePercussionist(performer, beat)
          writeFigure(sink, performer.pose, performer.palette)
          drawChenda(sink, performer.pose)
          break
      }
    }

    parts.end()
    if (near && real) real.set.end()
  })

  // The gear's own indicator lights: emissive, never a real light source.
  const gearGlow = useMemo(() => new Color(), [])
  gearGlow.setScalar(0.25 + 0.75 * night)

  return (
    <group ref={deck}>
      <primitive object={parts.group} />
      {/* Same group, same stage coordinates, as the figures they stand in for. */}
      {real && <primitive object={real.set.group} />}
      {cast.includes('dj') && (
        <mesh
          position={[
            PLACEMENTS.dj.x,
            PLACEMENTS.dj.floor + CONSOLE_TOP + 0.05,
            PLACEMENTS.dj.z + DECK_JOG_Z - 0.2,
          ]}
          rotation={[-1.2, 0, 0]}
        >
          <planeGeometry args={[0.26, 0.12]} />
          <meshBasicMaterial color={gearGlow} toneMapped={false} />
        </mesh>
      )}
    </group>
  )
}
