/**
 * Pure geometry builders for the park's big, static structures: the fort, the
 * shade canopies and the palms.
 *
 * WHY THIS IS ITS OWN MODULE, and not part of PlayEquipment / ParkFurniture:
 * none of this is React, and keeping it out of a .tsx file is what lets the
 * site audit build the real geometry in Node and check it for NaN, for reach
 * between a slide and the deck it serves, and for anything poking through the
 * compound wall. A builder that can only run inside a renderer can only be
 * checked by looking at it.
 *
 * Everything here writes into a `PartList` from ./site, so all of it merges
 * into the caller's one draw call. Nothing here allocates a material, reads
 * the clock, or knows what a frame is.
 */

import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  Quaternion,
  TorusGeometry,
  Vector3,
} from 'three'
import {
  FORT,
  PALETTE,
  type CanopySpec,
  type EquipmentPiece,
  type PartList,
  type Vec3,
  bezier2,
  chuteHeight,
  createPartList,
} from './site'

export type Parts = PartList

/** Painted-steel pipe, the common material of every frame. */
export function pipe(radius: number, length: number, radialSegments = 7): CylinderGeometry {
  return new CylinderGeometry(radius, radius, length, radialSegments, 1)
}

/** Rotates a local point by the piece's yaw and offsets it into the world. */
export function toWorld(piece: EquipmentPiece, lx: number, ly: number, lz: number): Vec3 {
  const cos = Math.cos(piece.yaw)
  const sin = Math.sin(piece.yaw)
  // three's rotation-y: x' = x cos + z sin, z' = -x sin + z cos.
  return [piece.x + lx * cos + lz * sin, ly, piece.z - lx * sin + lz * cos]
}

/* ------------------------------------------------------------------ *
 * The fort. Three roofed towers, two bridges, two tube slides, a ladder
 * and a climbing wall — about 11 m of frontage, which is what makes the
 * park read as a playground rather than a lawn with hardware on it.
 * ------------------------------------------------------------------ */

/** Which side of a deck is left open for a bridge, slide mouth or ladder. */
type Face = '+x' | '-x' | '+z' | '-z'

/** Guard rail along one face of a square deck: top rail, mid rail, balusters. */
function railPanel(
  local: Parts,
  cx: number,
  cz: number,
  half: number,
  deck: number,
  face: Face,
  color: string,
): void {
  const alongX = face === '+z' || face === '-z'
  const span = half * 2
  const ox = face === '+x' ? half : face === '-x' ? -half : 0
  const oz = face === '+z' ? half : face === '-z' ? -half : 0
  const size: Vec3 = alongX ? [span, 0.07, 0.06] : [0.06, 0.07, span]

  for (const railY of [deck + FORT.railHeight, deck + FORT.railHeight * 0.52]) {
    local.add(new BoxGeometry(size[0], size[1], size[2]), color, {
      position: [cx + ox, railY, cz + oz],
    })
  }
  // Four balusters: enough to read as a guard, cheap enough to forget about.
  for (let i = 0; i < 4; i++) {
    const t = -half + ((i + 0.5) * span) / 4
    local.add(new BoxGeometry(0.05, FORT.railHeight, 0.05), color, {
      position: [
        cx + (alongX ? t : ox),
        deck + FORT.railHeight / 2,
        cz + (alongX ? oz : t),
      ],
      shade: 0.95,
    })
  }
}

/** A plank walkway sloping between two deck heights. */
function bridge(
  local: Parts,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  lz: number,
  width: number,
): void {
  const planks = 7
  const run = toX - fromX
  for (let i = 0; i < planks; i++) {
    const t = (i + 0.5) / planks
    local.add(new BoxGeometry(Math.abs(run) / planks - 0.04, 0.07, width), PALETTE.wood, {
      position: [fromX + run * t, fromY + (toY - fromY) * t, lz],
      // Each plank sits flat; the staircase of them is the slope.
      shade: 0.82 + (i % 2) * 0.14,
    })
  }
  // A handrail each side, one pipe sloping with the deck.
  const length = Math.hypot(run, toY - fromY)
  for (const side of [-1, 1]) {
    const rail = pipe(0.035, length, 6)
    rail.rotateZ(Math.PI / 2)
    local.add(rail, PALETTE.steelYellow, {
      position: [(fromX + toX) / 2, (fromY + toY) / 2 + 0.62, lz + side * (width / 2)],
      rotation: [0, 0, Math.atan2(toY - fromY, run)],
    })
    // Posts holding that rail up.
    for (const t of [0.2, 0.8]) {
      local.add(pipe(0.03, 0.62, 5), PALETTE.steelYellow, {
        position: [
          fromX + run * t,
          fromY + (toY - fromY) * t + 0.31,
          lz + side * (width / 2),
        ],
      })
    }
  }
}

