import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import {
  BoxGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Object3D,
  TorusGeometry,
  type BufferGeometry,
  type InstancedMesh,
} from 'three'
import { createRng } from '../../layout'
import {
  rideVigour,
  rockerAngle,
  roundaboutAngle,
  seesawAngle,
  swingAngle,
} from './animation'
import {
  EQUIPMENT,
  PALETTE,
  PARK_CENTRE,
  parkToWorld,
  type EquipmentPiece,
  type Vec3,
  coverPark,
  createPartList,
} from './site'
import { buildFort, pipe, toWorld } from './structures'
import { serverNow } from '../../../net/serverClock'
import {
  pieceSeed,
  riderRockerTilt,
  riderSeesawTilt,
  riderSpin,
  riderSwingAngle,
} from './play/rideMotion'
import { SWING, slotIndex } from './play/slots'
import { pieceRidden, slotStart } from './play/store'

/**
 * The play kit on the east side of the rain tree: the fort, swings, slides,
 * seesaws, a roundabout, a jungle gym, spring rockers and a sand pit —
 * galvanised pipe under hard primary enamel, which is what Kerala municipal
 * play equipment is.
 *
 * THE FORT is the centrepiece: three roofed towers at 2.4 m, 1.6 m and 1.0 m
 * linked by two plank bridges, with a red tube slide off the tall tower, a
 * yellow one off the middle, a ladder at the west end and a climbing wall at
 * the east. Roughly 11 m by 10 m on plan and 5.3 m to the tallest apex, which
 * makes it the biggest built thing in the park and the thing the eye lands on.
 * (5.66 m to the finial tip above that apex.)
 * Its dimensions live in `FORT` in ./site, not here, because ParkFurniture
 * lays matting from the same table and the planting sampler avoids it.
 *
 * DRAW CALLS: 7 for the whole kit, at any distance.
 *   1 painted steel + plastic (every fixed frame, ladder, chute, rail, merged)
 *   1 concrete, kerbs, tyres and sand (merged)
 *   2 swing batches, one per rope length (seat + chains rotate as one rigid
 *     body about the top bar, so each swing is a single instance matrix)
 *   1 seesaw batch   1 roundabout batch   1 spring-rocker batch
 * Nothing here is ever re-created: geometry is built once in useMemo and the
 * only per-frame work is ~15 instance matrices.
 */

type SwingInstance = {
  pivot: Vec3
  yaw: number
  seed: number
  /** Its play slot (`play/slots.ts`): a visitor riding it drives it. */
  slot: number
}

type SwingBatch = {
  key: string
  rope: number
  geometry: BufferGeometry
  instances: SwingInstance[]
}

type PivotInstance = {
  pivot: Vec3
  yaw: number
  seed: number
  /** The piece, and (spring riders) the play slot, a visitor riding it drives it. */
  pieceId: string
  slot: number
}

/* ------------------------------------------------------------------ *
 * Moving sub-assemblies. Each is modelled with its ORIGIN AT ITS PIVOT,
 * which is what makes a one-matrix-per-instance animation correct: a
 * swing really does rotate about the top bar, not about its seat.
 * ------------------------------------------------------------------ */

/**
 * Two chains and a seat, hanging from the origin. The chains are a little
 * shorter than the frame's rope length (`SWING.hang`), so the seat is at a
 * height a grown-up visitor can sit on with their feet clear of the mat, and
 * the toddler bucket is wide enough for grown-up hips, open at the front for
 * the legs. `play/slots.ts` reads the same numbers to sit a rider on it.
 */
function buildSwingUnit(rope: number, toddler: boolean): BufferGeometry {
  const parts = createPartList()
  const chainColor = PALETTE.galvanised
  const hang = SWING.hang(rope, toddler)
  const chainX = SWING.chainX(toddler)

  for (const side of [-1, 1]) {
    parts.add(pipe(0.016, hang, 5), chainColor, {
      position: [side * chainX, -hang / 2, 0],
      shade: 0.9,
    })
  }

  if (toddler) {
    // A bucket seat: floor, back and two low sides, in moulded plastic.
    parts.add(new BoxGeometry(0.54, 0.05, 0.36), PALETTE.plasticRed, {
      position: [0, -hang + 0.02, 0],
    })
    parts.add(new BoxGeometry(0.54, 0.2, 0.04), PALETTE.plasticRed, {
      position: [0, -hang + 0.12, -0.16],
    })
    for (const side of [-1, 1]) {
      parts.add(new BoxGeometry(0.04, 0.12, 0.36), PALETTE.plasticRed, {
        position: [side * 0.27, -hang + 0.08, 0],
      })
    }
  } else {
    parts.add(new BoxGeometry(0.5, 0.05, 0.22), PALETTE.plasticBlue, {
      position: [0, -hang, 0],
    })
  }

  return parts.merge()
}

