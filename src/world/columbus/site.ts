/**
 * THE COLUMBUS RIDE: how big every piece is, where the boat is at a given
 * swing angle, where each of its 40 seats is, what of the ride you can stand
 * on and what is solid. No three.js, no React: the server mirrors the seat
 * count and the centre, the tests read the rest.
 *
 * Built ON the reserved plot (`./plot.ts`): centred on its (x, z), swinging
 * along its `swingYaw`, inside its 34 m x 20 m.
 *
 * FRAMES.
 *   Plot frame  (u, v, y): u along the swing (+u south-south-east, toward
 *               F13), v along the axle (+v west-south-west, the plain ground;
 *               -v east-north-east, the recreation-ground grass, where the
 *               loading platform is), y up from the ground. `plot.ts` maps it.
 *   Boat frame  (bu, bv, by): bu along the boat (+bu its BOW, the +u end at
 *               rest), bv = v, by up from the boat's PIVOT REFERENCE: the
 *               floor of its middle gangway, ARM metres under the axle. At
 *               swing angle a (radians, + swings the boat toward +u and lifts
 *               its bow) a boat point lands at
 *
 *                 u = (ARM - by) sin a + bu cos a
 *                 y = AXLE_Y - (ARM - by) cos a + bu sin a
 *                 v = bv
 *
 *               which is a rotation by `a` about the axle (`boatToPlot`). At
 *               rest (a = 0) the gangway floor is level with the platform deck.
 *
 * THE MODEL'S FRAME (three.js): a group at (x, 0, z) turned by MODEL_YAW about
 * +y puts local +x on u and local +z on v. The boat is a child group at
 * (0, AXLE_Y, 0) turned by the angle about local +z, its geometry built at
 * (bu, by - ARM, bv).
 *
 * World metres, +x east, +z south (north is -z).
 */

import type { Solid } from '../navigation/festivalSolids'
import { COLUMBUS_PLOT, fromColumbusFrame, toColumbusFrame } from './plot'

type Vec2 = readonly [number, number]

/* ------------------------------------------------------------- placing --- */

export const COLUMBUS_RIDE = {
  x: COLUMBUS_PLOT.x,
  z: COLUMBUS_PLOT.z,
  swingYaw: COLUMBUS_PLOT.swingYaw,
  cell: COLUMBUS_PLOT.cell,
} as const

export const COLUMBUS_RIDE_LABEL = 'Columbus ride'

/** three's rotation.y for the ride's group: local +x -> u, local +z -> v. */
export const MODEL_YAW = -COLUMBUS_PLOT.swingYaw

/** Unit vectors of the plot frame in the world (x, z). */
export const U_DIR: Vec2 = [Math.cos(COLUMBUS_PLOT.swingYaw), Math.sin(COLUMBUS_PLOT.swingYaw)]
export const V_DIR: Vec2 = [-Math.sin(COLUMBUS_PLOT.swingYaw), Math.cos(COLUMBUS_PLOT.swingYaw)]

export const toWorld = fromColumbusFrame
export const toLocal = toColumbusFrame

/** The controller's heading (looks along (-sin h, -cos h)) for a world direction (dx, dz). */
export function headingOf(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz)
}

/* --------------------------------------------------------------- sizes --- */

/** The axle, metres over the ground. */
export const AXLE_Y = 12.2
/** Axle to the boat's pivot reference (its gangway floor), metres: the pendulum's length. */
export const ARM = 11
/** The loading platform's deck, and the boat's gangway floor at rest. */
export const DECK_Y = AXLE_Y - ARM
/** Highest swing, degrees and radians. */
export const MAX_SWING_DEG = 75
export const MAX_SWING = (MAX_SWING_DEG * Math.PI) / 180

/** The hull: half its length (stem to stern post) and half its beam. */
export const HULL_HALF = 7.5
export const BEAM_HALF = 2.25
/** Keel depth under the gangway floor at midships, and the gunwale over it. */
export const KEEL_MID = -0.85
export const GUNWALE_MID = 0.95

/** Half-width of the hull at station bu, at its widest (the gunwale). */
export function hullHalfWidth(bu: number): number {
  const k = Math.min(1, Math.abs(bu) / HULL_HALF)
  return BEAM_HALF * Math.sqrt(Math.max(0, 1 - k ** 4))
}

