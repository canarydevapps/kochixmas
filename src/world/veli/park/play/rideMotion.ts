/**
 * How each ride moves, and where the rider's figure is, as pure functions of
 * the shared clock.
 *
 * Two clocks feed this, both in SERVER milliseconds (`serverNow()`):
 *   - `startMs`, when the rider's claim was granted (the room server stamps
 *     it), for anything one rider owns: a swing's pumping arc, a spring
 *     rider's bounce, a slide's climb-and-slide cycle;
 *   - `nowMs` itself, for anything two riders share: the seesaw's rocking and
 *     the merry-go-round's spin are functions of absolute time, so they never
 *     jump when one of two riders gets off, and every client draws the same
 *     plank angle from the same clock.
 *
 * Nothing accumulates; any frame can be drawn from the clock alone, which is
 * what keeps two machines in step.
 */

import type { PoseOverride } from '../../../people/realPlayer'
import { FORT, bezier2, chuteHeight } from '../site'
import { TAU, hash01, pendulumOmega } from '../animation'
import {
  CLIMBER,
  RIDE_S,
  ROCKER,
  ROUNDABOUT,
  SEESAW,
  SLIDE,
  SWING,
  headingToward,
  localDir,
  localHeading,
  localToWorld,
  type PlaySlot,
} from './slots'

/** Hip height of the "sit" clip over the figure's origin, share of its height (beach/swim.ts). */
export const SIT_HIP = 0.345