/**
 * One tube slide: cylinder segments stepped along a plan bezier, with the same
 * steep-then-flat height profile as the open chutes, and a SLOT along its top.
 *
 * The slot is what lets anyone see who is going down it. Closed, a rider
 * vanished for the length of the tube, and the owner's report was exactly
 * that: "after some time the player is not visible anywhere". It is 150
 * degrees of the barrel, centred on straight up, so from the park's eye
 * height and above the rider's head, shoulders and knees show the whole way.
 *
 * The fort is one mesh with one single-sided material, so an open barrel
 * would show nothing where its inside faces the eye. Each segment therefore
 * carries a second, slightly smaller barrel turned inside out (winding
 * reversed, normals in), which is what you see looking down into the slot.
 * Open-ended, so no cap disc stands across the inside where a rider's legs go.
 */
const TUBE_SLOT = (150 / 180) * Math.PI
const TUBE_WALL = 0.03

/** A partial barrel turned inside out: reversed winding, normals pointing in. */
function insideOut(geometry: CylinderGeometry): CylinderGeometry {
  const index = geometry.index
  if (index) {
    const a = index.array as Uint16Array | Uint32Array
    for (let i = 0; i < a.length; i += 3) {
      const t = a[i + 1]
      a[i + 1] = a[i + 2]
      a[i + 2] = t
    }
    index.needsUpdate = true
  }
  const normal = geometry.getAttribute('normal')
  for (let i = 0; i < normal.count; i++) {
    normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i))
  }
  return geometry
}