/**
 * The keel's radius from the axle. The keel is an arc about the axle (the
 * real ride's banana hull): every point of the boat is then no farther from
 * the axle than the keel at midships, so its ends clear the ground at every
 * angle by the same 0.35 m the keel clears it at rest. A straighter keel's
 * ends, ~13 m out, would dig in as they pass under the axle.
 */
export const KEEL_RADIUS = ARM - KEEL_MID

/** The keel line: an arc about the axle, rising toward both ends. */
export function keelAt(bu: number): number {
  const u = Math.min(HULL_HALF, Math.abs(bu))
  return ARM - Math.sqrt(KEEL_RADIUS * KEEL_RADIUS - u * u)
}

/** The gunwale (sheer) line: it sweeps up into the raised bow and stern. */
export function sheerAt(bu: number): number {
  const k = Math.min(1, Math.abs(bu) / HULL_HALF)
  return GUNWALE_MID + 2.5 * k ** 2.2
}

/**
 * The hull's section: half-width at fraction s (0 keel .. 1 gunwale) of the
 * way up at station bu. A round-bilged U, a touch of flare at the top.
 */
export function sectionHalfWidth(bu: number, s: number): number {
  const c = Math.min(1, Math.max(0, s))
  return hullHalfWidth(bu) * (0.28 + 0.72 * Math.sin((c * Math.PI) / 2) ** 0.8)
}

/** The hull's outer half-width at height by (boat frame) at station bu, or 0 under the keel. */
export function hullHalfWidthAt(bu: number, by: number): number {
  const k = keelAt(bu)
  const s = sheerAt(bu)
  if (by <= k) return 0
  return sectionHalfWidth(bu, (by - k) / (s - k))
}

/** The hull's skin, metres. */
export const SKIN = 0.08

/* -------------------------------------------------------------- seats --- */

/** Rows a side, seats a row, and seats in all. */
export const ROWS_PER_SIDE = 5
export const SEATS_PER_ROW = 4
export const SEAT_COUNT = 2 * ROWS_PER_SIDE * SEATS_PER_ROW
/** Each row's bench, along the boat (|bu|), from the middle out. */
export const ROW_BU: readonly number[] = [1.6, 2.45, 3.3, 4.15, 5.0]
/** Each row stands this much higher than the one inside it (tiered toward the ends). */
export const ROW_RISE = 0.32
/** A bench's pan over its row's floor. */
export const PAN_UP = 0.45
/** Seats across the beam (bv), the platform side first. */
export const SEAT_BV: readonly number[] = [-1.35, -0.45, 0.45, 1.35]
/** A seat's width across the beam, and the pan's depth along the boat. */
export const SEAT_WIDTH = 0.84
export const PAN_DEPTH = 0.46
/** The rider's seat point (under the buttocks) sits this far outboard of the row's line. */
export const HIP_OUT = 0.06
/** The backrest's line, outboard of the row's line, and its top over the pan. */
export const BACK_OUT = 0.3
export const BACK_UP = 0.55
/** The gangway between the two halves: |bu| under this is floor at by = 0. */
export const GANGWAY_HALF = ROW_BU[0] - 0.5

/** The floor of row k, boat frame. */
export function rowFloor(k: number): number {
  return ROW_RISE * k
}

export type SeatSpec = {
  readonly index: number
  /** 0: the bow half (+bu), 1: the stern half (-bu). */
  readonly side: 0 | 1
  readonly row: number
  readonly col: number
  /** The seat point (under the rider's buttocks), boat frame. */
  readonly bu: number
  readonly bv: number
  readonly by: number
  /** +1 for the bow half: the rider faces -bu (the middle); the stern half faces +bu. */
  readonly sign: 1 | -1
}

/** Every seat: index = side * 20 + row * 4 + col. */
export const SEATS: readonly SeatSpec[] = (() => {
  const out: SeatSpec[] = []
  for (let side = 0; side < 2; side += 1) {
    const sign = side === 0 ? 1 : -1
    for (let row = 0; row < ROWS_PER_SIDE; row += 1) {
      for (let col = 0; col < SEATS_PER_ROW; col += 1) {
        out.push({
          index: out.length,
          side: side as 0 | 1,
          row,
          col,
          bu: sign * (ROW_BU[row] + HIP_OUT),
          bv: SEAT_BV[col],
          by: rowFloor(row) + PAN_UP,
          sign: sign as 1 | -1,
        })
      }
    }
  }
  return out
})()

/* ---------------------------------------------------------- the boat --- */

export type PlotPoint = { u: number; v: number; y: number }

