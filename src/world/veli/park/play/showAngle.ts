/**
 * THE SHOW ANGLE: one fixed, well-chosen camera per play slot.
 *
 * While a visitor plays, the lens does not follow or trail them; it shows the
 * whole ride from a 3/4 view a little above (20-30 degrees down), far enough
 * back to frame all of the motion (a swing's arc, a slide's ladder, chute and
 * walk back, both towers and the tube of the fort), from the open side of the
 * piece: no tower roof, canopy, tree crown or tube between the lens and the
 * rider at any moment of the go. The owner's words: "show in an angle only
 * which clearly, properly visible, all games".
 *
 * Chosen here, once per slot, by search: every yaw round the piece (10 degree
 * steps) at three pitches; the boom from the size of the motion and the lens
 * (the rider's whole path inside the middle 70% of a 55 degree view); each
 * candidate ray-marched against the park's tall things from the rider's head
 * and chest at every sampled moment of the go. Of the candidates that see the
 * head at EVERY moment, the one that also sees the chest most often wins,
 * nearest a 3/4 view of the rider's face. The test re-checks every slot.
 *
 * WORLD metres throughout (the frame `slots.ts` and the player use); the
 * park's own tables are in the Veli survey frame and are carried over here.
 * No three.js: tested in node.
 */

import type { PoseOverride } from '../../../people/realPlayer'
import { VELI_TO_WORLD } from '../../frame'
import { RAIN_TREE_AT, TREE } from '../outline'
import { parkPlanting } from '../planting'
import { CANOPIES, FORT, bezier2, canopyClearanceAt, chuteHeight, equipmentById } from '../site'
import { createRidePose, ridePose, routineOf } from './rideMotion'
import { PLAY_SLOTS, RIDE_S, localToWorld, type PlaySlot } from './slots'

/** The lens the show angle is framed for: the follow camera's 55 degree vertical field. */
export const SHOW_FOV = (55 * Math.PI) / 180
/** The rider's path stays inside this share of the view, each way from the middle. */
export const SHOW_FRAME = 0.7
/** A height the framing is worked out for (the tallest a visitor can be). */
export const SHOW_BODY = 1.9
/** Drag about the show angle: this far each way, then it springs back. */
export const SHOW_ORBIT = (25 * Math.PI) / 180
export const SHOW_PITCHES = [0.42, 0.36, 0.5] as const
/** How far round from face-on the view prefers to be: a 3/4 view. */
export const SHOW_THREE_QUARTER = 0.7

export type ShowAngle = {
  /** The point the lens looks at, WORLD. */
  aim: readonly [number, number, number]
  /** Camera yaw (the controller's: the lens looks along (-sin, 0, -cos)). */
  yaw: number
  /** Radians down from level. */
  pitch: number
  /** Boom, metres. */
  distance: number
  /** Share of the sampled moments the rider's chest was in clear view (the head always is). */
  chestSeen: number
}

/* ------------------------------------------------------------ occluders --- */

type Cyl = { k: 'cyl'; x: number; z: number; r: number; y0: number; y1: number }
type Ell = { k: 'ell'; x: number; y: number; z: number; rx: number; ry: number }
/** A box turned by `yaw` about +y (`site.toWorld` convention). */
type Box = { k: 'box'; x: number; y: number; z: number; hx: number; hy: number; hz: number; c: number; s: number }
/** A tube slide segment, open along the top (structures.tubeSlide): blocks only below its wall tops. */
type Tube = { k: 'tube'; ax: number; ay: number; az: number; bx: number; by: number; bz: number; r: number }
type Occluder = Cyl | Ell | Box | Tube

const W = (x: number, z: number): [number, number] => [x + VELI_TO_WORLD[0], z + VELI_TO_WORLD[1]]

let occluders: Occluder[] | null = null

