/**
 * The Water Metro terminal and its ferry, as merged vertex-coloured geometry.
 *
 * three.js only, no React, so the budget can be measured in a plain Node test.
 * Every placement comes from `waterMetroSite.ts`; nothing here holds a world
 * coordinate of its own.
 *
 * Because +s is due east the (s, t) frame is axis-aligned with the world
 * (x = root + s, z = root - t), so boxes are laid straight into world space and
 * a slope along s is a plain rotation about world Z.
 *
 * Colours are read off photographs of the real thing (Wikimedia Commons:
 * "KWM Boat.jpg", "High Court water metro station.jpg", "Kochi Water Metro Boat
 * at High Court Boat Jetty"): Kerala terracotta tile roof, maroon fascia,
 * white walls, blue steel; a lilac-purple catamaran hull, white cabin with a
 * blue wave, a magenta band and a blue wheelhouse.
 */

import { BufferAttribute, BufferGeometry, Color, Vector3 } from 'three'
import { box, merge, triangleCount, tube, type Part } from '../jetty/jettyGeometry'
import {
  AFC_GATE_S,
  GANGWAY_HALF_WIDTH,
  GANGWAY_RUN,
  GANGWAY_S0,
  HALL_DEPTH,
  HALL_HALF_WIDTH,
  HALL_ROOF,
  PONTOON_ROOF_Y,
  PONTOON_S0,
  PONTOON_S1,
  PONTOON_T0,
  PONTOON_T1,
  WALKWAY_HALF_WIDTH,
  WALKWAY_ROOF_Y,
  WATER_METRO_RAILS,
  WM_AFC_GATES,
  WM_DECK_Y,
  WM_FERRY,
  WM_LAMPS,
  WM_PILES,
  WM_PONTOON_Y,
  WM_POSTS,
  WM_RAIL_HEIGHT,
  WM_SEATS,
  WM_SIGN_BOARDS,
  WM_TICKET_COUNTER,
  WM_WATER_Y,
  fromWaterMetroFrame,
  waterMetroHeightAt,
} from './waterMetroSite'

/* ------------------------------------------------------------ palette --- */

export const WM_PALETTE = {
  tile: '#b4492f',
  tileDark: '#93391f',
  fascia: '#7d2a22',
  wall: '#f1efe9',
  glass: '#2d3e49',
  floor: '#cfcbc3',
  steelDeck: '#8f979b',
  steel: '#9aa4a9',
  rail: '#d9dee1',
  blueSteel: '#2d68c4',
  purple: '#6a3d9a',
  concrete: '#a6a9a6',
  fender: '#1d1d1f',
  safety: '#e2b62a',
  pile: '#4d4a46',
  pileWet: '#2f2d2b',
  seat: '#5c6770',
  membrane: '#e7ebee',
  // The ferry.
  hull: '#8b60c4',
  hullDark: '#5e3f8c',
  deck: '#b8bcbf',
  cabin: '#f4f5f6',
  wave: '#2f7fd8',
  waveLight: '#7cc6ee',
  magenta: '#de4a9e',
  wheelhouse: '#2a62c6',
  window: '#1c232b',
  buoy: '#f07a22',
} as const

/** Surfaces that carry their own light. Bright vertex colours, unlit material. */
const LIT = {
  ceiling: '#fff1d6',
  window: '#ffe7b8',
  gate: '#6ff2e6',
  strip: '#bfeaff',
  soffit: '#f2f8ff',
} as const

/* ------------------------------------------------------------ helpers --- */

/** A box centred on (s, t) at world y, `lenS` along s, `lenT` along t. */
function sBox(
  parts: Part[],
  colour: string,
  s: number,
  t: number,
  y: number,
  lenS: number,
  lenT: number,
  height: number,
  rz = 0,
): void {
  const at = fromWaterMetroFrame(s, t)
  parts.push(box(lenS, height, lenT, colour, at[0], y, at[1], 0, 0, rz))
}

/** A vertical post on (s, t) from `base` up `height`. */
function sPost(parts: Part[], colour: string, s: number, t: number, base: number, height: number, r: number): void {
  const at = fromWaterMetroFrame(s, t)
  parts.push(tube(r, height, colour, at[0], base + height / 2, at[1], 0, 0, 0, 6))
}

