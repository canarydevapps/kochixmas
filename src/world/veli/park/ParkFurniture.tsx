import { Instance, Instances } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  type Group,
} from 'three'
import { createRng } from '../../layout'
import { FESTOON_POSTS, buildLighting, lampBrightness } from './Lighting'
import {
  APPROACH_LAMPS,
  APPROACH_PATHS,
  BENCHES,
  CANOPIES,
  ENTRANCES,
  EQUIPMENT,
  FORT,
  GATE,
  HEDGE,
  LAMPS,
  PALETTE,
  PARK_CENTRE,
  PARK_CORNERS,
  PARK_EDGE_INWARD,
  PARK_LAYOUT,
  PARK_LENGTH,
  PATHS,
  parkToWorld,
  type EquipmentPiece,
  type PartList,
  canopyClearanceAt,
  coverPark,
  createPartList,
  distanceToCanopy,
  distanceToFort,
  faceTowards,
  hedgeRuns,
  isInsidePark,
  placePoint,
} from './site'
import { buildCanopy, buildPalm } from './structures'

/**
 * Everything in the park that is not play equipment: the paving, the lawn, the
 * rubber safety matting, the kerb and planting verge that mark its edge,
 * benches, bins, lamp posts, the white shade canopies, ornamental planting and
 * palms — and the festoons and lamp glow from Lighting.
 *
 * THERE IS NO WALL AND THERE ARE NO GATES. This file used to build 470 m of
 * plinth, railing and gate piers around the boundary; the client asked for a
 * park "accessible freely from everywhere", so the enclosure is gone and the
 * edge is now a 0.6 m kerb band flush with the lawn plus a verge of low
 * shrubs, broken at every entrance. Nothing on the boundary stands above
 * 0.9 m, and `navigation/festivalSolids` no longer makes any of it solid.
 *
 * DRAW CALLS: 6.
 *   1 ground (lawn, paths, mats, edge kerb — one merged, vertex-coloured set)
 *   1 masonry and fabric (benches, canopy roofs)
 *   1 painted steel (railings, lamps, festoon posts and wire, canopy columns)
 *   1 planting (shrubs, trunks, ashoka crowns, round crowns, palms — baked)
 *   1 bulbs + lenses   1 additive haze
 * This was 10. The four instanced planting batches are now one baked geometry
 * and the festoon wire rides along in the steel; the two that remain separate
 * must, because they are unlit and additive respectively.
 *
 * The bulbs and the haze switch off beyond DETAIL_RANGE. Everything else draws
 * at any distance: from across Veli Ground the park's glow is most of what you
 * can see of it, so cutting it early is cutting the thing itself.
 */

type Vec2 = readonly [number, number]

/**
 * Beyond this the festoon bulbs are smaller than a pixel. It used to be 240 m,
 * which also switched off the shrubs; now that only two draw calls hang off it
 * and both are the park's night-time glow, it reaches much further — the glow
 * is how the park reads from the far side of Veli Ground, and killing it at
 * 240 m put a dark hole where the brief wants the eye to land.
 */
const DETAIL_RANGE = 650

/**
 * Sodium-lamp warmth. The park is allowed no real lights, so without this the
 * paving, wall and planting are lit by the scene's ambient alone and go to
 * near-black after dusk — a park nobody can see. This is the wash the 14 lamp
 * posts would throw if they were real: an emissive floor, no draw calls, no
 * lights, and it leaves the surface colours readable instead of flattening
 * them. Daylight is unaffected: it scales with `night`.
 */
const LAMP_WASH_COLOR = '#ffb070'

/**
 * The park's centre in WORLD metres — the frame the camera is in.
 *
 * `PARK_CENTRE` is a survey-frame point, because the park is built in the
 * survey frame and carried onto the composed site by `Scene.tsx`'s one group
 * offset. The CAMERA is not inside that group, so comparing its position
 * against `PARK_CENTRE` measured a distance between two different frames: a
 * constant ~1.7 km, from anywhere, which is past every range below. The result
 * was silent and total — the festoon bulbs and their haze never drew and the
 * swings never animated, at any distance, including standing in the park.
 *
 * Pre-existing, and it survived the park's move across the canal unchanged
 * (both frames moved together), but the move is what makes it matter: the park
 * is now somewhere a visitor walks to on purpose.
 */
const PARK_CENTRE_WORLD = parkToWorld(PARK_CENTRE[0], PARK_CENTRE[2])