/** The park's tall things, as simple solids, WORLD. Built once. */
export function showOccluders(): readonly Occluder[] {
  if (occluders !== null) return occluders
  const out: Occluder[] = []
  for (const c of CANOPIES) {
    const [x, z] = W(c.x, c.z)
    out.push({ k: 'cyl', x, z, r: c.radius, y0: c.eaves - 0.15, y1: c.eaves + c.rise })
  }
  const plan = parkPlanting()
  for (const t of plan.trees) {
    const [x, z] = W(t.x, t.z)
    out.push({ k: 'ell', x, y: t.crownY, z, rx: Math.max(t.crownSX, t.crownSZ), ry: t.crownSY * (t.column ? 0.55 : 1) })
    out.push({ k: 'cyl', x, z, r: 0.14, y0: 0, y1: t.crownY })
  }
  for (const p of plan.palms) {
    const [x, z] = W(p.x, p.z)
    out.push({ k: 'ell', x, y: p.height - 0.2, z, rx: 2.0, ry: 0.8 })
  }
  {
    const [x, z] = W(TREE.x, TREE.z)
    out.push({ k: 'cyl', x, z, r: 2.2, y0: 0, y1: TREE.rimHeightMin })
  }
  const fort = equipmentById('play-fort')
  if (fort) {
    const c = Math.cos(fort.yaw)
    const s = Math.sin(fort.yaw)
    for (const tower of FORT.towers) {
      const eaves = tower.deck + FORT.roofClear
      const [x, z] = localToWorld(fort, tower.lx, tower.lz)
      const roofHalf = tower.half * 1.17
      out.push({ k: 'box', x, y: eaves + FORT.roofRise / 2, z, hx: roofHalf, hy: FORT.roofRise / 2 + 0.06, hz: roofHalf, c, s })
      out.push({ k: 'box', x, y: tower.deck, z, hx: tower.half + 0.08, hy: 0.06, hz: tower.half + 0.08, c, s })
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const [px, pz] = localToWorld(fort, tower.lx + sx * tower.half, tower.lz + sz * tower.half)
          out.push({ k: 'cyl', x: px, z: pz, r: 0.08, y0: 0, y1: eaves })
        }
      }
    }
    for (const tube of FORT.tubes) {
      const deck = FORT.towers[tube.tower].deck
      const pt = (t: number): [number, number, number] => {
        const [lx, lz] = bezier2(tube.from, tube.control, tube.to, t)
        const [x, z] = localToWorld(fort, lx, lz)
        return [x, chuteHeight(t, deck - 0.1, 0.32) + tube.radius, z]
      }
      for (let i = 0; i < 12; i++) {
        const a = pt(i / 12)
        const b = pt((i + 1) / 12)
        out.push({ k: 'tube', ax: a[0], ay: a[1], az: a[2], bx: b[0], by: b[1], bz: b[2], r: tube.radius })
      }
    }
  }
  occluders = out
  return out
}

/** Under the rain tree's crown and up in it: the crown is solid to a lens. */
function inCrown(x: number, y: number, z: number): boolean {
  const vx = x - VELI_TO_WORLD[0]
  const vz = z - VELI_TO_WORLD[1]
  if (Math.hypot(vx - RAIN_TREE_AT.x, vz - RAIN_TREE_AT.z) > TREE.halfSpread) return false
  return y > canopyClearanceAt(vx, vz) && y < 26
}

