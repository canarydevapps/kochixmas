/**
 * THE FLASH TOWER: where it stands, which way its riders look, how big every
 * piece is, what of it is solid and what you can stand on. No three.js, no
 * React: the server mirrors `FT_CENTRE`, the tests read the rest.
 *
 * The owner, 2026-12-25, with four photos of a fairground drop tower: "build
 * this one, orange yellow theme, mostly yellow; not circular, I want it
 * straight to the world view; 8 people at a time; name it Flash Tower; 8
 * people can control their ride, up and down manually, default auto up and
 * down; enter from the platform; 8 seats separately, the same view, like
 * moving alone, not connected". Then, on the aerial map: "put the flash tower
 * here - in I14".
 *
 * WHAT IT IS. A flat-faced yellow lattice tower 50 m tall and 12 m wide, with
 * EIGHT separate tracks in one straight row down its front face. Each track
 * carries one seat on its own carriage, so every seat climbs, hangs and
 * drops on its own and all eight riders look the same way, out from the face.
 * A loading platform in front of the face, 1 m up, with eight gated bays and
 * a stair down the middle of its front edge.
 *
 * WHERE. Map cell I14 (x 0..20, z -40..-20), Tree Side, on the open ground
 * south-east of Club effigy 8. The footprint (tower, platform and stair,
 * 13.2 m x 9.6 m) is centred at about (8.8, -28.4): as near the middle of
 * the cell as the effigy allows. Club effigy 8's site at (-6, -40) needs a
 * 10.5 m disc of solid-free ground (`clubSites.test.ts`); the nearest solid
 * here stays more than 12 m from it. The bazaar lane's stalls (x >= 21.7) are
 * 5 m east of the east corner.
 *
 * WHICH WAY. The riders face heading 10 degrees (north, 10 degrees west of
 * it): the middle of what the festival has to show from I14. Bearings from
 * the tower (the controller's heading, + is west of north): Pappanji and the
 * canal 21-26, main stage 22, giant wheel plot 12, DJ -2.5, Rainbow Bridge
 * -17. From 42 m up they all sit inside a 45-degree fan straight ahead, with
 * the bridge on the right and the Pappanji's island on the left. The stair
 * faces the same way, toward the rain tree and the maidan, where people come
 * from. The opening camera (south, at (25, 45, 25)) sees the BACK of the
 * tower, which carries the name too.
 *
 * LOCAL FRAME. u along the face (the riders' right), v straight out from the
 * face (where the riders look), y up from the ground. v = 0 is the face's
 * plane. World = (x, z) + u * RIGHT + v * FORWARD.
 *
 * World metres, +x east, +z south (north is -z).
 */

import type { Solid } from '../navigation/festivalSolids'

type Vec2 = readonly [number, number]

/* ----------------------------------------------------------- placement --- */

/**
 * The one knob. (x, z): the middle of the face line at the ground. `facing`:
 * the heading the riders look along, in the controller's convention (heading
 * h looks along (-sin h, -cos h); 0 is north). Move or turn the tower here.
 */
export const FLASH_TOWER = {
  x: 9,
  z: -27,
  facing: (10 * Math.PI) / 180,
  /** Map cell its footprint's middle is in. */
  cell: 'I14',
} as const

export const FLASH_TOWER_LABEL = 'Flash Tower'

/** Unit vector the riders look along, world. */
export const FORWARD: Vec2 = [-Math.sin(FLASH_TOWER.facing), -Math.cos(FLASH_TOWER.facing)]
/** Unit vector to the riders' right, world. */
export const RIGHT: Vec2 = [-FORWARD[1], FORWARD[0]]
/** The model's yaw about +y for a mesh built facing +z (three's rotation.y). */
export const MODEL_YAW = FLASH_TOWER.facing + Math.PI

/* -------------------------------------------------------------- sizes --- */

export const SEAT_COUNT = 8
/** Centre to centre of neighbouring tracks, metres. */
export const SEAT_PITCH = 1.45
/** Where each seat's track runs, along the face. */
export const SEAT_U: readonly number[] = Array.from({ length: SEAT_COUNT }, (_, i) => (i - (SEAT_COUNT - 1) / 2) * SEAT_PITCH)