/** Plank, seats and grab handles, pivoting about the origin (the fulcrum). */
function buildSeesawUnit(halfLength: number): BufferGeometry {
  const parts = createPartList()
  parts.add(new BoxGeometry(halfLength * 2, 0.09, 0.3), PALETTE.steelYellow, {
    shade: 0.95,
  })
  for (const side of [-1, 1]) {
    parts.add(new BoxGeometry(0.42, 0.06, 0.34), PALETTE.plasticRed, {
      position: [side * (halfLength - 0.18), 0.07, 0],
    })
    // Grab handle: two short uprights and a cross bar.
    for (const across of [-1, 1]) {
      parts.add(pipe(0.022, 0.4, 5), PALETTE.steelBlue, {
        position: [side * (halfLength - 0.62), 0.24, across * 0.13],
      })
    }
    const bar = pipe(0.025, 0.3, 6)
    bar.rotateX(Math.PI / 2)
    parts.add(bar, PALETTE.steelBlue, {
      position: [side * (halfLength - 0.62), 0.44, 0],
    })
  }
  return parts.merge()
}

/** Deck, hub and grab rails, spinning about the origin (the centre column). */
function buildRoundaboutUnit(radius: number): BufferGeometry {
  const parts = createPartList()
  const sectorColors = [
    PALETTE.steelRed,
    PALETTE.steelYellow,
    PALETTE.steelBlue,
    PALETTE.steelGreen,
    PALETTE.steelRed,
    PALETTE.steelYellow,
  ]

  parts.add(new CylinderGeometry(radius, radius * 0.96, 0.1, 20, 1), PALETTE.steelBlue, {
    shade: 0.9,
  })
  parts.add(new CylinderGeometry(0.3, 0.3, 0.16, 10, 1), PALETTE.galvanised, {
    position: [0, 0.1, 0],
  })

  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2
    const color = sectorColors[i]
    // Outer upright, inner upright and the radial grab bar between them.
    parts.add(pipe(0.027, 0.78), color, {
      position: [Math.cos(angle) * (radius - 0.2), 0.44, Math.sin(angle) * (radius - 0.2)],
    })
    parts.add(pipe(0.027, 0.78), color, {
      position: [Math.cos(angle) * 0.34, 0.44, Math.sin(angle) * 0.34],
    })
    const span = radius - 0.54
    const bar = pipe(0.027, span, 6)
    bar.rotateZ(Math.PI / 2)
    bar.rotateY(-angle)
    parts.add(bar, color, {
      position: [
        Math.cos(angle) * (0.34 + span / 2),
        0.81,
        Math.sin(angle) * (0.34 + span / 2),
      ],
    })
    // A grip rib across the deck, so the spin reads even from above.
    const rib = new BoxGeometry(radius - 0.4, 0.03, 0.12)
    rib.rotateY(-angle)
    parts.add(rib, PALETTE.steelWhite, {
      position: [
        Math.cos(angle) * (radius / 2),
        0.06,
        Math.sin(angle) * (radius / 2),
      ],
      shade: 0.85,
    })
  }

  return parts.merge()
}

/**
 * A spring rocker's body, pivoting about the origin (the top of the coil).
 * Built in near-white so every instance can be tinted a different colour with
 * setColorAt: five identical yellow horses would look like a catalogue.
 */
function buildRockerUnit(): BufferGeometry {
  const parts = createPartList()
  // Flat cut-out body, the way these are actually made, from sheet steel.
  parts.add(new BoxGeometry(1.02, 0.34, 0.06), '#ffffff', { position: [0, 0.3, 0] })
  parts.add(new BoxGeometry(0.28, 0.3, 0.06), '#ffffff', { position: [0.42, 0.52, 0] })
  parts.add(new BoxGeometry(0.34, 0.06, 0.26), '#f2efe6', { position: [-0.02, 0.5, 0] })
  const handle = pipe(0.028, 0.28, 6)
  handle.rotateX(Math.PI / 2)
  parts.add(handle, '#dcdfe1', { position: [0.36, 0.62, 0] })
  const footrest = pipe(0.024, 0.26, 6)
  footrest.rotateX(Math.PI / 2)
  parts.add(footrest, '#dcdfe1', { position: [-0.3, 0.28, 0] })
  return parts.merge()
}

/* ------------------------------------------------------------------ *
 * Fixed structure, modelled per piece in its own local frame.
 * ------------------------------------------------------------------ */

