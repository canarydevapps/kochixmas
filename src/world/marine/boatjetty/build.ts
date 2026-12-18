/**
 * The bridge-foot boat jetty, turned into geometry.
 *
 * THIS FILE HOLDS NO COORDINATES. Every position, height, rail run, pile,
 * lamp, bollard and fender comes from `boatJettySite.ts`, and navigation reads
 * the SAME module, so the thing you walk on and the thing you see cannot drift
 * apart. That is the whole reason the placements are data and not literals in
 * a JSX tree — and it is not a theoretical concern on this project, which has
 * shipped parapet colliders with no parapet drawn and a deck drawn 2.4 m below
 * the surface people walked on.
 *
 * Pure three.js geometry: no React, no clock. `boatJettyBudget()` measures the
 * result with the same code the component mounts, so the numbers in the report
 * cannot drift from the mesh.
 */

import type { BufferGeometry } from 'three'
import { box, merge, triangleCount, tube, type Part } from '../jetty/jettyGeometry'
import { mooredLaunchParts, soleY } from './mooredBoat'
import {
  BOAT_JETTY_BENCHES,
  BOAT_JETTY_BOLLARDS,
  BOAT_JETTY_FENDERS,
  BOAT_JETTY_LAMPS,
  BOAT_JETTY_LIFE_RINGS,
  BOAT_JETTY_PILES,
  BOAT_JETTY_RAILS,
  BOAT_JETTY_YAW,
  BOAT_JETTY_ZONES,
  COURT_LENGTH,
  COURT_Y,
  FERRY,
  FERRY_RAILS,
  GATEWAY,
  KERB_CLOSURE,
  MOORINGS,
  QUEUE_RAIL,
  RAIL_HEIGHT,
  TICKET_HUT,
  WATER_Y,
  boatJettyHeightAt,
  fromBoatJettyFrame,
  toBoatJettyFrame,
} from './boatJettySite'

/* ---------------------------------------------------------- palette ---- */

const JETTY = {
  /** Cast slab. Pale on purpose: this is the surface that must not go black. */
  slab: '#bdb5a7',
  plank: '#ab8b63',
  plinth: '#9d9388',
  pile: '#4f4238',
  pileWet: '#36302b',
  rail: '#e2d8c6',
  post: '#8a7360',
  roof: '#c8ced4',
  hut: '#efe3cb',
  hutTrim: '#2f6b74',
  bollard: '#5a554e',
  bench: '#9a7a52',
  tyre: '#2b2724',
  ring: '#e2581f',
  ringBand: '#f2efe6',
  rope: '#cbbb96',
} as const

const GLOW = {
  bulb: '#fff3d2',
  liner: '#ffdda2',
  sign: '#ffe9bb',
  edge: '#ffcf8a',
} as const

/** Decking thickness, metres. The planks you walk on. */
const PLANK = 0.07
/** Slab thickness under the decking, metres. */
const SLAB = 0.24

/* ----------------------------------------------------------- helpers --- */

/**
 * A box in the jetty's own (a, b) frame, centred on (a, b) at world y.
 *
 * `pitch` tips the box about its local +x, which lies along +b — so a positive
 * pitch LOWERS the +a end, which is the way the ramp falls. It is the x
 * rotation and not the z one, and that distinction is not cosmetic: passing it
 * as `rz` (which is what the pier's own `frameBox` does, correctly, because its
 * ramp falls across the other axis) tips a plate that is symmetric about its
 * mid-station and leaves BOTH ends of this ramp at the same height. That was
 * the first draft, and `boatJettyBudget().rampY` is the number that caught it:
 * head and foot measured identically to seven decimal places.
 */
function frameBox(
  parts: Part[],
  colour: string,
  a: number,
  b: number,
  y: number,
  alongA: number,
  alongB: number,
  height: number,
  pitch = 0,
): void {
  const at = fromBoatJettyFrame(a, b)
  // Local +x runs along +b and local +z along +a, which is what
  // `BOAT_JETTY_YAW` is defined to do — hence the (alongB, height, alongA).
  parts.push(box(alongB, height, alongA, colour, at[0], y, at[1], pitch, BOAT_JETTY_YAW, 0))
}

