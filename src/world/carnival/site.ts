/**
 * THE CARNIVAL'S PLAN: every piece of the fun-fair in the zone's local frame,
 * what of it is solid, where the prompts are and where riders are set down.
 * No three.js, no React: the server mirrors `CARNIVAL_CENTRE`, the tests read
 * the rest.
 *
 * LOCAL FRAME. Origin at the zone's centre (`zone.CARNIVAL_CENTRE`), axes
 * along the world's (+x east, +z south), so local = world - centre. The zone
 * is 33 m (x) by 43 m (z):
 *
 *                       north fence (z -21.3)
 *        +-----------------------------------------------+
 *        |  .--train loop--.    \        +--------------+ |
 *        |  |   (plaza)    |     \       | BUMPER CARS  | |
 *        |  |              |      \      | 12 x 16.5 m  | |
 *        |  |              |   sight      +--------------+ |
 *        |  |  ============X=====wedge=================== ARCH (east, gate)
 *        |  |   CAROUSEL   |STATION \                     |
 *        |  |   13 m       |platform  \                   |
 *        |  '--------------'            \                 |
 *        +-----------------------------------------------+
 *                       south fence (z +21.3)
 *
 * THE SIGHT WEDGE (`sightline.ts`). From the Tree Side approach (south-east,
 * off the plan) the lines of sight to Santa's sleigh and to the blue Pappanji
 * cross the zone from its south-east to its north-west corner. Nothing tall
 * stands in that wedge: the carousel is in the south-west piece, the bumper
 * arena in the north-east one, and only low things (fence, track, the train,
 * the station's low roof) cross it, under the line of sight. Tests hold it.
 *
 * The train loop takes the west half; the carousel stands inside it. The path
 * from the arch runs west, past the arena's door and the station, and over
 * the track on a planked level crossing (X) into the loop's plaza.
 */

import type { Solid } from '../navigation/festivalSolids'
import { clearOfSight } from './sightline'
import { CARNIVAL_CENTRE, CARNIVAL_HALF, type Vec2 } from './zone'

/* --------------------------------------------------------------- frame --- */

export function toWorld(lx: number, lz: number): Vec2 {
  return [CARNIVAL_CENTRE[0] + lx, CARNIVAL_CENTRE[1] + lz]
}

export function toLocal(x: number, z: number): Vec2 {
  return [x - CARNIVAL_CENTRE[0], z - CARNIVAL_CENTRE[1]]
}

/** Heading (controller convention: h looks along (-sin h, -cos h); 0 north) of a direction. */
export function headingOf(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz)
}

/* --------------------------------------------------------------- fence --- */

/** The perimeter fence, local: a rectangle just inside the zone's edge, open at the arch. */
export const FENCE = {
  hx: CARNIVAL_HALF[0] - 0.2,
  hz: CARNIVAL_HALF[1] - 0.2,
  height: 1.05,
  /** Half width of the gap in the east fence under the arch. */
  gateHalf: 3.2,
  /** Collider half thickness. */
  r: 0.12,
} as const

/** The entrance arch over the gap: two towers either side and a lit board on top. */
export const ARCH = {
  /** Towers' centre line, local x (just inside the fence). */
  lx: FENCE.hx - 0.45,
  /** Tower centres at lz = +-this. */
  half: FENCE.gateHalf + 0.5,
  tower: 0.45,
  towerTop: 6.4,
  /** The name board, its bottom and top, over the gap. */
  boardY0: 4.9,
  boardY1: 7.3,
  boardDepth: 0.3,
} as const

export const POLE_HEIGHT = 4.3
/** A pole's top, its bulb included. */
const POLE_TOP = POLE_HEIGHT + 0.26

/** May a thing `top` metres tall stand at local (lx, lz), as far as the sight wedge goes? */
export function clearOfSightLocal(lx: number, lz: number, top: number): boolean {
  const [x, z] = toWorld(lx, lz)
  return clearOfSight(x, z, top)
}