/**
 * A horizontal quad from four world (x, z) corners. Winding is corrected from
 * the shoelace area, so callers can list corners in whichever order reads best
 * and still get a surface that faces the sky.
 */
function flatQuad(corners: readonly Vec2[], y: number): BufferGeometry {
  let area = 0
  for (let i = 0; i < 4; i++) {
    const a = corners[i]
    const b = corners[(i + 1) % 4]
    area += a[0] * b[1] - b[0] * a[1]
  }
  // Positive shoelace area in (x, z) winds the triangle face downwards.
  const order = area > 0 ? [3, 2, 1, 0] : [0, 1, 2, 3]
  const p = order.map((index) => corners[index])

  const positions = new Float32Array(18)
  const normals = new Float32Array(18)
  const uvs = new Float32Array(12)
  const triangles = [p[0], p[1], p[2], p[0], p[2], p[3]]
  for (let i = 0; i < 6; i++) {
    positions[i * 3] = triangles[i][0]
    positions[i * 3 + 1] = y
    positions[i * 3 + 2] = triangles[i][1]
    normals[i * 3 + 1] = 1
    uvs[i * 2] = triangles[i][0] * 0.2
    uvs[i * 2 + 1] = triangles[i][1] * 0.2
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2))
  return geometry
}

/** A rectangle of given width centred on the line from `from` to `to`. */
function strip(from: Vec2, to: Vec2, width: number): Vec2[] {
  const dx = to[0] - from[0]
  const dz = to[1] - from[1]
  const length = Math.hypot(dx, dz) || 1
  const nx = (-dz / length) * (width / 2)
  const nz = (dx / length) * (width / 2)
  return [
    [from[0] + nx, from[1] + nz],
    [to[0] + nx, to[1] + nz],
    [to[0] - nx, to[1] - nz],
    [from[0] - nx, from[1] - nz],
  ]
}

/**
 * Local rectangle around an equipment piece, rotated into world corners.
 * `shift` slides it along the piece's local +x, which a slide needs: its chute
 * and run-out are all on one side of the tower.
 */
function pieceRect(
  piece: EquipmentPiece,
  length: number,
  width: number,
  shift = 0,
): Vec2[] {
  const cos = Math.cos(piece.yaw)
  const sin = Math.sin(piece.yaw)
  const half: Vec2[] = [
    [shift - length / 2, -width / 2],
    [shift + length / 2, -width / 2],
    [shift + length / 2, width / 2],
    [shift - length / 2, width / 2],
  ]
  return half.map(
    ([lx, lz]) =>
      [piece.x + lx * cos + lz * sin, piece.z - lx * sin + lz * cos] as Vec2,
  )
}

/**
 * An arbitrary rectangle in a piece's local frame, as world corners. `pieceRect`
 * can only centre a rectangle and slide it along local x; the fort's matting is
 * three rectangles that are off-centre in both axes, so it needs this.
 */
function localRect(
  piece: EquipmentPiece,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
): Vec2[] {
  const cos = Math.cos(piece.yaw)
  const sin = Math.sin(piece.yaw)
  const corners: Vec2[] = [
    [x0, z0],
    [x1, z0],
    [x1, z1],
    [x0, z1],
  ]
  return corners.map(
    ([lx, lz]) =>
      [piece.x + lx * cos + lz * sin, piece.z - lx * sin + lz * cos] as Vec2,
  )
}

/** Shortest distance from a point to a line segment, in plan. */
function distanceToSegment(x: number, z: number, from: Vec2, to: Vec2): number {
  const dx = to[0] - from[0]
  const dz = to[1] - from[1]
  const lengthSquared = dx * dx + dz * dz
  if (lengthSquared === 0) return Math.hypot(x - from[0], z - from[1])
  let t = ((x - from[0]) * dx + (z - from[1]) * dz) / lengthSquared
  t = Math.min(1, Math.max(0, t))
  return Math.hypot(x - (from[0] + dx * t), z - (from[1] + dz * t))
}

/* ------------------------------------------------------------------ *
 * Hardscape builders
 * ------------------------------------------------------------------ */

type Parts = PartList