/**
 * The walking surface at an (a, b) point, from the SAME function navigation
 * uses. Falling back to the court's level only matters a hair outside the
 * footprint — a rail end — where that is the right answer anyway.
 */
function deckAt(a: number, b: number): number {
  const at = fromBoatJettyFrame(a, b)
  return boatJettyHeightAt(at[0], at[1]) ?? COURT_Y
}

/** A tube in the (a, b) frame. */
function frameTube(
  parts: Part[],
  radius: number,
  length: number,
  colour: string,
  a: number,
  b: number,
  y: number,
  rx = 0,
  ry = 0,
  rz = 0,
  segments = 6,
): void {
  const at = fromBoatJettyFrame(a, b)
  parts.push(tube(radius, length, colour, at[0], y, at[1], rx, ry, rz, segments))
}

/* --------------------------------------------------------- the decks --- */

function deckParts(structure: Part[], glow: Part[]): void {
  for (const zone of BOAT_JETTY_ZONES) {
    // The ferry's sole is drawn by `mooredLaunchParts`, not here: it is part
    // of a hull, it bobs, and a slab laid over it would be a second floor.
    if (zone.id === 'ferry') continue

    const midA = (zone.a0 + zone.a1) / 2
    const midB = (zone.b0 + zone.b1) / 2
    const runA = zone.a1 - zone.a0
    const runB = zone.b1 - zone.b0

    if (zone.slope) {
      // The plate has to be the HYPOTENUSE or it leaves a wedge of daylight at
      // each end, and it hangs BELOW the walked surface rather than across it:
      // for a plate pitched by `pitch`, the vertical distance from its centre
      // to its top face is (thickness / 2) / cos(pitch).
      const yHigh = zone.y
      const yLow = zone.slope.yTo
      const drop = yHigh - yLow
      const run = zone.slope.axis === 'a' ? runA : runB
      const span = Math.hypot(run, drop)
      const pitch = Math.atan2(drop, run)
      const centre = (yHigh + yLow) / 2 - PLANK / 2 / Math.cos(pitch)
      if (zone.slope.axis === 'a') {
        // Pitching about local +x (which lies along b) tips the local z axis,
        // so a positive roll about x lowers the +a end — the way this ramp
        // falls. `frameBox`'s `pitch` argument is that rotation.
        frameBox(structure, JETTY.plank, midA, midB, centre, span, runB - 0.16, PLANK, pitch)
        // Cleats, so the ramp reads as a ramp and not as a board. Their heights
        // come from `deckAt`, the same function the player's feet use.
        const cleats = Math.max(2, Math.round(runA / 0.9))
        for (let k = 1; k < cleats; k += 1) {
          const a = zone.a0 + (runA * k) / cleats
          frameBox(structure, JETTY.post, a, midB, deckAt(a, midB) + 0.015, 0.09, runB - 0.3, 0.03)
        }
      } else {
        // The brow: a short plank falling across +b. Pitching it is a rotation
        // about local z, which `box`'s own rz argument does; `frameBox` only
        // offers the x rotation, so this one plate is placed directly.
        const at = fromBoatJettyFrame(midA, midB)
        structure.push(
          box(span, PLANK, runA, JETTY.plank, at[0], centre, at[1], 0, BOAT_JETTY_YAW, -pitch),
        )
      }
      continue
    }

    // Level decking down from the walked surface, never up through it: `y` is
    // what `boatJettyHeightAt` puts the feet on, so it is the TOP of the planks.
    frameBox(structure, JETTY.plank, midA, midB, zone.y - PLANK / 2, runA - 0.16, runB - 0.16, PLANK)
    frameBox(structure, JETTY.slab, midA, midB, zone.y - PLANK - SLAB / 2, runA, runB, SLAB)

    // A lit kerb strip down both long edges. The cheapest thing in the file and
    // what stops the deck reading as a dark bar on dark water: the edge is the
    // silhouette, so the edge is what gets the light.
    for (const b of [zone.b0 + 0.12, zone.b1 - 0.12]) {
      frameBox(glow, GLOW.edge, midA, b, zone.y + 0.015, runA - 0.16, 0.2, 0.03)
    }
  }

  /* --- the court's landward strip stands on the bank, not on piles ----- */
  // A masonry plinth off the sea wall, from the kerb out to where the water
  // begins. Drawn down to the waterline so there is no daylight under the
  // court where it crosses the shoreline.
  frameBox(
    structure,
    JETTY.plinth,
    COURT_LENGTH / 2,
    1.3,
    (COURT_Y - PLANK - SLAB + WATER_Y) / 2,
    COURT_LENGTH,
    2.6,
    COURT_Y - PLANK - SLAB - WATER_Y,
  )
}