function buildSwingFrame(
  piece: EquipmentPiece,
  paint: ReturnType<typeof createPartList>,
  hard: ReturnType<typeof createPartList>,
  rng: () => number,
  swings: SwingInstance[],
): void {
  const spacing = piece.toddler ? 1.45 : 1.8
  const barHeight = piece.size + 0.42
  const halfSpan = ((piece.bays - 1) * spacing) / 2
  const legSpread = barHeight * 0.45

  const local = createPartList()

  // Top bar along local X.
  const bar = pipe(0.055, halfSpan * 2 + 1, 8)
  bar.rotateZ(Math.PI / 2)
  local.add(bar, PALETTE.galvanised, { position: [0, barHeight, 0], shade: 0.95 })

  // A-frame legs at both ends, splayed fore and aft of the bar.
  for (const end of [-1, 1]) {
    for (const splay of [-1, 1]) {
      const base = splay * legSpread
      const length = Math.hypot(barHeight, legSpread)
      local.add(pipe(0.05, length, 7), PALETTE.steelRed, {
        position: [end * (halfSpan + 0.42), barHeight / 2, base / 2],
        // Rotating a +Y cylinder by t about X sends it to (0, cos t, sin t),
        // so this aims it from the footing up to the bar.
        rotation: [Math.atan2(-base, barHeight), 0, 0],
        shade: 0.88 + rng() * 0.16,
      })
      // Concrete footing, cast in the ground.
      hard.add(new CylinderGeometry(0.2, 0.24, 0.22, 8, 1), PALETTE.concrete, {
        position: toWorld(piece, end * (halfSpan + 0.42), 0.06, base),
        shade: 0.9,
      })
    }
    // Tie bar between the two legs.
    const tie = pipe(0.03, legSpread * 2, 6)
    tie.rotateX(Math.PI / 2)
    local.add(tie, PALETTE.steelRed, {
      position: [end * (halfSpan + 0.42), barHeight * 0.45, 0],
      shade: 0.9,
    })
  }

  paint.addBaked(local.merge(), {
    position: [piece.x, 0, piece.z],
    rotation: [0, piece.yaw, 0],
  })

  for (let bay = 0; bay < piece.bays; bay++) {
    swings.push({
      pivot: toWorld(piece, -halfSpan + bay * spacing, barHeight - 0.06, 0),
      yaw: piece.yaw,
      seed: rng() * 997,
      slot: slotIndex(piece.id, bay),
    })
  }
}

function buildSlide(
  piece: EquipmentPiece,
  paint: ReturnType<typeof createPartList>,
  hard: ReturnType<typeof createPartList>,
  rng: () => number,
): void {
  const deck = piece.size
  const local = createPartList()
  const frameColor = piece.toddler ? PALETTE.steelGreen : PALETTE.steelBlue

  // Tower: four posts, a deck and a waist-high guard.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      local.add(pipe(0.05, deck + 0.95, 7), frameColor, {
        position: [sx * 0.55, (deck + 0.95) / 2, sz * 0.55],
        shade: 0.9 + rng() * 0.14,
      })
      hard.add(new CylinderGeometry(0.17, 0.2, 0.2, 8, 1), PALETTE.concrete, {
        position: toWorld(piece, sx * 0.55, 0.05, sz * 0.55),
      })
    }
  }
  local.add(new BoxGeometry(1.26, 0.08, 1.26), PALETTE.plasticYellow, {
    position: [0, deck, 0],
  })
  // Guard rails on the three sides that are not the chute.
  for (const side of [
    { position: [0, deck + 0.5, -0.6] as Vec3, size: [1.26, 0.06, 0.05] },
    { position: [0, deck + 0.5, 0.6] as Vec3, size: [1.26, 0.06, 0.05] },
    { position: [-0.6, deck + 0.5, 0] as Vec3, size: [0.05, 0.06, 1.26] },
  ]) {
    local.add(
      new BoxGeometry(side.size[0], side.size[1], side.size[2]),
      PALETTE.steelRed,
      { position: side.position },
    )
  }

  // Ladder on the far side from the chute.
  const stringerLength = Math.hypot(deck, 0.9)
  for (const sz of [-1, 1]) {
    local.add(pipe(0.035, stringerLength, 6), PALETTE.galvanised, {
      position: [-0.95, deck / 2, sz * 0.32],
      rotation: [0, 0, Math.atan2(0.9, deck)],
    })
  }
  const rungs = Math.max(3, Math.round(deck / 0.3))
  for (let i = 1; i <= rungs; i++) {
    const t = i / (rungs + 1)
    const rung = pipe(0.025, 0.64, 6)
    rung.rotateX(Math.PI / 2)
    local.add(rung, PALETTE.steelYellow, {
      position: [-0.55 - 0.9 * (1 - t), deck * t, 0],
    })
  }

  // Chute: segments down a curve that steepens at the top and flattens into a
  // run-out, which is how a real slide is shaped so children stop safely.
  const reach = deck * 1.9
  const segments = 9
  const height = (t: number) => 0.28 + (deck - 0.28) * Math.pow(1 - t, 1.7)
  for (let i = 0; i < segments; i++) {
    const t0 = i / segments
    const t1 = (i + 1) / segments
    const x0 = 0.6 + reach * t0
    const x1 = 0.6 + reach * t1
    const y0 = height(t0)
    const y1 = height(t1)
    const run = x1 - x0
    const drop = y1 - y0
    const length = Math.hypot(run, drop)
    const tilt = Math.atan2(drop, run)
    const chuteColor = piece.toddler ? PALETTE.plasticGreen : PALETTE.plasticRed
    local.add(new BoxGeometry(length + 0.02, 0.06, 0.64), chuteColor, {
      position: [(x0 + x1) / 2, (y0 + y1) / 2, 0],
      rotation: [0, 0, tilt],
    })
    // Side walls keep the slide reading as a chute, not a plank.
    for (const sz of [-1, 1]) {
      local.add(new BoxGeometry(length + 0.02, 0.2, 0.05), chuteColor, {
        position: [(x0 + x1) / 2, (y0 + y1) / 2 + 0.12, sz * 0.32],
        rotation: [0, 0, tilt],
        shade: 0.85,
      })
    }
  }
  // Chute legs partway down.
  local.add(pipe(0.035, height(0.62), 6), PALETTE.galvanised, {
    position: [0.6 + reach * 0.62, height(0.62) / 2, 0],
  })

  paint.addBaked(local.merge(), {
    position: [piece.x, 0, piece.z],
    rotation: [0, piece.yaw, 0],
  })
}

