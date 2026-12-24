/**
 * THE PEOPLE AT THE STALLS, AS REAL PEOPLE.
 *
 * `stallPeople.ts` decides who is at a pitch, where they stand and which way
 * they face, and `vendorWork.ts` decides what they are doing. Neither changes.
 * This file is the last step for the people near the camera: instead of the
 * jointed figure from `stage/humanRig`, the same spot, heading and activity is
 * shown by a scanned, motion-captured person (`people/standIns.ts`).
 *
 * WHAT EACH ACTIVITY IS SHOWN WITH. There is no clip of somebody frying
 * banana fritters, so the choice is which captured motion reads as the same
 * moment from across a counter:
 *
 *   vendor, working        `idle` or `idle2`  on their feet behind the worktop
 *   vendor, taking money   `talk`             turned to the customer, hands moving
 *   vendor, calling out    `wave`             once in a few loops, to the lane
 *   customer being served  `talk` (some `idle2`)
 *   customer waiting       `phone` while `phoneIsOut`, else `idle` / `idle2`
 *   customer leaving       `walk`, paced by the ground they actually cover
 *
 * WHAT IS LOST, said plainly: the things in their hands. The ladle, the tea
 * glasses, the note and the phone were drawn on the jointed figure's hand
 * joints, and a captured figure is skinned on the GPU, so the CPU does not know
 * where its hands are. A real person stands in with empty hands; the kit on the
 * worktop is part of the baked market and is untouched.
 *
 * FRAME. Veli survey metres, exactly the numbers `PersonSpec` carries, because
 * the group is mounted inside `<group name="stalls">` beside the figures it
 * replaces. Nothing here converts anything.
 */

import type { People } from '../people/assets'
import { StandIns, hash01, type StandIn } from '../people/standIns'
import type { StallBuild } from './stallBuild'
import {
  VENDOR_CYCLE_SECONDS,
  VENDOR_WORK_SECONDS,
  phoneIsOut,
  vendorLoopTime,
  type CustomerRole,
} from './vendorWork'

/**
 * How near the camera a person at a stall has to be to get a real body, metres.
 *
 * Tighter than the walking crowd's 34 m, on purpose. A vendor is seen over a
 * counter and under a tarpaulin, so half of them is hidden to begin with, and
 * at 28 m what is left is about forty pixels of torso; the jointed figure is
 * indistinguishable there and costs a thirtieth of the triangles.
 */
export const STALL_REAL_RADIUS = 28

/** People a pitch is numbered for: the vendor, then up to three customers. */
const KEYS_PER_STALL = 4

/**
 * How many different figures the market is cast from.
 *
 * Every figure type in use is a draw call, so this is the ceiling on what the
 * real people at the stalls can cost: eight, plus one for their shadows,
 * however many figures `public/people` ships. Eight and not fewer because that
 * is two pitches' worth: a vendor, their queue, and the vendor and queue next
 * door can then all be different people.
 */
export const STALL_CAST_SIZE = KEYS_PER_STALL * 2

/** Seconds into the working stretch that a vendor who is going to call out, does. */
const CALL_AT = 1.6
/** How many loops in a hundred a vendor spends part of calling to the lane. */
const CALL_CHANCE = 0.34

export type RealStallPeople = {
  set: StandIns
  /** Parallel to `market.vendors` and `market.customers`. */
  vendors: StandIn[]
  customers: StandIn[]
}

/**
 * A body for everybody who could be at a pitch. Built once, when the real
 * people have loaded.
 *
 * NEIGHBOURS ARE DIFFERENT PEOPLE by construction: a pitch's four people are
 * numbered consecutively and the next pitch carries on from there, and
 * `StandIns.cast` gives consecutive numbers different avatar types. So the
 * vendor, their queue, and the vendor and queue of the pitch next door are
 * eight different figures.
 */
