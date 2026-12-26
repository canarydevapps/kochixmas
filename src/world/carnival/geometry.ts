/**
 * The carnival's meshes, as plain geometry (no materials, no React):
 *
 *   buildStatic()   everything that stands still, ONE geometry: the fairground
 *                   floor and paths, the fence and bunting with its light
 *                   strings, the arch and its sign, the track and the level
 *                   crossing, the station, the bumper arena (floor, rubber
 *                   rail, posts, ceiling grid, sign) and the carousel's ring
 *                   fence and the lamp posts.
 *   buildRotor()    the carousel's turning part: deck, column, canopy, poles,
 *                   chariots, bulbs and the CAROUSEL boards.
 *   buildAnimals()  a horse (kind 0) and a Kerala temple elephant (kind 1) in
 *                   one geometry, for one instanced mesh.
 *   buildTrain()    the loco (kind 0) and an open carriage (kind 1).
 *   buildCar()      a bumper car; with a little driver (kind 0) shown in the
 *                   empty cars the fair drives itself.
 *
 * Frames: static and instanced pieces are in the zone's local frame
 * (site.ts); the rotor about the carousel's centre; animals, train cars and
 * bumper cars are each built facing +z about their own origin.
 */

import { Color, Matrix4 } from 'three'
import { MeshBuilder, type Paint } from './builder'
import { ANIMAL_COUNT, CAROUSEL_SEAT_TABLE, CHARIOT_COUNT, CHARIOT_PAN_Y, SADDLE_Y } from './carousel'
import { CAR_PAN_Y } from './bumper'
import {
  ARCH,
  ARENA,
  BUNTING_POLES,
  BUNTING_SPANS,
  CAROUSEL,
  CAROUSEL_GATE,
  CROSSING,
  FENCE,
  LAMP_HEIGHT,
  LAMP_POSTS,
  POLE_HEIGHT,
  STATION,
  TRACK,
} from './site'
import { BENCH_PAN_Y, CAR_LENGTH, LOCO_LENGTH, SEAT_OFFSETS, TRACK_LENGTH, TRAIN_WIDTH, trackPointLocal } from './train'

/**
 * Draw calls of the whole zone in the main pass: the static fairground, the
 * carousel's rotor, and one instanced mesh each for the animals, the train and
 * the bumper cars (`Carnival.tsx`). The static mesh and the rotor also cast
 * shadows (two more in the shadow pass); riders go through the people crowd.
 */
export const CARNIVAL_DRAW_CALLS = 5

/* --------------------------------------------------------------- atlas --- */

export const ATLAS_W = 1024
export const ATLAS_H = 512
export type PxBox = { x: number; y: number; w: number; h: number }
export const ARCH_PX: PxBox = { x: 24, y: 8, w: 992, h: 300 }
export const BUMPER_PX: PxBox = { x: 8, y: 320, w: 500, h: 90 }
export const CAROUSEL_PX: PxBox = { x: 516, y: 320, w: 500, h: 90 }
export const EXPRESS_PX: PxBox = { x: 8, y: 416, w: 1008, h: 90 }

export const ARCH_TEXT = 'CARNIVAL'
/** "Carnival" in Malayalam, logical order: ക ാ ർ ണ ി വ ൽ. Drawn as ONE string. */
export const ARCH_TEXT_ML = 'കാർണിവൽ'

/* ------------------------------------------------------------- palette --- */

export const FAIR = {
  red: '#e2353b',
  gold: '#f4b62c',
  cream: '#fff3dc',
  blue: '#2f6fdc',
  green: '#2e9f58',
  magenta: '#d4358c',
  orange: '#ff8a1f',
  cyan: '#31c3d6',
  purple: '#7d4bd8',
  wood: '#8a5a32',
  steel: '#9aa3ad',
  dark: '#2b2624',
  rubber: '#1c1c1f',
  earth: '#b48555',
  path: '#d9c39a',
}
export const BULB_COLOURS = ['#ffd04a', '#ff4b4b', '#4bdc7d', '#4aa8ff', '#ff6ad0', '#ffa43a']
const STRIPES = [FAIR.red, FAIR.cream]

const bulbGlow = (chase: number, glow = 1): Paint => ({ glow, chase })

/* --------------------------------------------------------------- static --- */

function stringOfBulbs(b: MeshBuilder, ax: number, az: number, bx: number, bz: number, y: number, sag: number, phase: number): number {
  const len = Math.hypot(bx - ax, bz - az)
  const n = Math.max(2, Math.round(len / 0.55))
  for (let i = 1; i < n; i += 1) {
    const t = i / n
    const x = ax + (bx - ax) * t
    const z = az + (bz - az) * t
    const yy = y - sag * 4 * t * (1 - t)
    const k = phase + i
    b.bulb(x, yy - 0.08, z, 0.075, BULB_COLOURS[k % BULB_COLOURS.length], bulbGlow((k % 12) / 12, 1.1))
    // A pennant under every other bulb, hung across the string.
    if (i % 2 === 0) {
      const dx = (bx - ax) / len
      const dz = (bz - az) / len
      const c = [FAIR.red, FAIR.gold, FAIR.blue, FAIR.green, FAIR.magenta, FAIR.orange][(k >> 1) % 6]
      b.tri([x - dx * 0.18, yy, z - dz * 0.18], [x + dx * 0.18, yy, z + dz * 0.18], [x, yy - 0.42, z], c)
      b.tri([x + dx * 0.18, yy, z + dz * 0.18], [x - dx * 0.18, yy, z - dz * 0.18], [x, yy - 0.42, z], c)
    }
  }
  return n
}