/** Flat-shaded triangles, world space, as one Part. */
function triangles(colour: string, tris: readonly (readonly [number, number, number])[][]): Part {
  const position: number[] = []
  const normal: number[] = []
  const a = new Vector3()
  const b = new Vector3()
  const c = new Vector3()
  for (const tri of tris) {
    a.set(tri[0][0], tri[0][1], tri[0][2])
    b.set(tri[1][0], tri[1][1], tri[1][2])
    c.set(tri[2][0], tri[2][1], tri[2][2])
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize()
    for (const p of [a, b, c]) {
      position.push(p.x, p.y, p.z)
      normal.push(n.x, n.y, n.z)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3))
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3))
  return { geometry, color: new Color(colour) }
}

type P3 = readonly [number, number, number]

/**
 * A vertical prism from a CONVEX plan outline (counter-clockwise seen from
 * above, in the caller's x/z), y0 to y1. Used for the pointed ferry hulls.
 */
function prism(colour: string, outline: readonly (readonly [number, number])[], y0: number, y1: number): Part {
  const tris: P3[][] = []
  const n = outline.length
  // Top and bottom fans.
  for (let i = 1; i + 1 < n; i += 1) {
    const p0 = outline[0]
    const p1 = outline[i]
    const p2 = outline[i + 1]
    tris.push([[p0[0], y1, p0[1]], [p2[0], y1, p2[1]], [p1[0], y1, p1[1]]])
    tris.push([[p0[0], y0, p0[1]], [p1[0], y0, p1[1]], [p2[0], y0, p2[1]]])
  }
  for (let i = 0; i < n; i += 1) {
    const p = outline[i]
    const q = outline[(i + 1) % n]
    tris.push([[p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]]])
    tris.push([[p[0], y0, p[1]], [q[0], y1, q[1]], [p[0], y1, p[1]]])
  }
  return fixWinding(triangles(colour, tris), outline, (y0 + y1) / 2)
}

/**
 * Flip any face whose normal points INTO the solid. Cheaper to check than to
 * get every outline's winding right by hand, and the outline is convex, so
 * "away from the centroid" is outward.
 */
function fixWinding(part: Part, outline: readonly (readonly [number, number])[], midY: number): Part {
  let cx = 0
  let cz = 0
  for (const p of outline) {
    cx += p[0]
    cz += p[1]
  }
  cx /= outline.length
  cz /= outline.length
  const pos = part.geometry.getAttribute('position') as BufferAttribute
  const nor = part.geometry.getAttribute('normal') as BufferAttribute
  for (let i = 0; i < pos.count; i += 3) {
    const mx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3 - cx
    const my = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3 - midY
    const mz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3 - cz
    if (mx * nor.getX(i) + my * nor.getY(i) + mz * nor.getZ(i) >= 0) continue
    // Swap vertices 1 and 2, and negate the normal.
    for (const attr of [pos]) {
      const x1 = attr.getX(i + 1)
      const y1 = attr.getY(i + 1)
      const z1 = attr.getZ(i + 1)
      attr.setXYZ(i + 1, attr.getX(i + 2), attr.getY(i + 2), attr.getZ(i + 2))
      attr.setXYZ(i + 2, x1, y1, z1)
    }
    for (let k = 0; k < 3; k += 1) nor.setXYZ(i + k, -nor.getX(i + k), -nor.getY(i + k), -nor.getZ(i + k))
  }
  return part
}

/** Height of the walking surface at (s, t), from the function navigation uses. */
function deckAt(s: number, t: number): number {
  const at = fromWaterMetroFrame(s, t)
  return waterMetroHeightAt(at[0], at[1]) ?? WM_DECK_Y
}

/* ------------------------------------------------------- the terminal --- */