/** The lattice body behind the tracks. */
export const BODY = { u0: -5.95, u1: 5.95, v0: -3.3, v1: -1.2 } as const
/** Top of the lattice and the crown with the name on it. */
export const TOWER_TOP = 50
export const CROWN = { y0: 44.8, y1: 48.8 } as const
/** The ball on top, its centre and radius. */
export const BALL = { y: 52.2, r: 1.6 } as const

/** Each track's two rails, either side of its seat, in the face's plane. */
export const RAIL = { du: 0.42, v: -0.32, size: 0.12 } as const

/** The loading platform in front of the face. */
export const DECK_Y = 1.0
export const PLATFORM = { u0: -6.6, u1: 6.6, v0: BODY.v1, v1: 3.7 } as const
/** The gate rail between the walkway and the seats: nobody walks under a seat. */
export const GATE_V = 1.3
/** The stair down the middle of the platform's front edge. */
export const STAIR = { u0: -2.2, u1: 2.2, v0: PLATFORM.v1, v1: 6.2, steps: 5 } as const

/** Whole footprint, local. */
export const FOOTPRINT = { u0: PLATFORM.u0, u1: PLATFORM.u1, v0: BODY.v0 - 0.1, v1: STAIR.v1 } as const

/* -------------------------------------------------------------- seats --- */

/** The seat's base (bottom of its frame) over the deck at rest. */
export const SEAT_BASE_OVER_DECK = 0.08
/** Seat pan top over the seat's base. */
export const SEAT_PAN = 0.46
/** Where the rider's hips are, out from the face. */
export const SIT_V = 0.2
/** Highest a seat goes, metres above its rest. A rider's eyes are then about 43 m up. */
export const LIFT_MAX = 40

/** World y of a seat's base at lift `l`. */
export function seatBaseY(l: number): number {
  return DECK_Y + SEAT_BASE_OVER_DECK + l
}

/** World y of a seat's pan (where a rider sits) at lift `l`. */
export function seatPanY(l: number): number {
  return seatBaseY(l) + SEAT_PAN
}

/** Where a rider in seat `i` is, world x/z (the hips). */
export const SIT_POINTS: readonly Vec2[] = SEAT_U.map((u) => toWorld(u, SIT_V))

/** Where you stand to board seat `i`: on the walkway, in front of its gate. */
export const BAY_V = GATE_V + 0.65
export const BAY_POINTS: readonly Vec2[] = SEAT_U.map((u) => toWorld(u, BAY_V))
/** The boarding prompt's reach, metres. Bays are 1.45 m apart: the nearest wins. */
export const BAY_REACH = 1.15

/* --------------------------------------------------------------- frame --- */

export function toWorld(u: number, v: number): Vec2 {
  return [FLASH_TOWER.x + u * RIGHT[0] + v * FORWARD[0], FLASH_TOWER.z + u * RIGHT[1] + v * FORWARD[1]]
}

/** World x/z into the tower's (u, v). Writes `out`. */
export function toLocal(x: number, z: number, out: { u: number; v: number }): { u: number; v: number } {
  const dx = x - FLASH_TOWER.x
  const dz = z - FLASH_TOWER.z
  out.u = dx * RIGHT[0] + dz * RIGHT[1]
  out.v = dx * FORWARD[0] + dz * FORWARD[1]
  return out
}

const scratch = { u: 0, v: 0 }

/** The footprint as a world bounding box, padded: a cheap first test. */
export const FOOTPRINT_BOX = (() => {
  const xs: number[] = []
  const zs: number[] = []
  for (const u of [FOOTPRINT.u0, FOOTPRINT.u1]) {
    for (const v of [FOOTPRINT.v0, FOOTPRINT.v1]) {
      const [x, z] = toWorld(u, v)
      xs.push(x)
      zs.push(z)
    }
  }
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) }
})()

/** Is (x, z) on the tower's footprint (grown by `pad`)? */
export function inFlashTowerFootprint(x: number, z: number, pad = 0): boolean {
  if (x < FOOTPRINT_BOX.minX - pad || x > FOOTPRINT_BOX.maxX + pad) return false
  if (z < FOOTPRINT_BOX.minZ - pad || z > FOOTPRINT_BOX.maxZ + pad) return false
  toLocal(x, z, scratch)
  const { u, v } = scratch
  if (v < FOOTPRINT.v0 - pad || v > FOOTPRINT.v1 + pad) return false
  if (v > PLATFORM.v1 + pad) return u >= STAIR.u0 - pad && u <= STAIR.u1 + pad
  return u >= FOOTPRINT.u0 - pad && u <= FOOTPRINT.u1 + pad
}

