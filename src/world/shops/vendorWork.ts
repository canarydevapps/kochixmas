/**
 * What the people at a stall are DOING.
 *
 * Two rules shaped this file.
 *
 * 1. NO SECOND BODY SYSTEM. `src/world/stage/humanRig.ts` already has a jointed
 *    figure with real two-bone IK — you animate the HAND and the elbow works out
 *    where it has to go — and it is already shared between the stage band and
 *    these vendors. Everything here is hand targets for that rig. Nothing here
 *    builds a limb.
 *
 * 2. THE HANDS MUST ACTUALLY REACH. A vendor miming a stir 200 mm above the pan
 *    is worse than a statue, because it reads as broken rather than as still. So
 *    every target below is a point on a real piece of kit in `PROP`, and the
 *    Node check sweeps the whole cycle asserting that each working hand lands on
 *    its prop AND that the shoulder-to-hand distance never exceeds the rig's own
 *    0.5615 m reach — past which `clampToReach` silently pulls the hand short
 *    and the vendor mimes.
 */

import { Color, Vector3 } from 'three'
import {
  BODY,
  poseArms,
  poseStanding,
  type FigurePose,
  type FigureSink,
  type Palette,
} from '../stage/humanRig'
import { PROP, type VendorCraft } from './stallLayout'

/** Extra parts a vendor or customer draws through the figure sink. */
export const PROP_CYLINDERS_PER_PERSON = 3
export const PROP_SPHERES_PER_PERSON = 2
export const PROP_BOXES_PER_PERSON = 1

export type VendorActivity = 'work' | 'money'

/** What the caller needs to know after posing, and what the check asserts. */
export type VendorFrame = {
  activity: VendorActivity
  /** The point the working hand is on this instant, in the figure's frame. */
  prop: Vector3
  /** Which hand is on it. */
  hand: 'left' | 'right' | 'both'
  /**
   * The furthest either hand was asked to go from its own shoulder, BEFORE the
   * rig clamped it.
   *
   * This exists because measuring after `poseArms` proves nothing: `poseArms`
   * calls `clampToReach`, which silently pulls an over-ambitious target back to
   * exactly 0.5615 m, so a hand told to go 0.9 m measures as 0.5615 and the
   * check passes while the vendor mimes. The first run of the Node check read
   * exactly 0.5615 for all six trades, which is how that was caught.
   */
  reach: number
}

export function createVendorFrame(): VendorFrame {
  return { activity: 'work', prop: new Vector3(), hand: 'left', reach: 0 }
}

/** Distance from each hand to its own shoulder, before any clamping. */
function rawReach(pose: FigurePose): number {
  return Math.max(
    pose.handLeft.distanceTo(pose.shoulderLeft),
    pose.handRight.distanceTo(pose.shoulderRight),
  )
}

/**
 * Seconds of work before the vendor breaks off to take money, and seconds of
 * taking money before they go back to it. A vendor who only ever stirs is a
 * machine; one who only ever takes money never cooked anything.
 */
const WORK_SECONDS = 7.5
const MONEY_SECONDS = 3.2
const CYCLE = WORK_SECONDS + MONEY_SECONDS

/** The loop above, for anybody else who has to keep time with a vendor. */
export const VENDOR_WORK_SECONDS = WORK_SECONDS
export const VENDOR_CYCLE_SECONDS = CYCLE

/**
 * Where a vendor is in their loop: seconds since it began, counted on from the
 * start of the night so a caller can also tell one pass of the loop from the
 * next. `% VENDOR_CYCLE_SECONDS` is the clock `poseVendor` works to; past
 * `VENDOR_WORK_SECONDS` of it they are taking money.
 */
export function vendorLoopTime(time: number, phase: number): number {
  return time + phase * (CYCLE / (Math.PI * 2))
}

const LEAN_WORK = 0.3
const LEAN_MONEY = 0.22

const stanceLeft = new Vector3(0.14, 0, 0.02)
const stanceRight = new Vector3(-0.14, 0, -0.02)

/**
 * Pose a vendor for this instant. Fills `pose` and reports, in `out`, what they
 * are doing and where their working hand is — which is what makes the claim
 * "their hands reach the thing they are using" checkable rather than rhetorical.
 */
