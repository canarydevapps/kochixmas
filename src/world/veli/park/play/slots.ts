/**
 * PLAYING IN THE PARK: every place a visitor can ride, as one flat table.
 *
 * Each piece of play kit in `EQUIPMENT` offers one or more SLOTS: a swing
 * seat, one end of a seesaw, a place on the merry-go-round, a spring rider, a
 * slide, a fort tube, the jungle gym, a spot in the sand. A slot is what the
 * room server hands out (first claim wins, one per player) and what a rider's
 * body is parked on while the ride plays for `RIDE_S` seconds.
 *
 * Everything here is derived from the same numbers `PlayEquipment.tsx` builds
 * from (bay spacing, rope length, plank length, deck radius, the fort's tube
 * curves), so a seat is where the seat is drawn. No three.js; tested in node.
 *
 * FRAMES. The kit is authored in the Veli survey frame and the scene carries
 * it onto the site with one offset (`veli/frame.ts`). Every field named
 * `world*`, `anchor`, `exit`, `prompt` and `focus` is in WORLD metres, the
 * frame the player and `localPose` move in. `local*` fields are in the piece's
 * own frame (`site.toWorld` convention: x' = x cos + z sin, z' = -x sin + z cos).
 *
 * THE ANCHOR is where the rider's BODY stands (and what the network carries)
 * for the whole ride. The drawn figure is placed by `ridePose` wherever the
 * ride puts it; the anchor stays put, so every other client can tell from a
 * position alone which slot a remote player is on. Anchors sit inside the
 * piece's collider wherever the piece has one, so nobody walks onto one.
 */

import { EQUIPMENT, FORT, distanceToCanopy, type EquipmentKind, type EquipmentPiece } from '../site'
import { VELI_TO_WORLD } from '../../frame'

export type Vec2 = readonly [number, number]
export type Vec3 = readonly [number, number, number]

/** How long one go lasts, seconds. The owner's brief: "do that for 30 sec". */
export const RIDE_S = 30

/** What a slot does; one per motion in `rideMotion.ts`. */
export type SlotKind =
  | 'swing'
  | 'seesaw'
  | 'roundabout'
  | 'rocker'
  | 'slide'
  | 'tube'
  | 'climber'
  | 'sandpit'

export type PlaySlot = {
  /** Index in `PLAY_SLOTS`; the wire's slot number. */
  readonly index: number
  readonly pieceId: string
  readonly pieceKind: EquipmentKind
  readonly kind: SlotKind
  /** Bay, end, place round the deck, tube number: 0-based within the piece. */
  readonly sub: number
  /** The prompt pill, e.g. "Swing (30 s)". */
  readonly label: string
  /** The HUD chip's title, e.g. "Big swings". */
  readonly title: string
  /** Body position while riding, WORLD. */
  readonly anchor: Vec2
  /** Where the body is put down afterwards, WORLD; walkable (tested). */
  readonly exit: Vec2
  /** Heading the body faces when it is put down (controller heading: 0 looks -z). */
  readonly exitHeading: number
  /** Prompt centre, WORLD, and the radius it shows within. */
  readonly prompt: Vec2
  readonly promptRadius: number
  /** One prompt for the whole piece (it picks a free slot), not one per slot. */
  readonly sharedPrompt: boolean
  /** What the ride camera orbits, WORLD (x, y, z); and its boom, metres. */
  readonly focus: Vec3
  readonly chaseDistance: number
  /** The piece's local frame origin in the VELI frame, and its yaw. */
  readonly pieceX: number
  readonly pieceZ: number
  readonly yaw: number
  /** Kind-specific numbers (bay x, rope, end sign, deck height ...). */
  readonly p: Readonly<Record<string, number>>
}

/* ------------------------------------------------------------ frames --- */

/** Piece-local (lx, lz) to the VELI frame, `site.toWorld`'s convention. */
export function localToVeli(piece: { x: number; z: number; yaw: number }, lx: number, lz: number): [number, number] {
  const c = Math.cos(piece.yaw)
  const s = Math.sin(piece.yaw)
  return [piece.x + lx * c + lz * s, piece.z - lx * s + lz * c]
}

/** Piece-local (lx, lz) to WORLD. */
export function localToWorld(piece: { x: number; z: number; yaw: number }, lx: number, lz: number): [number, number] {
  const [vx, vz] = localToVeli(piece, lx, lz)
  return [vx + VELI_TO_WORLD[0], vz + VELI_TO_WORLD[1]]
}

/** A piece-local DIRECTION (dx, dz) in world terms (no offset). */
export function localDir(yaw: number, dx: number, dz: number): [number, number] {
  const c = Math.cos(yaw)
  const s = Math.sin(yaw)
  return [dx * c + dz * s, -dx * s + dz * c]
}