/* --------------------------------------------------------- the piles --- */

function pileParts(structure: Part[]): void {
  for (const pile of BOAT_JETTY_PILES) {
    // Capped under the slab it carries, asked of `deckAt` so a pile under the
    // ramp is as tall as the ramp is there. The alternative — a table of which
    // pile is how tall — is what goes stale the first time the gradient moves.
    const dryTop = deckAt(pile.a, pile.b) - PLANK - SLAB + 0.02
    const dryBottom = WATER_Y + 0.35
    if (dryTop > dryBottom) {
      frameTube(
        structure,
        pile.r,
        dryTop - dryBottom,
        JETTY.pile,
        pile.a,
        pile.b,
        (dryTop + dryBottom) / 2,
      )
    }
    // Then the black weeded length at the waterline. That colour change is most
    // of what says "pier" rather than "table".
    frameTube(structure, pile.r + 0.02, 1.1, JETTY.pileWet, pile.a, pile.b, WATER_Y - 0.1)
  }
}

/* ------------------------------------------------------- the railings --- */

function railRun(
  structure: Part[],
  run: readonly [number, number, number, number],
  base?: number,
): void {
  const [a0, b0, a1, b1] = run
  const y0 = base ?? deckAt(a0, b0)
  const y1 = base ?? deckAt(a1, b1)
  const midA = (a0 + a1) / 2
  const midB = (b0 + b1) / 2
  const runA = Math.abs(a1 - a0)
  const runB = Math.abs(b1 - b0)
  const plan = Math.hypot(runA, runB)
  if (plan < 1e-6) return
  const length = Math.hypot(plan, y1 - y0)
  const alongA = runA > runB
  // A sloped rail is longer than its plan length and is pitched about the axis
  // it does NOT run along. Only the a-running rails ever slope here.
  const pitch = alongA ? Math.atan2(y0 - y1, runA) * Math.sign(a1 - a0 || 1) : 0
  for (const rise of [RAIL_HEIGHT, RAIL_HEIGHT * 0.52]) {
    frameBox(
      structure,
      JETTY.rail,
      midA,
      midB,
      (y0 + y1) / 2 + rise,
      alongA ? length : 0.08,
      alongA ? 0.08 : length,
      0.07,
      alongA ? pitch : 0,
    )
  }
  // Stanchions every 2 m along the run, each standing on its own deck.
  const posts = Math.max(2, Math.round(plan / 2))
  for (let i = 0; i <= posts; i += 1) {
    const a = a0 + ((a1 - a0) * i) / posts
    const b = b0 + ((b1 - b0) * i) / posts
    const foot = base ?? deckAt(a, b)
    frameTube(structure, 0.05, RAIL_HEIGHT, JETTY.post, a, b, foot + RAIL_HEIGHT / 2, 0, 0, 0, 5)
  }
}

/* ------------------------------------------------------- the entrance --- */