function buildClimber(
  piece: EquipmentPiece,
  paint: ReturnType<typeof createPartList>,
  hard: ReturnType<typeof createPartList>,
  rng: () => number,
): void {
  const height = piece.size
  const half = 1.2
  const local = createPartList()
  const colors = [PALETTE.steelRed, PALETTE.steelYellow, PALETTE.steelBlue, PALETTE.steelGreen]

  let colorIndex = 0
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      local.add(pipe(0.045, height, 7), colors[colorIndex++ % colors.length], {
        position: [sx * half, height / 2, sz * half],
        shade: 0.86 + rng() * 0.2,
      })
      hard.add(new CylinderGeometry(0.16, 0.19, 0.2, 8, 1), PALETTE.concrete, {
        position: toWorld(piece, sx * half, 0.05, sz * half),
      })
    }
  }

  // Top square, then monkey bars across it.
  for (const sz of [-1, 1]) {
    const top = pipe(0.04, half * 2, 6)
    top.rotateZ(Math.PI / 2)
    local.add(top, PALETTE.galvanised, { position: [0, height, sz * half] })
  }
  for (const sx of [-1, 1]) {
    const top = pipe(0.04, half * 2, 6)
    top.rotateX(Math.PI / 2)
    local.add(top, PALETTE.galvanised, { position: [sx * half, height, 0] })
  }
  for (let i = 1; i < 7; i++) {
    const rung = pipe(0.028, half * 2, 6)
    rung.rotateX(Math.PI / 2)
    local.add(rung, PALETTE.steelWhite, {
      position: [-half + (i * (half * 2)) / 7, height - 0.04, 0],
      shade: 0.9,
    })
  }
  // Climbing ladder up one face, and a half-height platform on the other.
  for (let i = 1; i < 5; i++) {
    const rung = pipe(0.028, half * 2, 6)
    rung.rotateZ(Math.PI / 2)
    local.add(rung, PALETTE.steelYellow, {
      position: [0, (i * height) / 5, -half],
    })
  }
  local.add(new BoxGeometry(1.1, 0.07, 0.9), PALETTE.plasticBlue, {
    position: [half - 0.55, height * 0.45, half - 0.45],
  })

  paint.addBaked(local.merge(), {
    position: [piece.x, 0, piece.z],
    rotation: [0, piece.yaw, 0],
  })
}