/** Controller heading (0 looks -z, forward = (-sin h, -cos h)) that faces world direction (dx, dz). */
export function headingToward(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz)
}

/** Heading that faces piece-local direction (dx, dz). */
export function localHeading(yaw: number, dx: number, dz: number): number {
  const [wx, wz] = localDir(yaw, dx, dz)
  return headingToward(wx, wz)
}

/* ------------------------------------------------ shared dimensions --- */
/* Read off PlayEquipment.tsx's builders; the slot test pins them. */

export const SWING = {
  spacing: (toddler: boolean) => (toddler ? 1.45 : 1.8),
  barHeight: (size: number) => size + 0.42,
  /** The pivot is just under the bar. */
  pivotDrop: 0.06,
  legSpread: (size: number) => (size + 0.42) * 0.45,
  /**
   * How far the chains are shortened from the frame's rope length, so the
   * seat hangs at a height a grown-up can sit on with their feet off the
   * ground (0.52 m to the top of the seat, both sizes). At the old full rope
   * it was 0.39 m and a 1.75 m figure's feet were 10-20 cm under the mat.
   */
  shorten: (toddler: boolean) => (toddler ? 0.11 : 0.13),
  /** Pivot to the seat's centre line, metres. */
  hang: (rope: number, toddler: boolean) => rope - (toddler ? 0.11 : 0.13),
  /** The seat's top over its centre line (board 0.05 thick; the bucket's floor sits 2 cm up). */
  seatTop: (toddler: boolean) => (toddler ? 0.045 : 0.025),
  /** Chains this far either side of the seat's middle (the bucket is wider, for grown-up hips). */
  chainX: (toddler: boolean) => (toddler ? 0.26 : 0.23),
  /** The sitter's seat this far behind the board's middle, so the hands at the chains are not in front of them. */
  sitBack: 0.05,
} as const

export const SEESAW = {
  pivotY: 0.62,
  halfLength: 1.8,
  /** Seat centre in from each end, and its top over the plank's centre line. */
  seatIn: 0.18,
  seatTop: 0.1,
} as const

export const ROUNDABOUT = {
  pivotY: 0.44,
  deckRadius: 2.2,
  deckTop: 0.05,
  /** Where riders sit, metres from the hub, and how many places. */
  sitRadius: 1.5,
  places: 3,
} as const

export const ROCKER = {
  spacing: 2.5,
  pivotY: 0.52,
  /** The saddle's top over the pivot, and its offset along the body. */
  saddleY: 0.53,
  saddleX: -0.02,
} as const

export const SLIDE = {
  /** Chute reach is size * this (buildSlide). */
  reachPerDeck: 1.9,
  chuteStart: 0.6,
  runOut: 0.28,
  ladderFootX: -1.45,
  ladderTopX: -0.55,
} as const

export const CLIMBER = {
  /** Half the frame's span (buildClimber `half`). */
  half: 1.2,
} as const

/* ----------------------------------------------------------- building --- */

const out: PlaySlot[] = []

function add(
  piece: EquipmentPiece,
  kind: SlotKind,
  sub: number,
  fields: {
    label: string
    title: string
    anchorLocal: Vec2
    exitLocal: Vec2
    /** Local direction the body faces when put down. */
    exitFace: Vec2
    promptLocal: Vec2
    promptRadius: number
    sharedPrompt?: boolean
    focusLocal: Vec3
    chaseDistance: number
    p: Record<string, number>
  },
): void {
  const anchor = localToWorld(piece, fields.anchorLocal[0], fields.anchorLocal[1])
  const exit = localToWorld(piece, fields.exitLocal[0], fields.exitLocal[1])
  const prompt = localToWorld(piece, fields.promptLocal[0], fields.promptLocal[1])
  const focus = localToWorld(piece, fields.focusLocal[0], fields.focusLocal[2])
  out.push({
    index: out.length,
    pieceId: piece.id,
    pieceKind: piece.kind,
    kind,
    sub,
    label: fields.label,
    title: fields.title,
    anchor,
    exit,
    exitHeading: localHeading(piece.yaw, fields.exitFace[0], fields.exitFace[1]),
    prompt,
    promptRadius: fields.promptRadius,
    sharedPrompt: fields.sharedPrompt ?? false,
    focus: [focus[0], fields.focusLocal[1], focus[1]],
    chaseDistance: fields.chaseDistance,
    pieceX: piece.x,
    pieceZ: piece.z,
    yaw: piece.yaw,
    p: fields.p,
  })
}

function titleOf(piece: EquipmentPiece): string {
  return piece.label.charAt(0).toUpperCase() + piece.label.slice(1)
}