/**
 * Bunting poles round the fence, local (every ~5.5 m, the corners included,
 * the gate left open), and the light strings between neighbours. Poles and
 * strings that would stand up into the sight wedge are left out: a gap in the
 * bunting where the view to Santa and the Pappanji passes.
 */
const BUNTING = (() => {
  const all: Vec2[] = []
  const { hx, hz, gateHalf } = FENCE
  const side = (ax: number, az: number, bx: number, bz: number) => {
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 5.5))
    for (let i = 0; i < n; i += 1) all.push([ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n])
  }
  // Clockwise from the north-west corner; the east side in two halves, round the gate.
  side(-hx, -hz, hx, -hz)
  side(hx, -hz, hx, -gateHalf - 1.2)
  all.push([hx, -gateHalf - 1.2])
  side(hx, gateHalf + 1.2, hx, hz)
  side(hx, hz, -hx, hz)
  side(-hx, hz, -hx, -hz)
  const keep = all.map(([x, z]) => clearOfSightLocal(x, z, POLE_TOP))
  const poles: Vec2[] = []
  const index = all.map((p, i) => (keep[i] ? poles.push(p) - 1 : -1))
  const spans: (readonly [number, number])[] = []
  for (let i = 0; i < all.length; i += 1) {
    const j = (i + 1) % all.length
    if (!keep[i] || !keep[j]) continue
    const [ax, az] = all[i]
    const [bx, bz] = all[j]
    // Not across the gate: the arch carries its own lights there.
    if (Math.abs(ax - hx) < 0.01 && Math.abs(bx - hx) < 0.01 && Math.sign(az) !== Math.sign(bz)) continue
    let clear = true
    for (let t = 0; t <= 1; t += 0.1) clear &&= clearOfSightLocal(ax + (bx - ax) * t, az + (bz - az) * t, POLE_HEIGHT)
    if (clear) spans.push([index[i], index[j]])
  }
  return { poles, spans }
})()
export const BUNTING_POLES: readonly Vec2[] = BUNTING.poles
/** Light strings: pairs of indices into `BUNTING_POLES`. */
export const BUNTING_SPANS: readonly (readonly [number, number])[] = BUNTING.spans

/* --------------------------------------------------------------- track --- */

/**
 * The mini train's loop: a rounded rectangle over the zone's west half,
 * centred on local x `cx`, the carousel inside it. Its east straight runs past
 * the station; the path from the arch crosses it there.
 */
export const TRACK = {
  cx: -6.35,
  hx: 8.05,
  hz: 19.4,
  radius: 5,
  gauge: 0.6,
  /** Sleeper length across the track: also the width the train's path takes. */
  sleeper: 1.5,
  railTop: 0.16,
} as const

/** Local x of the loop's east straight. */
export const TRACK_EAST = TRACK.cx + TRACK.hx

/** Where the path from the arch crosses the east straight (planked), local z span. */
export const CROSSING = { lx: TRACK_EAST, lz0: -FENCE.gateHalf, lz1: FENCE.gateHalf } as const

/**
 * The station platform beside the east straight, outside the loop, south of
 * the path. Walkable (low), not solid. Its roof is kept low (2.4 m): part of it
 * is in the sight wedge, under the line of sight.
 */
export const STATION = {
  lx0: TRACK_EAST + TRACK.sleeper / 2,
  lx1: TRACK_EAST + TRACK.sleeper / 2 + 2.25,
  lz0: 4.0,
  lz1: 15.0,
  height: 0.14,
  roofY: 2.4,
  /** Roof posts, local. */
  posts: [
    [TRACK_EAST + 1.1, 4.6],
    [TRACK_EAST + 2.65, 4.6],
    [TRACK_EAST + 1.1, 14.4],
    [TRACK_EAST + 2.65, 14.4],
  ] as readonly Vec2[],
} as const

/* -------------------------------------------------------------- arena --- */