/**
 * The four corners of the park's extent, and the way in from each edge.
 *
 * BOTH IMPORTED. They used to be written out here as the layout's own four
 * edges plus a hand-kept table of axis directions `[0, 1], [-1, 0], ...`. The
 * park has since taken a quarter turn onto Land 2, which turns every one of
 * those vectors, and a stale inward normal is the quiet kind of wrong — the
 * kerb band and the planting verge would simply be laid on the outside of the
 * boundary. `site.ts` derives both from the placed polygon.
 */
const EDGE_CORNERS: readonly Vec2[] = PARK_CORNERS
const EDGE_INWARD: readonly Vec2[] = PARK_EDGE_INWARD

/** Metres of kerb, measured across the boundary line into the park. */
const EDGE_KERB_WIDTH = 0.6

/**
 * The park's edge, as a change of ground cover rather than a barrier.
 *
 * A flush band of pale kerb paving laid just inside the boundary line. It is
 * 2 cm proud of the lawn and 1 cm below the paving, which is enough for the eye
 * to read "the park starts here" from the promenade and not enough for anyone
 * to notice underfoot — which is the point. Four quads, no posts, no gaps: a
 * kerb you step over does not need an opening.
 */
function edgeKerb(ground: Parts): void {
  for (let i = 0; i < EDGE_CORNERS.length; i++) {
    const a = EDGE_CORNERS[i]
    const b = EDGE_CORNERS[(i + 1) % EDGE_CORNERS.length]
    const inward = EDGE_INWARD[i]
    ground.add(
      flatQuad(
        [
          a,
          b,
          [b[0] + inward[0] * EDGE_KERB_WIDTH, b[1] + inward[1] * EDGE_KERB_WIDTH],
          [a[0] + inward[0] * EDGE_KERB_WIDTH, a[1] + inward[1] * EDGE_KERB_WIDTH],
        ],
        0.04,
      ),
      PALETTE.kerbWhite,
      { shade: 0.9 },
    )
  }
}

function buildBench(masonry: Parts, heading: number, at: Vec2): void {
  // Modelled with the backrest at local -z, so the sitter looks towards +z.
  const local = createPartList()
  for (const side of [-1, 1]) {
    local.add(new BoxGeometry(0.12, 0.44, 0.52), PALETTE.concrete, {
      position: [side * 0.72, 0.22, 0],
      shade: 0.9,
    })
  }
  for (const offset of [-0.17, 0, 0.17]) {
    local.add(new BoxGeometry(1.72, 0.05, 0.14), PALETTE.wood, {
      position: [0, 0.45, offset],
      shade: 0.88,
    })
  }
  for (const rest of [
    { y: 0.64, z: -0.24 },
    { y: 0.79, z: -0.28 },
  ]) {
    local.add(new BoxGeometry(1.72, 0.12, 0.04), PALETTE.wood, {
      position: [0, rest.y, rest.z],
      rotation: [0.16, 0, 0],
      shade: 0.84,
    })
  }
  for (const side of [-1, 1]) {
    local.add(new BoxGeometry(0.06, 0.5, 0.05), PALETTE.steelGreen, {
      position: [side * 0.7, 0.6, -0.24],
      shade: 0.9,
    })
  }
  // Local +z must point along the heading: rotation-y sends +z to
  // (sin yaw, 0, cos yaw), so yaw = PI/2 - heading.
  masonry.addBaked(local.merge(), {
    position: [at[0], 0, at[1]],
    rotation: [0, Math.PI / 2 - heading, 0],
  })
}

function buildBin(steel: Parts, at: Vec2, rng: () => number): void {
  steel.add(new CylinderGeometry(0.23, 0.19, 0.62, 10, 1, true), PALETTE.steelGreen, {
    position: [at[0], 0.42, at[1]],
    shade: 0.8 + rng() * 0.2,
  })
  steel.add(new CylinderGeometry(0.26, 0.26, 0.05, 10, 1), PALETTE.steelYellow, {
    position: [at[0], 0.76, at[1]],
  })
  steel.add(new CylinderGeometry(0.05, 0.05, 0.45, 6, 1), PALETTE.galvanised, {
    position: [at[0], 0.22, at[1]],
  })
}

function buildLampPost(steel: Parts, at: Vec2, height: number, rng: () => number): void {
  steel.add(new CylinderGeometry(0.06, 0.09, height, 8, 1), PALETTE.steelGreen, {
    position: [at[0], height / 2, at[1]],
    shade: 0.82 + rng() * 0.2,
  })
  // Shade: an inverted cone, the standard municipal fitting.
  steel.add(new ConeGeometry(0.34, 0.26, 10, 1, true), PALETTE.steelWhite, {
    position: [at[0], height - 0.02, at[1]],
    rotation: [Math.PI, 0, 0],
    shade: 0.9,
  })
}