function inside(o: Occluder, x: number, y: number, z: number): boolean {
  switch (o.k) {
    case 'cyl':
      return y >= o.y0 && y <= o.y1 && (x - o.x) ** 2 + (z - o.z) ** 2 <= o.r * o.r
    case 'ell': {
      const dx = (x - o.x) / o.rx
      const dy = (y - o.y) / o.ry
      const dz = (z - o.z) / o.rx
      return dx * dx + dy * dy + dz * dz <= 1
    }
    case 'box': {
      const dx = x - o.x
      const dz = z - o.z
      // Into the box's own frame (the transpose of toWorld's turn).
      const lx = dx * o.c - dz * o.s
      const lz = dx * o.s + dz * o.c
      return Math.abs(lx) <= o.hx && Math.abs(y - o.y) <= o.hy && Math.abs(lz) <= o.hz
    }
    case 'tube': {
      const ux = o.bx - o.ax
      const uy = o.by - o.ay
      const uz = o.bz - o.az
      const len2 = ux * ux + uy * uy + uz * uz
      const t = Math.max(0, Math.min(1, ((x - o.ax) * ux + (y - o.ay) * uy + (z - o.az) * uz) / len2))
      const cx = o.ax + ux * t
      const cy = o.ay + uy * t
      const cz = o.az + uz * t
      const d2 = (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2
      // The barrel's walls, up to where the slot along its top begins (75 degrees off straight up).
      return d2 <= o.r * o.r && y <= cy + o.r * 0.26
    }
  }
}

/** Is the point inside anything the lens cannot see through? */
export function occluded(x: number, y: number, z: number, near: readonly Occluder[]): boolean {
  if (inCrown(x, y, z)) return true
  for (const o of near) if (inside(o, x, y, z)) return true
  return false
}

/** A clear line from the lens to a point on the rider (the first 0.35 m, the rider's own seat, aside). */
export function clearLine(
  cx: number,
  cy: number,
  cz: number,
  px: number,
  py: number,
  pz: number,
  near: readonly Occluder[],
): boolean {
  const dx = cx - px
  const dy = cy - py
  const dz = cz - pz
  const len = Math.hypot(dx, dy, dz)
  const step = 0.25
  for (let s = 0.35; s < len; s += step) {
    const k = s / len
    if (occluded(px + dx * k, py + dy * k, pz + dz * k, near)) return false
  }
  return true
}

function nearOnly(all: readonly Occluder[], x: number, z: number, reach: number): Occluder[] {
  const out: Occluder[] = []
  for (const o of all) {
    const ox = o.k === 'tube' ? o.ax : o.x
    const oz = o.k === 'tube' ? o.az : o.z
    const r = o.k === 'cyl' ? o.r : o.k === 'ell' ? o.rx : o.k === 'box' ? Math.hypot(o.hx, o.hz) : 1.2
    if (Math.hypot(ox - x, oz - z) - r <= reach) out.push(o)
  }
  return out
}

/* ------------------------------------------------------- the rider path --- */

/** A point up the figure's own axis, `share` of its height over its origin, leant with it. */
export function bodyPoint(pose: PoseOverride, heightM: number, share: number): [number, number, number] {
  const up = share * heightM
  const fx = -Math.sin(pose.heading)
  const fz = -Math.cos(pose.heading)
  return [pose.x + fx * up * Math.sin(pose.pitch), pose.y + up * Math.cos(pose.pitch), pose.z + fz * up * Math.sin(pose.pitch)]
}

export type PathSample = { t: number; origin: [number, number, number]; chest: [number, number, number]; head: [number, number, number] }

/** The rider's head and chest over a whole go (one loop of a routine), every `dt` seconds. */
export function riderPath(slot: PlaySlot, heightM = SHOW_BODY, dt = 0.25): PathSample[] {
  const r = routineOf(slot)
  const span = r !== null ? r.total : RIDE_S
  const pose = createRidePose()
  const out: PathSample[] = []
  const start = 1e12
  for (let t = 0; t <= span + 1e-9; t += dt) {
    ridePose(slot, start + t * 1000, start, heightM, pose)
    out.push({
      t,
      origin: [pose.x, pose.y, pose.z],
      chest: bodyPoint(pose, heightM, 0.62),
      head: bodyPoint(pose, heightM, 0.86),
    })
  }
  return out
}

/** Where the lens is for an aim, yaw, pitch and boom (behind the aim along the yaw, up by the pitch). */
export function lensAt(aim: readonly [number, number, number], yaw: number, pitch: number, distance: number): [number, number, number] {
  const flat = distance * Math.cos(pitch)
  return [aim[0] + Math.sin(yaw) * flat, aim[1] + distance * Math.sin(pitch), aim[2] + Math.cos(yaw) * flat]
}

/**
 * A point in the lens's view: x right and y up as shares of the half-view
 * height at that depth (so |y| <= 1 is on screen; x is on screen to the
 * aspect), and the depth. Looking from `eye` at `aim`.
 */
export function viewOf(
  eye: readonly [number, number, number],
  aim: readonly [number, number, number],
  p: readonly [number, number, number],
  fov = SHOW_FOV,
): { x: number; y: number; depth: number } {
  let fx = aim[0] - eye[0]
  let fy = aim[1] - eye[1]
  let fz = aim[2] - eye[2]
  const fl = Math.hypot(fx, fy, fz)
  fx /= fl
  fy /= fl
  fz /= fl
  // right = forward x up, up' = right x forward.
  let rx = -fz
  let rz = fx
  const rl = Math.hypot(rx, rz)
  rx /= rl
  rz /= rl
  const ux = -rz * fy
  const uy = rz * fx - rx * fz
  const uz = rx * fy
  const dx = p[0] - eye[0]
  const dy = p[1] - eye[1]
  const dz = p[2] - eye[2]
  const depth = dx * fx + dy * fy + dz * fz
  const t = Math.tan(fov / 2) * depth
  return { x: (dx * rx + dz * rz) / t, y: (dx * ux + dy * uy + dz * uz) / t, depth }
}

/* -------------------------------------------------------------- choose --- */

/** The aim and boom that frame a slot's whole ride: cheap (a go's poses), worked out at run time. */
export function framing(slot: PlaySlot): { aim: [number, number, number]; distance: number; path: PathSample[] } {
  const path = riderPath(slot)
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const s of path) {
    for (const p of [s.origin, s.head]) {
      minX = Math.min(minX, p[0])
      maxX = Math.max(maxX, p[0])
      minY = Math.min(minY, p[1])
      maxY = Math.max(maxY, p[1])
      minZ = Math.min(minZ, p[2])
      maxZ = Math.max(maxZ, p[2])
    }
  }
  // A seesaw is two ends: the far one (and whoever is on it) is part of the picture.
  const farEnd: [number, number, number][] = []
  if (slot.kind === 'seesaw') {
    const [cx, cz] = localToWorld({ x: slot.pieceX, z: slot.pieceZ, yaw: slot.yaw }, 0, 0)
    for (const y of [minY, maxY]) farEnd.push([2 * cx - (minX + maxX) / 2, y, 2 * cz - (minZ + maxZ) / 2])
    for (const [x, , z] of farEnd) {
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minZ = Math.min(minZ, z)
      maxZ = Math.max(maxZ, z)
    }
  }
  const aim: [number, number, number] = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2]
  let radius = 0
  for (const s of path) {
    for (const p of [s.origin, s.head]) radius = Math.max(radius, Math.hypot(p[0] - aim[0], p[1] - aim[1], p[2] - aim[2]))
  }
  for (const p of farEnd) radius = Math.max(radius, Math.hypot(p[0] - aim[0], p[1] - aim[1], p[2] - aim[2]))
  radius += 0.35
  // A sphere of that radius inside the middle 70% of the view, vertically
  // (the narrow way on a landscape screen), with a little to spare.
  const distance = Math.max(5, (radius / (SHOW_FRAME * Math.tan(SHOW_FOV / 2))) * 1.08)
  return { aim, distance, path }
}