function entranceParts(structure: Part[], glow: Part[]): void {
  /* --- the gateway over the gate --------------------------------------- */
  // The legs stand ON the court's railing lines. Anywhere inboard of them and
  // they are two posts in the mouth of the only entrance, which would have to
  // be published as solids and would make the gate something to aim at rather
  // than walk through.
  for (const a of GATEWAY.legA) {
    frameTube(
      structure,
      0.12,
      GATEWAY.headroom,
      JETTY.post,
      a,
      GATEWAY.b,
      COURT_Y + GATEWAY.headroom / 2,
    )
  }
  frameBox(
    structure,
    JETTY.roof,
    COURT_LENGTH / 2,
    GATEWAY.b,
    COURT_Y + GATEWAY.headroom,
    COURT_LENGTH,
    0.5,
    0.22,
  )
  // The lit backing the board hangs on. The LETTERING is a textured quad; see
  // `signQuads` — a vertex-coloured board cannot carry two scripts.
  frameBox(
    glow,
    GLOW.sign,
    COURT_LENGTH / 2,
    GATEWAY.b,
    COURT_Y + GATEWAY.headroom - 0.62,
    5.6,
    0.12,
    0.84,
  )

  /* --- the ticket hut --------------------------------------------------- */
  frameBox(
    structure,
    JETTY.hut,
    TICKET_HUT.a,
    TICKET_HUT.b,
    COURT_Y + TICKET_HUT.height / 2,
    TICKET_HUT.length,
    TICKET_HUT.depth,
    TICKET_HUT.height,
  )
  frameBox(
    structure,
    JETTY.hutTrim,
    TICKET_HUT.a,
    TICKET_HUT.b,
    COURT_Y + TICKET_HUT.height + 0.07,
    TICKET_HUT.length + 0.5,
    TICKET_HUT.depth + 0.5,
    0.14,
  )
  // The window, as a lit opening in the face that looks down the court.
  frameBox(
    glow,
    GLOW.sign,
    TICKET_HUT.a + TICKET_HUT.length / 2 + 0.02,
    TICKET_HUT.b,
    COURT_Y + 1.5,
    0.1,
    TICKET_HUT.depth - 0.7,
    0.9,
  )
  // Counter shelf.
  frameBox(
    structure,
    JETTY.bench,
    TICKET_HUT.a + TICKET_HUT.length / 2 + 0.25,
    TICKET_HUT.b,
    COURT_Y + 1.02,
    0.5,
    TICKET_HUT.depth - 0.4,
    0.08,
  )
  // An awning over the queue, CANTILEVERED off the hut with no legs: a
  // free-standing canopy needs posts in the court, and the two on the lane side
  // would sit exactly where somebody waiting at the window stands.
  const reach = 2.6
  const soffit = COURT_Y + 2.56
  const awningA = TICKET_HUT.a + TICKET_HUT.length / 2 + reach / 2
  frameBox(glow, GLOW.liner, awningA, TICKET_HUT.b, soffit, reach, TICKET_HUT.depth + 1.6, 0.05)
  frameBox(
    structure,
    JETTY.roof,
    awningA,
    TICKET_HUT.b,
    soffit + 0.11,
    reach + 0.2,
    TICKET_HUT.depth + 1.8,
    0.14,
  )
  for (const side of [-1, 1]) {
    frameTube(
      structure,
      0.05,
      reach * 1.1,
      JETTY.post,
      awningA,
      TICKET_HUT.b + side * (TICKET_HUT.depth / 2 - 0.2),
      soffit - 0.45,
      0,
      BOAT_JETTY_YAW,
      Math.PI / 2.6,
      4,
    )
  }

  /* --- the queue rail --------------------------------------------------- */
  {
    const [a0, b0, a1, b1] = QUEUE_RAIL
    const length = Math.hypot(a1 - a0, b1 - b0)
    frameBox(
      structure,
      JETTY.rail,
      (a0 + a1) / 2,
      (b0 + b1) / 2,
      COURT_Y + 0.95,
      Math.abs(a1 - a0) > Math.abs(b1 - b0) ? length : 0.06,
      Math.abs(a1 - a0) > Math.abs(b1 - b0) ? 0.06 : length,
      0.06,
    )
    const posts = Math.max(2, Math.round(length / 1.4))
    for (let i = 0; i <= posts; i += 1) {
      frameTube(
        structure,
        0.04,
        0.95,
        JETTY.post,
        a0 + ((a1 - a0) * i) / posts,
        b0 + ((b1 - b0) * i) / posts,
        COURT_Y + 0.475,
        0,
        0,
        0,
        5,
      )
    }
  }
}