export function terminalParts(): { structure: Part[]; glow: Part[] } {
  const S: Part[] = []
  const G: Part[] = []
  const P = WM_PALETTE

  /* --- floors ----------------------------------------------------------- */
  // Hall: a tiled slab whose TOP is the walked surface.
  sBox(S, P.floor, HALL_DEPTH / 2, 0, WM_DECK_Y - 0.15, HALL_DEPTH, HALL_HALF_WIDTH * 2, 0.3)
  // Its seaward half is a suspended slab over the water: a deep edge beam.
  sBox(S, P.wall, HALL_DEPTH / 2 + 1.5, 0, WM_DECK_Y - 0.65, HALL_DEPTH - 3, HALL_HALF_WIDTH * 2 - 0.2, 0.7)
  // Covered walkway: steel deck.
  {
    const len = GANGWAY_S0 - HALL_DEPTH
    sBox(S, P.steelDeck, HALL_DEPTH + len / 2, 0, WM_DECK_Y - 0.12, len, WALKWAY_HALF_WIDTH * 2, 0.24)
    sBox(S, P.steel, HALL_DEPTH + len / 2, 0, WM_DECK_Y - 0.5, len, WALKWAY_HALF_WIDTH * 2 - 0.4, 0.5)
  }
  // Gangway: one sloped aluminium plate, hung under the walked line.
  {
    const drop = WM_DECK_Y - WM_PONTOON_Y
    const span = Math.hypot(GANGWAY_RUN, drop)
    const pitch = Math.atan2(drop, GANGWAY_RUN)
    const thick = 0.1
    const centreY = (WM_DECK_Y + WM_PONTOON_Y) / 2 - thick / 2 / Math.cos(pitch)
    sBox(S, P.steelDeck, GANGWAY_S0 + GANGWAY_RUN / 2, 0, centreY, span, GANGWAY_HALF_WIDTH * 2, thick, -pitch)
    // Anti-slip cleats, each on the surface navigation reports.
    for (let k = 1; k < 12; k += 1) {
      const s = GANGWAY_S0 + (GANGWAY_RUN * k) / 12
      sBox(S, P.rail, s, 0, deckAt(s, 0) + 0.012, 0.06, GANGWAY_HALF_WIDTH * 2 - 0.2, 0.025)
    }
  }
  // Pontoon: a concrete floating box. Top = walked surface; 0.6 m draught.
  {
    const midS = (PONTOON_S0 + PONTOON_S1) / 2
    const midT = (PONTOON_T0 + PONTOON_T1) / 2
    const lenT = PONTOON_T1 - PONTOON_T0
    const depth = WM_PONTOON_Y - (WM_WATER_Y - 0.6)
    sBox(S, P.concrete, midS, midT, WM_PONTOON_Y - depth / 2, PONTOON_S1 - PONTOON_S0, lenT, depth)
    // Yellow safety line along the seaward lip, and black rubber fenders.
    sBox(S, P.safety, PONTOON_S1 - 0.25, midT, WM_PONTOON_Y + 0.006, 0.18, lenT - 0.3, 0.012)
    for (let t = PONTOON_T0 + 1.5; t < PONTOON_T1; t += 3) {
      sBox(S, P.fender, PONTOON_S1 + 0.12, t, WM_PONTOON_Y - 0.45, 0.24, 0.7, 0.7)
    }
    // A cool LED strip under the seaward rail, so the edge reads at night.
    sBox(G, LIT.strip, PONTOON_S1 - 0.05, midT, WM_PONTOON_Y + 0.12, 0.05, lenT - 0.4, 0.05)
  }

  /* --- piles ------------------------------------------------------------ */
  for (const pile of WM_PILES) {
    const frameS = pile.x - fromWaterMetroFrame(0, 0)[0]
    const guide = frameS > GANGWAY_S0 + 1
    const top = guide ? WM_PONTOON_Y + 2.2 : frameS < HALL_DEPTH ? WM_DECK_Y - 0.95 : WM_DECK_Y - 0.7
    const bottom = WM_WATER_Y + 0.3
    S.push(tube(pile.r, top - bottom, P.pile, pile.x, (top + bottom) / 2, pile.z, 0, 0, 0, 6))
    S.push(tube(pile.r + 0.02, 1.0, P.pileWet, pile.x, WM_WATER_Y - 0.15, pile.z, 0, 0, 0, 6))
  }

  /* --- railings: stainless, two rails and posts every ~1.8 m ------------ */
  for (const [s0, t0, s1, t1] of WATER_METRO_RAILS) {
    const y0 = deckAt(s0, t0)
    const y1 = deckAt(s1, t1)
    const runS = s1 - s0
    const runT = t1 - t0
    const plan = Math.hypot(runS, runT)
    const alongS = Math.abs(runS) > Math.abs(runT)
    const length = Math.hypot(plan, y1 - y0)
    const rz = alongS ? Math.atan2(y1 - y0, runS) : 0
    // The hall's sides are walls, drawn below; their rail line is the wall.
    const hallSide =
      (alongS && Math.abs(t0) === HALL_HALF_WIDTH && s1 <= HALL_DEPTH) ||
      (!alongS && s0 === HALL_DEPTH && s1 === HALL_DEPTH)
    if (!hallSide) {
      for (const rise of [WM_RAIL_HEIGHT, WM_RAIL_HEIGHT * 0.5]) {
        sBox(
          S,
          P.rail,
          (s0 + s1) / 2,
          (t0 + t1) / 2,
          (y0 + y1) / 2 + rise,
          alongS ? length : 0.06,
          alongS ? 0.06 : plan,
          0.06,
          rz,
        )
      }
      const posts = Math.max(1, Math.round(plan / 1.8))
      for (let i = 0; i <= posts; i += 1) {
        const s = s0 + (runS * i) / posts
        const t = t0 + (runT * i) / posts
        sPost(S, P.rail, s, t, deckAt(s, t), WM_RAIL_HEIGHT, 0.035)
      }
    }
  }

  /* --- the hall: white walls, tinted glass, purple band --------------- */
  for (const side of [-1, 1]) {
    const t = side * HALL_HALF_WIDTH
    // Low white wall.
    sBox(S, P.wall, HALL_DEPTH / 2, t, WM_DECK_Y + 0.55, HALL_DEPTH, 0.2, 1.1)
    // The purple Water Metro band on its coping.
    sBox(S, P.purple, HALL_DEPTH / 2, t, WM_DECK_Y + 1.14, HALL_DEPTH, 0.24, 0.08)
    // Tinted glazing above, in bays between the columns.
    sBox(S, P.glass, HALL_DEPTH / 2, t, WM_DECK_Y + 2.15, HALL_DEPTH - 0.4, 0.06, 1.9)
    // White header band up to the eaves.
    sBox(S, P.wall, HALL_DEPTH / 2, t, WM_DECK_Y + 3.4, HALL_DEPTH, 0.22, 0.6)
  }
  // Seaward wall either side of the walkway opening, full height.
  for (const side of [-1, 1]) {
    const tMid = side * (HALL_HALF_WIDTH + WALKWAY_HALF_WIDTH) / 2
    const lenT = HALL_HALF_WIDTH - WALKWAY_HALF_WIDTH
    sBox(S, P.wall, HALL_DEPTH, tMid, WM_DECK_Y + 0.55, 0.2, lenT, 1.1)
    sBox(S, P.glass, HALL_DEPTH, tMid, WM_DECK_Y + 2.15, 0.06, lenT, 1.9)
    sBox(S, P.wall, HALL_DEPTH, tMid, WM_DECK_Y + 3.4, 0.22, lenT, 0.6)
  }
  // Lintel over the walkway opening and over the shore entrance.
  sBox(S, P.wall, HALL_DEPTH, 0, WM_DECK_Y + 3.4, 0.22, WALKWAY_HALF_WIDTH * 2, 0.6)
  sBox(S, P.fascia, 0, 0, WM_DECK_Y + 3.4, 0.22, HALL_HALF_WIDTH * 2, 0.6)
  // Columns (the published roof posts).
  for (const post of WM_POSTS) {
    const s = post.x - fromWaterMetroFrame(0, 0)[0]
    if (s > HALL_DEPTH + 0.5) continue
    S.push(tube(post.r, HALL_ROOF.eaveY, P.wall, post.x, post.y + HALL_ROOF.eaveY / 2, post.z, 0, 0, 0, 8))
  }
  // A lit ceiling under the tile roof: the hall glows at night.
  sBox(G, LIT.ceiling, HALL_DEPTH / 2, 0, HALL_ROOF.eaveY - 0.02, HALL_DEPTH - 0.3, HALL_HALF_WIDTH * 2 - 0.3, 0.04)

  /* --- the tile roof: a Kerala hip roof, terracotta, maroon fascia ----- */
  {
    const { s0, s1, t0, t1, eaveY, ridgeY } = HALL_ROOF
    const halfT = (t1 - t0) / 2
    const midT = (t0 + t1) / 2
    const r0 = s0 + halfT
    const r1 = s1 - halfT
    const w = (s: number, t: number, y: number): P3 => {
      const p = fromWaterMetroFrame(s, t)
      return [p[0], y, p[1]]
    }
    const A = w(s0, t0, eaveY)
    const B = w(s1, t0, eaveY)
    const C = w(s1, t1, eaveY)
    const D = w(s0, t1, eaveY)
    const R0 = w(r0, midT, ridgeY)
    const R1 = w(r1, midT, ridgeY)
    const roof = triangles(P.tile, [
      [A, B, R1],
      [A, R1, R0],
      [C, D, R0],
      [C, R0, R1],
    ])
    const hips = triangles(P.tileDark, [
      [B, C, R1],
      [D, A, R0],
    ])
    const outline: (readonly [number, number])[] = [
      [A[0], A[2]],
      [B[0], B[2]],
      [C[0], C[2]],
      [D[0], D[2]],
    ]
    S.push(fixWinding(roof, outline, eaveY - 5))
    S.push(fixWinding(hips, outline, eaveY - 5))
    // Ridge capping.
    sBox(S, P.tileDark, (r0 + r1) / 2, midT, ridgeY + 0.05, r1 - r0 + 0.3, 0.3, 0.14)
    // Maroon fascia board all round the eaves.
    const fasciaH = 0.45
    sBox(S, P.fascia, (s0 + s1) / 2, t0, eaveY - fasciaH / 2, s1 - s0, 0.1, fasciaH)
    sBox(S, P.fascia, (s0 + s1) / 2, t1, eaveY - fasciaH / 2, s1 - s0, 0.1, fasciaH)
    sBox(S, P.fascia, s0, midT, eaveY - fasciaH / 2, 0.1, t1 - t0, fasciaH)
    sBox(S, P.fascia, s1, midT, eaveY - fasciaH / 2, 0.1, t1 - t0, fasciaH)
  }

  /* --- the station boards on the roof, with the blue steel behind ------ */
  for (const board of WM_SIGN_BOARDS) {
    sBox(S, P.fascia, board.s, board.t, board.y, 0.2, board.width + 0.3, board.height + 0.2)
    // The blue steel frames the real High Court board is braced by.
    for (const t of [-board.width * 0.38, 0, board.width * 0.38]) {
      const back = board.s - board.facing * 0.5
      sBox(S, P.blueSteel, back, t, board.y + 0.5, 0.14, 0.14, board.height + 1.0)
      sBox(S, P.blueSteel, (back + board.s) / 2, t, board.y + board.height / 2 + 0.25, 0.6, 0.12, 0.12)
    }
  }

  /* --- ticket counter -------------------------------------------------- */
  {
    const k = WM_TICKET_COUNTER
    sBox(S, P.wall, k.s, k.t, WM_DECK_Y + k.height / 2, k.alongS, k.alongT, k.height)
    sBox(S, P.purple, k.s, k.t, WM_DECK_Y + k.height + 0.06, k.alongS + 0.2, k.alongT + 0.2, 0.12)
    // The window faces into the hall (south, -t).
    const face = k.t - k.alongT / 2 - 0.02
    sBox(G, LIT.window, k.s, face, WM_DECK_Y + 1.55, k.alongS - 0.8, 0.04, 0.8)
    sBox(S, P.seat, k.s, face - 0.2, WM_DECK_Y + 1.05, k.alongS - 0.4, 0.4, 0.06)
  }

  /* --- AFC fare gates ---------------------------------------------------- */
  for (const gate of WM_AFC_GATES) {
    sBox(S, P.rail, gate.s, gate.t, WM_DECK_Y + gate.height / 2, gate.alongS, gate.alongT, gate.height)
    sBox(S, P.purple, gate.s, gate.t, WM_DECK_Y + gate.height + 0.03, gate.alongS, gate.alongT + 0.04, 0.06)
    // The lit reader and arrow strip on top.
    sBox(G, LIT.gate, gate.s - 0.4, gate.t, WM_DECK_Y + gate.height + 0.07, 0.3, gate.alongT - 0.04, 0.03)
  }
  // Flap paddles in each lane (glass, waist high), as thin slivers off the cabinets.
  for (const gate of WM_AFC_GATES) {
    for (const side of [-1, 1]) {
      sBox(S, P.glass, AFC_GATE_S, gate.t + side * 0.36, WM_DECK_Y + 0.75, 0.04, 0.42, 0.5)
    }
  }

  /* --- seats --------------------------------------------------------- */
  for (const seat of WM_SEATS) {
    const base = deckAt(seat.s, seat.t)
    sBox(S, P.seat, seat.s, seat.t, base + 0.45, seat.alongS, seat.alongT, 0.06)
    // Backrest on the side nearest the wall/rail it stands against.
    const alongS = seat.alongS > seat.alongT
    if (alongS) {
      const back = seat.t + Math.sign(seat.t) * (seat.alongT / 2 - 0.04)
      sBox(S, P.seat, seat.s, back, base + 0.68, seat.alongS, 0.06, 0.45)
    } else {
      sBox(S, P.seat, seat.s - seat.alongS / 2 + 0.04, seat.t, base + 0.68, 0.06, seat.alongT, 0.45)
    }
    for (const k of [-0.4, 0.4]) {
      const s = alongS ? seat.s + k * seat.alongS : seat.s
      const t = alongS ? seat.t : seat.t + k * seat.alongT
      sPost(S, P.steel, s, t, base, 0.45, 0.03)
    }
  }

  /* --- walkway canopy: blue posts, grey steel roof --------------------- */
  {
    const len = GANGWAY_S0 - HALL_DEPTH
    for (const post of WM_POSTS) {
      const s = post.x - fromWaterMetroFrame(0, 0)[0]
      if (s <= HALL_DEPTH + 0.5 || s > GANGWAY_S0 + 0.1) continue
      S.push(tube(post.r, WALKWAY_ROOF_Y, P.blueSteel, post.x, WALKWAY_ROOF_Y / 2, post.z, 0, 0, 0, 6))
    }
    sBox(S, P.steel, HALL_DEPTH + len / 2, 0, WALKWAY_ROOF_Y + 0.08, len + 0.4, WALKWAY_HALF_WIDTH * 2 + 0.8, 0.12)
    sBox(G, LIT.soffit, HALL_DEPTH + len / 2, 0, WALKWAY_ROOF_Y - 0.01, len, 0.25, 0.03)
    // Truss diagonals in the walkway sides, under the top rail.
    for (const side of [-1, 1]) {
      for (let s = HALL_DEPTH + 1; s < GANGWAY_S0; s += 2) {
        const dir = Math.round((s - HALL_DEPTH - 1) / 2) % 2 === 0 ? 1 : -1
        sBox(S, P.steel, s, side * WALKWAY_HALF_WIDTH, WM_DECK_Y + 0.55, 2.2, 0.04, 0.05, dir * Math.atan2(1.1, 2))
      }
    }
  }

  /* --- the pontoon shed: a light roof on posts, the "retractable shed" - */
  {
    for (const post of WM_POSTS) {
      const s = post.x - fromWaterMetroFrame(0, 0)[0]
      if (s < PONTOON_S0 - 0.1) continue
      const h = PONTOON_ROOF_Y - post.y
      S.push(tube(post.r, h, P.blueSteel, post.x, post.y + h / 2, post.z, 0, 0, 0, 6))
    }
    const midS = (PONTOON_S0 + PONTOON_S1) / 2
    const midT = (PONTOON_T0 + PONTOON_T1) / 2
    const lenT = PONTOON_T1 - PONTOON_T0
    sBox(S, P.membrane, midS, midT, PONTOON_ROOF_Y + 0.08, PONTOON_S1 - PONTOON_S0 + 1.2, lenT + 0.6, 0.12)
    sBox(S, P.blueSteel, PONTOON_S1 + 0.55, midT, PONTOON_ROOF_Y + 0.0, 0.1, lenT + 0.6, 0.22)
    sBox(G, LIT.soffit, midS, midT, PONTOON_ROOF_Y - 0.01, 0.3, lenT - 1, 0.03)
    // The gangway's own canopy, so the covered route is unbroken.
    const gMid = GANGWAY_S0 + GANGWAY_RUN / 2
    const gTop = (WALKWAY_ROOF_Y + PONTOON_ROOF_Y) / 2
    sBox(S, P.steel, gMid, 0, gTop + 0.08, GANGWAY_RUN + 0.2, GANGWAY_HALF_WIDTH * 2 + 1.0, 0.1,
      -Math.atan2(WALKWAY_ROOF_Y - PONTOON_ROOF_Y, GANGWAY_RUN))
  }

  /* --- lamp heads -------------------------------------------------------- */
  for (const lamp of WM_LAMPS) {
    G.push(tube(0.14, 0.08, LIT.soffit, lamp.x, lamp.y + 0.05, lamp.z, 0, 0, 0, 8))
  }

  return { structure: S, glow: G }
}