/**
 * The search: every yaw (10 degree steps) at each pitch. Seconds per slot on a
 * slow machine, which is why its answers are kept in `SHOW_TABLE` and the
 * browser never runs it for a slot that is in the table.
 */
export function searchShowAngle(slot: PlaySlot): ShowAngle {
  const { aim, distance, path } = framing(slot)
  const near = nearOnly(showOccluders(), aim[0], aim[2], distance + 6)
  // Face-on to the rider, four seconds in (sat down, on every routine), and the tie-break.
  const faceYaw = ridePose(slot, 1e12 + 4000, 1e12, SHOW_BODY, createRidePose()).heading + Math.PI

  let best: ShowAngle | null = null
  let bestScore = -Infinity
  for (const pitch of SHOW_PITCHES) {
    for (let i = 0; i < 36; i++) {
      const yaw = faceYaw + (i * Math.PI * 2) / 36
      const eye = lensAt(aim, yaw, pitch, distance)
      if (occluded(eye[0], eye[1], eye[2], near)) continue
      let seen = 0
      let heads = 0
      let chests = 0
      for (const s of path) {
        const h = clearLine(eye[0], eye[1], eye[2], s.head[0], s.head[1], s.head[2], near)
        const c = clearLine(eye[0], eye[1], eye[2], s.chest[0], s.chest[1], s.chest[2], near)
        if (h) heads++
        if (c) chests++
        if (h || c) seen++
      }
      // A 3/4 view: about 40 degrees off face-on.
      const turn = Math.abs(Math.abs(Math.atan2(Math.sin(yaw - faceYaw), Math.cos(yaw - faceYaw))) - SHOW_THREE_QUARTER)
      // Seen at every moment first; then head and chest both; then the gentlest pitch; then a 3/4 view.
      const score =
        (seen === path.length ? 1e6 : seen * 100) +
        ((heads + chests) / path.length) * 500 -
        (pitch === SHOW_PITCHES[0] ? 0 : 40) -
        turn * 20
      if (score > bestScore) {
        bestScore = score
        best = { aim, yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)), pitch, distance, chestSeen: chests / path.length }
      }
    }
  }
  return best ?? { aim, yaw: faceYaw, pitch: SHOW_PITCHES[0], distance, chestSeen: 0 }
}

/**
 * The search's answers, per slot (`pieceId#sub`): yaw in degrees and pitch in
 * radians. Each looks at the rider's FACE side, about 45 degrees off square
 * (the climber side-on: trees stand on its open side), and stays clear over
 * the whole +-25 degree drag. Re-run `searchShowAngle` over PLAY_SLOTS when the
 * park's layout changes; the test (`parkPoses.test.ts`) checks every slot's
 * line of sight, side and framing against whatever is here, so a stale entry
 * fails it.
 */