function lampPost(b: MeshBuilder, x: number, z: number, i: number): void {
  b.cylinder(x, z, 0, 0.35, 0.16, 0.12, 8, FAIR.dark)
  b.cylinder(x, z, 0.35, LAMP_HEIGHT, 0.06, 0.05, 8, (k) => (k % 2 ? FAIR.dark : '#3b6b4a'))
  // A crown of three globes and a star on top.
  for (let k = 0; k < 3; k += 1) {
    const a = (k / 3) * Math.PI * 2 + i
    const gx = x + Math.cos(a) * 0.32
    const gz = z + Math.sin(a) * 0.32
    b.tube(x, LAMP_HEIGHT - 0.15, z, gx, LAMP_HEIGHT - 0.05, gz, 0.025, 5, FAIR.gold)
    b.bulb(gx, LAMP_HEIGHT + 0.08, gz, 0.17, '#ffe7a8', { glow: 1.3, chase: k / 3 })
  }
  b.bulb(x, LAMP_HEIGHT + 0.45, z, 0.16, FAIR.gold, { glow: 1.2, chase: 0.5 })
}

export function buildStatic(): MeshBuilder {
  const b = new MeshBuilder()
  const { hx, hz, gateHalf } = FENCE

  /* the fairground floor and its paths */
  b.quad([-hx, 0.03, hz], [hx, 0.03, hz], [hx, 0.03, -hz], [-hx, 0.03, -hz], FAIR.earth)
  // Entrance path from the arch to the station, and round the carousel to the arena.
  b.quad([-11, 0.06, gateHalf], [hx + 0.2, 0.06, gateHalf], [hx + 0.2, 0.06, -gateHalf], [-11, 0.06, -gateHalf], FAIR.path)

  /* the fence: posts, two rails, striped */
  const fenceRun = (ax: number, az: number, bx: number, bz: number) => {
    const len = Math.hypot(bx - ax, bz - az)
    const n = Math.max(1, Math.round(len / 2))
    for (let i = 0; i <= n; i += 1) {
      const x = ax + ((bx - ax) * i) / n
      const z = az + ((bz - az) * i) / n
      b.box(x, FENCE.height / 2, z, 0.1, FENCE.height, 0.1, FAIR.cream)
    }
    const yaw = Math.atan2(bx - ax, bz - az)
    for (const y of [0.45, FENCE.height - 0.08]) {
      for (let i = 0; i < n; i += 1) {
        const x0 = ax + ((bx - ax) * (i + 0.5)) / n
        const z0 = az + ((bz - az) * (i + 0.5)) / n
        b.box(x0, y, z0, 0.06, 0.09, len / n, i % 2 ? FAIR.red : FAIR.gold, {}, yaw)
      }
    }
  }
  fenceRun(-hx, -hz, hx, -hz)
  fenceRun(hx, -hz, hx, -gateHalf)
  fenceRun(hx, gateHalf, hx, hz)
  fenceRun(hx, hz, -hx, hz)
  fenceRun(-hx, hz, -hx, -hz)

  /* bunting poles and the light strings between them */
  for (let i = 0; i < BUNTING_POLES.length; i += 1) {
    const [x, z] = BUNTING_POLES[i]
    b.cylinder(x, z, 0, POLE_HEIGHT, 0.08, 0.06, 6, (k) => STRIPES[k % 2])
    b.bulb(x, POLE_HEIGHT + 0.12, z, 0.13, FAIR.gold, { glow: 1.0, chase: (i % 6) / 6 })
  }
  let phase = 0
  // Between neighbouring poles, the gate and the sight wedge's gap left out (site.BUNTING_SPANS).
  for (const [i, j] of BUNTING_SPANS) {
    const [ax, az] = BUNTING_POLES[i]
    const [bx, bz] = BUNTING_POLES[j]
    phase += stringOfBulbs(b, ax, az, bx, bz, POLE_HEIGHT - 0.15, 0.55, phase)
  }
  // From the arch's towers out to the first poles either side.
  for (const s of [-1, 1]) {
    stringOfBulbs(b, ARCH.lx, s * ARCH.half, hx, s * (gateHalf + 1.2), ARCH.towerTop - 0.4, 0.4, s > 0 ? 3 : 0)
  }

  /* the arch */
  for (const s of [-1, 1]) {
    const z = s * ARCH.half
    const t = ARCH.tower
    for (let k = 0; k < 8; k += 1) {
      const y0 = (k / 8) * ARCH.towerTop
      const y1 = ((k + 1) / 8) * ARCH.towerTop
      b.box(ARCH.lx, (y0 + y1) / 2, z, t * 2 - (k % 2) * 0.06, y1 - y0, t * 2 - (k % 2) * 0.06, k % 2 ? FAIR.gold : FAIR.red)
    }
    // An onion dome and a star on each tower.
    b.cylinder(ARCH.lx, z, ARCH.towerTop, ARCH.towerTop + 0.45, t * 1.1, t * 0.9, 10, FAIR.gold)
    b.cylinder(ARCH.lx, z, ARCH.towerTop + 0.45, ARCH.towerTop + 1.3, t * 0.9, 0.02, 10, (k) => (k % 2 ? FAIR.red : FAIR.magenta))
    b.bulb(ARCH.lx, ARCH.towerTop + 1.45, z, 0.2, '#ffe27a', { glow: 1.4, chase: 0.25 })
    // Bulbs up the tower's two faces (east and west).
    for (let k = 0; k < 14; k += 1) {
      const y = 0.4 + (k / 13) * (ARCH.towerTop - 0.6)
      for (const f of [-1, 1]) {
        b.bulb(ARCH.lx + f * (t + 0.03), y, z - t * 0.7, 0.06, BULB_COLOURS[k % 6], bulbGlow(k / 14))
        b.bulb(ARCH.lx + f * (t + 0.03), y, z + t * 0.7, 0.06, BULB_COLOURS[(k + 3) % 6], bulbGlow(k / 14))
      }
    }
  }
  {
    // The board between the towers: dark backing, the sign on both faces, a gold frame and bulbs round it.
    const z0 = -ARCH.half + ARCH.tower
    const z1 = ARCH.half - ARCH.tower
    const y0 = ARCH.boardY0
    const y1 = ARCH.boardY1
    const x = ARCH.lx
    const d = ARCH.boardDepth / 2
    b.box(x, (y0 + y1) / 2, 0, ARCH.boardDepth, y1 - y0, z1 - z0, '#3a1016')
    // Outward (east, +x): reading left-to-right is north-to-south... from outside, left is -z? Facing west, left is south (+z).
    b.sign([x + d + 0.01, y0, z1], [x + d + 0.01, y0, z0], [x + d + 0.01, y1, z0], [x + d + 0.01, y1, z1], ARCH_PX, { glow: 0.9 })
    b.sign([x - d - 0.01, y0, z0], [x - d - 0.01, y0, z1], [x - d - 0.01, y1, z1], [x - d - 0.01, y1, z0], ARCH_PX, { glow: 0.9 })
    // Frame and bulbs.
    for (const f of [-1, 1]) {
      b.box(x, y1 + 0.06, 0, ARCH.boardDepth + 0.1, 0.12, z1 - z0 + 0.1, FAIR.gold)
      b.box(x, y0 - 0.06, 0, ARCH.boardDepth + 0.1, 0.12, z1 - z0 + 0.1, FAIR.gold)
      const n = 22
      for (let k = 0; k <= n; k += 1) {
        const z = z0 + ((z1 - z0) * k) / n
        b.bulb(x + f * (d + 0.08), y1 + 0.2, z, 0.07, BULB_COLOURS[k % 6], bulbGlow(k / 11))
        b.bulb(x + f * (d + 0.08), y0 - 0.2, z, 0.07, BULB_COLOURS[(k + 2) % 6], bulbGlow(1 - k / 11))
      }
    }
    // A scalloped crest over the board.
    for (let k = 0; k < 7; k += 1) {
      const zc = z0 + ((k + 0.5) / 7) * (z1 - z0)
      b.cylinder(x, zc, y1 + 0.12, y1 + 0.5 + (k === 3 ? 0.35 : 0), 0.45, 0.05, 6, k % 2 ? FAIR.red : FAIR.gold)
    }
  }

  /* the track: sleepers, rails, and the planked crossing */
  const pt = { x: 0, z: 0, heading: 0 }
  const pn = { x: 0, z: 0, heading: 0 }
  const sleepers = Math.round(TRACK_LENGTH / 0.62)
  for (let i = 0; i < sleepers; i += 1) {
    trackPointLocal((i / sleepers) * TRACK_LENGTH, pt)
    if (Math.abs(pt.x - CROSSING.lx) < 0.01 && pt.z > CROSSING.lz0 - 0.4 && pt.z < CROSSING.lz1 + 0.4) continue
    b.box(pt.x, 0.06, pt.z, TRACK.sleeper, 0.06, 0.2, FAIR.wood, {}, pt.heading + Math.PI / 2)
  }
  const railSteps = Math.round(TRACK_LENGTH / 0.75)
  for (let i = 0; i < railSteps; i += 1) {
    trackPointLocal((i / railSteps) * TRACK_LENGTH, pt)
    trackPointLocal(((i + 1) / railSteps) * TRACK_LENGTH, pn)
    for (const side of [-1, 1]) {
      const g = (TRACK.gauge / 2) * side
      const ax = pt.x + Math.cos(pt.heading) * g
      const az = pt.z - Math.sin(pt.heading) * g
      const bx = pn.x + Math.cos(pn.heading) * g
      const bz = pn.z - Math.sin(pn.heading) * g
      const yaw = Math.atan2(bx - ax, bz - az)
      b.box((ax + bx) / 2, 0.12, (az + bz) / 2, 0.07, 0.08, Math.hypot(bx - ax, bz - az) + 0.01, FAIR.steel, {}, yaw)
    }
  }
  b.box(CROSSING.lx, 0.08, 0, TRACK.sleeper + 0.6, 0.06, CROSSING.lz1 - CROSSING.lz0, '#b0895c')

  /* the station */
  {
    const { lx0, lx1, lz0, lz1, height, roofY } = STATION
    b.box((lx0 + lx1) / 2, height / 2 + 0.03, (lz0 + lz1) / 2, lx1 - lx0, height, lz1 - lz0, '#c9a06b')
    // A yellow edge line along the track side.
    b.box(lx0 + 0.08, height + 0.035, (lz0 + lz1) / 2, 0.12, 0.01, lz1 - lz0, FAIR.gold)
    for (const [x, z] of STATION.posts) b.cylinder(x, z, height, roofY, 0.07, 0.07, 6, FAIR.cream)
    // Striped roof, gently pitched, and a fascia with the name and bulbs.
    const n = 8
    for (let k = 0; k < n; k += 1) {
      const z = lz0 - 0.3 + ((k + 0.5) / n) * (lz1 - lz0 + 0.6)
      b.box((lx0 + lx1) / 2, roofY + 0.12, z, lx1 - lx0 + 0.8, 0.08, (lz1 - lz0 + 0.6) / n, k % 2 ? FAIR.cream : FAIR.blue, {}, 0, 0)
    }
    const fx = lx1 + 0.42
    b.box(fx - 0.03, roofY + 0.45, (lz0 + lz1) / 2, 0.06, 0.6, lz1 - lz0, '#1d2340')
    b.sign([fx + 0.01, roofY + 0.18, lz1 - 0.5], [fx + 0.01, roofY + 0.18, lz0 + 0.5], [fx + 0.01, roofY + 0.72, lz0 + 0.5], [fx + 0.01, roofY + 0.72, lz1 - 0.5], EXPRESS_PX, { glow: 0.85 })
    for (let k = 0; k <= 20; k += 1) b.bulb(fx + 0.05, roofY + 0.85, lz0 + ((lz1 - lz0) * k) / 20, 0.06, BULB_COLOURS[k % 6], bulbGlow(k / 10))
  }

  /* the bumper arena */
  {
    const { cx, cz, hx: ax, hz: az, rail, railHeight, floorY, roofY } = ARENA
    b.box(cx, floorY / 2 + 0.01, cz, ax * 2, floorY, az * 2, '#3b4250')
    // Painted floor stripes.
    for (let k = -Math.floor((ax - rail) / 2.6); k * 2.6 < ax - rail; k += 1) b.box(cx + k * 2.6, floorY + 0.012, cz, 0.08, 0.005, az * 2 - rail * 2, '#59627a')
    // The rubber rail, black and yellow in panels.
    const panels = (x0: number, z0: number, x1: number, z1: number, along: 'x' | 'z') => {
      const len = along === 'x' ? x1 - x0 : z1 - z0
      const n = Math.round(len / 1.25)
      for (let k = 0; k < n; k += 1) {
        const t = (k + 0.5) / n
        const x = along === 'x' ? x0 + len * t : x0
        const z = along === 'z' ? z0 + len * t : z0
        const w = along === 'x' ? len / n : rail
        const d = along === 'z' ? len / n : rail
        b.box(x, railHeight / 2 + floorY, z, w, railHeight, d, k % 2 ? FAIR.rubber : FAIR.gold)
      }
    }
    panels(cx - ax, cz - az + rail / 2, cx + ax, 0, 'x')
    panels(cx - ax, cz + az - rail / 2, cx + ax, 0, 'x')
    panels(cx - ax + rail / 2, cz - az + rail, 0, cz + az - rail, 'z')
    panels(cx + ax - rail / 2, cz - az + rail, 0, cz + az - rail, 'z')
    // Posts: corners and mid-sides, striped.
    const posts: [number, number][] = [
      [-ax, -az],
      [0, -az],
      [ax, -az],
      [-ax, az],
      [0, az],
      [ax, az],
      [-ax, 0],
      [ax, 0],
    ]
    for (const [px, pz] of posts) b.cylinder(cx + px, cz + pz, floorY, roofY + 0.3, 0.13, 0.11, 8, (k) => STRIPES[(k >> 1) % 2])
    // The ceiling grid: a frame, and bars every 2 m both ways.
    const y = roofY
    for (let k = -ax; k <= ax + 0.01; k += 2) b.box(cx + k, y, cz, 0.06, 0.06, az * 2, FAIR.steel)
    for (let k = -az; k <= az + 0.01; k += 2) b.box(cx, y, cz + k, ax * 2, 0.06, 0.06, FAIR.steel)
    for (const s of [-1, 1]) {
      b.box(cx, y + 0.25, cz + s * az, ax * 2 + 0.3, 0.45, 0.12, FAIR.purple)
      b.box(cx + s * ax, y + 0.25, cz, 0.12, 0.45, az * 2 + 0.3, FAIR.purple)
      // Bulbs along the frame's four sides.
      for (let k = 0; k <= 40; k += 1) {
        const t = k / 40
        b.bulb(cx - ax + 2 * ax * t, y + 0.25, cz + s * (az + 0.1), 0.07, BULB_COLOURS[k % 6], bulbGlow(t * 3))
      }
      for (let k = 0; k <= 28; k += 1) {
        const t = k / 28
        b.bulb(cx + s * (ax + 0.1), y + 0.25, cz - az + 2 * az * t, 0.07, BULB_COLOURS[(k + 2) % 6], bulbGlow(t * 2))
      }
    }
    // BUMPER CARS boards over the south (path) side and the north side.
    const sy0 = y + 0.55
    const sy1 = y + 1.55
    b.box(cx, (sy0 + sy1) / 2, cz + az, 5.8, sy1 - sy0 + 0.2, 0.12, '#1d2340')
    b.sign([cx - 2.75, sy0, cz + az + 0.07], [cx + 2.75, sy0, cz + az + 0.07], [cx + 2.75, sy1, cz + az + 0.07], [cx - 2.75, sy1, cz + az + 0.07], BUMPER_PX, { glow: 0.9 })
    b.sign([cx + 2.75, sy0, cz + az - 0.07], [cx - 2.75, sy0, cz + az - 0.07], [cx - 2.75, sy1, cz + az - 0.07], [cx + 2.75, sy1, cz + az - 0.07], BUMPER_PX, { glow: 0.9 })
  }

  /* the carousel's ring fence (static), open at its gate on the plaza side */
  {
    const { cx, cz, fenceR } = CAROUSEL
    const gate = Math.atan2(CAROUSEL_GATE[1], CAROUSEL_GATE[0])
    const n = 40
    for (let k = 0; k < n; k += 1) {
      const a0 = (k / n) * Math.PI * 2
      const a1 = ((k + 1) / n) * Math.PI * 2
      const d = Math.abs((((a0 + a1) / 2 - gate + Math.PI * 3) % (Math.PI * 2)) - Math.PI)
      if (d < 0.12) continue
      const x0 = cx + Math.cos(a0) * fenceR
      const z0 = cz + Math.sin(a0) * fenceR
      const x1 = cx + Math.cos(a1) * fenceR
      const z1 = cz + Math.sin(a1) * fenceR
      b.box(x0, 0.45, z0, 0.08, 0.9, 0.08, FAIR.gold)
      const yaw = Math.atan2(x1 - x0, z1 - z0)
      const len = Math.hypot(x1 - x0, z1 - z0)
      b.box((x0 + x1) / 2, 0.86, (z0 + z1) / 2, 0.06, 0.07, len, FAIR.cream, {}, yaw)
      b.box((x0 + x1) / 2, 0.45, (z0 + z1) / 2, 0.04, 0.05, len, FAIR.red, {}, yaw)
    }
    // A low round plinth under the deck.
    b.cylinder(cx, cz, 0.0, 0.12, CAROUSEL.deckR + 0.25, CAROUSEL.deckR + 0.15, 32, '#7c2430')
  }

  /* lamp posts */
  LAMP_POSTS.forEach(([x, z], i) => lampPost(b, x, z, i))
  return b
}