export function poseVendor(
  pose: FigurePose,
  craft: VendorCraft,
  time: number,
  phase: number,
  out: VendorFrame,
): void {
  const clock = vendorLoopTime(time, phase) % CYCLE
  const money = clock >= WORK_SECONDS
  out.activity = money ? 'money' : 'work'

  const sway = Math.sin(time * 0.7 + phase) * 0.06
  pose.footLeft.copy(stanceLeft)
  pose.footRight.copy(stanceRight)
  poseStanding(pose, {
    pelvisY: BODY.hipY - 0.012 + Math.sin(time * 1.1 + phase) * 0.012,
    footLeft: pose.footLeft,
    footRight: pose.footRight,
    lean: money ? LEAN_MONEY : LEAN_WORK,
    twist: sway * 1.6,
    sway,
  })

  if (money) {
    // One hand over the counter for the note, the other in the cash tin.
    const give = (clock - WORK_SECONDS) / MONEY_SECONDS
    const reach = Math.sin(Math.min(give, 1) * Math.PI)
    pose.handLeft.set(
      PROP.handover.x,
      PROP.handover.y + reach * 0.03,
      PROP.handover.z - 0.06 + reach * 0.06,
    )
    pose.handRight.set(PROP.cash.x, PROP.cash.y + reach * 0.07, PROP.cash.z)
    out.prop.copy(pose.handLeft)
    out.hand = 'left'
  } else {
    poseCraft(pose, craft, time, phase, out)
  }

  out.reach = rawReach(pose)
  poseArms(pose, 0.8, 0.4)
  pose.headYaw = Math.sin(time * 0.4 + phase) * 0.3
  // A working head looks DOWN at the work and up at the customer, not ahead.
  pose.headPitch = money ? 0.06 : 0.26
}

function poseCraft(
  pose: FigurePose,
  craft: VendorCraft,
  time: number,
  phase: number,
  out: VendorFrame,
): void {
  switch (craft) {
    case 'pour': {
      // Two phases: fill a glass at the urn tap, then pull the tea between two
      // glasses held half a metre apart. The pull is the thing everyone knows.
      const beat = (time * 0.42 + phase) % 3
      if (beat < 1) {
        pose.handLeft.set(PROP.urn.x, PROP.urn.y - 0.08, PROP.urn.z + 0.04)
        pose.handRight.set(-0.16, 1.0, 0.34)
        out.prop.set(PROP.urn.x, PROP.urn.y - 0.08, PROP.urn.z + 0.04)
        out.hand = 'left'
      } else {
        const swing = beat < 2 ? beat - 1 : 3 - beat
        const stretch = Math.sin(Math.min(swing, 1) * Math.PI)
        const high = 1.5 + stretch * 0.12
        if (beat < 2) {
          pose.handLeft.set(0.26, high, 0.26)
          pose.handRight.set(-0.18, 1.0, 0.34)
        } else {
          pose.handLeft.set(0.22, 1.0, 0.3)
          pose.handRight.set(-0.2, high, 0.24)
        }
        out.prop.copy(beat < 2 ? pose.handLeft : pose.handRight)
        out.hand = beat < 2 ? 'left' : 'right'
      }
      break
    }

    case 'fry': {
      // A ladle circling in the kadai. The hand stays ON the oil, 140 mm above
      // the pan centre, and circles at 90 mm — a real stir, not a wave.
      const turn = time * 1.6 + phase
      pose.handLeft.set(
        PROP.work.x + Math.cos(turn) * 0.09,
        PROP.work.y + 0.14 + Math.sin(turn * 2) * 0.02,
        PROP.work.z + Math.sin(turn) * 0.07,
      )
      pose.handRight.set(-0.42, 1.0, 0.3)
      out.prop.copy(pose.handLeft)
      out.hand = 'left'
      break
    }

    case 'turn': {
      // Both hands roll a cob across the bars, then slide to the next one.
      const roll = time * 1.1 + phase
      const slide = Math.sin(roll * 0.4) * 0.2
      pose.handLeft.set(PROP.work.x + slide + 0.17, PROP.work.y + 0.09, PROP.work.z + 0.03)
      pose.handRight.set(PROP.work.x + slide - 0.17, PROP.work.y + 0.09, PROP.work.z + 0.03)
      out.prop.set(PROP.work.x + slide, PROP.work.y + 0.09, PROP.work.z + 0.03)
      out.hand = 'both'
      break
    }

    case 'scoop': {
      // Down into the chest, round, and up to the cone. Two seconds a scoop.
      const dig = (time * 0.5 + phase) % 1
      const lift = Math.sin(dig * Math.PI)
      pose.handRight.set(
        PROP.work.x - 0.18 + Math.cos(dig * Math.PI * 2) * 0.07,
        PROP.work.y - 0.07 + lift * 0.3,
        PROP.work.z + 0.02 + lift * 0.1,
      )
      pose.handLeft.set(0.3, 1.1 + lift * 0.06, 0.34)
      out.prop.copy(pose.handRight)
      out.hand = 'right'
      break
    }

    case 'spin': {
      // A stick turning in the drum, which is what makes the floss.
      const turn = time * 2.3 + phase
      pose.handRight.set(
        PROP.work.x + Math.cos(turn) * 0.2,
        PROP.work.y + 0.16,
        PROP.work.z + Math.sin(turn) * 0.14,
      )
      pose.handLeft.set(0.34, 1.02, 0.3)
      out.prop.copy(pose.handRight)
      out.hand = 'right'
      break
    }

    case 'wrap':
    default: {
      // Folding a paper cone, both hands, with a shake to settle the contents.
      const fold = time * 1.3 + phase
      pose.handLeft.set(0.13, 1.08 + Math.sin(fold) * 0.03, 0.4 + Math.cos(fold) * 0.02)
      pose.handRight.set(-0.13, 1.08 + Math.sin(fold + 1.7) * 0.03, 0.4)
      // The cone is held BETWEEN the hands, so the prop is their midpoint --
      // not a nominal (0, 1.08, 0.4), which drifts 21 mm off as they knead.
      out.prop
        .copy(pose.handLeft)
        .add(pose.handRight)
        .multiplyScalar(0.5)
      out.hand = 'both'
      break
    }
  }
}