function buildRoundaboutBase(
  piece: EquipmentPiece,
  paint: ReturnType<typeof createPartList>,
  hard: ReturnType<typeof createPartList>,
): void {
  const pad = new CircleGeometry(piece.size + 0.7, 24)
  pad.rotateX(-Math.PI / 2)
  hard.add(pad, PALETTE.concrete, { position: [piece.x, 0.03, piece.z], shade: 0.96 })
  paint.add(new CylinderGeometry(0.16, 0.2, 0.44, 10, 1), PALETTE.galvanised, {
    position: [piece.x, 0.22, piece.z],
  })
}

function buildSeesawBase(
  piece: EquipmentPiece,
  paint: ReturnType<typeof createPartList>,
  hard: ReturnType<typeof createPartList>,
): void {
  const local = createPartList()
  const pivotHeight = 0.62
  for (const sz of [-1, 1]) {
    local.add(pipe(0.045, Math.hypot(pivotHeight, 0.34), 7), PALETTE.steelBlue, {
      position: [0, pivotHeight / 2, sz * 0.17],
      rotation: [Math.atan2(-sz * 0.34, pivotHeight), 0, 0],
    })
  }
  const axle = pipe(0.03, 0.42, 6)
  axle.rotateX(Math.PI / 2)
  local.add(axle, PALETTE.galvanised, { position: [0, pivotHeight, 0] })
  paint.addBaked(local.merge(), {
    position: [piece.x, 0, piece.z],
    rotation: [0, piece.yaw, 0],
  })

  // Half-buried tyres as bumpers under each end — universal, and free realism.
  for (const side of [-1, 1]) {
    const tyre = new TorusGeometry(0.33, 0.1, 6, 12)
    tyre.rotateX(Math.PI / 2)
    hard.add(tyre, '#23201e', {
      position: toWorld(piece, side * (piece.size - 0.1), 0.06, 0),
    })
  }
}

function buildRockerBases(
  piece: EquipmentPiece,
  paint: ReturnType<typeof createPartList>,
  hard: ReturnType<typeof createPartList>,
  rng: () => number,
  rockers: PivotInstance[],
): void {
  const spacing = 2.5
  const half = ((piece.bays - 1) * spacing) / 2
  for (let bay = 0; bay < piece.bays; bay++) {
    const lx = -half + bay * spacing
    hard.add(new CylinderGeometry(0.26, 0.3, 0.16, 10, 1), PALETTE.concrete, {
      position: toWorld(piece, lx, 0.04, 0),
    })
    // The coil: five rings, which reads as a spring for a few hundred verts.
    for (let ring = 0; ring < 5; ring++) {
      const coil = new TorusGeometry(0.11, 0.026, 5, 10)
      coil.rotateX(Math.PI / 2)
      paint.add(coil, PALETTE.steelWhite, {
        position: toWorld(piece, lx, 0.14 + ring * 0.08, 0),
        shade: 0.9,
      })
    }
    rockers.push({
      pivot: toWorld(piece, lx, 0.52, 0),
      yaw: piece.yaw,
      seed: rng() * 997,
      pieceId: piece.id,
      slot: slotIndex(piece.id, bay),
    })
  }
}

function buildSandpit(
  piece: EquipmentPiece,
  hard: ReturnType<typeof createPartList>,
  rng: () => number,
): void {
  const radius = piece.size / 2
  const sand = new CircleGeometry(radius, 20)
  sand.rotateX(-Math.PI / 2)
  hard.add(sand, PALETTE.sand, { position: [piece.x, 0.04, piece.z] })
  // A kerb of painted blocks, alternating like every kerb in Kochi.
  const blocks = 16
  for (let i = 0; i < blocks; i++) {
    const angle = (i / blocks) * Math.PI * 2
    const block = new BoxGeometry(0.46, 0.22, 0.2)
    block.rotateY(-angle - Math.PI / 2)
    hard.add(block, i % 2 === 0 ? PALETTE.kerbWhite : PALETTE.kerbRed, {
      position: [
        piece.x + Math.cos(angle) * radius,
        0.09,
        piece.z + Math.sin(angle) * radius,
      ],
      shade: 0.88 + rng() * 0.18,
    })
  }
}

/* ------------------------------------------------------------------ *
 * Component
 * ------------------------------------------------------------------ */

type PlayEquipmentProps = {
  /** 0..1 from playZones.activityAt(phase) — how hard the park is playing. */
  activity: number
  /** 0 = day, 1 = night. Only sets how much the lamps wash the paintwork. */
  night: number
}

/** Seconds to ease a moving part between its idle play and a visitor's ride. */
const RIDE_BLEND_S = 0.6

/**
 * When a visitor gets on (or off) a swing, plank, deck or spring rider, its
 * motion switches from the park's own idle play to the ride's. This eases the
 * switch over `RIDE_BLEND_S` so nothing snaps. Plain arrays keyed by a fixed
 * number per instance; no allocation per frame.
 */