/* ----------------------------------------------------------- the ferry --- */

/**
 * The ferry in its OWN frame: origin on the waterline at the hull's centre,
 * +z the bow, x across the beam. The component places and bobs it.
 */
export function ferryParts(): { structure: Part[]; glow: Part[] } {
  const S: Part[] = []
  const G: Part[] = []
  const P = WM_PALETTE
  const L = WM_FERRY.length / 2
  const B = WM_FERRY.beam / 2
  const lb = (w: number, h: number, d: number, c: string, x: number, y: number, z: number, rx = 0) =>
    box(w, h, d, c, x, y, z, rx, 0, 0)

  // Two demi-hulls, pointed at the bow: 0.9 m draught, purple topsides.
  for (const side of [-1, 1]) {
    const cx = side * (B - 0.9)
    const outline: (readonly [number, number])[] = [
      [cx - 0.9, -L],
      [cx + 0.9, -L],
      [cx + 0.9, L - 3],
      [cx, L],
      [cx - 0.9, L - 3],
    ]
    S.push(prism(P.hullDark, outline, -0.9, 0.15))
    S.push(prism(P.hull, outline, 0.15, 1.0))
  }
  // Cross-deck and sheer band, purple, with a tapered nose.
  S.push(lb(B * 2, 0.45, L * 2 - 2.2, P.hull, 0, 1.2, -1.1))
  S.push(prism(P.hull, [[-B, L - 2.2], [B, L - 2.2], [B - 1.4, L - 0.4], [-B + 1.4, L - 0.4]], 0.98, 1.42))
  S.push(lb(B * 2 - 0.2, 0.05, L * 2 - 0.6, P.deck, 0, 1.45, -0.3))

  // Passenger cabin: white, blue wave along the foot, dark window band.
  const cab0 = -L + 0.5
  const cab1 = 4.6
  const cabMid = (cab0 + cab1) / 2
  const cabLen = cab1 - cab0
  S.push(lb(B * 2 - 0.5, 2.3, cabLen, P.cabin, 0, 1.47 + 1.15, cabMid))
  S.push(lb(B * 2 - 0.3, 0.16, cabLen + 0.4, P.cabin, 0, 3.85, cabMid))
  for (const side of [-1, 1]) {
    const x = side * (B - 0.24)
    // The wave: deep blue, a light-blue crest over it, rising toward the bow.
    for (let k = 0; k < 6; k += 1) {
      const z0 = cab0 + (cabLen * k) / 6
      const rise = 0.12 * Math.sin((k / 5) * Math.PI)
      S.push(lb(0.04, 0.5 + rise, cabLen / 6 + 0.02, P.wave, x, 1.72 + rise / 2, z0 + cabLen / 12))
      S.push(lb(0.045, 0.1, cabLen / 6 + 0.02, P.waveLight, x, 2.02 + rise, z0 + cabLen / 12))
    }
    // Windows: lit from inside after dark, tinted by day.
    G.push(lb(0.05, 1.05, cabLen - 4, LIT.window, x, 2.8, cabMid + 0.6))
    // The magenta band between cabin and wheelhouse.
    S.push(lb(0.06, 2.3, 0.7, P.magenta, x, 2.62, cab1 - 0.35))
    // Fenders.
    for (let z = -L + 3; z < L - 3; z += 5) S.push(lb(0.18, 0.4, 0.5, P.fender, side * (B + 0.05), 1.1, z))
  }
  // Rooftop AC units and battery vents.
  for (const z of [-8, -3.5, 1]) S.push(lb(1.4, 0.4, 1.6, P.cabin, 0, 4.13, z))

  // Wheelhouse: blue, raked dark windscreen, a mast with lights.
  const wh0 = cab1
  const wh1 = cab1 + 3.1
  S.push(lb(B * 2 - 1.6, 2.7, wh1 - wh0, P.wheelhouse, 0, 1.47 + 1.35, (wh0 + wh1) / 2))
  S.push(lb(B * 2 - 1.2, 0.18, wh1 - wh0 + 0.6, P.wheelhouse, 0, 4.26, (wh0 + wh1) / 2 + 0.1))
  G.push(lb(B * 2 - 1.8, 1.0, 0.08, LIT.window, 0, 3.55, wh1 + 0.05, -0.32))
  for (const side of [-1, 1]) {
    G.push(lb(0.05, 0.8, 1.8, LIT.window, side * (B - 0.82), 3.5, (wh0 + wh1) / 2))
    // Lifebuoy on the wheelhouse side.
    S.push(tube(0.32, 0.1, P.buoy, side * (B - 0.75), 2.4, wh0 + 1.4, 0, 0, Math.PI / 2, 10))
  }
  S.push(tube(0.04, 2.0, P.cabin, 0, 5.3, wh0 + 1.2, 0, 0, 0, 5))
  S.push(lb(0.8, 0.05, 0.05, P.cabin, 0, 5.9, wh0 + 1.2))
  G.push(lb(0.12, 0.12, 0.12, '#ff3b30', 0, 6.35, wh0 + 1.2))

  // Open foredeck with white rails.
  const fore0 = wh1
  const fore1 = L - 0.8
  for (const side of [-1, 1]) {
    const x = side * (B - 0.35)
    for (const y of [2.45, 1.95]) S.push(lb(0.05, 0.05, fore1 - fore0, P.cabin, x, y, (fore0 + fore1) / 2))
    for (let z = fore0 + 0.5; z <= fore1; z += 1.2) S.push(tube(0.03, 1.0, P.cabin, x, 1.97, z, 0, 0, 0, 4))
  }
  S.push(lb(B * 2 - 2.6, 0.05, 0.05, P.cabin, 0, 2.45, fore1))

  // Aft: a stern door and the open stern rail.
  S.push(lb(B * 2 - 0.7, 0.05, 0.05, P.cabin, 0, 2.45, -L + 0.2))

  return { structure: S, glow: G }
}