export const SHOW_TABLE: Readonly<Record<string, readonly [number, number]>> = {
  'slide-big#0': [50, 0.42],
  'swings-main#0': [133, 0.42],
  'swings-main#1': [133, 0.42],
  'swings-main#2': [133, 0.42],
  'swings-main#3': [133, 0.42],
  'roundabout#0': [40, 0.42],
  'roundabout#1': [40, 0.42],
  'roundabout#2': [40, 0.42],
  'seesaw-north#0': [50, 0.42],
  'seesaw-north#1': [135, 0.42],
  'seesaw-south#0': [45, 0.42],
  'seesaw-south#1': [130, 0.42],
  'climber#0': [-75, 0.42],
  'swings-tots#0': [123, 0.42],
  'swings-tots#1': [123, 0.42],
  'swings-tots#2': [123, 0.42],
  'play-fort#0': [138, 0.42],
  'play-fort#1': [-87, 0.36],
  'slide-tots#0': [135, 0.42],
  'rockers#0': [140, 0.42],
  'rockers#1': [140, 0.42],
  'rockers#2': [140, 0.42],
  'rockers-lawn#0': [25, 0.42],
  'rockers-lawn#1': [25, 0.42],
  'sandpit#0': [-160, 0.42],
  'sandpit#1': [80, 0.42],
  'sandpit#2': [50, 0.42],
}

const cache = new Map<number, ShowAngle>()

/** The show angle for a slot (worked out the first time it is asked for, then kept). */
export function showAngle(slot: PlaySlot | number): ShowAngle {
  const s = typeof slot === 'number' ? PLAY_SLOTS[slot] : slot
  let a = cache.get(s.index)
  if (a === undefined) {
    const kept = SHOW_TABLE[`${s.pieceId}#${s.sub}`]
    if (kept !== undefined) {
      const { aim, distance } = framing(s)
      a = { aim, yaw: (kept[0] * Math.PI) / 180, pitch: kept[1], distance, chestSeen: Number.NaN }
    } else {
      a = searchShowAngle(s)
    }
    cache.set(s.index, a)
  }
  return a
}

/* --------------------------------------------------------- the screen --- */

/** A phone's lens stands at least this much further back than the desktop's. */
export const SHOW_PHONE_BACK = 1.12
/** Room either side of the rider's middle line for arms and legs, metres. */
const SHOW_BODY_SIDE = 0.4

const boomKey = { slot: -1, fov: 0, aspect: 0, phone: false, boom: 0 }

/**
 * The boom for the screen it is seen on. The show angle's own is worked out
 * for a landscape window; an upright phone sees only a quarter of a radian or
 * so either side, so there the lens backs off just as far as it takes to keep
 * the rider's whole path (arms, legs and all) inside the middle 70% across,
 * and no further. `fov` is the lens's vertical field, radians. Kept until the
 * slot or the screen changes, so a frame costs four comparisons.
 */
export function showBoom(slot: PlaySlot, fov: number, aspect: number, phone: boolean): number {
  const k = boomKey
  if (k.slot === slot.index && k.fov === fov && k.aspect === aspect && k.phone === phone) return k.boom
  const a = showAngle(slot)
  let boom = a.distance * (phone ? SHOW_PHONE_BACK : 1)
  const eye = lensAt(a.aim, a.yaw, a.pitch, 1)
  const right = [Math.cos(a.yaw), -Math.sin(a.yaw)]
  const room = SHOW_FRAME * Math.tan(fov / 2)
  for (const s of riderPath(slot)) {
    for (const p of [s.origin, s.head]) {
      const dx = p[0] - a.aim[0]
      const dy = p[1] - a.aim[1]
      const dz = p[2] - a.aim[2]
      // Towards the lens, across the view and up it (the lens looks along -(eye - aim)).
      const near = dx * (eye[0] - a.aim[0]) + dy * (eye[1] - a.aim[1]) + dz * (eye[2] - a.aim[2])
      const across = Math.abs(dx * right[0] + dz * right[1]) + SHOW_BODY_SIDE
      const flat = dx * Math.sin(a.yaw) + dz * Math.cos(a.yaw)
      const up = Math.abs(dy * Math.cos(a.pitch) - flat * Math.sin(a.pitch))
      boom = Math.max(boom, near + across / (room * aspect), near + up / room)
    }
  }
  k.slot = slot.index
  k.fov = fov
  k.aspect = aspect
  k.phone = phone
  k.boom = boom
  return boom
}

/** On a phone the ride sits this share of the half-view above the middle: the buttons fill the lower part. */
export const SHOW_PHONE_LIFT = 0.18

/** How far under the show angle's aim a phone's lens looks (and stands), metres, to lift the ride by that share. */
export function showDrop(slot: PlaySlot, fov: number, boom: number, phone: boolean): number {
  return phone ? (SHOW_PHONE_LIFT * boom * Math.tan(fov / 2)) / Math.cos(showAngle(slot).pitch) : 0
}