/**
 * Height of what you stand on at (x, z): the deck, or a stair tread; null
 * off the platform and stair. The stair is answered as its treads (the body
 * steps up 0.2 m at a time) and the deck stops at the lattice.
 */
export function flashTowerFloorAt(x: number, z: number): number | null {
  if (x < FOOTPRINT_BOX.minX || x > FOOTPRINT_BOX.maxX || z < FOOTPRINT_BOX.minZ || z > FOOTPRINT_BOX.maxZ) return null
  toLocal(x, z, scratch)
  const { u, v } = scratch
  if (v >= PLATFORM.v0 && v <= PLATFORM.v1 && u >= PLATFORM.u0 && u <= PLATFORM.u1) return DECK_Y
  if (v > PLATFORM.v1 && v <= STAIR.v1 && u >= STAIR.u0 && u <= STAIR.u1) {
    const tread = (STAIR.v1 - STAIR.v0) / STAIR.steps
    const below = Math.floor((v - STAIR.v0) / tread) // 0 at the top tread
    return Math.max(0, DECK_Y - ((below + 1) * DECK_Y) / (STAIR.steps + 1))
  }
  return null
}

/* -------------------------------------------------------------- solids --- */

function box(tag: Solid['tag'], u0: number, u1: number, v0: number, v1: number): Solid {
  const [x, z] = toWorld((u0 + u1) / 2, (v0 + v1) / 2)
  return { kind: 'box', tag, x, z, hu: (u1 - u0) / 2, hv: (v1 - v0) / 2, cu: RIGHT[0], su: RIGHT[1] }
}

function rail(tag: Solid['tag'], ua: number, va: number, ub: number, vb: number, r = 0.08): Solid {
  const [ax, az] = toWorld(ua, va)
  const [bx, bz] = toWorld(ub, vb)
  return { kind: 'capsule', tag, ax, az, bx, bz, r }
}

/**
 * What of it is solid, for the player's nav and the camera.
 *
 *   - the lattice body and its legs;
 *   - the gate rail along the whole face (nobody walks under a seat: the
 *     seats come down behind it, onto the deck);
 *   - the platform's railings: its two ends and its front either side of
 *     the stair, and the stair's two side walls;
 *   - the platform's skirt, so nobody walks underneath the deck: its ends
 *     and front are the railings' lines, which are also the deck's edges.
 */
export function flashTowerSolids(): Solid[] {
  const out: Solid[] = []
  out.push(box('wall', BODY.u0 - 0.1, BODY.u1 + 0.1, BODY.v0 - 0.1, BODY.v1))
  // The gate rail, end to end, and the walkway's two ends round to it.
  out.push(rail('railing', PLATFORM.u0, GATE_V, PLATFORM.u1, GATE_V))
  out.push(rail('railing', PLATFORM.u0, PLATFORM.v0, PLATFORM.u0, PLATFORM.v1, 0.1))
  out.push(rail('railing', PLATFORM.u1, PLATFORM.v0, PLATFORM.u1, PLATFORM.v1, 0.1))
  // Front edge, either side of the stair.
  out.push(rail('railing', PLATFORM.u0, PLATFORM.v1, STAIR.u0, PLATFORM.v1, 0.1))
  out.push(rail('railing', STAIR.u1, PLATFORM.v1, PLATFORM.u1, PLATFORM.v1, 0.1))
  // The stair's side walls.
  out.push(rail('railing', STAIR.u0, PLATFORM.v1, STAIR.u0, STAIR.v1, 0.1))
  out.push(rail('railing', STAIR.u1, PLATFORM.v1, STAIR.u1, STAIR.v1, 0.1))
  return out
}

/* ------------------------------------------------------------- budgets --- */

/**
 * Draw calls, all told: the tower, platform and stair (1), the night glow
 * strips (1), the name signs (1), the eight seats (1, instanced), their
 * restraints (1, instanced), the bay lamps (1, instanced). NPC riders are
 * real figures through the people crowd, one call per figure type in use.
 */
export const FLASH_TOWER_DRAW_CALLS = 6