/* -------------------------------------------------------------- signs --- */

/**
 * Both station boards as ONE geometry (one draw call): two textured quads,
 * each 0.12 m proud of its maroon backing, facing out along `facing`.
 */
export function signGeometry(): BufferGeometry {
  const position: number[] = []
  const normal: number[] = []
  const uv: number[] = []
  const index: number[] = []
  for (const board of WM_SIGN_BOARDS) {
    const s = board.s + board.facing * 0.12
    const hw = board.width / 2
    const hh = board.height / 2
    // Read from the water (looking west) the reader's right is north, +t;
    // read from the promenade (looking east) it is south, -t.
    const right = board.facing > 0 ? 1 : -1
    const base = position.length / 3
    const corners: [number, number, number, number][] = [
      [-hw, -hh, 0, 0],
      [hw, -hh, 1, 0],
      [hw, hh, 1, 1],
      [-hw, hh, 0, 1],
    ]
    for (const [u, v, tu, tv] of corners) {
      const p = fromWaterMetroFrame(s, board.t + right * u)
      position.push(p[0], board.y + v, p[1])
      normal.push(board.facing, 0, 0)
      uv.push(tu, tv)
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3))
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3))
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2))
  geometry.setIndex(index)
  geometry.computeBoundingSphere()
  return geometry
}