function tubeSlide(
  local: Parts,
  tube: (typeof FORT.tubes)[number],
  deck: number,
  color: string,
): void {
  const segments = 12
  const point = (t: number): Vec3 => {
    const plan = bezier2(tube.from, tube.control, tube.to, t)
    return [plan[0], chuteHeight(t, deck - 0.1, 0.32) + tube.radius, plan[1]]
  }

  const axis = new Vector3(0, 1, 0)
  const direction = new Vector3()
  const spin = new Quaternion()
  const unspin = new Quaternion()
  const up = new Vector3()

  for (let i = 0; i < segments; i++) {
    const a = point(i / segments)
    const b = point((i + 1) / segments)
    direction.set(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    const length = direction.length()
    if (length < 1e-4) continue
    direction.divideScalar(length)
    spin.setFromUnitVectors(axis, direction)

    // Straight up, square to this segment, in the barrel's own frame: the
    // slot is centred on it (a CylinderGeometry's angle runs from +z to +x).
    up.set(0, 1, 0).addScaledVector(direction, -direction.y)
    unspin.copy(spin).invert()
    up.applyQuaternion(unspin)
    const upTheta = Math.atan2(up.x, up.z)
    const start = upTheta + TUBE_SLOT / 2
    const sweep = Math.PI * 2 - TUBE_SLOT

    // Overlap each segment slightly so no gap opens on the outside of a bend.
    const position: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
    const shade = i % 2 === 0 ? 1 : 0.88
    const barrel = new CylinderGeometry(tube.radius, tube.radius, length + 0.06, 12, 1, true, start, sweep)
    barrel.applyQuaternion(spin)
    // Alternating shade turns the segment joints into visible ribs.
    local.add(barrel, color, { position, shade })
    const inner = insideOut(
      new CylinderGeometry(tube.radius - TUBE_WALL, tube.radius - TUBE_WALL, length + 0.06, 12, 1, true, start, sweep),
    )
    inner.applyQuaternion(spin)
    local.add(inner, color, { position, shade: shade * 0.8 })
  }

  // A flared hood at the mouth and a rim at the run-out, so both ends read.
  const mouth = point(0)
  const hood = new TorusGeometry(tube.radius + 0.05, 0.07, 6, 12)
  hood.rotateX(Math.PI / 2)
  local.add(hood, PALETTE.steelWhite, { position: [mouth[0], mouth[1], mouth[2]] })
  const end = point(1)
  const rim = new TorusGeometry(tube.radius + 0.05, 0.07, 6, 12)
  rim.rotateX(Math.PI / 2)
  local.add(rim, PALETTE.steelWhite, { position: [end[0], end[1], end[2]] })
  // Two legs under the middle of the run, which is how these are propped up.
  for (const t of [0.45, 0.78]) {
    const at = point(t)
    local.add(pipe(0.045, at[1], 6), PALETTE.galvanised, {
      position: [at[0], at[1] / 2, at[2]],
    })
  }
}

export function buildFort(piece: EquipmentPiece, paint: Parts, hard: Parts, rng: () => number): void {
  const local = createPartList()
  const roofColors = [PALETTE.plasticRed, PALETTE.plasticYellow, PALETTE.plasticBlue]
  const postColors = [PALETTE.steelBlue, PALETTE.steelRed, PALETTE.steelGreen]
  const railColors = [PALETTE.steelYellow, PALETTE.steelRed, PALETTE.steelYellow]
  /** Faces left open per tower: bridges, slide mouths and the ladder. */
  const openFaces: readonly (readonly Face[])[] = [
    ['+x', '-x', '-z'],
    ['+x', '-x', '+z'],
    ['-x', '+x'],
  ]

  FORT.towers.forEach((tower, index) => {
    const eaves = tower.deck + FORT.roofClear

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = tower.lx + sx * tower.half
        const pz = tower.lz + sz * tower.half
        // One post from the footing all the way up to the eaves: that single
        // tall line is what makes the thing read as a tower and not a table.
        local.add(pipe(0.06, eaves, 7), postColors[index % postColors.length], {
          position: [px, eaves / 2, pz],
          shade: 0.9 + rng() * 0.14,
        })
        hard.add(new CylinderGeometry(0.18, 0.22, 0.22, 8, 1), PALETTE.concrete, {
          position: toWorld(piece, px, 0.06, pz),
        })
      }
    }

    // Deck slab, with a beam under each edge so it has visible thickness.
    const deckSpan = tower.half * 2 + 0.16
    local.add(new BoxGeometry(deckSpan, FORT.deckThickness, deckSpan), PALETTE.plasticYellow, {
      position: [tower.lx, tower.deck, tower.lz],
    })
    for (const sz of [-1, 1]) {
      local.add(new BoxGeometry(deckSpan, 0.14, 0.07), PALETTE.steelWhite, {
        position: [tower.lx, tower.deck - 0.1, tower.lz + sz * tower.half],
        shade: 0.82,
      })
      local.add(new BoxGeometry(0.07, 0.14, deckSpan), PALETTE.steelWhite, {
        position: [tower.lx + sz * tower.half, tower.deck - 0.1, tower.lz],
        shade: 0.82,
      })
    }

    const open = new Set<Face>(openFaces[index])
    for (const face of ['+x', '-x', '+z', '-z'] as const) {
      if (open.has(face)) continue
      railPanel(
        local,
        tower.lx,
        tower.lz,
        tower.half,
        tower.deck,
        face,
        railColors[index % railColors.length],
      )
    }

    // Peaked roof: a four-sided pyramid, turned 45 degrees so its ridges run
    // out over the corner posts rather than splitting the faces.
    const roof = new ConeGeometry(tower.half * 1.66, FORT.roofRise, 4, 1)
    roof.rotateY(Math.PI / 4)
    local.add(roof, roofColors[index % roofColors.length], {
      position: [tower.lx, eaves + FORT.roofRise / 2, tower.lz],
    })
    // Eaves fascia, and a finial on top.
    local.add(
      new BoxGeometry(tower.half * 2.3, 0.1, tower.half * 2.3),
      roofColors[index % roofColors.length],
      { position: [tower.lx, eaves + 0.02, tower.lz], shade: 0.8 },
    )
    local.add(pipe(0.03, 0.36, 5), PALETTE.steelWhite, {
      position: [tower.lx, eaves + FORT.roofRise + 0.18, tower.lz],
    })
  })

  // Bridges between consecutive towers.
  for (let i = 0; i < FORT.towers.length - 1; i++) {
    const from = FORT.towers[i]
    const to = FORT.towers[i + 1]
    bridge(
      local,
      from.lx + from.half,
      from.deck,
      to.lx - to.half,
      to.deck,
      from.lz,
      Math.min(from.half, to.half) * 1.6,
    )
  }

  // Ladder up the west face of the tall tower.
  const first = FORT.towers[0]
  const footX = first.lx - first.half - 0.9
  const stringer = Math.hypot(first.deck + 0.3, 0.9)
  for (const sz of [-1, 1]) {
    local.add(pipe(0.045, stringer, 6), PALETTE.galvanised, {
      position: [
        (footX + first.lx - first.half) / 2,
        (first.deck + 0.3) / 2,
        first.lz + sz * 0.42,
      ],
      rotation: [0, 0, Math.atan2(0.9, first.deck + 0.3)],
    })
  }
  const rungs = Math.max(4, Math.round(first.deck / 0.28))
  for (let i = 1; i <= rungs; i++) {
    const t = i / (rungs + 1)
    const rung = pipe(0.028, 0.84, 6)
    rung.rotateX(Math.PI / 2)
    local.add(rung, PALETTE.steelYellow, {
      position: [footX + 0.9 * t, (first.deck + 0.3) * t, first.lz],
    })
  }

  // Climbing wall up the east face of the low tower, with moulded holds.
  const last = FORT.towers[FORT.towers.length - 1]
  const wallBase = last.lx + last.half + 0.72
  /* The panel is as long as the slope it covers, and its centre sits at
   * 0.62 m rather than half the deck height: at deck/2 the bottom corner of
   * the tilted box reached 0.11 m BELOW the ground. */
  local.add(new BoxGeometry(0.1, Math.hypot(last.deck, 0.72) + 0.2, last.half * 1.8), PALETTE.plasticGreen, {
    position: [(wallBase + last.lx + last.half) / 2, 0.62, last.lz],
    rotation: [0, 0, -Math.atan2(0.72, last.deck)],
  })
  const holdColors = [PALETTE.plasticRed, PALETTE.plasticYellow, PALETTE.plasticBlue]
  for (let i = 0; i < 9; i++) {
    const t = 0.12 + (i % 3) * 0.3 + rng() * 0.08
    const across = (Math.floor(i / 3) - 1) * (last.half * 0.62)
    local.add(new BoxGeometry(0.14, 0.11, 0.17), holdColors[i % holdColors.length], {
      position: [
        last.lx + last.half + 0.72 * (1 - t) + 0.08,
        last.deck * t + 0.12,
        last.lz + across,
      ],
    })
  }

  // The two tube slides.
  for (const tube of FORT.tubes) {
    const tower = FORT.towers[tube.tower]
    tubeSlide(local, tube, tower.deck, tube.tower === 0 ? PALETTE.plasticRed : PALETTE.plasticYellow)
  }

  paint.addBaked(local.merge(), {
    position: [piece.x, 0, piece.z],
    rotation: [0, piece.yaw, 0],
  })
}