/* ---------------------------------------------------------------- rotor --- */

export function buildRotor(): MeshBuilder {
  const b = new MeshBuilder()
  const { deckR, deckY, columnR, canopyR, valanceY0, valanceY1, apexY, animalR } = CAROUSEL
  // The deck: painted sides, and a top in coloured wedges.
  b.cylinder(0, 0, 0.12, deckY, deckR, deckR, 48, (k) => (k % 2 ? FAIR.gold : FAIR.red), {}, false)
  const wedges = 24
  for (let k = 0; k < wedges; k += 1) {
    const a0 = (k / wedges) * Math.PI * 2
    const a1 = ((k + 1) / wedges) * Math.PI * 2
    b.tri([0, deckY, 0], [Math.cos(a1) * deckR, deckY, Math.sin(a1) * deckR], [Math.cos(a0) * deckR, deckY, Math.sin(a0) * deckR], k % 2 ? '#e9d2a8' : '#c99a5c')
  }
  // The centre column: mirror panels and painted ones, bulbs round its top and foot.
  b.cylinder(0, 0, deckY, valanceY0, columnR, columnR, 12, (k) => (k % 2 ? '#d8e3f0' : FAIR.blue), (k) => ({ glow: k % 2 ? 0.35 : 0, chase: k / 12 }))
  for (let k = 0; k < 24; k += 1) {
    const a = (k / 24) * Math.PI * 2
    b.bulb(Math.cos(a) * (columnR + 0.05), valanceY0 - 0.25, Math.sin(a) * (columnR + 0.05), 0.07, BULB_COLOURS[k % 6], bulbGlow(k / 12))
    b.bulb(Math.cos(a) * (columnR + 0.05), deckY + 0.3, Math.sin(a) * (columnR + 0.05), 0.07, BULB_COLOURS[(k + 3) % 6], bulbGlow(k / 12))
  }
  // The valance: a scalloped band round the canopy's rim, gold and red, with bulbs.
  b.cylinder(0, 0, valanceY0, valanceY1, canopyR, canopyR, 48, (k) => (k % 2 ? FAIR.gold : FAIR.red), {}, false)
  b.cylinder(0, 0, valanceY0, valanceY1, canopyR - 0.04, canopyR - 0.04, 48, '#5a1820', {}, false)
  for (let k = 0; k < 48; k += 1) {
    const a = ((k + 0.5) / 48) * Math.PI * 2
    const x = Math.cos(a) * (canopyR + 0.02)
    const z = Math.sin(a) * (canopyR + 0.02)
    b.tri([Math.cos(a - 0.065) * (canopyR + 0.02), valanceY0, Math.sin(a - 0.065) * (canopyR + 0.02)], [x, valanceY0 - 0.22, z], [Math.cos(a + 0.065) * (canopyR + 0.02), valanceY0, Math.sin(a + 0.065) * (canopyR + 0.02)], FAIR.cream)
    b.bulb(Math.cos(a) * (canopyR + 0.08), (valanceY0 + valanceY1) / 2, Math.sin(a) * (canopyR + 0.08), 0.085, BULB_COLOURS[k % 6], bulbGlow(k / 8, 1.2))
  }
  // CAROUSEL boards on the valance, four round.
  for (let k = 0; k < 4; k += 1) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4
    const r = canopyR + 0.12
    const tx = -Math.sin(a)
    const tz = Math.cos(a)
    const cxs = Math.cos(a) * r
    const czs = Math.sin(a) * r
    const w = 1.6
    b.sign(
      [cxs + tx * w, valanceY0 + 0.05, czs + tz * w],
      [cxs - tx * w, valanceY0 + 0.05, czs - tz * w],
      [cxs - tx * w, valanceY1 + 0.25, czs - tz * w],
      [cxs + tx * w, valanceY1 + 0.25, czs + tz * w],
      CAROUSEL_PX,
      { glow: 0.9 },
    )
  }
  // The canopy: a striped cone, bulbs down its ribs, a finial.
  const seg = 24
  b.cylinder(0, 0, valanceY1, apexY, canopyR + 0.1, 0.45, seg, (k) => STRIPES[k % 2], {}, false)
  b.cylinder(0, 0, valanceY1 - 0.01, apexY - 0.02, canopyR, 0.4, seg, '#e8d6b8', {}, false)
  for (let k = 0; k < 12; k += 1) {
    const a = (k / 12) * Math.PI * 2
    for (let j = 1; j <= 6; j += 1) {
      const t = j / 7
      const r = canopyR + 0.12 + (0.45 - canopyR - 0.12) * t
      b.bulb(Math.cos(a) * r, valanceY1 + (apexY - valanceY1) * t + 0.06, Math.sin(a) * r, 0.07, '#ffe9a6', bulbGlow(j / 6))
    }
  }
  b.cylinder(0, 0, apexY, apexY + 0.5, 0.45, 0.05, 10, FAIR.gold)
  b.bulb(0, apexY + 0.7, 0, 0.22, FAIR.gold, { glow: 1.5, chase: 0 })
  // The animals' brass poles, just in front of each saddle.
  for (let i = 0; i < ANIMAL_COUNT; i += 1) {
    const phi = (i / ANIMAL_COUNT) * Math.PI * 2
    const fx = Math.sin(phi)
    const fz = -Math.cos(phi)
    const x = Math.cos(phi) * animalR + fx * 0.2
    const z = Math.sin(phi) * animalR + fz * 0.2
    b.cylinder(x, z, deckY, valanceY0, 0.035, 0.035, 6, FAIR.gold, {}, false)
  }
  // The chariots: a gilded bench for two, facing the way the deck turns.
  for (let c = 0; c < CHARIOT_COUNT; c += 1) {
    const seat = CAROUSEL_SEAT_TABLE[ANIMAL_COUNT + c * 2]
    const phi = seat.phi
    const r = CAROUSEL.chariotR
    const save = b.m.clone()
    b.m.makeTranslation(Math.cos(phi) * r, 0, Math.sin(phi) * r).multiply(new Matrix4().makeRotationY(Math.PI - phi))
    // Local: +z forward (travel), +x across (out from the column is -x here).
    const pan = CHARIOT_PAN_Y
    b.box(0, (deckY + pan) / 2, -0.05, 1.3, pan - deckY, 0.55, FAIR.magenta)
    b.box(0, pan + 0.02, -0.05, 1.3, 0.05, 0.55, FAIR.cream)
    b.box(0, pan + 0.35, -0.38, 1.4, 0.75, 0.1, FAIR.gold)
    b.box(0, pan + 0.65, -0.42, 1.0, 0.25, 0.12, FAIR.red)
    for (const s of [-1, 1]) b.box(s * 0.72, pan + 0.15, 0.05, 0.08, 0.55, 0.85, FAIR.gold)
    // The swan's-neck prow in front, low enough to keep the riders' legs in view.
    b.box(0, deckY + 0.25, 0.62, 1.2, 0.5, 0.16, FAIR.purple)
    b.box(0, deckY + 0.55, 0.72, 0.18, 0.5, 0.14, FAIR.gold, {}, 0, 0.4)
    b.bulb(0, deckY + 0.9, 0.85, 0.08, '#ffe9a6', { glow: 1, chase: c / 2 })
    b.m = save
  }
  return b
}