/* ------------------------------------------------------ the furniture --- */

function furnitureParts(structure: Part[], glow: Part[]): void {
  for (const bench of BOAT_JETTY_BENCHES) {
    frameBox(structure, JETTY.bench, bench.a, bench.b, bench.y + 0.45, 1.7, 0.5, 0.08)
    frameBox(
      structure,
      JETTY.bench,
      bench.a,
      bench.b - bench.faceB * 0.26,
      bench.y + 0.75,
      1.7,
      0.08,
      0.5,
    )
    for (const end of [-0.7, 0.7]) {
      frameTube(structure, 0.05, 0.45, JETTY.post, bench.a + end, bench.b, bench.y + 0.22, 0, 0, 0, 4)
    }
  }

  for (const bollard of BOAT_JETTY_BOLLARDS) {
    frameTube(structure, 0.11, 0.56, JETTY.bollard, bollard.a, bollard.b, bollard.y + 0.28, 0, 0, 0, 7)
    frameTube(structure, 0.14, 0.1, JETTY.bollard, bollard.a, bollard.b, bollard.y + 0.58, 0, 0, 0, 7)
  }

  // Tyre fenders, hung at the waterline where a hull actually rubs. The
  // cylinder's axis lies along +b so it reads as a tyre face-on from the water.
  for (const fender of BOAT_JETTY_FENDERS) {
    frameTube(
      structure,
      0.28,
      0.17,
      JETTY.tyre,
      fender.a,
      fender.b + 0.1,
      fender.y,
      0,
      BOAT_JETTY_YAW,
      Math.PI / 2,
      8,
    )
  }

  // Life rings, mounted on a railing so they add no solid of their own.
  for (const ring of BOAT_JETTY_LIFE_RINGS) {
    // Axis along +b, so the ring faces the water rather than lying edge-on to
    // it: every one of them hangs on a rail that runs along +a.
    frameTube(structure, 0.34, 0.09, JETTY.ring, ring.a, ring.b, ring.y, 0, BOAT_JETTY_YAW, Math.PI / 2, 10)
    frameTube(
      structure,
      0.345,
      0.095,
      JETTY.ringBand,
      ring.a,
      ring.b,
      ring.y,
      0,
      BOAT_JETTY_YAW,
      Math.PI / 2,
      4,
    )
  }

  // Lamp posts. The post stands on whatever surface is under it, asked of the
  // same function the player's feet ask — so the platform's knee-high quay
  // lights sit on the platform and the court's 3.2 m posts on the court, with
  // no table of which-lamp-is-where to keep in step.
  for (const lamp of BOAT_JETTY_LAMPS) {
    const base = deckAt(lamp.a, lamp.b)
    if (lamp.height > 0.3) {
      frameTube(
        structure,
        0.055,
        lamp.height,
        JETTY.post,
        lamp.a,
        lamp.b,
        base + lamp.height / 2,
        0,
        0,
        0,
        5,
      )
    }
    glow.push(
      tube(
        0.16,
        0.3,
        GLOW.bulb,
        fromBoatJettyFrame(lamp.a, lamp.b)[0],
        base + lamp.height,
        fromBoatJettyFrame(lamp.a, lamp.b)[1],
        0,
        0,
        0,
        6,
      ),
    )
  }
}

/* ---------------------------------------------------------- the ropes --- */

/**
 * Mooring lines: bow and stern spring from each hull to the nearest bollard.
 *
 * Drawn as straight tubes rather than catenaries. A rope is 4 cm across and
 * sags maybe 15 cm over 3 m; at the distance anybody sees this from, a
 * catenary is five more triangles for nothing.
 */