/**
 * The bumper-car arena: a fenced floor with a ceiling grid on posts, in the
 * north-east piece (east of the loop, north of the path, clear of the sight
 * wedge). 12.2 x 16.5 m. Solid to walkers.
 */
export const ARENA = {
  cx: 9.2,
  cz: -12.05,
  hx: 6.1,
  hz: 8.25,
  /** The padded rubber rail round the floor: its thickness (inwards from hx/hz). */
  rail: 0.35,
  railHeight: 0.8,
  floorY: 0.1,
  roofY: 4.4,
} as const

/** The arena's driveable half extents, from its centre. */
export const ARENA_INNER: Vec2 = [ARENA.hx - ARENA.rail, ARENA.hz - ARENA.rail]

/* ------------------------------------------------------------ carousel --- */

/** The carousel, inside the train loop's south end (the south-west piece, clear of the sight wedge). */
export const CAROUSEL = {
  cx: TRACK.cx,
  cz: 11,
  /** Turning deck: 12 m across, the canopy 13 m. */
  deckR: 6.0,
  deckY: 0.42,
  /** Centre column. */
  columnR: 1.05,
  /** The canopy: valance band bottom and top, the cone's apex. */
  canopyR: 6.5,
  valanceY0: 4.05,
  valanceY1: 4.6,
  apexY: 6.5,
  /** Low ring fence round it, and its collider. */
  fenceR: 6.9,
  /** Animals on the outer ring, chariots on the inner. */
  animalR: 4.9,
  chariotR: 2.85,
} as const

/* -------------------------------------------------------------- lamps --- */

/** Festive lamp posts, local. Emissive heads; no real lights. */
export const LAMP_POSTS: readonly Vec2[] = [
  [12.2, -2.9],
  [12.2, 2.9],
  [-12.0, 0.5],
  [-11.5, -6.0],
  [13.5, 16.0],
  [14.0, 8.5],
]
export const LAMP_HEIGHT = 3.6

/* ------------------------------------------------------ prompts / exits --- */

/** Unit direction from the carousel's centre to its gate in the ring fence (north-east, toward the crossing). */
export const CAROUSEL_GATE: Vec2 = (() => {
  const dx = CROSSING.lx - 1 - CAROUSEL.cx
  const dz = 0 - CAROUSEL.cz
  const n = Math.hypot(dx, dz)
  return [dx / n, dz / n]
})()

export type RideKind = 'carousel' | 'train' | 'bumper'

/** Where each ride's E prompt is, its reach, and where a rider is set down after. Local. */
export const RIDE_DOORS: Record<RideKind, { prompt: Vec2; reach: number; exit: Vec2; exitHeading: number; title: string }> = {
  carousel: {
    // At the carousel's north-east gate, facing the level crossing.
    prompt: [CAROUSEL.cx + CAROUSEL_GATE[0] * (CAROUSEL.fenceR + 1.0), CAROUSEL.cz + CAROUSEL_GATE[1] * (CAROUSEL.fenceR + 1.0)],
    reach: 2.6,
    exit: [CAROUSEL.cx + CAROUSEL_GATE[0] * (CAROUSEL.fenceR + 1.3), CAROUSEL.cz + CAROUSEL_GATE[1] * (CAROUSEL.fenceR + 1.3)],
    // Every exit faces its ride: the follow camera then stands on open ground, not inside the ride.
    exitHeading: headingOf(-CAROUSEL_GATE[0], -CAROUSEL_GATE[1]),
    title: 'Carousel',
  },
  train: {
    // Beside the platform's middle, on its east (path) side.
    prompt: [STATION.lx1 + 0.4, (STATION.lz0 + STATION.lz1) / 2],
    reach: 3.6,
    exit: [STATION.lx1 + 1.0, (STATION.lz0 + STATION.lz1) / 2 + 1.2],
    exitHeading: headingOf(-1, 0),
    title: 'Carnival Express',
  },
  bumper: {
    // The arena's south rail, mid-way: on the central path.
    prompt: [ARENA.cx + 2.5, ARENA.cz + ARENA.hz + 1.1],
    reach: 2.8,
    exit: [ARENA.cx + 2.5, ARENA.cz + ARENA.hz + 1.6],
    exitHeading: headingOf(0, -1),
    title: 'Bumper cars',
  },
}