/* --------------------------------------------------------------- animals --- */

/** Instance kinds of the animal mesh. */
export const KIND_HORSE = 0
export const KIND_ELEPHANT = 1

/** Origin: the saddle top, where a rider's hips go; facing +z. */
export function buildAnimals(): MeshBuilder {
  const b = new MeshBuilder()
  const H: Paint = { kind: KIND_HORSE, paint: 1 }
  const h: Paint = { kind: KIND_HORSE }
  // Horse: barrel mostly behind the saddle; neck and head well forward of the
  // rider's knees; legs flung out at a gallop.
  b.box(0, -0.25, -0.3, 0.32, 0.42, 0.95, '#ffffff', H)
  b.box(0, -0.03, -0.06, 0.38, 0.06, 0.42, FAIR.red, h)
  b.box(0, -0.06, -0.06, 0.4, 0.03, 0.46, FAIR.gold, h)
  b.box(0, 0.06, 0.38, 0.15, 0.62, 0.2, '#ffffff', H, 0, 0.62)
  b.box(0, 0.12, 0.38, 0.05, 0.62, 0.24, FAIR.gold, h, 0, 0.62)
  b.box(0, 0.4, 0.66, 0.16, 0.2, 0.44, '#ffffff', H, 0, 0.45)
  b.box(0, 0.33, 0.86, 0.12, 0.04, 0.06, FAIR.red, h)
  b.box(0, -0.62, 0.2, 0.08, 0.42, 0.08, '#ffffff', H, 0, 0.6)
  b.box(0.1, -0.6, 0.12, 0.08, 0.4, 0.08, '#ffffff', H, 0, 0.9)
  b.box(-0.1, -0.6, 0.12, 0.08, 0.4, 0.08, '#ffffff', H, 0, 0.9)
  b.box(0.1, -0.6, -0.72, 0.08, 0.42, 0.08, '#ffffff', H, 0, -0.55)
  b.box(-0.1, -0.6, -0.72, 0.08, 0.42, 0.08, '#ffffff', H, 0, -0.55)
  b.box(0, -0.3, -0.86, 0.07, 0.45, 0.07, FAIR.gold, h, 0, -0.5)
  for (const s of [-1, 1]) b.box(s * 0.17, -0.2, -0.06, 0.03, 0.3, 0.06, FAIR.gold, h)
  // Elephant: Kerala temple style, gold forehead plate (nettipattam), ears, tusks.
  const E: Paint = { kind: KIND_ELEPHANT, paint: 1 }
  const e: Paint = { kind: KIND_ELEPHANT }
  const grey = '#8d8f99'
  b.box(0, -0.36, -0.35, 0.62, 0.62, 1.15, grey, e)
  // Caparison cloth over the back, in the instance's colour.
  b.box(0, -0.06, -0.3, 0.66, 0.08, 0.9, '#ffffff', E)
  for (const s of [-1, 1]) b.box(s * 0.335, -0.3, -0.3, 0.02, 0.5, 0.9, '#ffffff', E)
  b.box(0, -0.48, 0.36, 0.36, 0.3, 0.3, grey, e)
  b.box(0, -0.4, 0.7, 0.48, 0.48, 0.42, grey, e)
  b.box(0, -0.32, 0.93, 0.36, 0.44, 0.04, FAIR.gold, { kind: KIND_ELEPHANT, glow: 0.25, chase: 0.3 })
  for (const s of [-1, 1]) {
    b.box(s * 0.32, -0.42, 0.6, 0.05, 0.46, 0.38, grey, e, s * 0.35)
    b.box(s * 0.12, -0.66, 0.9, 0.05, 0.05, 0.32, '#f3efe4', e, 0, -0.5)
  }
  // Trunk hangs, then curls forward: its tip stays clear of the deck at the bottom of the bob.
  b.box(0, -0.62, 0.98, 0.13, 0.32, 0.13, grey, e, 0, 0.3)
  b.box(0, -0.7, 1.1, 0.1, 0.1, 0.18, grey, e, 0, -0.6)
  for (const [x, z] of [
    [0.2, 0.05],
    [-0.2, 0.05],
    [0.2, -0.75],
    [-0.2, -0.75],
  ]) {
    b.box(x, -0.73, z, 0.17, 0.16, 0.17, grey, e)
    b.box(x, -0.66, z, 0.19, 0.03, 0.19, FAIR.gold, e)
  }
  b.box(0, -0.35, -0.95, 0.05, 0.4, 0.05, grey, e, 0, -0.2)
  // Saddle cushion for the rider.
  b.box(0, -0.02, -0.06, 0.5, 0.07, 0.44, FAIR.red, e)
  return b
}