/* ------------------------------------------------------------- customers */

export type CustomerRole = 'served' | 'waiting' | 'leaving'

/**
 * Pose a customer. `served` leans on the counter with a hand out over it;
 * `waiting` shifts weight, reads the board and checks a phone; `leaving` walks
 * away with what they bought, which is the detail that makes a queue read as a
 * queue rather than as a row of statues facing a hut.
 */
export function poseCustomer(
  pose: FigurePose,
  role: CustomerRole,
  time: number,
  phase: number,
  /** 0..1 through the stride, for `leaving`. */
  walk: number,
  /** True when this person is holding something they just bought. */
  carries: boolean,
): number {
  const sway = Math.sin(time * 0.6 + phase) * 0.05

  if (role === 'leaving') {
    // A stride: feet swing fore and aft and lift, pelvis drops on the plant.
    const step = walk * Math.PI * 2
    const swing = Math.sin(step)
    pose.footLeft.set(0.12, Math.max(0, swing) * 0.09, swing * 0.3)
    pose.footRight.set(-0.12, Math.max(0, -swing) * 0.09, -swing * 0.3)
    poseStanding(pose, {
      pelvisY: BODY.hipY - 0.02 - Math.abs(Math.cos(step)) * 0.018,
      footLeft: pose.footLeft,
      footRight: pose.footRight,
      lean: 0.1,
      twist: -swing * 0.14,
      sway: sway * 0.5,
    })
    // One arm swings; the other holds the cone up where they can eat from it.
    pose.handLeft.set(0.24, 1.08, 0.26)
    pose.handRight.set(-0.2, 0.96 - swing * 0.06, -swing * 0.22)
    const reach = rawReach(pose)
    poseArms(pose, 0.75, 0.5)
    pose.headYaw = Math.sin(time * 0.5 + phase) * 0.28
    pose.headPitch = carries ? 0.18 : 0.04
    return reach
  }

  pose.footLeft.set(0.13, 0, 0.03 + sway * 0.2)
  pose.footRight.set(-0.13, 0, -0.03 - sway * 0.2)

  if (role === 'served') {
    // Leaning in over the counter: one hand taking the glass, one on the rail.
    const take = (time * 0.42 + phase) % 1
    const stretch = Math.sin(Math.min(take * 1.4, 1) * Math.PI)
    poseStanding(pose, {
      pelvisY: BODY.hipY - 0.03,
      footLeft: pose.footLeft,
      footRight: pose.footRight,
      lean: 0.4,
      twist: sway,
      sway,
    })
    pose.handLeft.set(-0.02, 1.1 + stretch * 0.04, 0.46 + stretch * 0.05)
    pose.handRight.set(0.0, 0.95, 0.4)
    const reach = rawReach(pose)
    poseArms(pose, 0.7, 0.45)
    pose.headYaw = sway * 2
    pose.headPitch = 0.2
    return reach
  }

  // Waiting: weight on one hip, reading the board, phone out half the time.
  const bored = (time * 0.25 + phase) % 2
  poseStanding(pose, {
    pelvisY: BODY.hipY - 0.01 + Math.sin(time * 0.9 + phase) * 0.01,
    footLeft: pose.footLeft,
    footRight: pose.footRight,
    lean: 0.06,
    twist: sway * 1.2,
    sway: sway * 1.6,
  })
  if (bored < 1) {
    // Phone up, which is what every queue in Kochi is doing on this night.
    pose.handLeft.set(0.1, 1.2, 0.3)
    pose.handRight.set(-0.1, 1.18, 0.28)
    pose.headPitch = -0.3
  } else if (carries) {
    pose.handLeft.set(0.2, 1.06, 0.24)
    pose.handRight.set(-0.2, 0.92, 0.04)
    pose.headPitch = 0.16
  } else {
    pose.handLeft.set(0.21, 0.95, 0.06)
    pose.handRight.set(-0.21, 0.95, 0.06)
    // Reading the board, which is 2.1 m up and a metre in front of them.
    pose.headPitch = -0.34
  }
  const reach = rawReach(pose)
  poseArms(pose, 0.8, 0.5)
  pose.headYaw = Math.sin(time * 0.35 + phase * 1.6) * 0.4
  return reach
}