/**
 * The boundary hedge, as a row of clipped blocks along every planted run.
 *
 * Built into the PLANTING batch, not a mesh of its own: the park's draw-call
 * budget is six and a hedge is a green thing, so it joins the shrubs, the
 * ornamental trees and the palms in the one baked geometry. The blocks are
 * jittered in height and breadth because a municipal hedge is cut by hand.
 */
function buildHedge(planting: Parts, rng: () => number): void {
  for (const run of hedgeRuns()) {
    const dx = run.to[0] - run.from[0]
    const dz = run.to[1] - run.from[1]
    const length = Math.hypot(dx, dz)
    if (length < 1e-6) continue
    const heading = Math.atan2(dz, dx)
    // 1.2 m blocks, so a long run reads as a clipped line and a short return
    // beside a gateway still gets at least one.
    const blocks = Math.max(1, Math.round(length / 1.2))
    for (let i = 0; i < blocks; i += 1) {
      const t = (i + 0.5) / blocks
      const height = HEDGE.height * (0.92 + rng() * 0.14)
      planting.add(
        new BoxGeometry(length / blocks + 0.06, height, HEDGE.thickness * (0.9 + rng() * 0.2)),
        rng() > 0.45 ? PALETTE.shrubDark : PALETTE.shrubLight,
        {
          position: [run.from[0] + dx * t, height / 2, run.from[1] + dz * t],
          // Local +x along the run: rotation-y sends +x to (cos y, 0, -sin y).
          rotation: [0, -heading, 0],
          shade: 0.8 + rng() * 0.3,
        },
      )
    }
  }
}

/**
 * The main gate: two piers, a lintel, and the signboard the brief asks for.
 *
 * Built square to `GATE.into`, so it turns with the gate rather than with the
 * world. The board itself is two plates — the English name over the Malayalam
 * — in the pale enamel a municipal park sign is painted in; the lettering is
 * not modelled, because at the distance this is read from a painted plate IS
 * the sign, and twelve glyph extrusions would cost more than the whole gate.
 */
function buildGate(masonry: Parts, steel: Parts): void {
  const cos = Math.cos(GATE.into)
  const sin = Math.sin(GATE.into)
  // Across the opening: the gate's left-hand direction in plan.
  const ax = -sin
  const az = cos
  const yaw = -GATE.into
  const half = GATE.width / 2 + GATE.pier / 2

  for (const side of [-1, 1]) {
    const px = GATE.at[0] + ax * half * side
    const pz = GATE.at[1] + az * half * side
    masonry.add(new BoxGeometry(GATE.pier, GATE.pierHeight, GATE.pier), PALETTE.concrete, {
      position: [px, GATE.pierHeight / 2, pz],
      rotation: [0, yaw, 0],
      shade: 0.9,
    })
    // A moulded cap, so the pier does not read as a packing crate.
    masonry.add(new BoxGeometry(GATE.pier + 0.22, 0.16, GATE.pier + 0.22), PALETTE.kerbWhite, {
      position: [px, GATE.pierHeight + 0.08, pz],
      rotation: [0, yaw, 0],
      shade: 0.95,
    })
  }

  // The lintel across the opening, at pier height.
  masonry.add(
    new BoxGeometry(0.3, GATE.lintelDepth, GATE.width + GATE.pier * 2),
    PALETTE.concrete,
    {
      position: [GATE.at[0], GATE.pierHeight - GATE.lintelDepth / 2, GATE.at[1]],
      rotation: [0, yaw, 0],
      shade: 0.86,
    },
  )

  // The signboard, standing on the lintel, facing the approach.
  masonry.add(new BoxGeometry(0.1, GATE.signHeight, GATE.signWidth), PALETTE.steelGreen, {
    position: [GATE.at[0], GATE.pierHeight + GATE.signHeight / 2, GATE.at[1]],
    rotation: [0, yaw, 0],
    shade: 0.95,
  })
  // Two pale plates on its face: "Park" over the Malayalam, as asked.
  for (const [i, y] of [GATE.signHeight * 0.68, GATE.signHeight * 0.3].entries()) {
    masonry.add(
      new BoxGeometry(0.04, GATE.signHeight * 0.26, GATE.signWidth * (i === 0 ? 0.5 : 0.72)),
      PALETTE.canopyWhite,
      {
        position: [
          GATE.at[0] - cos * 0.07,
          GATE.pierHeight + y,
          GATE.at[1] - sin * 0.07,
        ],
        rotation: [0, yaw, 0],
      },
    )
  }

  // Short railing returns, where the queue lane meets the piers.
  for (const side of [-1, 1]) {
    const rootX = GATE.at[0] + ax * (half + GATE.pier / 2) * side
    const rootZ = GATE.at[1] + az * (half + GATE.pier / 2) * side
    steel.add(new BoxGeometry(0.06, 0.9, 2.2), PALETTE.steelGreen, {
      position: [rootX - cos * 1.1, 0.45, rootZ - sin * 1.1],
      rotation: [0, yaw, 0],
      shade: 0.88,
    })
  }
}