/* ------------------------------------------------------------------ *
 * Shade canopies and palms.
 * ------------------------------------------------------------------ */

/**
 * An open-sided shade canopy: a ring of painted posts carrying a peaked
 * tent-white roof, which is the shelter every park in Kerala is dotted with.
 *
 * The roof goes into the MASONRY batch, not a batch of its own. It wants a
 * matte, near-white surface and the masonry material is already matte; giving
 * the fabric its own mesh would buy one shade of white for a whole extra draw
 * call. The brightness instead comes from the vertex colour: `shade` above 1
 * pushes the roof past white in linear space, so under the same emissive lamp
 * wash as the wall it still reads as the brightest thing on the lawn, which is
 * exactly how these look in the reference photograph after dark.
 */
export function buildCanopy(
  steel: Parts,
  masonry: Parts,
  canopy: CanopySpec,
  rng: () => number,
): void {
  const postRing = canopy.radius * 0.74

  for (let i = 0; i < canopy.sides; i++) {
    const angle = (i / canopy.sides) * Math.PI * 2 + Math.PI / canopy.sides
    const px = canopy.x + Math.cos(angle) * postRing
    const pz = canopy.z + Math.sin(angle) * postRing
    steel.add(new CylinderGeometry(0.07, 0.095, canopy.eaves, 7, 1), PALETTE.steelWhite, {
      position: [px, canopy.eaves / 2, pz],
      shade: 0.88 + rng() * 0.18,
    })
    // A small concrete pad under each post, so none of them floats.
    masonry.add(new CylinderGeometry(0.2, 0.24, 0.12, 8, 1), PALETTE.concrete, {
      position: [px, 0.05, pz],
      shade: 0.92,
    })
  }

  // Ring beam at the eaves, tying the posts together.
  const beam = new CylinderGeometry(postRing + 0.08, postRing + 0.08, 0.12, canopy.sides, 1, true)
  steel.add(beam, PALETTE.steelWhite, {
    position: [canopy.x, canopy.eaves - 0.06, canopy.z],
    shade: 0.9,
  })

  // The roof itself, and its underside, so it is solid from below as well.
  const roof = new ConeGeometry(canopy.radius, canopy.rise, canopy.sides, 1)
  masonry.add(roof, PALETTE.canopyWhite, {
    position: [canopy.x, canopy.eaves + canopy.rise / 2, canopy.z],
    shade: 1.22,
  })
  const soffit = new ConeGeometry(canopy.radius, canopy.rise * 0.42, canopy.sides, 1)
  masonry.add(soffit, PALETTE.canopyUnder, {
    position: [canopy.x, canopy.eaves + canopy.rise * 0.21 - 0.06, canopy.z],
    // Flipped, so its faces point down at whoever is sheltering under it.
    rotation: [Math.PI, 0, 0],
    shade: 0.95,
  })
  // Fascia board round the eaves.
  const fascia = new CylinderGeometry(canopy.radius, canopy.radius, 0.14, canopy.sides, 1, true)
  masonry.add(fascia, PALETTE.canopyWhite, {
    position: [canopy.x, canopy.eaves + 0.05, canopy.z],
    shade: 1.1,
  })
  // Finial.
  masonry.add(new ConeGeometry(0.1, 0.34, 6, 1), PALETTE.canopyWhite, {
    position: [canopy.x, canopy.eaves + canopy.rise + 0.17, canopy.z],
    shade: 1.1,
  })
}