/* -------------------------------------------------------------- budget --- */

/** Draw calls the terminal submits: see `WaterMetroTerminal.tsx`. */
export const WATER_METRO_DRAW_CALLS = 6

export function waterMetroBudget(): {
  drawCalls: number
  triangles: number
  lamps: number
  bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }
} {
  const terminal = terminalParts()
  const ferry = ferryParts()
  const geometries = [
    merge(terminal.structure),
    merge(terminal.glow),
    merge(ferry.structure),
    merge(ferry.glow),
    signGeometry(),
  ]
  let triangles = 0
  const bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity }
  geometries.forEach((geometry, i) => {
    triangles += geometry.index ? geometry.index.count / 3 : triangleCount(geometry)
    if (i === 2 || i === 3) return // the ferry is in its own frame
    const position = geometry.getAttribute('position')
    for (let k = 0; k < position.count; k += 1) {
      bounds.minX = Math.min(bounds.minX, position.getX(k))
      bounds.maxX = Math.max(bounds.maxX, position.getX(k))
      bounds.minY = Math.min(bounds.minY, position.getY(k))
      bounds.maxY = Math.max(bounds.maxY, position.getY(k))
      bounds.minZ = Math.min(bounds.minZ, position.getZ(k))
      bounds.maxZ = Math.max(bounds.maxZ, position.getZ(k))
    }
  })
  for (const geometry of geometries) geometry.dispose()
  return { drawCalls: WATER_METRO_DRAW_CALLS, triangles, lamps: WM_LAMPS.length, bounds }
}