/** Elephants' lowest point under the saddle, and horses': both clear the deck at the bottom of the bob. */
export const ANIMAL_DROP = { horse: 0.82, elephant: 0.82 }
export const ANIMAL_SADDLE_Y = SADDLE_Y

/* ---------------------------------------------------------------- train --- */

export const KIND_LOCO = 0
export const KIND_CARRIAGE = 1

/** Origin: the car's centre on the rails' bed (y = 0); facing +z. */
export function buildTrain(): MeshBuilder {
  const b = new MeshBuilder()
  const L: Paint = { kind: KIND_LOCO }
  const C: Paint = { kind: KIND_CARRIAGE }
  const CP: Paint = { kind: KIND_CARRIAGE, paint: 1 }
  const w = TRAIN_WIDTH
  const wheels = (p: Paint, zs: number[]) => {
    for (const z of zs)
      for (const s of [-1, 1]) {
        const save = b.m.clone()
        b.m.multiply(new Matrix4().makeTranslation(s * (w / 2 - 0.08), 0.21, z)).multiply(new Matrix4().makeRotationZ(Math.PI / 2))
        b.cylinder(0, 0, -0.06, 0.06, 0.19, 0.19, 10, FAIR.dark, p)
        b.m = save
      }
  }
  // Loco: red chassis, green boiler with gold bands, stack, cab, cow-catcher, lamp.
  const ll = LOCO_LENGTH
  b.box(0, 0.36, 0, w - 0.05, 0.22, ll - 0.1, FAIR.red, L)
  wheels(L, [0.75, 0, -0.75])
  b.tube(0, 0.86, 1.15, 0, 0.86, -0.2, 0.4, 12, FAIR.green, L)
  for (const z of [0.95, 0.5, 0.05]) b.tube(0, 0.86, z + 0.03, 0, 0.86, z - 0.03, 0.42, 12, FAIR.gold, L)
  b.cylinder(0, 0.75, 1.2, 1.75, 0.12, 0.17, 8, FAIR.dark, L)
  b.cylinder(0, 0.15, 1.24, 1.42, 0.13, 0.13, 8, FAIR.gold, L)
  b.box(0, 0.98, -0.75, w, 1.0, 0.95, FAIR.red, L)
  b.box(0, 1.53, -0.75, w + 0.14, 0.1, 1.15, FAIR.dark, L)
  for (const s of [-1, 1]) b.box(s * (w / 2 + 0.005), 1.08, -0.72, 0.01, 0.38, 0.5, '#bfe6ff', { kind: KIND_LOCO, glow: 0.35 })
  b.box(0, 0.3, ll / 2 + 0.05, w - 0.2, 0.25, 0.25, FAIR.gold, L, 0, -0.4)
  b.bulb(0, 0.95, 1.22, 0.13, '#fff4c4', { kind: KIND_LOCO, glow: 1.6, chase: 0 })
  for (let k = 0; k < 7; k += 1) b.bulb(-w / 2 - 0.07 + ((w + 0.14) * k) / 6, 1.6, -0.18, 0.05, BULB_COLOURS[k % 6], { kind: KIND_LOCO, glow: 1, chase: k / 7 })
  // Carriage: open tub on a chassis, two benches, a striped canopy on four posts.
  const cl = CAR_LENGTH
  b.box(0, 0.33, 0, w, 0.2, cl - 0.1, FAIR.dark, C)
  wheels(C, [0.65, -0.65])
  b.box(0, 0.45, 0, w - 0.04, 0.06, cl - 0.15, FAIR.wood, C)
  for (const s of [-1, 1]) b.box(s * (w / 2 - 0.03), 0.66, 0, 0.06, 0.42, cl - 0.15, '#ffffff', CP)
  b.box(0, 0.66, cl / 2 - 0.1, w - 0.04, 0.42, 0.06, '#ffffff', CP)
  b.box(0, 0.66, -cl / 2 + 0.1, w - 0.04, 0.42, 0.06, '#ffffff', CP)
  for (const s of [-1, 1]) b.box(s * (w / 2 - 0.01), 0.84, 0, 0.03, 0.04, cl - 0.15, FAIR.gold, C)
  for (const [a] of [SEAT_OFFSETS[0], SEAT_OFFSETS[2]]) {
    // Bench: pan at BENCH_PAN_Y, the rider's hips a little forward of its back.
    b.box(0, (BENCH_PAN_Y + 0.48) / 2, a - 0.08, w - 0.12, BENCH_PAN_Y - 0.48, 0.34, FAIR.red, C)
    b.box(0, BENCH_PAN_Y + 0.3, a - 0.3, w - 0.12, 0.55, 0.06, FAIR.red, C)
  }
  for (const [x, z] of [
    [w / 2 - 0.05, cl / 2 - 0.12],
    [-w / 2 + 0.05, cl / 2 - 0.12],
    [w / 2 - 0.05, -cl / 2 + 0.12],
    [-w / 2 + 0.05, -cl / 2 + 0.12],
  ])
    b.cylinder(x, z, 0.85, 1.95, 0.025, 0.025, 5, FAIR.gold, C)
  for (let k = 0; k < 6; k += 1) b.box(-w / 2 - 0.05 + ((w + 0.1) * (k + 0.5)) / 6, 1.98, 0, (w + 0.1) / 6, 0.05, cl, k % 2 ? FAIR.cream : '#ffffff', k % 2 ? C : CP)
  for (let k = 0; k < 6; k += 1) {
    b.bulb(w / 2 + 0.06, 1.93, -cl / 2 + (cl * (k + 0.5)) / 6, 0.05, BULB_COLOURS[k % 6], { kind: KIND_CARRIAGE, glow: 1, chase: k / 6 })
    b.bulb(-w / 2 - 0.06, 1.93, -cl / 2 + (cl * (k + 0.5)) / 6, 0.05, BULB_COLOURS[(k + 3) % 6], { kind: KIND_CARRIAGE, glow: 1, chase: k / 6 })
  }
  return b
}