class RideBlend {
  private readonly ridden: (boolean | undefined)[] = []
  private readonly from: number[] = []
  private readonly at: number[] = []
  private readonly last: number[] = []

  value(key: number, ridden: boolean, target: number, time: number, wrap = false): number {
    if (this.ridden[key] === undefined) {
      this.ridden[key] = ridden
      this.at[key] = -Infinity
      this.last[key] = target
      this.from[key] = target
    } else if (this.ridden[key] !== ridden) {
      this.ridden[key] = ridden
      this.from[key] = this.last[key]
      this.at[key] = time
    }
    const u = (time - this.at[key]) / RIDE_BLEND_S
    let v = target
    if (u < 1) {
      let d = target - this.from[key]
      if (wrap) d = Math.atan2(Math.sin(d), Math.cos(d))
      const e = Math.max(0, u)
      v = this.from[key] + d * e * e * (3 - 2 * e)
    }
    this.last[key] = v
    return v
  }
}

/** Beyond this the moving parts are a pixel wide; stop paying for them. */
const ANIMATION_RANGE = 320

/**
 * The park's centre in WORLD metres — the frame the camera is in.
 *
 * `PARK_CENTRE` is a survey-frame point, because the park is built in the
 * survey frame and carried onto the composed site by `Scene.tsx`'s one group
 * offset. The CAMERA is not inside that group, so subtracting one from the
 * other measured a distance between two different frames: a constant ~1.7 km,
 * from anywhere, which is well past `ANIMATION_RANGE`. The effect was silent
 * and total — nothing in this park ever moved after its first pose, including
 * while standing underneath it. (`ParkFurniture` had the same bug, switching
 * off the festoon bulbs at all distances; see the note there.)
 *
 * Pre-existing, and it survived the park's move across the canal unchanged —
 * both frames moved together — but the move is what makes it matter.
 */
const PARK_CENTRE_WORLD = parkToWorld(PARK_CENTRE[0], PARK_CENTRE[2])

/** Sodium-lamp warmth, the colour the park's own lamps throw. */
const LAMP_WASH_COLOR = '#ffb070'