/** A boat-frame point at swing angle `a`, in the plot frame. Writes `out`. */
export function boatToPlot(bu: number, by: number, bv: number, a: number, out: PlotPoint): PlotPoint {
  const c = Math.cos(a)
  const s = Math.sin(a)
  const r = ARM - by
  out.u = r * s + bu * c
  out.y = AXLE_Y - r * c + bu * s
  out.v = bv
  return out
}

export type WorldPoint = { x: number; y: number; z: number }

/** A boat-frame point at swing angle `a`, in the world. Writes `out`. */
export function boatToWorld(bu: number, by: number, bv: number, a: number, out: WorldPoint): WorldPoint {
  const c = Math.cos(a)
  const s = Math.sin(a)
  const r = ARM - by
  const u = r * s + bu * c
  out.y = AXLE_Y - r * c + bu * s
  out.x = COLUMBUS_RIDE.x + u * U_DIR[0] + bv * V_DIR[0]
  out.z = COLUMBUS_RIDE.z + u * U_DIR[1] + bv * V_DIR[1]
  return out
}

/** Heading of a rider in seat `i` (they face the middle of the boat, along -sign * u). */
export function seatHeading(i: number): number {
  const s = SEATS[i].sign
  return headingOf(-s * U_DIR[0], -s * U_DIR[1])
}

/** The lean, + forward, a rider in seat `i` has at swing angle `a`: the boat's tilt toward their front. */
export function seatLean(i: number, a: number): number {
  return SEATS[i].sign * a
}

/**
 * Where a seated body STANDS for the nav and the room: the seat's point at
 * rest, on the ground under it. Fixed (inside the swing's fence, where no one
 * can walk), so another player's position names their seat however the boat
 * swings; the figure itself is drawn on the swinging seat (`nav.ts`).
 */
export const SEAT_ANCHORS: readonly Vec2[] = SEATS.map((s) => toWorld(s.bu, s.bv))

/* ------------------------------------------------------ the A-frames --- */

/** The A-frame's four footings (plot frame): each tower's two legs, either side of the axle. */
export const FOOTINGS: readonly Vec2[] = COLUMBUS_PLOT.footings
/** Where each tower's legs meet under the axle: |v| at the top. */
export const TOWER_TOP_V = 3.4
/** Leg section, metres. */
export const LEG_W = 0.36
/** The hubs: the arms turn on the axle at |v| = HUB_V. */
export const HUB_V = 2.62
/** The swing arms' struts: their section, and where they meet the hull (|bu|, by). */
export const STRUT_W = 0.24
export const STRUT_FOOT_BU = 1.45
export const STRUT_FOOT_BY = GUNWALE_MID - 0.1
/** The axle tube's radius and its half-length (|v|). */
export const AXLE_R = 0.28
export const AXLE_HALF = TOWER_TOP_V + 0.45

/** A point on tower leg `k` (0..3, as FOOTINGS) at height y: (u, v). */
export function legAt(k: number, y: number): Vec2 {
  const [fu, fv] = FOOTINGS[k]
  const t = Math.min(1, Math.max(0, y / AXLE_Y))
  return [fu * (1 - t), fv + (Math.sign(fv) * TOWER_TOP_V - fv) * t]
}

/* ------------------------------------------------- platform and fence --- */

/** The fence round the swing, half-extents (the plot's). */
export const FENCE = { hu: COLUMBUS_PLOT.fenceHalfLength, hv: COLUMBUS_PLOT.fenceHalfWidth, height: 1.15 } as const

/**
 * The loading platform, on the grass (-v) side, between the boat and the
 * fence line: a deck DECK_Y up, its outer edge on the fence line.
 */
export const PLATFORM = { u0: -7, u1: 7, v0: -FENCE.hv, v1: -3.1 } as const
/** The gate rail along the platform's inner edge: nobody steps off toward the boat. */
export const GATE_RAIL_V = -3.22
/** The four boarding gates in the gate rail: their centres (u) and width. */
export const BOARD_GATES_U: readonly number[] = [-5.2, -2.4, 2.4, 5.2]
export const BOARD_GATE_W = 1.3

/** The entry: a stair straight down off the platform's north end to the queue apron. */
export const STAIR = { u0: -6.5, u1: -4.7, v0: PLATFORM.v0, v1: PLATFORM.v0 - 1.8, steps: 6 } as const
/**
 * The exit: a ramp alongside the platform's outer edge, from a landing at
 * deck height by the exit gate down to the apron's south end (1 in 7.9).
 */