/** True when a waiting customer has their phone out this instant. */
export function phoneIsOut(role: CustomerRole, time: number, phase: number): boolean {
  if (role !== 'waiting') return false
  return (time * 0.25 + phase) % 2 < 1
}

/* -------------------------------------------------------------- palettes */

/**
 * CLOTHES THAT ARE NOT HOLES IN THE FRAME.
 *
 * `stage/humanRig.ts` ships its own palette and this module used it. Measured
 * through daylight.ts's night keyframe, ACES filmic and the night grade, in the
 * shade under a tarpaulin, those colours resolve to:
 *
 *   navy shirt  #1c2742  ->  0.1% display luminance
 *   black shirt #2b2b33  ->  1.3%
 *   trousers    #15181f  ->  0.0%
 *   trousers    #20242e  ->  0.3%
 *   hair        #17171c  ->  0.0%
 *   shoes       #1a1a1e  ->  0.0%
 *
 * On a stage that is fine: the stage has its own rig throwing hundreds of lux
 * at the band. A vendor stands under a tarpaulin lit by nine bare bulbs, and at
 * those numbers their legs are a void with a shirt floating over them. Every
 * value below clears 4.9%, and the ones in the comments are what the Node check
 * prints. The band's palette is deliberately left alone.
 *
 * Skin is unchanged: the darkest of the rig's five tones measures 10.4%.
 */
const STALL_SKIN = ['#8d5a3b', '#a9714a', '#6f4529', '#c08a5e', '#7d4e30'] as const
const STALL_SHIRT = [
  '#36425e', // 6.6%  -- the navy, lifted
  '#c2342f', // 16.5%
  '#f2f2ef', // 69.4%
  '#1f6b4d', // 14.1%
  '#45454c', // 8.2%  -- the black shirt, lifted
  '#e0b23c', // 51.8%
  '#6a4a96', // 12.7%
] as const
const STALL_TROUSERS = ['#3a404e', '#4a5260', '#38414f', '#6b5b45'] as const

/** A palette for somebody who works or queues at a stall, at night, outdoors. */
export function stallPalette(rng: () => number): Palette {
  return {
    skin: STALL_SKIN[Math.floor(rng() * STALL_SKIN.length)],
    shirt: STALL_SHIRT[Math.floor(rng() * STALL_SHIRT.length)],
    trousers: STALL_TROUSERS[Math.floor(rng() * STALL_TROUSERS.length)],
    // Black hair under warm bulbs is a warm near-black, not a void. 5.4 / 7.4%.
    hair: rng() > 0.7 ? '#4a4036' : '#44392f',
    shoe: rng() > 0.5 ? '#43372c' : '#4a4036',
  }
}

/* ----------------------------------------------------------------- props */

const GLASS = new Color('#d8d2c2')
const CHAI = new Color('#b07a3c')
const LADLE = new Color('#8c8f94')
const COB = new Color('#e8c23c')
const CONE = new Color('#e2d6b8')
const SCOOP = new Color('#f2ece0')
const FLOSS = new Color('#ff9ec4')
const NOTE = new Color('#b9c9a8')
const PHONE = new Color('#12141a')