function smoothstep(x: number): number {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

/** 0..1: eases a ride in over its first seconds and out over its last. */
export function rideEnvelope(t: number, rampIn = 3, rampOut = 2.5, total = RIDE_S): number {
  if (t <= 0 || t >= total) return 0
  return smoothstep(t / rampIn) * smoothstep((total - t) / rampOut)
}

/* ------------------------------------------------------------ motions --- */

/** Widest arc a ridden swing reaches, radians (~41 degrees; 26 for a toddler bucket). */
export const RIDE_SWING_ARC = 0.72
export const RIDE_TOT_ARC = 0.45

/**
 * A ridden swing's angle about its top bar, `t` seconds into the go. A real
 * pendulum's period for that rope; the arc is pumped up over 4 s and allowed
 * to die down over the last 3, so it is at rest when the rider gets off.
 */
export function riderSwingAngle(t: number, rope: number, toddler: boolean): number {
  const arc = toddler ? RIDE_TOT_ARC : RIDE_SWING_ARC
  return arc * rideEnvelope(t, 4, 3) * Math.sin(pendulumOmega(rope) * t)
}

/** The seesaw's full stroke, radians: the plank's own stop on its tyres. */
export const RIDE_SEESAW_TILT = 0.28
/** One full up-and-down, seconds. */
export const SEESAW_PERIOD = 2.8

/**
 * A ridden seesaw's tilt (positive lifts the local +x end) at shared time
 * `nowMs`. Held near the ends (|sin|^0.6), the way children rest on the
 * ground and push off. One function of absolute time, so both riders, and
 * everyone watching, see the same plank.
 */
export function riderSeesawTilt(nowMs: number, pieceSeed: number): number {
  const phase = hash01(pieceSeed + 9.2) * TAU
  const cycle = (nowMs / 1000) % SEESAW_PERIOD
  const wave = Math.sin((TAU * cycle) / SEESAW_PERIOD + phase)
  return Math.sign(wave) * Math.pow(Math.abs(wave), 0.6) * RIDE_SEESAW_TILT
}

/** The merry-go-round's ridden speed, rad/s (about 13 rpm: brisk, not scary). */
export const RIDE_SPIN_RATE = 1.35

/** A ridden merry-go-round's rotation about its hub at shared time `nowMs`, radians in [0, TAU). */
export function riderSpin(nowMs: number, pieceSeed: number): number {
  const period = TAU / RIDE_SPIN_RATE
  const cycle = (nowMs / 1000) % period
  const a = (cycle * RIDE_SPIN_RATE + hash01(pieceSeed + 4.8) * TAU) % TAU
  return a < 0 ? a + TAU : a
}

/** A spring rider's tilt about its coil, `t` seconds in. Quick (about 0.9 Hz) and stiff. */
export function riderRockerTilt(t: number): number {
  return 0.24 * rideEnvelope(t, 1.5, 1.5) * Math.sin(5.6 * t)
}

/* -------------------------------------------------------- slide cycle --- */

/** One climb-and-slide on an open slide, seconds per leg. */
export const SLIDE_LEGS = { climb: 2.6, cross: 0.7, slide: 1.4, stand: 0.8, back: 2.5 } as const
export const SLIDE_CYCLE =
  SLIDE_LEGS.climb + SLIDE_LEGS.cross + SLIDE_LEGS.slide + SLIDE_LEGS.stand + SLIDE_LEGS.back

export type SlideLeg = 'climb' | 'cross' | 'slide' | 'stand' | 'back'

/**
 * Where on an open slide a rider is, `t` seconds into the go: local x, feet
 * (or seat) height, local z, which leg, and which way it faces (+1 along the
 * chute, -1 back). The cycle repeats for the whole go.
 */
export function slideAt(
  t: number,
  deck: number,
  reach: number,
  out: { x: number; y: number; z: number; leg: SlideLeg; dir: number },
): typeof out {
  let u = ((t % SLIDE_CYCLE) + SLIDE_CYCLE) % SLIDE_CYCLE
  const end = SLIDE.chuteStart + reach
  out.z = 0
  out.dir = 1
  if (u < SLIDE_LEGS.climb) {
    const k = u / SLIDE_LEGS.climb
    out.leg = 'climb'
    out.x = SLIDE.ladderFootX - 0.15 + (SLIDE.ladderTopX - SLIDE.ladderFootX + 0.15) * k
    out.y = deck * k
    return out
  }
  u -= SLIDE_LEGS.climb
  if (u < SLIDE_LEGS.cross) {
    const k = u / SLIDE_LEGS.cross
    out.leg = 'cross'
    out.x = SLIDE.ladderTopX + (SLIDE.chuteStart - SLIDE.ladderTopX) * k
    out.y = deck
    return out
  }
  u -= SLIDE_LEGS.cross
  if (u < SLIDE_LEGS.slide) {
    // Accelerating down the steep top, coasting out along the flat.
    const k = Math.sin((u / SLIDE_LEGS.slide) * (Math.PI / 2)) ** 1.3
    out.leg = 'slide'
    out.x = SLIDE.chuteStart + reach * k
    out.y = SLIDE.runOut + (deck - SLIDE.runOut) * Math.pow(1 - k, 1.7)
    return out
  }
  u -= SLIDE_LEGS.slide
  if (u < SLIDE_LEGS.stand) {
    out.leg = 'stand'
    out.x = end + 0.35
    out.y = 0
    return out
  }
  u -= SLIDE_LEGS.stand
  // Back round the side of the chute to the ladder, on the ground.
  const k = u / SLIDE_LEGS.back
  out.leg = 'back'
  out.dir = -1
  const fromX = end + 0.35
  const toX = SLIDE.ladderFootX - 0.15
  out.x = fromX + (toX - fromX) * k
  out.y = 0
  out.z = 0.95 * Math.sin(Math.PI * k)
  return out
}

/** One go down a fort tube: stand on the deck, slide the tube, stand, walk back, climb. */
export const TUBE_LEGS = { ready: 0.8, slide: 1.8, stand: 0.9, back: 2.6, climb: 1.6 } as const
export const TUBE_CYCLE = TUBE_LEGS.ready + TUBE_LEGS.slide + TUBE_LEGS.stand + TUBE_LEGS.back + TUBE_LEGS.climb

/* -------------------------------------------------------------- poses --- */

/**
 * Place a figure whose hip (at `hipUp` metres over its origin, in its own
 * frame) must land at (hx, hy, hz), leant `pitch` (+ forward) and facing
 * `heading`. Same construction as `beach/swim.ts`.
 */
export function placeByHip(
  out: PoseOverride,
  hx: number,
  hy: number,
  hz: number,
  hipUp: number,
  pitch: number,
  heading: number,
): PoseOverride {
  const fx = -Math.sin(heading)
  const fz = -Math.cos(heading)
  const fwd = hipUp * Math.sin(pitch)
  const up = hipUp * Math.cos(pitch)
  out.x = hx - fx * fwd
  out.z = hz - fz * fwd
  out.y = hy - up
  out.pitch = pitch
  out.heading = heading
  return out
}

function stand(out: PoseOverride, x: number, y: number, z: number, heading: number, clip: string, rate = 1): PoseOverride {
  out.clip = clip
  out.rate = rate
  out.x = x
  out.y = y
  out.z = z
  out.pitch = 0
  out.heading = heading
  return out
}

/** A seed per piece, for the shared motions' phases. */
export function pieceSeed(pieceId: string): number {
  let h = 0
  for (let i = 0; i < pieceId.length; i += 1) h = (h * 31 + pieceId.charCodeAt(i)) % 997
  return h
}

const tmp = { x: 0, y: 0, z: 0, leg: 'climb' as SlideLeg, dir: 1 }

/**
 * The rider's figure on `slot` at shared time `nowMs`, for a go that began at
 * `startMs`, for a figure `heightM` tall. WORLD frame. Writes `out`.
 */
export function ridePose(slot: PlaySlot, nowMs: number, startMs: number, heightM: number, out: PoseOverride): PoseOverride {
  const t = Math.max(0, (nowMs - startMs) / 1000)
  const hipUp = SIT_HIP * heightM
  const piece = { x: slot.pieceX, z: slot.pieceZ, yaw: slot.yaw }
  const yaw = slot.yaw
  const p = slot.p
  out.clip = 'sit'
  out.rate = 0.5

  switch (slot.kind) {
    case 'swing': {
      const a = riderSwingAngle(t, p.rope, p.toddler === 1)
      // Seat under the pivot, swung about local x: (0, -r cos a, -r sin a).
      const r = p.rope - SWING.seatTop
      const [ox, oz] = localDir(yaw, 0, -r * Math.sin(a))
      const [bx, bz] = localToWorld(piece, p.bayX, 0)
      // Facing local +z; the body turns with the chains, so a seat swung back leans it forward.
      return placeByHip(out, bx + ox, p.pivotY - r * Math.cos(a) + 0.02, bz + oz, hipUp, -0.1 + a, localHeading(yaw, 0, 1))
    }
    case 'seesaw': {
      const tilt = riderSeesawTilt(nowMs, pieceSeed(slot.pieceId))
      const sx = p.seatX
      const lx = sx * Math.cos(tilt) - SEESAW.seatTop * Math.sin(tilt)
      const ly = SEESAW.pivotY + sx * Math.sin(tilt) + SEESAW.seatTop * Math.cos(tilt)
      const [hx, hz] = localToWorld(piece, lx, 0)
      // Facing the fulcrum (and the handle); the plank tilts the body with it.
      return placeByHip(out, hx, ly, hz, hipUp, p.side * tilt, localHeading(yaw, -p.side, 0))
    }
    case 'roundabout': {
      const spin = riderSpin(nowMs, pieceSeed(slot.pieceId))
      // The deck turns by `spin` about +y (three's rotation-y); the place turns with it.
      const lx0 = Math.cos(p.phi) * p.r
      const lz0 = Math.sin(p.phi) * p.r
      const c = Math.cos(spin)
      const s = Math.sin(spin)
      const lx = lx0 * c + lz0 * s
      const lz = -lx0 * s + lz0 * c
      const [hx, hz] = localToWorld(piece, lx, lz)
      // Facing the hub, holding the bar.
      const [dx, dz] = localDir(yaw, -lx, -lz)
      return placeByHip(out, hx, ROUNDABOUT.pivotY + ROUNDABOUT.deckTop + 0.02, hz, hipUp, 0.08, headingToward(dx, dz))
    }
    case 'rocker': {
      const tilt = riderRockerTilt(t)
      const sx = ROCKER.saddleX
      const sy = ROCKER.saddleY
      const lx = p.lx + sx * Math.cos(tilt) - sy * Math.sin(tilt)
      const ly = ROCKER.pivotY + sx * Math.sin(tilt) + sy * Math.cos(tilt)
      const [hx, hz] = localToWorld(piece, lx, 0)
      // Facing the handle (+x); a tilt lifting the nose leans the rider back.
      return placeByHip(out, hx, ly, hz, hipUp, -tilt, localHeading(yaw, 1, 0))
    }
    case 'slide': {
      slideAt(t, p.deck, p.reach, tmp)
      const [x, z] = localToWorld(piece, tmp.x, tmp.z)
      const heading = localHeading(yaw, tmp.dir, 0)
      if (tmp.leg === 'slide') return placeByHip(out, x, tmp.y + 0.05, z, hipUp, -0.35, heading)
      if (tmp.leg === 'stand') return stand(out, x, 0, z, heading, 'cheer')
      return stand(out, x, tmp.y, z, heading, 'walk', tmp.leg === 'climb' ? 0.7 : 1)
    }
    case 'tube': {
      const tube = FORT.tubes[p.tube]
      const tower = FORT.towers[tube.tower]
      let u = t % TUBE_CYCLE
      if (u < TUBE_LEGS.ready) {
        const [x, z] = localToWorld(piece, tube.from[0], tube.from[1])
        const [dx, dz] = localDir(yaw, tube.control[0] - tube.from[0], tube.control[1] - tube.from[1])
        return stand(out, x, p.deck, z, headingToward(dx, dz), 'idle')
      }
      u -= TUBE_LEGS.ready
      if (u < TUBE_LEGS.slide) {
        const k = Math.sin((u / TUBE_LEGS.slide) * (Math.PI / 2)) ** 1.2
        const [px, pz] = bezier2(tube.from, tube.control, tube.to, k)
        const [nx, nz] = bezier2(tube.from, tube.control, tube.to, Math.min(1, k + 0.02))
        const [x, z] = localToWorld(piece, px, pz)
        const [dx, dz] = localDir(yaw, nx - px || 1e-6, nz - pz)
        return placeByHip(out, x, chuteHeight(k, p.deck) + 0.04, z, hipUp, -0.3, headingToward(dx, dz))
      }
      u -= TUBE_LEGS.slide
      const [ex, ez] = localToWorld(piece, tube.to[0], tube.to[1])
      if (u < TUBE_LEGS.stand) {
        const [dx, dz] = localDir(yaw, tube.to[0] - tube.control[0], tube.to[1] - tube.control[1])
        return stand(out, ex, 0, ez, headingToward(dx, dz), 'cheer')
      }
      u -= TUBE_LEGS.stand
      // Walk back under the tube to the tower's foot, then up its side.
      const foot: readonly [number, number] = [tube.from[0], tube.from[1]]
      if (u < TUBE_LEGS.back) {
        const k = u / TUBE_LEGS.back
        const [px, pz] = bezier2(tube.to, tube.control, foot, k)
        const [x, z] = localToWorld(piece, px, pz)
        const [nx, nz] = bezier2(tube.to, tube.control, foot, Math.min(1, k + 0.02))
        const [dx, dz] = localDir(yaw, nx - px, nz - pz || 1e-6)
        return stand(out, x, 0, z, headingToward(dx, dz), 'walk')
      }
      u -= TUBE_LEGS.back
      const k = Math.min(1, u / TUBE_LEGS.climb)
      const [x, z] = localToWorld(piece, foot[0], foot[1])
      const [dx, dz] = localDir(yaw, tower.lx - foot[0], tower.lz - foot[1] || 1e-6)
      return stand(out, x, p.deck * k, z, headingToward(dx, dz), 'walk', 0.7)
    }
    case 'climber': {
      // Up the ladder face (local -z), sit on the monkey bars, climb down.
      const h = p.height
      const cycle = 15
      const u = t % cycle
      const ladderZ = -CLIMBER.half - 0.12
      const faceLadder = localHeading(yaw, 0, 1)
      if (u < 3) {
        const [x, z] = localToWorld(piece, 0, ladderZ)
        return stand(out, x, (h - 0.6) * (u / 3), z, faceLadder, 'walk', 0.6)
      }
      if (u < 12) {
        // Sat up on the monkey bars, looking out over the park.
        const [x, z] = localToWorld(piece, 0, -0.3)
        return placeByHip(out, x, h + 0.04, z, hipUp, -0.05 + 0.04 * Math.sin(u * 1.3), localHeading(yaw, 0, -1))
      }
      const [x, z] = localToWorld(piece, 0, ladderZ)
      return stand(out, x, (h - 0.6) * (1 - (u - 12) / 3), z, faceLadder, 'walk', 0.6)
    }
    case 'sandpit': {
      // Sat in the sand facing the middle, leaning in to dig, rocking a little.
      const [x, z] = localToWorld(piece, Math.cos(p.phi) * p.r, Math.sin(p.phi) * p.r)
      const [dx, dz] = localDir(yaw, -Math.cos(p.phi), -Math.sin(p.phi))
      const dig = 0.25 + 0.12 * Math.sin(t * 2.4 + p.phi)
      return placeByHip(out, x, 0.06 + 0.02, z, hipUp, dig, headingToward(dx, dz))
    }
  }
}

/** A blank pose to write into. */
export function createRidePose(): PoseOverride {
  return { clip: 'sit', rate: 0.5, pitch: 0, heading: 0, x: 0, y: 0, z: 0 }
}