export const RAMP = { landU0: -2.2, landU1: -0.7, u1: 8.8, v0: PLATFORM.v0 - 1.6, v1: PLATFORM.v0 } as const
/** The queue apron in front of the stair (plot frame). */
export const QUEUE = { u0: -9, u1: -3.2, v0: -COLUMBUS_PLOT.width / 2 + 0.3, v1: STAIR.v1 } as const

/** Railing heights over whatever they stand on. */
export const RAIL_H = 1.1

/** The entry gate (top of the stair, on the deck) and the prompt there. */
export const ENTRY_POINT: Vec2 = toWorld((STAIR.u0 + STAIR.u1) / 2, PLATFORM.v0 + 0.8)
export const ENTRY_REACH = 2.8
/** Where a rider who got off is put: on the deck by the exit gate, a little apart by seat. */
export function exitPoint(seat: number): Vec2 {
  const k = ((seat % 6) - 2.5) * 0.45
  return toWorld((RAMP.landU0 + RAMP.landU1) / 2 + k, PLATFORM.v0 + 1.1 + (seat % 2) * 0.5)
}
/** Where a rider who got off while boarding is put: back by the entry gate. */
export function boardingExitPoint(seat: number): Vec2 {
  return toWorld((STAIR.u0 + STAIR.u1) / 2 + ((seat % 3) - 1) * 0.5, PLATFORM.v0 + 1.4)
}
/** Facing on getting off: toward the exit (the ramp, +u) or back to the stair (-v). */
export const EXIT_HEADING = headingOf(U_DIR[0], U_DIR[1])
export const BOARD_EXIT_HEADING = headingOf(-V_DIR[0], -V_DIR[1])

/** The ride's footprint (fence, platform, stair, ramp), plot frame boxes. */
const FOOT_BOXES: readonly { u0: number; u1: number; v0: number; v1: number }[] = [
  { u0: -FENCE.hu, u1: FENCE.hu, v0: -FENCE.hv, v1: FENCE.hv },
  { u0: STAIR.u0, u1: STAIR.u1, v0: STAIR.v1, v1: STAIR.v0 },
  { u0: RAMP.landU0, u1: RAMP.u1, v0: RAMP.v0, v1: RAMP.v1 },
]

/** Is (x, z) on the ride's fenced ground, platform, stair or ramp (grown by `pad`)? The apron is not. */
export function inColumbusRide(x: number, z: number, pad = 0): boolean {
  const dx = x - COLUMBUS_RIDE.x
  const dz = z - COLUMBUS_RIDE.z
  if (dx * dx + dz * dz > 22 * 22) return false
  const u = dx * U_DIR[0] + dz * U_DIR[1]
  const v = dx * V_DIR[0] + dz * V_DIR[1]
  for (const b of FOOT_BOXES) {
    if (u >= b.u0 - pad && u <= b.u1 + pad && v >= b.v0 - pad && v <= b.v1 + pad) return true
  }
  return false
}

/**
 * Height of what you stand on at (x, z): the deck, a stair tread or the ramp;
 * null anywhere else (the ground). The stair answers as its treads.
 */
export function columbusFloorAt(x: number, z: number): number | null {
  const dx = x - COLUMBUS_RIDE.x
  const dz = z - COLUMBUS_RIDE.z
  if (dx * dx + dz * dz > 22 * 22) return null
  const u = dx * U_DIR[0] + dz * U_DIR[1]
  const v = dx * V_DIR[0] + dz * V_DIR[1]
  return floorAtLocal(u, v)
}

export function floorAtLocal(u: number, v: number): number | null {
  if (u >= PLATFORM.u0 && u <= PLATFORM.u1 && v >= PLATFORM.v0 && v <= PLATFORM.v1) return DECK_Y
  if (u >= STAIR.u0 && u <= STAIR.u1 && v < STAIR.v0 && v >= STAIR.v1) {
    const tread = (STAIR.v0 - STAIR.v1) / STAIR.steps
    const below = Math.floor((STAIR.v0 - v) / tread) // 0 at the top tread
    return Math.max(0, DECK_Y - ((below + 1) * DECK_Y) / STAIR.steps)
  }
  if (v >= RAMP.v0 && v < RAMP.v1 && u >= RAMP.landU0 && u <= RAMP.u1) {
    if (u <= RAMP.landU1) return DECK_Y
    return Math.max(0, DECK_Y * (1 - (u - RAMP.landU1) / (RAMP.u1 - RAMP.landU1)))
  }
  return null
}