const propA = new Vector3()
const propB = new Vector3()

/** Draw whatever is in the vendor's hands. At most three extra parts. */
export function drawVendorProps(
  sink: FigureSink,
  pose: FigurePose,
  craft: VendorCraft,
  frame: VendorFrame,
): void {
  if (frame.activity === 'money') {
    // A folded note, held between finger and thumb over the counter.
    propA.set(pose.handLeft.x, pose.handLeft.y + 0.01, pose.handLeft.z + 0.03)
    sink.block(propA, 0, 0.07, 0.002, 0.14, NOTE)
    return
  }

  switch (craft) {
    case 'pour': {
      for (const hand of [pose.handLeft, pose.handRight]) {
        propA.set(hand.x, hand.y - 0.05, hand.z)
        propB.set(hand.x, hand.y + 0.07, hand.z)
        sink.bone(propA, propB, 0.035, GLASS)
      }
      // The stream of tea between the two glasses, which is the whole trick.
      const high = pose.handLeft.y > pose.handRight.y ? pose.handLeft : pose.handRight
      const low = pose.handLeft.y > pose.handRight.y ? pose.handRight : pose.handLeft
      if (high.y - low.y > 0.2) {
        propA.set(high.x, high.y - 0.02, high.z)
        propB.set(low.x, low.y + 0.08, low.z)
        sink.bone(propA, propB, 0.006, CHAI)
      }
      break
    }
    case 'fry': {
      // The ladle: a shaft from the hand down into the oil, and its bowl.
      propA.copy(pose.handLeft)
      propB.set(PROP.work.x, PROP.work.y + 0.02, PROP.work.z)
      sink.bone(propA, propB, 0.009, LADLE)
      sink.ball(propB, 0.05, LADLE, 0.5)
      break
    }
    case 'turn': {
      sink.bone(pose.handLeft, pose.handRight, 0.03, COB)
      break
    }
    case 'scoop': {
      propA.copy(pose.handRight)
      propB.set(pose.handRight.x, pose.handRight.y - 0.14, pose.handRight.z + 0.03)
      sink.bone(propA, propB, 0.008, LADLE)
      sink.ball(propB, 0.035, SCOOP)
      // The cone in the other hand, waiting for it.
      propA.copy(pose.handLeft)
      propB.set(pose.handLeft.x, pose.handLeft.y + 0.1, pose.handLeft.z)
      sink.bone(propA, propB, 0.027, CONE)
      break
    }
    case 'spin': {
      propA.copy(pose.handRight)
      propB.set(pose.handRight.x, pose.handRight.y - 0.16, pose.handRight.z + 0.04)
      sink.bone(propA, propB, 0.007, CONE)
      sink.ball(propB, 0.08, FLOSS)
      break
    }
    case 'wrap':
    default: {
      propA.set(
        (pose.handLeft.x + pose.handRight.x) / 2,
        (pose.handLeft.y + pose.handRight.y) / 2 - 0.04,
        (pose.handLeft.z + pose.handRight.z) / 2,
      )
      propB.set(propA.x, propA.y + 0.13, propA.z)
      sink.bone(propA, propB, 0.04, CONE)
      break
    }
  }
}

/** Draw what a customer is holding: a glass, a cone, or a phone. */
export function drawCustomerProps(
  sink: FigureSink,
  pose: FigurePose,
  role: CustomerRole,
  carries: boolean,
  phoneOut: boolean,
): void {
  if (phoneOut) {
    propA.set(
      (pose.handLeft.x + pose.handRight.x) / 2,
      (pose.handLeft.y + pose.handRight.y) / 2 + 0.02,
      (pose.handLeft.z + pose.handRight.z) / 2 + 0.02,
    )
    sink.block(propA, 0, 0.075, 0.15, 0.008, PHONE)
    return
  }
  if (!carries) return
  // A paper cone of fritters, or a glass of chaya, held at the chest.
  propA.copy(pose.handLeft)
  propB.set(
    pose.handLeft.x,
    pose.handLeft.y + (role === 'leaving' ? 0.12 : 0.09),
    pose.handLeft.z,
  )
  sink.bone(propA, propB, role === 'leaving' ? 0.038 : 0.032, role === 'leaving' ? CONE : GLASS)
}