function ropeParts(structure: Part[]): void {
  for (const mooring of MOORINGS) {
    const half = mooring.craft.length / 2
    for (const end of [-1, 1] as const) {
      const cleatA = mooring.a + end * (half - 0.5)
      const cleatB = mooring.b - mooring.craft.beam / 2 + 0.1
      const cleatY = WATER_Y + mooring.craft.freeboard
      // The bollard nearest that cleat, on this mooring's own face.
      let best = BOAT_JETTY_BOLLARDS[0]
      let bestD = Infinity
      for (const bollard of BOAT_JETTY_BOLLARDS) {
        if (Math.abs(bollard.y - mooring.edgeY) > 0.01) continue
        const d = Math.hypot(bollard.a - cleatA, bollard.b - cleatB)
        if (d < bestD) {
          bestD = d
          best = bollard
        }
      }
      const from = fromBoatJettyFrame(cleatA, cleatB)
      const to = fromBoatJettyFrame(best.a, best.b)
      const toY = best.y + 0.45
      const dx = to[0] - from[0]
      const dy = toY - cleatY
      const dz = to[1] - from[1]
      const length = Math.hypot(dx, dy, dz)
      if (length < 0.2) continue
      // A cylinder stands along local +y; turn it onto the line between the
      // two points. Yaw to the bearing, then pitch down from vertical.
      const yaw = Math.atan2(dx, dz)
      const pitch = Math.acos(Math.max(-1, Math.min(1, dy / length)))
      structure.push(
        tube(
          0.02,
          length,
          JETTY.rope,
          (from[0] + to[0]) / 2,
          (cleatY + toY) / 2,
          (from[1] + to[1]) / 2,
          pitch,
          yaw,
          0,
          4,
        ),
      )
    }
  }
}

/* ----------------------------------------------------------- the lot --- */

/** Everything static: the structure, and the surfaces a bulb falls on. */
export function boatJettyParts(): { structure: Part[]; glow: Part[] } {
  const structure: Part[] = []
  const glow: Part[] = []
  deckParts(structure, glow)
  pileParts(structure)
  for (const run of BOAT_JETTY_RAILS) railRun(structure, run)
  // The ferry's guard rail is drawn HERE, in the static mesh, and not inside
  // her bobbing group. It is a published solid, and a solid drawn on a moving
  // transform disagrees with where a body actually meets it. The cost is that
  // the rail does not rise and fall with the hull — by at most `MOORED_HEAVE`,
  // which is half a step, which is why that constant is half a step.
  for (const run of FERRY_RAILS) railRun(structure, run, FERRY.edgeY - 0.12)
  railRun(structure, KERB_CLOSURE, COURT_Y)
  entranceParts(structure, glow)
  furnitureParts(structure, glow)
  ropeParts(structure)
  return { structure, glow }
}

/** The lit launch, in her own local frame; her group carries her into place. */
export function ferryParts(): { structure: Part[]; glow: Part[] } {
  return mooredLaunchParts(FERRY.craft, true)
}

/**
 * The two dark launches, baked at their WORLD positions into one geometry.
 *
 * One mesh, so one draw call, at the cost of both heaving on the same phase —
 * which is what two boats on adjacent lines at the same jetty actually do, and
 * the alternative is a draw call per hull for a 9 cm difference nobody sees.
 */
export function mooredPairParts(): { structure: Part[]; glow: Part[] } {
  const structure: Part[] = []
  const glow: Part[] = []
  for (const mooring of MOORINGS) {
    if (mooring.id === FERRY.id) continue
    const built = mooredLaunchParts(mooring.craft, mooring.lit)
    const at = fromBoatJettyFrame(mooring.a, mooring.b)
    const yaw = BOAT_JETTY_YAW + (mooring.bowA < 0 ? Math.PI : 0)
    for (const list of [
      [built.structure, structure] as const,
      [built.glow, glow] as const,
    ]) {
      for (const part of list[0]) {
        part.geometry.rotateY(yaw)
        part.geometry.translate(at[0], WATER_Y, at[1])
        list[1].push(part)
      }
    }
  }
  return { structure, glow }
}