/* -------------------------------------------------------------- solids --- */

/**
 * Everything of the carnival a walker cannot pass through, WORLD frame:
 *
 *   the perimeter fence      capsules, the arch gap left open
 *   the arch towers          circles
 *   bunting and lamp posts   small circles
 *   the bumper arena         one box: its rail and floor (riders are put in by E)
 *   the carousel             one circle: its ring fence and turning deck
 *   the station roof posts   small circles
 *
 * The track, the crossing and the platform are walkable (the train is not a
 * solid: it runs on a timetable and a walker on the rails is passed through,
 * as in every game with a mini train).
 */
export function carnivalSolids(): Solid[] {
  const out: Solid[] = []
  const W = (lx: number, lz: number) => toWorld(lx, lz)
  const run = (ax: number, az: number, bx: number, bz: number) => {
    // 6 m pieces at most, like festivalSolids' own runs.
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 6))
    for (let i = 0; i < n; i += 1) {
      const [x0, z0] = W(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n)
      const [x1, z1] = W(ax + ((bx - ax) * (i + 1)) / n, az + ((bz - az) * (i + 1)) / n)
      out.push({ kind: 'capsule', tag: 'fence', ax: x0, az: z0, bx: x1, bz: z1, r: FENCE.r })
    }
  }
  const { hx, hz, gateHalf } = FENCE
  run(-hx, -hz, hx, -hz)
  run(hx, -hz, hx, -gateHalf)
  run(hx, gateHalf, hx, hz)
  run(hx, hz, -hx, hz)
  run(-hx, hz, -hx, -hz)

  for (const s of [-1, 1]) {
    const [x, z] = W(ARCH.lx, s * ARCH.half)
    out.push({ kind: 'circle', tag: 'wall', x, z, r: ARCH.tower * 0.75 + 0.15 })
  }
  for (const [lx, lz] of BUNTING_POLES) {
    const [x, z] = W(lx, lz)
    out.push({ kind: 'circle', tag: 'lamp', x, z, r: 0.12 })
  }
  for (const [lx, lz] of LAMP_POSTS) {
    const [x, z] = W(lx, lz)
    out.push({ kind: 'circle', tag: 'lamp', x, z, r: 0.16 })
  }
  for (const [lx, lz] of STATION.posts) {
    const [x, z] = W(lx, lz)
    out.push({ kind: 'circle', tag: 'canopy-post', x, z, r: 0.1 })
  }
  {
    const [x, z] = W(ARENA.cx, ARENA.cz)
    out.push({ kind: 'box', tag: 'barricade', x, z, hu: ARENA.hx + 0.05, hv: ARENA.hz + 0.05, cu: 1, su: 0 })
  }
  {
    const [x, z] = W(CAROUSEL.cx, CAROUSEL.cz)
    out.push({ kind: 'circle', tag: 'equipment', x, z, r: CAROUSEL.fenceR + 0.1 })
  }
  return out
}

/** The ride footprints, world (the crowd keeps out of these). */
export function inCarnivalRide(x: number, z: number, pad = 0): boolean {
  const [lx, lz] = toLocal(x, z)
  if (Math.abs(lx - ARENA.cx) <= ARENA.hx + pad && Math.abs(lz - ARENA.cz) <= ARENA.hz + pad) return true
  if (Math.hypot(lx - CAROUSEL.cx, lz - CAROUSEL.cz) <= CAROUSEL.fenceR + pad) return true
  if (lx >= STATION.lx0 - pad - 1.2 && lx <= STATION.lx1 + pad && lz >= STATION.lz0 - pad && lz <= STATION.lz1 + pad) return true
  return false
}