export function createRealStallPeople(people: People, market: StallBuild): RealStallPeople {
  // The cast: adults only, women and men turn about in roster order, so the
  // market is not all one sex whichever figures happen to be listed first.
  const adults = people.avatars.filter((avatar) => !avatar.child)
  const women = adults.filter((avatar) => avatar.sex === 'f')
  const men = adults.filter((avatar) => avatar.sex === 'm')
  const cast = new Set<string>()
  for (let i = 0; cast.size < STALL_CAST_SIZE && (i < women.length || i < men.length); i++) {
    if (i < women.length) cast.add(women[i].id)
    if (i < men.length && cast.size < STALL_CAST_SIZE) cast.add(men[i].id)
  }

  // At most twenty-four people are ever posed (`FIGURE_BUDGET`) and the casting
  // spreads them evenly, so eight of one type is more than it can ask for and
  // `place` never refuses in practice.
  const set = new StandIns(people, {
    pick: (avatar) => cast.has(avatar.id),
    capacityPerAvatar: 8,
  })
  return {
    set,
    vendors: market.vendors.map((vendor) => set.cast(vendor.stall * KEYS_PER_STALL)),
    customers: market.customers.map((customer) =>
      set.cast(customer.stall * KEYS_PER_STALL + 1 + customer.station),
    ),
  }
}

/**
 * The clip a vendor is shown with at this instant. Keeps `poseVendor`'s time:
 * the same seven and a half seconds at the work and the same three taking
 * money, so the jointed vendor two pitches further out is doing the same thing.
 *
 * @param waveSeconds how long this vendor's own wave lasts (it differs by sex)
 */
export function vendorClip(
  time: number,
  phase: number,
  key: number,
  waveSeconds: number,
): 'idle' | 'idle2' | 'talk' | 'wave' {
  const loop = vendorLoopTime(time, phase)
  const pass = Math.floor(loop / VENDOR_CYCLE_SECONDS)
  const clock = loop - pass * VENDOR_CYCLE_SECONDS
  if (clock >= VENDOR_WORK_SECONDS) return 'talk'

  const calls = hash01(key * 3.7 + pass, 2) < CALL_CHANCE
  const callEnds = CALL_AT + Math.min(waveSeconds, VENDOR_WORK_SECONDS - CALL_AT - 0.4)
  if (calls && clock >= CALL_AT && clock < callEnds) return 'wave'
  return hash01(key, 1) < 0.55 ? 'idle2' : 'idle'
}

/** The clip a customer is shown with at this instant. */
export function customerClip(
  role: CustomerRole,
  time: number,
  phase: number,
  key: number,
): 'idle' | 'idle2' | 'talk' | 'phone' | 'walk' {
  if (role === 'leaving') return 'walk'
  if (role === 'served') return hash01(key, 3) < 0.7 ? 'talk' : 'idle2'
  if (phoneIsOut(role, time, phase)) return 'phone'
  return hash01(key, 4) < 0.5 ? 'idle' : 'idle2'
}

/** Stand the vendor of pitch `which` at their counter. False: draw the figure. */
export function placeRealVendor(
  real: RealStallPeople,
  which: number,
  x: number,
  z: number,
  yaw: number,
  time: number,
  phase: number,
): boolean {
  const who = real.vendors[which]
  if (who === undefined) return false
  const wave = real.set.clipOf(who, 'wave')
  const name = vendorClip(time, phase, which, wave ? wave.duration : 0)
  // A wave starts at its first frame when it comes on; everything else loops.
  return real.set.place(who, x, 0, z, yaw, name, time, name === 'wave' ? 'start' : undefined)
}

/**
 * Stand one customer in the queue, or walk them round the leaver's circuit.
 *
 * @param walked metres the leaver has covered since the night began; their
 *               stride is paced by it, so the feet grip the ground at whatever
 *               speed the circuit is taking them. Ignored for anybody standing.
 */
export function placeRealCustomer(
  real: RealStallPeople,
  which: number,
  role: CustomerRole,
  x: number,
  z: number,
  yaw: number,
  time: number,
  phase: number,
  walked: number,
): boolean {
  const who = real.customers[which]
  if (who === undefined) return false
  const name = customerClip(role, time, phase, which)
  if (name !== 'walk') return real.set.place(who, x, 0, z, yaw, name, time)

  const walk = real.set.clipOf(who, 'walk')
  if (walk === null || walk.speed <= 0) return false
  // The clip covers `speed * scale` metres a second at normal rate, so this
  // many seconds of it covers exactly the ground walked.
  return real.set.place(who, x, 0, z, yaw, name, time, walked / (walk.speed * who.scale))
}