for (const piece of EQUIPMENT) {
  const title = titleOf(piece)
  switch (piece.kind) {
    case 'swings': {
      const spacing = SWING.spacing(piece.toddler)
      const bar = SWING.barHeight(piece.size)
      const half = ((piece.bays - 1) * spacing) / 2
      const spread = SWING.legSpread(piece.size)
      for (let bay = 0; bay < piece.bays; bay += 1) {
        const bx = -half + bay * spacing
        add(piece, 'swing', bay, {
          label: 'Swing (30 s)',
          title,
          anchorLocal: [bx, 0],
          // In front of the bay, clear of the frame's legs and its box.
          exitLocal: [bx, spread + 1.0],
          exitFace: [0, -1],
          promptLocal: [bx, 0],
          promptRadius: spread + 2.4,
          focusLocal: [bx, piece.size * 0.55, 0],
          chaseDistance: 5.2,
          p: {
            bayX: bx,
            pivotY: bar - SWING.pivotDrop,
            rope: piece.size,
            toddler: piece.toddler ? 1 : 0,
          },
        })
      }
      break
    }
    case 'seesaw': {
      for (const [sub, side] of [
        [0, 1],
        [1, -1],
      ] as const) {
        const sx = side * (SEESAW.halfLength - SEESAW.seatIn)
        add(piece, 'seesaw', sub, {
          label: 'Ride the seesaw',
          title: 'Seesaw',
          anchorLocal: [sx, 0],
          // Off on the park side (local -z); local +z faces the hedge.
          exitLocal: [sx, -1.25],
          exitFace: [-side, 0],
          promptLocal: [sx, 0],
          promptRadius: 2.2,
          focusLocal: [0, 0.9, 0],
          chaseDistance: 5.4,
          p: { side, seatX: sx },
        })
      }
      break
    }
    case 'roundabout': {
      for (let k = 0; k < ROUNDABOUT.places; k += 1) {
        // Between two of the six grab bars, so the rider is not sat on one.
        const phi = ((2 * k + 1.5) / 6) * Math.PI * 2
        const r = ROUNDABOUT.sitRadius
        const exitR = ROUNDABOUT.deckRadius + 0.95
        add(piece, 'roundabout', k, {
          label: 'Spin the merry-go-round',
          title: 'Merry-go-round',
          anchorLocal: [Math.cos(phi) * r, Math.sin(phi) * r],
          exitLocal: [Math.cos(phi) * exitR, Math.sin(phi) * exitR],
          exitFace: [-Math.cos(phi), -Math.sin(phi)],
          promptLocal: [0, 0],
          promptRadius: ROUNDABOUT.deckRadius + 2.2,
          sharedPrompt: true,
          focusLocal: [0, 0.8, 0],
          chaseDistance: 6.4,
          p: { phi, r },
        })
      }
      break
    }
    case 'rockers': {
      const half = ((piece.bays - 1) * ROCKER.spacing) / 2
      // Off on the side away from the nearest shade canopy, so the ride lens
      // (which sits back on that side) is out in the open, not in its roof.
      const [px, pz] = localToVeli(piece, 0, 2.5)
      const [mx, mz] = localToVeli(piece, 0, -2.5)
      const side = distanceToCanopy(px, pz) >= distanceToCanopy(mx, mz) ? 1 : -1
      for (let bay = 0; bay < piece.bays; bay += 1) {
        const lx = -half + bay * ROCKER.spacing
        add(piece, 'rocker', bay, {
          label: 'Bounce on the spring rider',
          title: 'Spring rider',
          anchorLocal: [lx, 0],
          exitLocal: [lx, 1.15 * side],
          exitFace: [0, -side],
          promptLocal: [lx, 0],
          promptRadius: 1.9,
          focusLocal: [lx, 0.9, 0],
          chaseDistance: 4.2,
          p: { lx },
        })
      }
      break
    }
    case 'slide': {
      const deck = piece.size
      const reach = deck * SLIDE.reachPerDeck
      add(piece, 'slide', 0, {
        label: 'Go down the slide',
        title,
        anchorLocal: [0, 0],
        // At the foot of the ladder, clear of the tower's box.
        exitLocal: [-2.2, 0],
        exitFace: [1, 0],
        promptLocal: [-0.6, 0],
        promptRadius: 3.2,
        focusLocal: [SLIDE.chuteStart + reach * 0.3, deck * 0.55, 0],
        chaseDistance: 5.5 + deck,
        p: { deck, reach },
      })
      break
    }
    case 'structure': {
      FORT.tubes.forEach((tube, sub) => {
        const deck = FORT.towers[tube.tower].deck
        // Out past the end of the tube's corridor, on open ground.
        const dx = tube.to[0] - tube.control[0]
        const dz = tube.to[1] - tube.control[1]
        const len = Math.hypot(dx, dz) || 1
        const ex = tube.to[0] + (dx / len) * 1.6
        const ez = tube.to[1] + (dz / len) * 1.6
        add(piece, 'tube', sub, {
          label: 'Go down the tube slide',
          title: 'Adventure fort',
          anchorLocal: [FORT.towers[tube.tower].lx, FORT.towers[tube.tower].lz],
          exitLocal: [ex, ez],
          exitFace: [-dx / len, -dz / len],
          promptLocal: [ex, ez],
          promptRadius: 3.0,
          focusLocal: [(tube.from[0] + tube.to[0]) / 2, deck * 0.6, (tube.from[1] + tube.to[1]) / 2],
          chaseDistance: 7.5,
          p: { tube: sub, deck },
        })
      })
      break
    }
    case 'climber': {
      const h = piece.size
      add(piece, 'climber', 0, {
        label: 'Climb the jungle gym',
        title,
        anchorLocal: [0, 0],
        exitLocal: [0, -(h * 0.7 + 0.9)],
        exitFace: [0, 1],
        promptLocal: [0, 0],
        promptRadius: h + 1.4,
        focusLocal: [0, h * 0.7, 0],
        chaseDistance: 6.5,
        p: { height: h },
      })
      break
    }
    case 'sandpit': {
      const radius = piece.size / 2
      for (let k = 0; k < 3; k += 1) {
        const phi = (k / 3) * Math.PI * 2 + 0.4
        // Far enough out that three sat with their legs out to the middle keep their feet apart.
        const r = radius * 0.6
        add(piece, 'sandpit', k, {
          label: 'Play in the sand',
          title: 'Sand pit',
          anchorLocal: [Math.cos(phi) * r, Math.sin(phi) * r],
          exitLocal: [Math.cos(phi) * (radius + 0.9), Math.sin(phi) * (radius + 0.9)],
          exitFace: [-Math.cos(phi), -Math.sin(phi)],
          promptLocal: [0, 0],
          promptRadius: radius + 1.8,
          sharedPrompt: true,
          focusLocal: [0, 0.6, 0],
          chaseDistance: 5,
          p: { phi, r },
        })
      }
      break
    }
  }
}