/* ------------------------------------------------------------- solids --- */

function rail(tag: Solid['tag'], ua: number, va: number, ub: number, vb: number, r = 0.08): Solid {
  const [ax, az] = toWorld(ua, va)
  const [bx, bz] = toWorld(ub, vb)
  return { kind: 'capsule', tag, ax, az, bx, bz, r }
}

/**
 * What of it is solid, for the player's nav and the camera.
 *
 *   - the fence round the swing (its -v side only beyond the platform, whose
 *     own outer railing stands on the fence line);
 *   - the platform's railings: the gate rail along its inner edge, its two
 *     ends, its outer edge either side of the stair and the exit landing;
 *   - the stair's side walls and the ramp's outer railing and top end;
 *   - the A-frame towers' footings, and the two grass-side legs where they
 *     pass through the deck.
 *
 * The stair, the exit landing, the ramp and the queue apron are open.
 */
export function columbusSolids(): Solid[] {
  const out: Solid[] = []
  const F = FENCE
  // The fence.
  out.push(rail('fence', -F.hu, F.hv, F.hu, F.hv, 0.07))
  out.push(rail('fence', -F.hu, -F.hv, -F.hu, F.hv, 0.07))
  out.push(rail('fence', F.hu, -F.hv, F.hu, F.hv, 0.07))
  out.push(rail('fence', -F.hu, -F.hv, PLATFORM.u0, -F.hv, 0.07))
  out.push(rail('fence', PLATFORM.u1, -F.hv, F.hu, -F.hv, 0.07))
  // The platform: gate rail, ends, outer edge (stair opening, exit landing).
  out.push(rail('railing', PLATFORM.u0, GATE_RAIL_V, PLATFORM.u1, GATE_RAIL_V))
  out.push(rail('railing', PLATFORM.u0, GATE_RAIL_V, PLATFORM.u0, PLATFORM.v0, 0.1))
  out.push(rail('railing', PLATFORM.u1, GATE_RAIL_V, PLATFORM.u1, PLATFORM.v0, 0.1))
  out.push(rail('railing', PLATFORM.u0, PLATFORM.v0, STAIR.u0, PLATFORM.v0, 0.1))
  out.push(rail('railing', STAIR.u1, PLATFORM.v0, RAMP.landU0, PLATFORM.v0, 0.1))
  out.push(rail('railing', RAMP.landU1, PLATFORM.v0, PLATFORM.u1, PLATFORM.v0, 0.1))
  // The stair's walls.
  out.push(rail('railing', STAIR.u0, PLATFORM.v0, STAIR.u0, STAIR.v1, 0.1))
  out.push(rail('railing', STAIR.u1, PLATFORM.v0, STAIR.u1, STAIR.v1, 0.1))
  // The ramp: its top end and its outer side.
  out.push(rail('railing', RAMP.landU0, RAMP.v1, RAMP.landU0, RAMP.v0, 0.1))
  out.push(rail('railing', RAMP.landU0, RAMP.v0, RAMP.u1, RAMP.v0, 0.1))
  // The A-frame footings, and the grass-side legs through the deck (to head height over it).
  for (let k = 0; k < FOOTINGS.length; k += 1) {
    const [u, v] = FOOTINGS[k]
    const [x, z] = toWorld(u, v)
    out.push({ kind: 'circle', tag: 'rig', x, z, r: 0.6 })
    if (v < 0) {
      const [hu, hv] = legAt(k, DECK_Y + 2.1)
      out.push(rail('rig', u, v, hu, hv, 0.34))
    }
  }
  return out
}

/* ------------------------------------------------------------- camera --- */

/** The ride lens is kept out on the grass side, at least this far from the axle line (|v|). */
export const LENS_V = 5.95
/** ...and at least this high (the platform's railings top out at DECK_Y + RAIL_H). */
export const LENS_FLOOR = DECK_Y + RAIL_H + 0.45

/** The volume the boat sweeps, plot frame: the walking camera stays out of it. */
export const SWING_BOX = { hu: 13.2, hv: 2.8, top: 19.5 } as const

/* ------------------------------------------------------------- budgets --- */

/**
 * Draw calls, all told: the frame, platform and fence (1), their bulbs (1),
 * the boat (1), its bulbs (1), the lap bars (1, instanced), the boarding
 * gates (1, instanced). Riders are real figures through the people crowd.
 */
export const COLUMBUS_DRAW_CALLS = 6