/**
 * A coconut palm: a leaning, tapering trunk in four segments with a crown of
 * drooping fronds. Baked straight into the merged planting geometry rather
 * than instanced, because every palm leans a different way and instancing
 * cannot vary the lean without a matrix per frond.
 */
export function buildPalm(
  planting: Parts,
  x: number,
  z: number,
  height: number,
  lean: number,
  bearing: number,
  rng: () => number,
): void {
  const segments = 4
  const dirX = Math.cos(bearing)
  const dirZ = Math.sin(bearing)
  let topX = x
  let topZ = z

  for (let i = 0; i < segments; i++) {
    const t0 = i / segments
    const t1 = (i + 1) / segments
    // The lean accumulates towards the crown: a palm curves, it does not tilt.
    const off0 = lean * t0 * t0
    const off1 = lean * t1 * t1
    const y0 = height * t0
    const y1 = height * t1
    const run = Math.hypot(off1 - off0, y1 - y0)
    const segX = x + (dirX * (off0 + off1)) / 2
    const segZ = z + (dirZ * (off0 + off1)) / 2
    /**
     * Tilt of this segment off vertical. Aiming a +Y cylinder along
     * (dirX sin t, cos t, dirZ sin t) needs rz = -asin(dirX sin t) and
     * rx = asin(dirZ sin t / cos rz); at the 0.2 rad these segments actually
     * reach, the small-angle form below is within half a percent, and it
     * cannot go imaginary the way the exact form can at a right angle.
     */
    const tilt = Math.atan2(off1 - off0, y1 - y0)
    planting.add(
      new CylinderGeometry(0.15 - 0.02 * i, 0.19 - 0.02 * i, run + 0.04, 6, 1),
      PALETTE.bark,
      {
        position: [segX, (y0 + y1) / 2, segZ],
        rotation: [dirZ * tilt, 0, -dirX * tilt],
        shade: 0.82 + rng() * 0.26,
      },
    )
    topX = x + dirX * off1
    topZ = z + dirZ * off1
  }

  // Crown: seven drooping fronds and three still reaching up.
  const fronds = 10
  for (let i = 0; i < fronds; i++) {
    const azimuth = (i / fronds) * Math.PI * 2 + rng() * 0.3
    const droop = i < 7 ? 0.42 + rng() * 0.3 : -0.18 - rng() * 0.2
    const length = 2.1 + rng() * 0.9
    const frond = new ConeGeometry(0.26, length, 4, 1)
    // The cone points up its own +y; lay it along +x before placing it.
    frond.rotateZ(-Math.PI / 2)
    frond.translate(length / 2, 0, 0)
    planting.add(frond, rng() > 0.5 ? '#2f6b34' : '#3d7f3c', {
      position: [topX, height, topZ],
      rotation: [0, -azimuth, -droop],
      scale: [1, 0.34, 1],
      shade: 0.85 + rng() * 0.3,
    })
  }

  // A clutch of coconuts under the crown.
  planting.add(new IcosahedronGeometry(0.26, 0), '#6b5a32', {
    position: [topX, height - 0.2, topZ],
    scale: [1, 0.8, 1],
  })
}