/* ----------------------------------------------------------- bumper car --- */

/** Instance kind of a car: with the fair's little driver, or without (a player drives). */
export const KIND_NPC_DRIVER = 0
export const KIND_PLAYER_CAR = 1

/** Origin: the car's centre on the arena floor; facing +z. */
export function buildCar(): MeshBuilder {
  const b = new MeshBuilder()
  const P: Paint = { paint: 1 }
  const floor = 0
  // Rubber skirt all round, then the painted tub, a low cowl and a seat.
  b.box(0, floor + 0.17, 0, 1.36, 0.22, 2.0, FAIR.rubber)
  b.box(0, floor + 0.4, -0.05, 1.18, 0.26, 1.8, '#ffffff', P)
  b.box(0, floor + 0.6, 0.64, 1.12, 0.16, 0.5, '#ffffff', P, 0, -0.18)
  b.box(0, floor + 0.53, 0.0, 1.16, 0.03, 0.06, FAIR.gold)
  const pan = CAR_PAN_Y - 0.1
  b.box(0, pan - 0.04, -0.25, 0.72, 0.08, 0.42, FAIR.dark)
  b.box(0, pan + 0.12, -0.5, 0.78, 0.34, 0.12, '#ffffff', P, 0, -0.15)
  b.box(0, pan + 0.31, -0.53, 0.82, 0.06, 0.14, FAIR.gold)
  b.tube(0, floor + 0.6, 0.46, 0, floor + 0.96, 0.32, 0.025, 5, FAIR.dark)
  b.cylinder(0, 0.32, floor + 0.96, floor + 1.0, 0.16, 0.16, 10, FAIR.dark)
  // The pole up to the ceiling grid, with a spark where it touches: at a back
  // corner, so it never hides the driver from the chase view behind the car.
  b.cylinder(0.46, -0.78, floor + 0.5, ARENA.roofY - ARENA.floorY - 0.04, 0.03, 0.025, 6, FAIR.steel, {}, false)
  b.cylinder(0.46, -0.78, floor + 0.5, floor + 1.0, 0.05, 0.05, 6, '#ffffff', P, false)
  b.bulb(0.46, ARENA.roofY - ARENA.floorY - 0.06, -0.78, 0.09, '#bfe4ff', { glow: 2.2, chase: 0.5 })
  for (const s of [-1, 1]) b.bulb(s * 0.42, floor + 0.5, 0.98, 0.06, '#fff6c8', { glow: 1.4, chase: 0.1 })
  // The fair's own driver (empty cars only): a child in a cap, hands on the wheel.
  const D: Paint = { kind: KIND_NPC_DRIVER }
  const DP: Paint = { kind: KIND_NPC_DRIVER, paint: 1 }
  b.box(0, pan + 0.24, -0.3, 0.3, 0.38, 0.18, '#ffffff', DP)
  b.box(0, pan + 0.55, -0.28, 0.17, 0.19, 0.17, '#c98d62', D)
  b.box(0, pan + 0.66, -0.25, 0.19, 0.06, 0.22, FAIR.red, D)
  for (const s of [-1, 1]) {
    b.box(s * 0.09, pan + 0.04, -0.05, 0.11, 0.1, 0.42, '#2d3a5c', D)
    b.box(s * 0.13, pan + 0.3, -0.02, 0.07, 0.07, 0.42, '#c98d62', D, 0, 0.35)
  }
  return b
}

/** For the material: a colour per car, per carriage and per animal. */
export const CAR_PAINTS = ['#ff3b3b', '#2f7bff', '#ffd23a', '#2fcf6a', '#ff5fd1', '#ff8a1f', '#7d4bd8', '#26c9d8', '#f2f2f2', '#e8344f'].map((c) => new Color(c))
export const CARRIAGE_PAINTS = ['#ffd23a', '#2f9bff', '#ff5fd1'].map((c) => new Color(c))
export const ANIMAL_PAINTS = ['#fff8ee', '#f2d7b6', '#ffffff', '#e9e1ff', '#ffe0ec', '#fff3c4', '#d8f2ff', '#ffffff', '#f6e3cf', '#e3ffe9', '#ffe9d1', '#f0f0ff'].map((c) => new Color(c))
export const ELEPHANT_CLOTHS = ['#e2353b', '#2f6fdc', '#2e9f58', '#d4358c'].map((c) => new Color(c))