/** Where the lit launch sits, for her group's transform. */
export function ferryPlacement(): { x: number; y: number; z: number; yaw: number } {
  const at = fromBoatJettyFrame(FERRY.a, FERRY.b)
  return {
    x: at[0],
    y: WATER_Y,
    z: at[1],
    yaw: BOAT_JETTY_YAW + (FERRY.bowA < 0 ? Math.PI : 0),
  }
}

/** Every bulb this jetty puts in the water's reflector pool / Points system. */
export function boatJettyLampPoints(): { x: number; y: number; z: number; warm: boolean }[] {
  const out: { x: number; y: number; z: number; warm: boolean }[] = []
  for (const lamp of BOAT_JETTY_LAMPS) {
    const at = fromBoatJettyFrame(lamp.a, lamp.b)
    out.push({ x: at[0], y: deckAt(lamp.a, lamp.b) + lamp.height, z: at[1], warm: lamp.warm })
  }
  // The lit launch's bulb string, at her still-water position. These are
  // points of light, not geometry: nobody can see a 9 cm lag on a bulb.
  const halfRoof = FERRY.craft.roofLength / 2
  for (let i = 0; i <= 6; i += 1) {
    const a = FERRY.a - halfRoof + (i * FERRY.craft.roofLength) / 6
    for (const side of [-1, 1]) {
      const p = fromBoatJettyFrame(a, FERRY.b + side * (FERRY.craft.beam / 2 - 0.1))
      out.push({ x: p[0], y: WATER_Y + FERRY.craft.canopy - 0.07, z: p[1], warm: true })
    }
  }
  return out
}

/* ------------------------------------------------------------ budget --- */

function boundsOf(geometries: readonly BufferGeometry[]): {
  minX: number
  maxX: number
  minY: number
  maxY: number
  minZ: number
  maxZ: number
} {
  const bounds = {
    minX: Infinity,
    maxX: -Infinity,
    minY: Infinity,
    maxY: -Infinity,
    minZ: Infinity,
    maxZ: -Infinity,
  }
  for (const geometry of geometries) {
    const position = geometry.getAttribute('position')
    for (let i = 0; i < position.count; i += 1) {
      bounds.minX = Math.min(bounds.minX, position.getX(i))
      bounds.maxX = Math.max(bounds.maxX, position.getX(i))
      bounds.minY = Math.min(bounds.minY, position.getY(i))
      bounds.maxY = Math.max(bounds.maxY, position.getY(i))
      bounds.minZ = Math.min(bounds.minZ, position.getZ(i))
      bounds.maxZ = Math.max(bounds.maxZ, position.getZ(i))
    }
  }
  return bounds
}

/**
 * The real budget AND the real extents, built from the same code the component
 * mounts rather than counted by hand.
 *
 * `rampY` is here for one specific reason: the ramp slab is the only box in
 * the file rotated about two axes at once, a sign error in its pitch leaves the
 * overall bounding box unchanged and only swaps which END is low, and a probe
 * over the merged mesh cannot tell the difference — the piles and the pile
 * sleeves are lower than the ramp at both ends whichever way it slopes. So the
 * slab is measured on its own. This project has shipped a reversed-argument
 * geometry bug twice.
 */