/** Every slot in the park, in `EQUIPMENT` order. The wire's slot numbers. */
export const PLAY_SLOTS: readonly PlaySlot[] = out

/** How many slots; the room server holds the same number (server/parkplay.mjs). */
export const PLAY_SLOT_COUNT = PLAY_SLOTS.length

/** Slots of one piece. */
export function slotsOfPiece(pieceId: string): readonly PlaySlot[] {
  return PLAY_SLOTS.filter((s) => s.pieceId === pieceId)
}

/** The slot for (piece, sub), or -1. */
export function slotIndex(pieceId: string, sub: number): number {
  for (const s of PLAY_SLOTS) if (s.pieceId === pieceId && s.sub === sub) return s.index
  return -1
}

/** Every piece that offers play (all of `EQUIPMENT`, the test checks). */
export const PLAY_PIECES: readonly string[] = [...new Set(PLAY_SLOTS.map((s) => s.pieceId))]

/** A remote player standing within this of an anchor is taken to be on that slot. */
export const ANCHOR_MATCH = 0.3

/** The slot whose anchor (x, z) is on, or -1. Cheap reject outside the park's box. */
export function slotAtPoint(x: number, z: number, reach = ANCHOR_MATCH): number {
  if (x < BOX.minX || x > BOX.maxX || z < BOX.minZ || z > BOX.maxZ) return -1
  for (const s of PLAY_SLOTS) {
    if (Math.abs(s.anchor[0] - x) <= reach && Math.abs(s.anchor[1] - z) <= reach) {
      if (Math.hypot(s.anchor[0] - x, s.anchor[1] - z) <= reach) return s.index
    }
  }
  return -1
}

const BOX = (() => {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const s of PLAY_SLOTS) {
    minX = Math.min(minX, s.anchor[0])
    maxX = Math.max(maxX, s.anchor[0])
    minZ = Math.min(minZ, s.anchor[1])
    maxZ = Math.max(maxZ, s.anchor[1])
  }
  return { minX: minX - 1, maxX: maxX + 1, minZ: minZ - 1, maxZ: maxZ + 1 }
})()

/** The park's play area in WORLD metres: centre and a radius taking in every prompt (server reach). */
export const PLAY_AREA = (() => {
  const cx = (BOX.minX + BOX.maxX) / 2
  const cz = (BOX.minZ + BOX.maxZ) / 2
  let r = 0
  for (const s of PLAY_SLOTS) r = Math.max(r, Math.hypot(s.prompt[0] - cx, s.prompt[1] - cz) + s.promptRadius)
  return { x: cx, z: cz, radius: r }
})()