/* ------------------------------------------------------------------ *
 * Component
 * ------------------------------------------------------------------ */

type ParkFurnitureProps = {
  /** 0 = day, 1 = night. Drives every emissive, and nothing else. */
  night: number
}

export default function ParkFurniture({ night }: ParkFurnitureProps) {
  const build = useMemo(() => {
    const rng = createRng(518231)
    const ground = createPartList()
    const steel = createPartList()
    const masonry = createPartList()

    /* --- Lawn: the park footprint as one trapezoid, cut to the real --- *
     * eastern boundary of Veli Ground rather than its bounding box.      */
    ground.add(flatQuad(EDGE_CORNERS, 0.015), PALETTE.grass, { shade: 0.95 })

    /* --- Paving. The park's own runs, then the approach walk from the --- *
     * bridge's Land 2 ramp foot, which is laid in the same stone.           */
    for (const run of [...PATHS, ...APPROACH_PATHS]) {
      ground.add(flatQuad(strip(run.from, run.to, run.width), 0.05), PALETTE.paver, {
        shade: 0.88 + rng() * 0.2,
      })
    }

    /* --- Rubber safety matting under each piece of equipment --- */
    for (const piece of EQUIPMENT) {
      const color = rng() > 0.5 ? PALETTE.matRed : PALETTE.matGreen
      if (piece.kind === 'structure') {
        /* The fort's safety surface is the union of the three local rectangles
         * it declares as its plan obstacle, each grown by 0.9 m of run-off.
         * One box round the lot would be 12 by 10 m and would swallow both
         * flank paths; three rectangles follow the L the fort actually is. */
        for (const [x0, z0, x1, z1] of FORT.obstacles) {
          ground.add(
            flatQuad(localRect(piece, x0 - 0.9, z0 - 0.9, x1 + 0.9, z1 + 0.9), 0.07),
            PALETTE.matRed,
            { shade: 0.92 },
          )
        }
      } else if (piece.kind === 'swings') {
        // Long enough to cover the swept arc in front of and behind the seats.
        const span = (piece.bays - 1) * (piece.toddler ? 1.45 : 1.8) + 2.4
        ground.add(flatQuad(pieceRect(piece, span, piece.size * 2.6), 0.07), color, {
          shade: 0.9,
        })
      } else if (piece.kind === 'slide') {
        // Shifted down-chute so the run-out lands on matting, not grass.
        ground.add(
          flatQuad(pieceRect(piece, piece.size * 1.9 + 3.6, 3.1, 1.1), 0.07),
          color,
          { shade: 0.9 },
        )
      } else if (piece.kind === 'seesaw') {
        ground.add(flatQuad(pieceRect(piece, piece.size * 2 + 1.4, 2.4), 0.07), color, {
          shade: 0.9,
        })
      } else if (piece.kind !== 'sandpit') {
        const mat = new CircleGeometry(piece.kind === 'rockers' ? 3.4 : piece.size + 1.1, 20)
        mat.rotateX(-Math.PI / 2)
        ground.add(mat, color, { position: [piece.x, 0.07, piece.z], shade: 0.9 })
      }
    }

    /* --- The edge: a kerb band, not a wall --- */
    edgeKerb(ground)

    /* --- Benches --- */
    for (const bench of BENCHES) {
      buildBench(masonry, faceTowards(bench.x, bench.z, bench.lookAt), [
        bench.x,
        bench.z,
      ])
    }

    /* --- Bins, beside the busier benches --- */
    for (const bench of BENCHES.filter((_, index) => index % 3 === 0)) {
      buildBin(steel, [bench.x + 1.3, bench.z + 0.4], rng)
    }

    /* --- The main gate: piers, lintel and the "Park" signboard --- */
    buildGate(masonry, steel)

    /* --- Lamp posts and festoon posts. The approach's street lamps are --- *
     * the same fitting on a taller post, so they share the builder.        */
    for (const lamp of [...LAMPS, ...APPROACH_LAMPS]) {
      buildLampPost(steel, [lamp.x, lamp.z], lamp.height, rng)
    }
    for (const post of FESTOON_POSTS) {
      steel.add(new CylinderGeometry(0.05, 0.07, post.height, 7, 1), PALETTE.steelYellow, {
        position: [post.x, post.height / 2, post.z],
        shade: 0.82 + rng() * 0.2,
      })
    }

    /* --- Shade canopies --- */
    for (const canopy of CANOPIES) buildCanopy(steel, masonry, canopy, rng)

    /* --- Planting. Rejection sampling keeps shrubs off the paving and --- *
     * out of the swept volume of anything that moves.                      */
    const isClear = (x: number, z: number, clearance: number): boolean => {
      if (!isInsidePark(x, z, 2.2)) return false
      for (const piece of EQUIPMENT) {
        // The fort is an 11 m L; a radius around its centre would be either
        // far too small or would condemn the whole north court. It measures
        // itself, below.
        if (piece.kind === 'structure') continue
        if (Math.hypot(x - piece.x, z - piece.z) < piece.size * 1.6 + clearance) return false
      }
      if (distanceToFort(x, z) < 1.6 + clearance) return false
      if (distanceToCanopy(x, z) < 0.9 + clearance) return false
      for (const run of PATHS) {
        if (distanceToSegment(x, z, run.from, run.to) < run.width / 2 + clearance) return false
      }
      for (const bench of BENCHES) {
        if (Math.hypot(x - bench.x, z - bench.z) < 1.6 + clearance) return false
      }
      for (const lamp of LAMPS) {
        if (Math.hypot(x - lamp.x, z - lamp.z) < 1.2 + clearance) return false
      }
      for (const post of FESTOON_POSTS) {
        if (Math.hypot(x - post.x, z - post.z) < 1.2 + clearance) return false
      }
      return true
    }

    /**
     * ONE batch for every green thing: shrubs, ornamental trees and palms, all
     * baked with vertex colours into a single geometry. These were four drei
     * <Instances> before, which cost four draw calls to save about 9000
     * triangles of memory — the wrong trade on a phone, where the frame is
     * bound by draw calls and 9000 triangles is a rounding error. Baking also
     * lets the palms lean individually, which instancing could not.
     */
    const planting = createPartList()

    /* --- The planting verge: the other half of the soft edge --- *
     * A line of low shrubs just inside the kerb, broken at every entrance and
     * wherever a path reaches the boundary. Knee-high and sampled off the same
     * four corners the kerb uses, so the green line and the pale line agree.
     * This is what the railing used to do for the eye, at ankle height.        */
    for (let edge = 0; edge < EDGE_CORNERS.length; edge++) {
      const a = EDGE_CORNERS[edge]
      const b = EDGE_CORNERS[(edge + 1) % EDGE_CORNERS.length]
      const inward = EDGE_INWARD[edge]
      const run = Math.hypot(b[0] - a[0], b[1] - a[1])
      const steps = Math.max(1, Math.round(run / 2.4))
      for (let i = 0; i <= steps; i++) {
        const t = i / steps
        const depth = EDGE_KERB_WIDTH + 0.45 + rng() * 0.6
        const x = a[0] + (b[0] - a[0]) * t + inward[0] * depth
        const z = a[1] + (b[1] - a[1]) * t + inward[1] * depth
        // Leave every way in clear, and keep off the paving that reaches it.
        let blocked = false
        for (const entrance of ENTRANCES) {
          if (Math.hypot(x - entrance.x, z - entrance.z) < entrance.width / 2 + 1.6) {
            blocked = true
            break
          }
        }
        if (!blocked) {
          for (const path of PATHS) {
            if (distanceToSegment(x, z, path.from, path.to) < path.width / 2 + 0.7) {
              blocked = true
              break
            }
          }
        }
        if (blocked) continue
        const spread = 0.55 + rng() * 0.4
        planting.add(
          new IcosahedronGeometry(1, 1),
          rng() > 0.5 ? PALETTE.shrubDark : PALETTE.shrubLight,
          {
            position: [x, spread * 0.42, z],
            scale: [spread * 1.15, spread * (0.55 + rng() * 0.3), spread],
            shade: 0.82 + rng() * 0.3,
          },
        )
      }
    }

    /* --- The boundary hedge, over the verge it grew out of. --- */
    buildHedge(planting, rng)

    /* The verge and the hedge are counted as the baseline so the lawn sampler
     * below still plants its own quota instead of finding the budget already
     * spent. */
    const vergeParts = planting.length

    /* SAMPLED IN THE PARK'S LAYOUT FRAME and then placed.
     *
     * The three samplers below walk a box 36 m across and `lawnLength` long,
     * which is the park's own shape — a long strip with a narrow waist. Written
     * against the PLACED bounding box it would be a box 132 m across and 43 m
     * long with the two axes swapped, and the rejection sampler would spend its
     * 900 attempts mostly outside the park. Sampling where the park was drawn
     * and placing the result keeps the planting pattern identical to the one
     * that was tuned, draw for draw, and keeps the rng sequence identical with
     * it. */
    const lawnLength = PARK_LENGTH - 4
    for (let attempt = 0; attempt < 900 && planting.length < vergeParts + 64; attempt++) {
      const [x, z] = placePoint(PARK_LAYOUT.west + 1 + rng() * 36, PARK_LAYOUT.north + 2 + rng() * lawnLength)
      if (!isClear(x, z, 0.8)) continue
      const spread = 0.5 + rng() * 0.55
      planting.add(
        new IcosahedronGeometry(1, 1),
        rng() > 0.45 ? PALETTE.shrubDark : PALETTE.shrubLight,
        {
          position: [x, spread * 0.55, z],
          scale: [spread, spread * (0.7 + rng() * 0.4), spread],
          shade: 0.85 + rng() * 0.3,
        },
      )
    }

    // Ornamental trees: slim Ashoka columns along the edges and a few
    // round-crowned ones on the lawn. Never another rain tree.
    let trees = 0
    for (let attempt = 0; attempt < 600 && trees < 18; attempt++) {
      const [x, z] = placePoint(PARK_LAYOUT.west + 2 + rng() * 34, PARK_LAYOUT.north + 4 + rng() * (lawnLength - 4))
      if (!isClear(x, z, 2.4)) continue
      const column = rng() > 0.42
      const height = column ? 5.2 + rng() * 2.2 : 3.6 + rng() * 1.6
      // Under the rain tree's crown the sky has a ceiling. Anything that would
      // grow up through it is simply not planted there.
      if (height + 0.6 > canopyClearanceAt(x, z)) continue
      trees += 1
      planting.add(new CylinderGeometry(0.1, 0.16, 1, 6, 1), PALETTE.bark, {
        position: [x, height * 0.22, z],
        scale: [0.5 + rng() * 0.25, height * 0.44, 0.5 + rng() * 0.25],
      })
      if (column) {
        planting.add(new ConeGeometry(1, 1, 7, 1), rng() > 0.5 ? '#2d5f38' : '#356b3d', {
          position: [x, height * 0.62, z],
          scale: [0.78 + rng() * 0.2, height * 0.72, 0.78 + rng() * 0.2],
        })
      } else {
        const spread = 1.5 + rng() * 0.8
        planting.add(new IcosahedronGeometry(1, 1), rng() > 0.5 ? '#3c7340' : '#4a8248', {
          position: [x, height * 0.72, z],
          scale: [spread, spread * 0.78, spread],
        })
      }
    }

    // Coconut palms. Height-capped against the rain tree's crown, so none of
    // them ever pushes a frond up through its underside.
    let palms = 0
    for (let attempt = 0; attempt < 700 && palms < 12; attempt++) {
      const [x, z] = placePoint(PARK_LAYOUT.west + 3 + rng() * 32, PARK_LAYOUT.north + 6 + rng() * (lawnLength - 8))
      if (!isClear(x, z, 3.2)) continue
      const wanted = 6.2 + rng() * 2.8
      const ceiling = canopyClearanceAt(x, z) - 1.4
      if (ceiling < 5) continue
      palms += 1
      buildPalm(
        planting,
        x,
        z,
        Math.min(wanted, ceiling),
        0.5 + rng() * 0.7,
        rng() * Math.PI * 2,
        rng,
      )
    }

    /* --- Festoon wire, merged into the steel batch rather than a mesh of --- *
     * its own: it is a dark 35 mm line, and at that size nobody can tell a    *
     * painted wire from a galvanised one. One draw call saved.               */
    const lighting = buildLighting()
    // `add` takes ownership and disposes the source; nothing renders
    // `lighting.wire` after this point, only its bulbs, lenses and haze.
    steel.add(lighting.wire, '#2a2622', { shade: 0.9 })

    return {
      groundGeometry: ground.merge(),
      steelGeometry: steel.merge(),
      masonryGeometry: masonry.merge(),
      plantingGeometry: coverPark(planting.merge()),
      lighting,
    }
  }, [])

  /** Emissive brightness, from the scene's own dusk — never from the clock. */
  const glow = lampBrightness(night)
  /** How hard the lamps wash the surfaces around them. See LAMP_WASH_COLOR. */
  const lampWash = 0.18 * Math.min(1, Math.max(0, night))
  const bulbTint = useMemo(() => new Color().setScalar(0.1 + 1.5 * glow), [glow])
  const hazeTint = useMemo(() => new Color().setScalar(0.5 * glow), [glow])

  const detail = useRef<Group>(null)
  useFrame((state) => {
    const group = detail.current
    if (!group) return
    const dx = state.camera.position.x - PARK_CENTRE_WORLD[0]
    const dz = state.camera.position.z - PARK_CENTRE_WORLD[1]
    const visible = dx * dx + dz * dz < DETAIL_RANGE * DETAIL_RANGE
    if (group.visible !== visible) group.visible = visible
  })

  return (
    <group>
      {/* Lawn, paving and safety matting. */}
      <mesh geometry={build.groundGeometry} receiveShadow>
        <meshStandardMaterial
          vertexColors
          roughness={1}
          emissive={LAMP_WASH_COLOR}
          emissiveIntensity={lampWash * 0.9}
        />
      </mesh>

      {/* Wall plinth, gate piers, bench frames, and the canopy roofs. The
          roofs carry vertex colours above 1.0, which is what makes them the
          brightest surface in the park under the same emissive wash. */}
      <mesh geometry={build.masonryGeometry} castShadow receiveShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.92}
          emissive={LAMP_WASH_COLOR}
          emissiveIntensity={lampWash}
        />
      </mesh>

      {/* Railings, lamp posts, festoon posts and wire, bins, canopy columns. */}
      <mesh geometry={build.steelGeometry} castShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.55}
          metalness={0.25}
          emissive={LAMP_WASH_COLOR}
          emissiveIntensity={lampWash}
        />
      </mesh>

      {/* Every green thing: shrubs, Ashoka columns, round crowns, palms. */}
      <mesh geometry={build.plantingGeometry} castShadow receiveShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.95}
          flatShading
          emissive={LAMP_WASH_COLOR}
          emissiveIntensity={lampWash * 0.5}
        />
      </mesh>

      <group ref={detail}>
        {/* Festoon bulbs and lamp lenses — emissive geometry, no real lights. */}
        {/* frames={1}: every bulb is static, and drei's default re-derives and
            re-uploads all their matrices and colours on every frame. */}
        <Instances
          limit={build.lighting.bulbs.length + build.lighting.lenses.length}
          frustumCulled={false}
          frames={1}
        >
          <sphereGeometry args={[0.055, 6, 5]} />
          <meshBasicMaterial toneMapped={false} color={bulbTint} />
          {build.lighting.bulbs.map((bulb, index) => (
            <Instance
              key={`bulb-${index}`}
              position={bulb.position}
              scale={bulb.scale}
              color={bulb.color}
            />
          ))}
          {build.lighting.lenses.map((lens, index) => (
            <Instance
              key={`lens-${index}`}
              position={lens.position}
              scale={lens.scale}
              color={lens.color}
            />
          ))}
        </Instances>

        {/* One additive Points cloud for the haze around every bulb. */}
        <points geometry={build.lighting.haze} frustumCulled={false}>
          <pointsMaterial
            size={0.9}
            sizeAttenuation
            vertexColors
            transparent
            depthWrite={false}
            blending={2}
            color={hazeTint}
            toneMapped={false}
          />
        </points>
      </group>
    </group>
  )
}