export function boatJettyBudget(): {
  drawCalls: number
  triangles: number
  structureTriangles: number
  glowTriangles: number
  boatTriangles: number
  lamps: number
  piles: number
  rails: number
  bounds: ReturnType<typeof boundsOf>
  rampY: { head: number; foot: number }
  ferrySoleY: number
} {
  const statics = boatJettyParts()
  const ferry = ferryParts()
  const pair = mooredPairParts()
  const structureGeometry = merge(statics.structure)
  const glowGeometry = merge(statics.glow)
  const ferryGeometry = merge(ferry.structure)
  const ferryGlowGeometry = merge(ferry.glow)
  const pairGeometry = merge(pair.structure)

  const structureTriangles = triangleCount(structureGeometry)
  const glowTriangles = triangleCount(glowGeometry)
  const boatTriangles =
    triangleCount(ferryGeometry) + triangleCount(ferryGlowGeometry) + triangleCount(pairGeometry)

  const place = ferryPlacement()
  ferryGeometry.rotateY(place.yaw)
  ferryGeometry.translate(place.x, place.y, place.z)
  const bounds = boundsOf([structureGeometry, glowGeometry, ferryGeometry, pairGeometry])

  // The ramp slab alone, in the jetty's own (a, b) frame so the test does not
  // have to know which way the structure points.
  const rampY = { head: -Infinity, foot: -Infinity }
  {
    const ramp = BOAT_JETTY_ZONES.find((zone) => zone.id === 'ramp')
    const slab: Part[] = []
    let midA = 0
    if (ramp && ramp.slope) {
      // The same arithmetic `deckParts` uses, so the measurement is of the real
      // plate and not of a copy with its own opinion about the sign.
      midA = (ramp.a0 + ramp.a1) / 2
      const midB = (ramp.b0 + ramp.b1) / 2
      const drop = ramp.y - ramp.slope.yTo
      const run = ramp.a1 - ramp.a0
      const span = Math.hypot(run, drop)
      const pitch = Math.atan2(drop, run)
      const centre = (ramp.y + ramp.slope.yTo) / 2 - PLANK / 2 / Math.cos(pitch)
      frameBox(slab, JETTY.plank, midA, midB, centre, span, ramp.b1 - ramp.b0 - 0.16, PLANK, pitch)
    }
    const geometry = merge(slab)
    const position = geometry.getAttribute('position')
    for (let i = 0; i < position.count; i += 1) {
      const frame = toBoatJettyFrame(position.getX(i), position.getZ(i))
      const end = frame[0] > midA ? 'foot' : 'head'
      rampY[end] = Math.max(rampY[end], position.getY(i))
    }
    geometry.dispose()
  }

  for (const geometry of [
    structureGeometry,
    glowGeometry,
    ferryGeometry,
    ferryGlowGeometry,
    pairGeometry,
  ]) {
    geometry.dispose()
  }

  return {
    // structure, glow, lamp points, the two signboards, the lit launch's hull,
    // the lit launch's bulbs, the dark pair.
    drawCalls: 7,
    triangles: structureTriangles + glowTriangles + boatTriangles,
    structureTriangles,
    glowTriangles,
    boatTriangles,
    lamps: boatJettyLampPoints().length,
    piles: BOAT_JETTY_PILES.length,
    rails: BOAT_JETTY_RAILS.length + FERRY_RAILS.length + 1,
    bounds,
    rampY,
    ferrySoleY: WATER_Y + soleY(FERRY.craft),
  }
}

/* ----------------------------------------------------------- the sign --- */

/** The lettering, painted on a canvas. Malayalam first, as Kochi paints them. */
export const SIGN_LINES = [GATEWAY.sign.malayalam, GATEWAY.sign.english] as const

/** Where the boards hang, as (a, b, y, facing) in the jetty frame. */
export const SIGN_BOARDS: readonly {
  readonly a: number
  readonly b: number
  readonly y: number
  readonly width: number
  readonly height: number
  /** +1 faces the water, -1 faces the promenade. */
  readonly facing: 1 | -1
}[] = [
  {
    a: COURT_LENGTH / 2,
    b: GATEWAY.b - 0.08,
    y: COURT_Y + GATEWAY.headroom - 0.62,
    width: 5.4,
    height: 0.78,
    facing: -1,
  },
  {
    a: COURT_LENGTH / 2,
    b: GATEWAY.b + 0.08,
    y: COURT_Y + GATEWAY.headroom - 0.62,
    width: 5.4,
    height: 0.78,
    facing: 1,
  },
]