export default function PlayEquipment({ activity, night }: PlayEquipmentProps) {
  /**
   * The park is allowed no real lights, so after dark these surfaces would be
   * lit by nothing but the scene's ambient and go to near-black — and a park
   * you cannot see is not a park. This is the lamp wash the 14 posts would
   * cast if they were real: a faint warm emissive floor that lifts the paint
   * out of the dark without flattening its colour. Costs nothing.
   */
  const lampWash = 0.16 * Math.min(1, Math.max(0, night))
  const build = useMemo(() => {
    const rng = createRng(70451)
    const paint = createPartList()
    const hard = createPartList()

    const seesaws: PivotInstance[] = []
    const roundabouts: PivotInstance[] = []
    const rockers: PivotInstance[] = []
    const swingRopes = new Map<string, SwingInstance[]>()

    for (const piece of EQUIPMENT) {
      switch (piece.kind) {
        case 'swings': {
          const batch: SwingInstance[] = []
          buildSwingFrame(piece, paint, hard, rng, batch)
          const key = `${piece.size}-${piece.toddler ? 'tot' : 'big'}`
          const existing = swingRopes.get(key)
          if (existing) existing.push(...batch)
          else swingRopes.set(key, batch)
          break
        }
        case 'slide':
          buildSlide(piece, paint, hard, rng)
          break
        case 'structure':
          buildFort(piece, paint, hard, rng)
          break
        case 'climber':
          buildClimber(piece, paint, hard, rng)
          break
        case 'roundabout':
          buildRoundaboutBase(piece, paint, hard)
          roundabouts.push({
            pivot: [piece.x, 0.44, piece.z],
            yaw: piece.yaw,
            seed: rng() * 997,
            pieceId: piece.id,
            slot: -1,
          })
          break
        case 'seesaw':
          buildSeesawBase(piece, paint, hard)
          seesaws.push({
            pivot: toWorld(piece, 0, 0.62, 0),
            yaw: piece.yaw,
            seed: rng() * 997,
            pieceId: piece.id,
            slot: -1,
          })
          break
        case 'rockers':
          buildRockerBases(piece, paint, hard, rng, rockers)
          break
        case 'sandpit':
          buildSandpit(piece, hard, rng)
          break
      }
    }

    const swingBatches: SwingBatch[] = [...swingRopes.entries()].map(([key, instances]) => {
      const rope = Number.parseFloat(key)
      return {
        key,
        rope,
        geometry: coverPark(buildSwingUnit(rope, key.endsWith('tot'))),
        instances,
      }
    })

    const rockerPalette = [
      PALETTE.plasticYellow,
      PALETTE.plasticBlue,
      PALETTE.plasticGreen,
      PALETTE.plasticRed,
    ]
    const rockerTints = rockers.map(
      () => new Color(rockerPalette[Math.floor(rng() * rockerPalette.length)]),
    )

    return {
      paintGeometry: paint.merge(),
      hardGeometry: hard.merge(),
      swingBatches,
      seesaws,
      seesawGeometry: coverPark(buildSeesawUnit(1.8)),
      roundabouts,
      roundaboutGeometry: coverPark(buildRoundaboutUnit(2.2)),
      rockers,
      rockerTints,
      rockerGeometry: coverPark(buildRockerUnit()),
    }
  }, [])

  const swingRefs = useRef<(InstancedMesh | null)[]>([])
  const seesawRef = useRef<InstancedMesh>(null)
  const roundaboutRef = useRef<InstancedMesh>(null)
  const rockerRef = useRef<InstancedMesh>(null)
  const dummy = useMemo(() => new Object3D(), [])
  // 'YXZ' so the piece's yaw is applied first and the ride angle second — the
  // swing then travels across the frame, not across the world's z axis.
  const euler = useMemo(() => new Euler(0, 0, 0, 'YXZ'), [])

  /**
   * three fills instanceMatrix with zeros, not identities, so every batch must
   * be written at least once or it renders as nothing. This flag lets the LOD
   * cut-off skip frames without ever skipping that first write.
   */
  const posed = useRef(false)
  /** Eases each moving part between its own idle play and a visitor's ride. */
  const blend = useMemo(() => new RideBlend(), [])

  useFrame((state) => {
    // LOD: the park is 1.5 km from the Parade Ground. Don't animate a speck.
    const camera = state.camera
    const dx = camera.position.x - PARK_CENTRE_WORLD[0]
    const dz = camera.position.z - PARK_CENTRE_WORLD[1]
    const tooFar = dx * dx + dz * dz > ANIMATION_RANGE * ANIMATION_RANGE
    if (tooFar && posed.current) return
    posed.current = true

    const time = state.clock.elapsedTime
    // A visitor's ride runs on the shared clock, so every client draws it alike.
    const now = serverNow()

    build.swingBatches.forEach((batch, batchIndex) => {
      const mesh = swingRefs.current[batchIndex]
      if (!mesh) return
      for (let i = 0; i < batch.instances.length; i++) {
        const swing = batch.instances[i]
        const start = slotStart(swing.slot, now)
        const ridden = !Number.isNaN(start)
        const angle = blend.value(
          batchIndex * 64 + i,
          ridden,
          ridden
            ? riderSwingAngle((now - start) / 1000, batch.rope, batch.key.endsWith('tot'))
            : swingAngle(time, swing.seed, batch.rope, rideVigour(swing.seed, activity)),
          time,
        )
        dummy.position.set(...swing.pivot)
        euler.set(angle, swing.yaw, 0, 'YXZ')
        dummy.quaternion.setFromEuler(euler)
        dummy.scale.setScalar(1)
        dummy.updateMatrix()
        mesh.setMatrixAt(i, dummy.matrix)
      }
      mesh.instanceMatrix.needsUpdate = true
    })

    const seesawMesh = seesawRef.current
    if (seesawMesh) {
      for (let i = 0; i < build.seesaws.length; i++) {
        const seesaw = build.seesaws[i]
        const ridden = pieceRidden(seesaw.pieceId, now)
        const tilt = blend.value(
          1000 + i,
          ridden,
          ridden
            ? riderSeesawTilt(now, pieceSeed(seesaw.pieceId))
            : seesawAngle(time, seesaw.seed, rideVigour(seesaw.seed, activity)),
          time,
        )
        dummy.position.set(...seesaw.pivot)
        // 'YZX': yaw first, then tilt about the plank's own long axis.
        euler.set(0, seesaw.yaw, tilt, 'YZX')
        dummy.quaternion.setFromEuler(euler)
        dummy.scale.setScalar(1)
        dummy.updateMatrix()
        seesawMesh.setMatrixAt(i, dummy.matrix)
      }
      seesawMesh.instanceMatrix.needsUpdate = true
    }

    const roundaboutMesh = roundaboutRef.current
    if (roundaboutMesh) {
      for (let i = 0; i < build.roundabouts.length; i++) {
        const ride = build.roundabouts[i]
        const ridden = pieceRidden(ride.pieceId, now)
        const spin = blend.value(
          2000 + i,
          ridden,
          ridden
            ? riderSpin(now, pieceSeed(ride.pieceId))
            : roundaboutAngle(time, ride.seed, Math.max(0.25, activity)),
          time,
          true,
        )
        dummy.position.set(...ride.pivot)
        euler.set(0, spin, 0, 'YXZ')
        dummy.quaternion.setFromEuler(euler)
        dummy.scale.setScalar(1)
        dummy.updateMatrix()
        roundaboutMesh.setMatrixAt(i, dummy.matrix)
      }
      roundaboutMesh.instanceMatrix.needsUpdate = true
    }

    const rockerMesh = rockerRef.current
    if (rockerMesh) {
      // Tint each rocker once: the geometry is white so this is its colour.
      const needsTint = rockerMesh.instanceColor === null
      for (let i = 0; i < build.rockers.length; i++) {
        if (needsTint) rockerMesh.setColorAt(i, build.rockerTints[i])
        const rocker = build.rockers[i]
        const start = slotStart(rocker.slot, now)
        const ridden = !Number.isNaN(start)
        const tilt = blend.value(
          3000 + i,
          ridden,
          ridden ? riderRockerTilt((now - start) / 1000) : rockerAngle(time, rocker.seed, rideVigour(rocker.seed, activity)),
          time,
        )
        dummy.position.set(...rocker.pivot)
        euler.set(0, rocker.yaw, tilt, 'YZX')
        dummy.quaternion.setFromEuler(euler)
        dummy.scale.setScalar(1)
        dummy.updateMatrix()
        rockerMesh.setMatrixAt(i, dummy.matrix)
      }
      rockerMesh.instanceMatrix.needsUpdate = true
      if (rockerMesh.instanceColor) rockerMesh.instanceColor.needsUpdate = true
    }
  })

  return (
    <group>
      {/* Every fixed painted frame, ladder, chute and rail: one draw call. */}
      <mesh geometry={build.paintGeometry} castShadow receiveShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.52}
          metalness={0.18}
          flatShading
          emissive={LAMP_WASH_COLOR}
          emissiveIntensity={lampWash}
        />
      </mesh>

      {/* Concrete, kerbs, tyres and sand. */}
      <mesh geometry={build.hardGeometry} receiveShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.95}
          emissive={LAMP_WASH_COLOR}
          emissiveIntensity={lampWash * 0.8}
        />
      </mesh>

      {/*
        * The moving parts are never frustum culled. An InstancedMesh's bounds
        * are worked out ONCE, from its instance matrices at the time, and the
        * first time can be before the first frame has placed them: every
        * instance then sits at the batch's origin, the Veli frame's (0, 0),
        * a kilometre and a half away, and the swings, planks, decks and
        * horses are culled for good. That is why the owner saw a swing frame
        * with no seat and no chains under them. Fifteen instances; culling
        * them never saved anything.
        */}
      {build.swingBatches.map((batch, index) => (
        <instancedMesh
          key={batch.key}
          ref={(mesh) => {
            swingRefs.current[index] = mesh
          }}
          args={[undefined, undefined, batch.instances.length]}
          geometry={batch.geometry}
          frustumCulled={false}
        >
          <meshStandardMaterial
            vertexColors
            roughness={0.5}
            metalness={0.2}
            emissive={LAMP_WASH_COLOR}
            emissiveIntensity={lampWash}
          />
        </instancedMesh>
      ))}

      <instancedMesh
        ref={seesawRef}
        args={[undefined, undefined, build.seesaws.length]}
        geometry={build.seesawGeometry}
        frustumCulled={false}
      >
        <meshStandardMaterial
          vertexColors
          roughness={0.52}
          metalness={0.18}
          emissive={LAMP_WASH_COLOR}
          emissiveIntensity={lampWash}
        />
      </instancedMesh>

      <instancedMesh
        ref={roundaboutRef}
        args={[undefined, undefined, build.roundabouts.length]}
        geometry={build.roundaboutGeometry}
        frustumCulled={false}
      >
        <meshStandardMaterial
          vertexColors
          roughness={0.5}
          metalness={0.2}
          emissive={LAMP_WASH_COLOR}
          emissiveIntensity={lampWash}
        />
      </instancedMesh>

      <instancedMesh
        ref={rockerRef}
        args={[undefined, undefined, build.rockers.length]}
        geometry={build.rockerGeometry}
        frustumCulled={false}
      >
        <meshStandardMaterial
          vertexColors
          roughness={0.55}
          metalness={0.12}
          emissive={LAMP_WASH_COLOR}
          emissiveIntensity={lampWash}
        />
      </instancedMesh>
    </group>
  )
}
