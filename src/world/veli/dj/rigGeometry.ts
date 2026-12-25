import {
  BufferAttribute,
  BufferGeometry,
  BoxGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  PlaneGeometry,
  SRGBColorSpace,
  TorusGeometry,
  TubeGeometry,
  Vector3,
} from 'three'
import { createRng } from '../../layout'
import { RIG_DECK_HEIGHT, STAGE } from './danceZone'
import {
  createFixtures,
  HEADER_BACK_X,
  HEADER_FRONT_X,
  HEADER_Y,
  TOWER_HALF_SPAN,
  TOWER_HEIGHT,
  TOWER_X,
  WING_DROP_BOTTOM,
  WING_DROP_TOP,
  WING_DROP_X,
  WING_DROP_Z,
  WING_HALF_SPAN,
} from './djLights'
import { createPainter, type Painter } from './geometryKit'
import { addMegaStage } from './megaStage'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { WALL_BOTTOM, WALL_HEIGHT, WALL_WIDTH, WALL_X } from './videoWall'

/**
 * Everything the Veli DJ rig is MADE of, with no React in it.
 *
 * Split out of `DjSetup.tsx` so the rig can be measured and asserted without a
 * browser: the numbers in the brief — triangle count, what touches the ground,
 * whether anything dips below y = 0 — are checked by importing this file in
 * Node, which is impossible for a .tsx file. `DjSetup.tsx` is now only the two
 * components and the frame loop.
 *
 * Rig space, as everywhere in this module: origin on the ground at the centre
 * of the platform, +x forward (east, at the tree and the dance floor), y up,
 * +z the DJ's right.
 */

/* ------------------------------------------------------------ palette --- */

const STEEL = '#8d939d'
const STEEL_DARK = '#5e646d'
const PLY = '#8a6f4e'
const PLY_DARK = '#6d573c'
const DRAPE = '#15161b'
const CAB = '#101014'
const CAB_TRIM = '#2b2e36'
const GRILLE = '#26282f'
const GEAR = '#1b1c21'
const GEAR_FACE = '#2a2c33'
const CHROME = '#c3c7cf'
const CABLE = '#0d0d10'
const SANDBAG = '#3a3528'

/* -------------------------------------------------------- dimensions --- */

export const DECK = RIG_DECK_HEIGHT
const DECK_HALF_X = 1.6
const DECK_HALF_Z = 2.1
/** Centre of each speaker stack, matching `SPEAKER_STACKS` in danceZone. */
const STACK_Z = 3.05
const STACK_X = 0.45
const TABLE_Y = 1.86
/** The barricade line, matching `BARRIER_LINE` in danceZone. */
const BARRIER_X = 2.6

/* ------------------------------------------------------ truss builder --- */

const TRUSS_SECTION = 0.29
const CHORD_RADIUS = 0.024
const BRACE_PITCH = 0.52

/**
 * One run of box truss. Four chords with a zig-zag of braces on the two faces
 * that are actually visible from the floor — bracing all four doubles the
 * triangle count for detail nobody can see past the near face.
 *
 * `section` and `pitch` default to the 290 mm ladder the old goalpost rig used.
 * The towers and the header run on 500 mm steel with a coarser brace pitch:
 * bigger truss carries bigger spans, and at eleven metres a 0.52 m zig-zag is
 * several hundred triangles nobody can resolve.
 */
function addTruss(
  painter: Painter,
  axis: 'y' | 'z',
  from: number,
  to: number,
  a: number,
  b: number,
  section: number = TRUSS_SECTION,
  pitch: number = BRACE_PITCH,
): void {
  const half = section / 2
  const length = Math.abs(to - from)
  const mid = (from + to) / 2
  const rotation: [number, number, number] = axis === 'y' ? [0, 0, 0] : [Math.PI / 2, 0, 0]

  for (const sa of [-1, 1]) {
    for (const sb of [-1, 1]) {
      const position: [number, number, number] =
        axis === 'y' ? [a + sa * half, mid, b + sb * half] : [a + sa * half, b + sb * half, mid]
      painter.add(
        new CylinderGeometry(
          CHORD_RADIUS * (section / TRUSS_SECTION),
          CHORD_RADIUS * (section / TRUSS_SECTION),
          length,
          6,
        ),
        STEEL,
        position,
        rotation,
      )
    }
  }

  const steps = Math.max(2, Math.round(length / pitch))
  const step = length / steps
  const braceLength = Math.hypot(step, section)
  const direction = to >= from ? 1 : -1
  for (let i = 0; i < steps; i++) {
    const along = from + direction * (i + 0.5) * step
    const tilt = (i % 2 === 0 ? 1 : -1) * Math.atan2(section, step)
    for (const face of [-1, 1]) {
      if (axis === 'y') {
        // Vertical run: braces live on the two x faces and span in z.
        painter.add(
          new BoxGeometry(0.024, braceLength, 0.024),
          STEEL_DARK,
          [a + face * half, along, b],
          [tilt, 0, 0],
        )
      } else {
        // Horizontal run along z: braces live on the two x faces and span in y.
        painter.add(
          new BoxGeometry(0.024, braceLength, 0.024),
          STEEL_DARK,
          [a + face * half, b, along],
          [Math.PI / 2 - tilt, 0, 0],
        )
      }
    }
  }
}

/* --------------------------------------------------- rig construction --- */

/*
 * The builders below are exported for the same reason `buildRigGeometry` is:
 * so that the footprint and triangle cost of each part of the rig can be
 * measured in Node, without a browser. The published keep-out box in
 * danceZone.ts is a hard constraint on what may touch the grass, and the only
 * way to keep a promise like that honestly is to be able to check it.
 */

export function addPlatform(painter: Painter): void {
  // Plywood boards laid across a scaffold frame. Separate planks, because a
  // single slab reads as a box and this is the thing the eye is closest to.
  for (let i = 0; i < 7; i++) {
    const z = -1.8 + i * 0.6
    painter.add(
      new BoxGeometry(DECK_HALF_X * 2, 0.055, 0.575),
      i % 2 === 0 ? PLY : PLY_DARK,
      [0, DECK - 0.028, z],
    )
  }
  // Frame.
  for (const sx of [-1, 1]) {
    painter.add(
      new BoxGeometry(0.1, 0.17, DECK_HALF_Z * 2),
      STEEL_DARK,
      [sx * (DECK_HALF_X - 0.05), DECK - 0.14, 0],
    )
  }
  for (const sz of [-1, 1]) {
    painter.add(
      new BoxGeometry(DECK_HALF_X * 2, 0.17, 0.1),
      STEEL_DARK,
      [0, DECK - 0.14, sz * (DECK_HALF_Z - 0.05)],
    )
  }
  // Legs and cross bracing.
  for (const sx of [-1, 1]) {
    for (const z of [-1.9, 0, 1.9]) {
      painter.add(
        new CylinderGeometry(0.042, 0.042, DECK - 0.22, 7),
        STEEL,
        [sx * (DECK_HALF_X - 0.12), (DECK - 0.22) / 2, z],
      )
    }
    // Scissor bracing between the legs. The geometry is built along +y and
    // rotated, so the length is the real diagonal and the angle is measured
    // from +y: anything else and the brace runs out through the ground at one
    // end and up through the planks at the other, which is what it used to do.
    const braceRun = 1.9
    const braceRise = DECK - 0.24
    const braceLength = Math.hypot(braceRun, braceRise)
    const braceAngle = Math.atan2(braceRun, braceRise)
    for (const sz of [-1, 1]) {
      painter.add(
        new BoxGeometry(0.03, braceLength, 0.03),
        STEEL_DARK,
        [sx * (DECK_HALF_X - 0.12), 0.04 + braceRise / 2, 0],
        [sz * braceAngle, 0, 0],
      )
    }
  }
  // Black drape skirting the deck, which is what every hired platform wears.
  painter.add(new BoxGeometry(0.025, 0.74, DECK_HALF_Z * 2 + 0.04), DRAPE, [DECK_HALF_X, 0.45, 0])
  for (const sz of [-1, 1]) {
    painter.add(
      new BoxGeometry(DECK_HALF_X * 2, 0.74, 0.025),
      DRAPE,
      [0, 0.45, sz * DECK_HALF_Z],
    )
  }
  // Two steps up at the back corner. Narrowed from 0.46 m and pulled in: at the
  // old spacing the bottom tread reached x = -2.51, which is 0.11 m outside the
  // keep-out box danceZone.ts publishes to the navigation layer.
  for (let i = 0; i < 2; i++) {
    painter.add(
      new BoxGeometry(0.38, 0.05, 0.9),
      PLY_DARK,
      [-DECK_HALF_X - 0.21 - i * 0.4, DECK - 0.3 - i * 0.3, -1.1],
    )
  }
}

export function addConsole(painter: Painter): void {
  // Trestle table, draped.
  painter.add(new BoxGeometry(0.85, 0.05, 1.6), '#2c2f36', [0.02, TABLE_Y, 0])
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      painter.add(
        new CylinderGeometry(0.028, 0.028, TABLE_Y - DECK - 0.025, 6),
        STEEL,
        [0.02 + sx * 0.34, (TABLE_Y + DECK) / 2 - 0.013, sz * 0.71],
      )
    }
  }
  painter.add(new BoxGeometry(0.02, TABLE_Y - DECK - 0.06, 1.6), DRAPE, [0.44, 1.37, 0])

  // Two decks and a mixer: ~0.96 m of hardware, which is what fits on a trestle.
  for (const sz of [-1, 1]) {
    const z = sz * 0.33
    painter.add(new BoxGeometry(0.42, 0.075, 0.33), GEAR, [-0.14, TABLE_Y + 0.062, z])
    painter.add(
      new CylinderGeometry(0.105, 0.105, 0.018, 16),
      CHROME,
      [-0.16, TABLE_Y + 0.108, z],
    )
    painter.add(
      new CylinderGeometry(0.012, 0.012, 0.03, 6),
      CAB_TRIM,
      [-0.16, TABLE_Y + 0.118, z],
    )
    painter.add(new TorusGeometry(0.112, 0.006, 4, 16), GEAR_FACE, [-0.16, TABLE_Y + 0.102, z], [
      Math.PI / 2,
      0,
      0,
    ])
    // Pitch fader and the two big transport buttons.
    painter.add(new BoxGeometry(0.11, 0.008, 0.026), '#0b0b0e', [0.02, TABLE_Y + 0.1, z])
    painter.add(new BoxGeometry(0.03, 0.012, 0.022), CHROME, [0.0, TABLE_Y + 0.106, z])
    for (let i = 0; i < 2; i++) {
      painter.add(
        new BoxGeometry(0.035, 0.012, 0.045),
        i === 0 ? '#2d7fd0' : '#c8cad1',
        [-0.3, TABLE_Y + 0.106, z + (i === 0 ? -0.07 : 0.07)],
      )
    }
  }

  // Mixer: channel faders, a crossfader and a bank of EQ knobs.
  painter.add(new BoxGeometry(0.34, 0.075, 0.3), GEAR, [-0.12, TABLE_Y + 0.062, 0.02])
  for (let c = 0; c < 3; c++) {
    const z = -0.06 + c * 0.075
    painter.add(new BoxGeometry(0.095, 0.006, 0.014), '#0b0b0e', [-0.05, TABLE_Y + 0.1, z])
    painter.add(new BoxGeometry(0.018, 0.016, 0.028), CHROME, [-0.03, TABLE_Y + 0.107, z])
    for (let k = 0; k < 3; k++) {
      painter.add(
        new CylinderGeometry(0.0095, 0.0105, 0.014, 6),
        k === 0 ? '#c0452f' : CAB_TRIM,
        [-0.2 + k * 0.042, TABLE_Y + 0.106, z],
      )
    }
  }
  painter.add(new BoxGeometry(0.016, 0.006, 0.1), '#0b0b0e', [-0.23, TABLE_Y + 0.1, 0.09])
  painter.add(new BoxGeometry(0.03, 0.016, 0.02), CHROME, [-0.23, TABLE_Y + 0.107, 0.1])

  // Laptop on a stand above the mixer, leaning back the way they always do.
  painter.add(new BoxGeometry(0.3, 0.02, 0.42), CAB_TRIM, [0.28, TABLE_Y + 0.16, 0.04])
  for (const sz of [-1, 1]) {
    painter.add(
      new CylinderGeometry(0.012, 0.012, 0.16, 5),
      STEEL,
      [0.28, TABLE_Y + 0.08, 0.04 + sz * 0.16],
    )
  }
  painter.add(new BoxGeometry(0.26, 0.014, 0.35), '#2a2d34', [0.28, TABLE_Y + 0.177, 0.04])
  painter.add(
    new BoxGeometry(0.014, 0.22, 0.345),
    '#22252b',
    [0.41, TABLE_Y + 0.28, 0.04],
    [0, 0, -0.3],
  )

  // Odds and ends: a bottle of water, a gaffer-taped set list, a roll of tape.
  painter.add(new CylinderGeometry(0.034, 0.034, 0.22, 8), '#2f6ea8', [-0.3, TABLE_Y + 0.135, 0.66])
  painter.add(new CylinderGeometry(0.03, 0.03, 0.02, 8), '#d8dde4', [-0.3, TABLE_Y + 0.255, 0.66])
  painter.add(new BoxGeometry(0.16, 0.003, 0.11), '#d9d4c6', [0.2, TABLE_Y + 0.027, -0.62])
  painter.add(
    new CylinderGeometry(0.055, 0.055, 0.045, 10),
    '#30323a',
    [0.3, TABLE_Y + 0.048, -0.68],
  )

  // Effects and amp rack on the deck behind him.
  painter.add(new BoxGeometry(0.52, 0.88, 0.5), CAB, [-1.1, DECK + 0.44, -1.42])
  for (let i = 0; i < 4; i++) {
    painter.add(
      new BoxGeometry(0.02, 0.15, 0.46),
      GEAR_FACE,
      [-0.83, DECK + 0.14 + i * 0.19, -1.42],
    )
  }
  // Floor monitor, wedged so it fires back at the DJ.
  painter.add(
    new BoxGeometry(0.42, 0.34, 0.5),
    CAB,
    [1.12, DECK + 0.2, -1.5],
    [0, 0, 0.42],
  )
  painter.add(
    new CylinderGeometry(0.13, 0.13, 0.02, 12),
    GRILLE,
    [0.95, DECK + 0.3, -1.5],
    [0, 0, Math.PI / 2 + 0.42],
  )
}

export function addSpeakerStack(painter: Painter, sign: number): void {
  const z = sign * STACK_Z
  const frontX = STACK_X + 0.48

  // Two double-18 subs on the grass, stacked. A real sub is about 1.2 m wide,
  // 0.7 m tall and 0.9 m deep; these are 1.3 x 0.7 x 0.95.
  for (let i = 0; i < 2; i++) {
    const y = 0.35 + i * 0.7
    painter.add(new BoxGeometry(0.95, 0.7, 1.3), CAB, [STACK_X, y, z])
    painter.add(new BoxGeometry(0.97, 0.03, 1.32), CAB_TRIM, [STACK_X, y + 0.35, z])
    for (const sz of [-1, 1]) {
      painter.add(
        new CylinderGeometry(0.2, 0.2, 0.02, 12),
        GRILLE,
        [frontX, y, z + sz * 0.33],
        [0, 0, Math.PI / 2],
      )
      painter.add(
        new BoxGeometry(0.045, 0.05, 0.22),
        CAB_TRIM,
        [STACK_X - 0.49, y, z + sz * 0.3],
      )
    }
  }

  // Two tops above them. The lower box is angled further down to cover the
  // front rows; the upper one is nearly flat, throwing to the back of the floor.
  const tops = [
    { y: 1.78, tilt: -0.18 },
    { y: 2.53, tilt: -0.06 },
  ]
  for (const top of tops) {
    painter.add(new BoxGeometry(0.62, 0.74, 0.98), CAB, [STACK_X - 0.03, top.y, z], [0, 0, top.tilt])
    painter.add(
      new CylinderGeometry(0.17, 0.17, 0.02, 12),
      GRILLE,
      [STACK_X + 0.29, top.y - 0.1, z],
      [0, 0, Math.PI / 2 + top.tilt],
    )
    // Horn flare above the woofer.
    painter.add(
      new BoxGeometry(0.04, 0.17, 0.34),
      GRILLE,
      [STACK_X + 0.3, top.y + 0.2, z],
      [0, 0, top.tilt],
    )
    painter.add(
      new BoxGeometry(0.64, 0.025, 1.0),
      CAB_TRIM,
      [STACK_X - 0.03, top.y + 0.37, z],
      [0, 0, top.tilt],
    )
  }

  // Sandbags on the bottom cabinet's flange, and a ratchet strap up the stack.
  painter.add(new BoxGeometry(0.42, 0.13, 0.55), SANDBAG, [STACK_X - 0.62, 0.065, z])
  painter.add(new BoxGeometry(0.98, 0.012, 0.035), '#b8a23c', [STACK_X, 1.4, z - 0.4])
}

/** A single straight tube between two points: guys, braces, pick-up slings. */
function addStrut(painter: Painter, from: Vector3, to: Vector3, radius: number, hex: string): void {
  painter.add(
    new TubeGeometry(new CatmullRomCurve3([from, to]), 1, radius, 5, false),
    hex,
    [0, 0, 0],
  )
}

/**
 * The structure the whole programme hangs on.
 *
 * Two ground towers 8.2 m apart, 11.6 m tall, on 500 mm steel with concrete
 * ballast at the feet. Across their tops a header truss that CANTILEVERS 3.2 m
 * past each tower to ±7.3 m, kingpost-guyed back to the tower tops so the
 * overhang reads as engineered rather than as a mistake. Off each cantilever a
 * vertical truss ladder is FLOWN down to 2.6 m — the lighting towers either
 * side of the picture — with a line array hung beside it.
 *
 * Nothing in here touches the grass outside the published keep-out: the only
 * feet are the two towers at z = ±4.1, which with a 0.5 m section reach ±4.35
 * against a box that allows ±4.4.
 */
export function addTowers(painter: Painter): void {
  const section = 0.5
  const pitch = 0.82

  for (const sz of [-1, 1]) {
    const z = sz * TOWER_HALF_SPAN

    // Base plate and the concrete that stops eleven metres of steel walking.
    // Everything here is stacked INBOARD, towards the rig's z line: a block
    // outboard of the tower would put ballast outside the published keep-out.
    painter.add(new BoxGeometry(0.86, 0.07, 0.86), STEEL_DARK, [TOWER_X, 0.035, z])
    for (let i = 0; i < 2; i++) {
      const bz = z - sz * (0.62 + i * 0.58)
      painter.add(new BoxGeometry(0.62, 0.26, 0.52), '#4b4d52', [TOWER_X, 0.13, bz])
      painter.add(new BoxGeometry(0.58, 0.14, 0.44), SANDBAG, [TOWER_X, 0.33, bz])
    }

    addTruss(painter, 'y', 0.08, TOWER_HEIGHT, TOWER_X, z, section, pitch)

    // Outriggers at the foot, splayed forward and back inside the keep-out.
    for (const sx of [-1, 1]) {
      addStrut(
        painter,
        new Vector3(TOWER_X, 2.4, z),
        new Vector3(TOWER_X + sx * 0.38, 0.14, z),
        0.022,
        STEEL,
      )
    }

    // Head block and the yoke the sky beam sits in.
    painter.add(new BoxGeometry(0.6, 0.1, 0.6), STEEL_DARK, [TOWER_X, TOWER_HEIGHT + 0.06, z])
    painter.add(new BoxGeometry(0.24, 0.1, 0.24), GEAR, [TOWER_X, TOWER_HEIGHT + 0.18, z])
    for (const sy of [-1, 1]) {
      painter.add(
        new BoxGeometry(0.04, 0.34, 0.035),
        GEAR,
        [TOWER_X, TOWER_HEIGHT + 0.36, z + sy * 0.17],
      )
    }
  }

  // The header: a box of two parallel runs, the back one over the wall's top
  // rigging and the front one carrying the pars and the moving heads.
  addTruss(painter, 'z', -WING_HALF_SPAN, WING_HALF_SPAN, HEADER_BACK_X, HEADER_Y, section, pitch)
  addTruss(painter, 'z', -WING_HALF_SPAN, WING_HALF_SPAN, HEADER_FRONT_X, HEADER_Y, section, pitch)
  // Cross members tying the two runs into one box, every 1.8 m.
  for (let i = -4; i <= 4; i++) {
    const z = (i / 4) * WING_HALF_SPAN
    addStrut(
      painter,
      new Vector3(HEADER_BACK_X, HEADER_Y, z),
      new Vector3(HEADER_FRONT_X, HEADER_Y, z),
      0.022,
      STEEL,
    )
  }

  // Kingpost over the towers, guying each cantilever tip back to the top.
  for (const sz of [-1, 1]) {
    const tip = sz * WING_HALF_SPAN
    const post = new Vector3(TOWER_X, HEADER_Y + 1.5, sz * TOWER_HALF_SPAN)
    painter.add(
      new CylinderGeometry(0.05, 0.05, 1.5, 6),
      STEEL,
      [TOWER_X, HEADER_Y + 0.75, sz * TOWER_HALF_SPAN],
    )
    for (const x of [HEADER_BACK_X, HEADER_FRONT_X]) {
      addStrut(painter, post, new Vector3(x, HEADER_Y, tip), 0.013, '#9aa0a8')
      addStrut(painter, post, new Vector3(x, HEADER_Y, 0), 0.013, '#9aa0a8')
    }
  }

  // The wall's own rigging: a top rail it hangs from and a bottom rail that
  // stops a 13 m picture swinging in the sea breeze.
  for (const y of [WALL_BOTTOM + WALL_HEIGHT + 0.12, WALL_BOTTOM - 0.12]) {
    painter.add(
      new BoxGeometry(0.14, 0.14, WALL_WIDTH + 0.3),
      STEEL_DARK,
      [WALL_X - 0.22, y, 0],
    )
  }
  for (let i = -3; i <= 3; i++) {
    const z = (i / 3) * (WALL_WIDTH / 2 - 0.4)
    addStrut(
      painter,
      new Vector3(HEADER_BACK_X, HEADER_Y - 0.25, z),
      new Vector3(WALL_X - 0.22, WALL_BOTTOM + WALL_HEIGHT + 0.12, z),
      0.016,
      '#9aa0a8',
    )
    // Frame behind the panels, so the back of the wall is not a bare plane.
    addStrut(
      painter,
      new Vector3(WALL_X - 0.3, WALL_BOTTOM, z),
      new Vector3(WALL_X - 0.3, WALL_BOTTOM + WALL_HEIGHT, z),
      0.03,
      STEEL_DARK,
    )
  }

  // The wing ladders, flown off the cantilever: strobes and moving heads live
  // on these, and they are what frames the picture from the floor.
  for (const sz of [-1, 1]) {
    const z = sz * WING_DROP_Z
    addTruss(painter, 'y', WING_DROP_BOTTOM, WING_DROP_TOP, WING_DROP_X, z, 0.4, 0.72)
    // Slings up to the header, and a drift back to the tower top so the ladder
    // does not swing into the wall.
    for (const x of [HEADER_BACK_X, HEADER_FRONT_X]) {
      addStrut(
        painter,
        new Vector3(x, HEADER_Y - 0.25, z),
        new Vector3(WING_DROP_X, WING_DROP_TOP, z),
        0.014,
        '#9aa0a8',
      )
    }
    addStrut(
      painter,
      new Vector3(WING_DROP_X, WING_DROP_BOTTOM + 0.3, z),
      new Vector3(TOWER_X, 3.4, sz * TOWER_HALF_SPAN),
      0.011,
      '#8b9099',
    )
    // Bottom bumper and ballast bag, hanging clear of the ground.
    painter.add(new BoxGeometry(0.46, 0.1, 0.46), STEEL_DARK, [WING_DROP_X, WING_DROP_BOTTOM, z])
    painter.add(new BoxGeometry(0.4, 0.3, 0.5), SANDBAG, [WING_DROP_X, WING_DROP_BOTTOM - 0.2, z])
  }

  addLineArrays(painter)
}

/**
 * A hang of line-array boxes either side, slung off the header outboard of the
 * wing ladders. Eight boxes a side, each raked a little further down than the
 * one above it, which is the single thing that makes an array read as an array
 * rather than as a column of crates.
 */
export function addLineArrays(painter: Painter): void {
  const z = WING_HALF_SPAN - 0.35
  for (const sz of [-1, 1]) {
    const bumperY = HEADER_Y - 0.55
    painter.add(new BoxGeometry(0.5, 0.12, 0.9), STEEL_DARK, [HEADER_BACK_X, bumperY, sz * z])
    for (const x of [HEADER_BACK_X - 0.2, HEADER_BACK_X + 0.2]) {
      addStrut(
        painter,
        new Vector3(x, HEADER_Y, sz * z),
        new Vector3(HEADER_BACK_X, bumperY, sz * z),
        0.012,
        '#9aa0a8',
      )
    }
    for (let i = 0; i < 8; i++) {
      // Boxes get progressively more down-tilt towards the bottom of the hang.
      const tilt = -(0.03 + i * 0.055)
      const y = bumperY - 0.22 - i * 0.37
      painter.add(new BoxGeometry(0.58, 0.33, 0.92), CAB, [HEADER_BACK_X, y, sz * z], [0, 0, tilt])
      painter.add(
        new BoxGeometry(0.03, 0.3, 0.84),
        GRILLE,
        [HEADER_BACK_X + 0.3, y, sz * z],
        [0, 0, tilt],
      )
      for (const sy of [-1, 1]) {
        painter.add(
          new BoxGeometry(0.5, 0.025, 0.04),
          CAB_TRIM,
          [HEADER_BACK_X, y + sy * 0.17, sz * z],
          [0, 0, tilt],
        )
      }
    }
  }
}

/**
 * Par, blinder and strobe bodies, baked at their resting aim.
 *
 * The pars fan by only ±0.12 rad in `djLights`, which is far too little to see
 * on a 0.2 m barrel eleven metres up, so there is no reason to pay for twenty-
 * two animated transforms. The ten moving heads, which swing through 1.4 rad,
 * are instanced separately and really do move; the sky beams sit in yokes that
 * are already part of the tower head blocks.
 */
export function addFixtureBodies(painter: Painter, seed: number): void {
  for (const fixture of createFixtures(seed)) {
    if (fixture.kind === 'moving' || fixture.kind === 'sky') continue
    const { position, yaw, pitch } = fixture
    const place: [number, number, number] = [position.x, position.y, position.z]
    const aim: [number, number, number] = [0, -yaw, -pitch]

    if (fixture.kind === 'strobe') {
      // A strobe is a flat slab of tubes, not a barrel.
      painter.add(new BoxGeometry(0.18, 0.46, 0.3), GEAR, place, aim)
      painter.add(
        new BoxGeometry(0.03, 0.4, 0.24),
        CAB_TRIM,
        [position.x + 0.1, position.y, position.z],
        aim,
      )
      painter.add(
        new BoxGeometry(0.035, 0.24, 0.028),
        STEEL_DARK,
        [position.x - 0.14, position.y, position.z],
      )
      continue
    }

    const wide = fixture.kind === 'blinder'

    // Barrels are built along +y and turned to +x, so the Euler above aims them.
    const barrel = new CylinderGeometry(wide ? 0.16 : 0.09, wide ? 0.175 : 0.105, 0.26, 10)
    barrel.rotateZ(-Math.PI / 2)
    painter.add(barrel, GEAR, place, aim)

    const ring = new TorusGeometry(wide ? 0.165 : 0.095, 0.013, 4, 12)
    ring.rotateY(Math.PI / 2)
    painter.add(ring, CAB_TRIM, place, aim)

    // Yoke and the clamp that hangs it off the truss chord.
    painter.add(
      new BoxGeometry(0.04, 0.3, 0.03),
      STEEL_DARK,
      [position.x, position.y + 0.19, position.z],
    )
    painter.add(
      new CylinderGeometry(0.034, 0.034, 0.1, 6),
      STEEL,
      [position.x, position.y + 0.36, position.z],
      [0, 0, Math.PI / 2],
    )
  }
}

/** Mains, DMX and speaker runs, sagging the way slack cable sags. */
export function addCables(painter: Painter): void {
  const runs: Vector3[][] = [
    // Each tower's loom, taped down the leg and across to the rack. Eleven
    // metres of multicore is the single clearest clue to the size of the rig.
    [
      new Vector3(TOWER_X - 0.22, TOWER_HEIGHT - 0.3, -TOWER_HALF_SPAN),
      new Vector3(TOWER_X - 0.3, 6.0, -TOWER_HALF_SPAN - 0.1),
      new Vector3(TOWER_X - 0.26, 1.2, -TOWER_HALF_SPAN + 0.1),
      new Vector3(-1.6, 0.1, -2.9),
      new Vector3(-1.05, DECK + 0.9, -1.7),
    ],
    [
      new Vector3(TOWER_X - 0.22, TOWER_HEIGHT - 0.3, TOWER_HALF_SPAN),
      new Vector3(TOWER_X - 0.3, 5.4, TOWER_HALF_SPAN + 0.1),
      new Vector3(TOWER_X - 0.26, 1.0, TOWER_HALF_SPAN - 0.1),
      new Vector3(-1.7, 0.1, 2.6),
      new Vector3(-1.2, DECK + 0.1, 1.5),
      new Vector3(-1.0, DECK + 0.88, -1.2),
    ],
    // Rack out to each speaker stack, over the deck edge and down.
    [
      new Vector3(-0.95, DECK + 0.3, -1.5),
      new Vector3(-0.4, DECK + 0.03, -2.0),
      new Vector3(0.1, 0.42, -2.55),
      new Vector3(STACK_X - 0.45, 0.72, -STACK_Z + 0.3),
    ],
    [
      new Vector3(-0.95, DECK + 0.3, -1.35),
      new Vector3(-0.3, DECK + 0.03, 2.0),
      new Vector3(0.1, 0.42, 2.55),
      new Vector3(STACK_X - 0.45, 0.72, STACK_Z - 0.3),
    ],
    // The mains lead, running off west towards somebody's meter box. Held at
    // 0.07 m rather than 0.04: a Catmull-Rom through points that low dips below
    // the grass between them.
    [
      new Vector3(-1.1, DECK + 0.05, -1.8),
      new Vector3(-2.0, 0.1, -2.4),
      new Vector3(-3.4, 0.08, -3.1),
      new Vector3(-5.2, 0.07, -3.4),
    ],
  ]
  for (const points of runs) {
    painter.add(
      new TubeGeometry(new CatmullRomCurve3(points), 16, 0.019, 4, false),
      CABLE,
      [0, 0, 0],
    )
  }
  // A coil of spare cable dumped on the deck.
  for (let i = 0; i < 3; i++) {
    painter.add(
      new TorusGeometry(0.19 - i * 0.025, 0.018, 4, 14),
      CABLE,
      [-0.9, DECK + 0.02 + i * 0.035, 1.55],
      [Math.PI / 2, 0, 0],
    )
  }
}

/** Steel barricade across the front, and a few things stacked behind it. */
export function addBarrier(painter: Painter): void {
  for (const z of [-3.0, -1.0, 1.0, 3.0]) {
    for (const sz of [-1, 1]) {
      painter.add(
        new CylinderGeometry(0.022, 0.022, 1.08, 6),
        STEEL,
        [BARRIER_X, 0.54, z + sz * 0.92],
      )
      painter.add(new BoxGeometry(0.34, 0.03, 0.055), STEEL_DARK, [BARRIER_X, 0.015, z + sz * 0.92])
    }
    for (const y of [0.26, 0.62, 1.06]) {
      painter.add(
        new CylinderGeometry(0.018, 0.018, 1.86, 5),
        STEEL,
        [BARRIER_X, y, z],
        [Math.PI / 2, 0, 0],
      )
    }
  }
  // Crate of water bottles and a stack of plastic chairs behind the barricade.
  painter.add(new BoxGeometry(0.4, 0.3, 0.58), '#2b4f8a', [1.95, 0.15, -2.6])
  for (let i = 0; i < 6; i++) {
    painter.add(
      new CylinderGeometry(0.032, 0.032, 0.24, 6),
      '#9fd3e8',
      [1.95 + (i % 2 === 0 ? -0.1 : 0.1), 0.42, -2.82 + Math.floor(i / 2) * 0.22],
    )
  }
  for (let i = 0; i < 3; i++) {
    painter.add(
      new BoxGeometry(0.44, 0.04, 0.44),
      '#c3443a',
      [1.9, 0.5 + i * 0.09, 2.5],
      [0, 0.3 * i, 0],
    )
    painter.add(
      new BoxGeometry(0.05, 0.46, 0.44),
      '#c3443a',
      [1.7, 0.72 + i * 0.09, 2.5],
      [0, 0.3 * i, 0],
    )
  }
}

/* ------------------------------------------------------------ banner --- */

/**
 * The tarpaulin behind the decks, painted by hand at a sign shop the way these
 * always are: a flat ground colour, a border, and lettering that does not quite
 * centre. Deliberately no logos or marks of any real business.
 */
export function createBannerTexture(): CanvasTexture {
  const width = 1024
  const height = 480
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.fillStyle = '#0d2a4e'
    ctx.fillRect(0, 0, width, height)
    // Printed border.
    ctx.strokeStyle = '#f2c233'
    ctx.lineWidth = 10
    ctx.strokeRect(22, 22, width - 44, height - 44)
    ctx.strokeStyle = '#c9402f'
    ctx.lineWidth = 4
    ctx.strokeRect(40, 40, width - 80, height - 80)

    ctx.textAlign = 'center'
    ctx.fillStyle = '#f2c233'
    ctx.font = 'bold 86px Impact, "Arial Black", sans-serif'
    ctx.fillText('VELI GROUND', width / 2, 140)

    ctx.fillStyle = '#f4f1e6'
    ctx.font = 'bold 54px Impact, "Arial Black", sans-serif'
    ctx.fillText('NEW YEAR NIGHT', width / 2, 212)

    ctx.fillStyle = '#e0452f'
    ctx.font = 'bold 150px Impact, "Arial Black", sans-serif'
    ctx.fillText('2026', width / 2, 350)

    ctx.fillStyle = '#9fc4e8'
    ctx.font = '34px Georgia, serif'
    ctx.fillText('FORT KOCHI', width / 2, 410)

    // Stars painted in the corners.
    ctx.fillStyle = '#f2c233'
    for (const [cx, cy] of [
      [110, 300],
      [914, 300],
      [120, 390],
      [904, 390],
    ]) {
      ctx.beginPath()
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? 26 : 11
        const a = (i / 10) * Math.PI * 2 - Math.PI / 2
        const px = cx + Math.cos(a) * r
        const py = cy + Math.sin(a) * r
        if (i === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      ctx.closePath()
      ctx.fill()
    }

    // Grommets along the top and bottom hems.
    ctx.fillStyle = '#7e8690'
    for (let i = 0; i <= 8; i++) {
      const x = 34 + (i * (width - 68)) / 8
      for (const y of [16, height - 16]) {
        ctx.beginPath()
        ctx.arc(x, y, 7, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    // A few years of weather.
    ctx.fillStyle = 'rgba(0,0,0,0.13)'
    for (let i = 0; i < 26; i++) {
      const x = (i * 97) % width
      ctx.fillRect(x, 0, 3 + (i % 5) * 4, height)
    }
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/**
 * The tarpaulin is now a strip between the deck and the bottom hem of the LED
 * wall rather than the whole backdrop: the wall took the backdrop. 6.6 x 2.2 m
 * spanning y 1.2..3.4, which clears the deck at 0.9 m and the picture at 3.6 m.
 */
// BIGGER SCREEN (2026-12-24): the wall's bottom hem came down to 2.1 m, so the
// banner shrank (same 3:1 artwork) to the strip between the deck and the hem.
const BANNER_WIDTH = 3.3
const BANNER_HEIGHT = 1.1
export const BANNER_X = -1.44
export const BANNER_Y = 1.5

/**
 * The banner, with its sag baked into the vertices rather than simulated: it
 * bellies out between the two towers and scallops between the cable ties along
 * the top hem, which is the only thing that stops a flat plane reading as card.
 */
export function createBannerGeometry(): BufferGeometry {
  const geometry = new PlaneGeometry(BANNER_WIDTH, BANNER_HEIGHT, 16, 6)
  const position = geometry.attributes.position as BufferAttribute
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i)
    const y = position.getY(i)
    const across = x / (BANNER_WIDTH / 2)
    const down = 0.5 - y / BANNER_HEIGHT
    // Belly: maximum mid-height, pinned at the hems.
    const belly = Math.sin(down * Math.PI) * 0.17
    // Scallop: six ties along the top, so the hem dips between them.
    const scallop = Math.cos(across * Math.PI * 3) * 0.05 * (1 - down)
    position.setZ(i, position.getZ(i) - belly - scallop + Math.abs(across) * 0.06)
  }
  position.needsUpdate = true
  // Built in XY facing +z; stand it up facing +x, towards the dance floor.
  geometry.rotateY(Math.PI / 2)
  geometry.computeVertexNormals()
  return geometry
}

/* -------------------------------------------------------------- LEDs --- */

const LED_STEADY = 0
const LED_VU = 1
const LED_CHASE = 2
const LED_FAIRY = 3

export const ledVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPunch;
  uniform float uLevel;
  uniform float uBeats;

  attribute vec3 aColor;
  attribute float aKind;
  attribute float aSeed;
  attribute float aSize;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float gain;
    if (aKind > 2.5) {
      // Fairy lights strung along the banner: a slow, uneven twinkle.
      gain = 0.55 + 0.45 * sin(uTime * 1.6 + aSeed * 31.0);
    } else if (aKind > 1.5) {
      // A lit band chasing along the truss, one lap every four beats.
      float head = fract(uBeats * 0.25);
      float d = abs(fract(aSeed - head + 0.5) - 0.5);
// REVERSED SMOOTHSTEP, FIXED. smoothstep(hi, lo, x) is UNDEFINED in GLSL --
    // the spec says results are undefined when edge0 >= edge1 -- and only works
    // because most drivers happen to compute the ratio anyway. The well-defined
    // spelling is 1.0 - smoothstep(lo, hi, x), which is ALGEBRAICALLY IDENTICAL:
    // with u = (x-lo)/(hi-lo) and t = 1-u, t*t*(3-2t) == 1 - u*u*(3-2u).
    // A portability fix with no visual change, not a retune.
    // NOTE: no backticks in here. This comment lives inside a GLSL template
    // literal, and a backtick ends the string and breaks the build.
      gain = (1.0 - smoothstep(0.0, 0.18, d)) * (0.4 + 0.6 * uPunch) + 0.07;
    } else if (aKind > 0.5) {
      // VU ladder: aSeed is the rung's height up the meter.
      gain = aSeed <= 0.3 + 0.7 * uPunch ? 1.0 : 0.05;
    } else {
      // Screens and standby lamps: a faint flicker, nothing more.
      gain = 0.85 + 0.15 * sin(uTime * 9.0 + aSeed * 12.0);
    }

    // Screens stay readable by day; decorative lights go out with the sun.
    float dim = aKind > 1.5 ? uLevel : mix(0.4, 1.0, uLevel);

    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float size = aSize * (260.0 / max(-mv.z, 0.001));

    // A GPU never draws a point smaller than one pixel. From the overview all
    // 264 LEDs collapsed onto the same few pixels, each at full brightness,
    // and additive blending stacked them into a white blob that the bloom
    // then spread. Below 2 px, dim each point in proportion to the area it
    // really covers, so a distant cluster emits about as much light as it
    // should. At 2 px and up nothing changes.
    float coverage = clamp(size * size / 4.0, 0.0, 1.0);

    vColor = aColor * gain * dim * coverage;
    vAlpha = gain * dim * coverage;
    gl_PointSize = max(size, 1.0);
  }
`

export const ledFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 offset = gl_PointCoord - vec2(0.5);
    float dist = length(offset);
    if (dist > 0.5) discard;
    float falloff = 1.0 - smoothstep(0.0, 0.5, dist);
    gl_FragColor = vec4(vColor * (falloff + pow(falloff, 4.0) * 2.0), vAlpha * falloff);
  }
`

/**
 * Every small light on the rig in one Points draw call: the laptop screen, the
 * mixer's VU ladders, the rings round the jog wheels, the rack's standby lamps,
 * an LED strip taped along the truss and the fairy lights round the banner.
 */
export type LedOptions = {
  /**
   * BIG STAGE: build the LEDs for `DjSetup`'s scaled group. The console's
   * lights (laptop, VU, jog rings, rack) move to the life-size booth on the
   * deck, and the deck lip, roof fascia and PA towers get chase strips. Every
   * position comes out in the scaled group's local space (unscaled / scale).
   */
  stage?: boolean
}

export function createLedGeometry(seed: number, options: LedOptions = {}): BufferGeometry {
  const rng = createRng(seed)
  const positions: number[] = []
  const colors: number[] = []
  const kinds: number[] = []
  const seeds: number[] = []
  const sizes: number[] = []
  const color = new Color()

  // Console lights, in the life-size booth when the big stage is drawn.
  let consoleLights = options.stage === true
  const k = 1 / STAGE.scale
  const push = (
    x: number,
    y: number,
    z: number,
    hex: string,
    kind: number,
    size: number,
    value = rng(),
  ) => {
    if (consoleLights) {
      positions.push((x + STAGE.boothForward) * k, (y + STAGE.deckTop) * k, z * k)
    } else {
      positions.push(x, y, z)
    }
    color.set(hex)
    colors.push(color.r, color.g, color.b)
    kinds.push(kind)
    seeds.push(value)
    sizes.push(size)
  }

  // Laptop screen: a grid of points across the panel, which at any distance
  // reads as a lit screen without needing a second texture.
  for (let i = 0; i < 7; i++) {
    for (let j = 0; j < 5; j++) {
      const t = j / 4
      push(
        0.405 + t * 0.06,
        TABLE_Y + 0.19 + t * 0.2,
        -0.12 + (i / 6) * 0.32,
        i % 3 === 0 ? '#5ad1ff' : '#b9e6ff',
        LED_STEADY,
        1.9,
      )
    }
  }

  // Two VU ladders laid along the mixer face, green through amber to red. The
  // rung's height up the meter is stored in aSeed, which the shader compares
  // against the current punch to decide how far the needle has swung.
  for (let channel = 0; channel < 2; channel++) {
    for (let rung = 0; rung < 8; rung++) {
      const t = rung / 7
      push(
        -0.24 + t * 0.2,
        TABLE_Y + 0.104,
        -0.03 + channel * 0.05,
        t > 0.84 ? '#ff3a2a' : t > 0.6 ? '#ffb02a' : '#39e06a',
        LED_VU,
        1.5,
        t,
      )
    }
  }

  // Rings of indicator LEDs round each jog wheel.
  for (const sz of [-1, 1]) {
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2
      push(
        -0.16 + Math.cos(a) * 0.115,
        TABLE_Y + 0.105,
        sz * 0.33 + Math.sin(a) * 0.115,
        '#ff7a3c',
        LED_STEADY,
        1.5,
      )
    }
  }

  // Standby lamps on the rack, and the amp's clip lights.
  for (let i = 0; i < 5; i++) {
    push(-0.82, DECK + 0.16 + i * 0.19, -1.27, i === 1 ? '#ff4d3a' : '#4dff8a', LED_STEADY, 1.7)
  }

  consoleLights = false

  // LED strip gaffered along the front chord of the header, the full width of
  // the cantilever: at night it is the line that draws the top of the rig.
  for (let i = 0; i < 72; i++) {
    const t = i / 71
    push(
      HEADER_FRONT_X + 0.3,
      HEADER_Y - 0.26,
      (t * 2 - 1) * (WING_HALF_SPAN - 0.2),
      i % 4 === 0 ? '#ff4d8a' : i % 4 === 2 ? '#4dd2ff' : '#ffd24d',
      LED_CHASE,
      2.1,
      t,
    )
  }

  // And a second strip down the inside face of each wing ladder, which is what
  // reads as the vertical light column framing the picture.
  for (const sz of [-1, 1]) {
    for (let i = 0; i < 26; i++) {
      const t = i / 25
      push(
        WING_DROP_X + 0.24,
        WING_DROP_BOTTOM + t * (WING_DROP_TOP - WING_DROP_BOTTOM),
        sz * (WING_DROP_Z - 0.22),
        i % 3 === 0 ? '#9ad4ff' : '#ff6bd0',
        LED_CHASE,
        2.3,
        1 - t,
      )
    }
  }

  // Fairy lights looped round the banner, which is how these are always edged.
  for (let i = 0; i < 56; i++) {
    const t = i / 55
    const along = (t * 2 - 1) * (BANNER_WIDTH / 2 - 0.1)
    const sag = Math.sin(t * Math.PI * 5) * 0.09
    push(
      BANNER_X + 0.1,
      BANNER_Y + BANNER_HEIGHT / 2 - 0.08 - Math.abs(sag),
      -along,
      ['#ffd36b', '#ff7a59', '#58d3ff', '#7dffa8'][i % 4],
      LED_FAIRY,
      2.4,
    )
  }

  if (options.stage === true) {
    // The big stage's own strips, authored unscaled and pushed at 1/scale.
    const strip = (
      count: number,
      at: (t: number) => readonly [number, number, number],
      hexes: readonly string[],
      size: number,
    ) => {
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1)
        const [x, y, z] = at(t)
        push(x * k, y * k, z * k, hexes[i % hexes.length], LED_CHASE, size, t)
      }
    }
    // Along the deck's front lip.
    strip(
      90,
      (t) => [STAGE.deckFront + 0.08, STAGE.deckTop - 0.1, (t * 2 - 1) * STAGE.deckHalfWidth],
      ['#4dd2ff', '#ff4d8a', '#ffd24d'],
      2.4,
    )
    // Along the roof's front fascia.
    strip(
      110,
      (t) => [STAGE.roofLegForward[1] + 0.55, STAGE.roofTop - 0.3, (t * 2 - 1) * STAGE.roofHalfSpan],
      ['#ff4d8a', '#4dd2ff', '#ffd24d', '#ffffff'],
      2.8,
    )
    // Up the inside face of each PA tower.
    for (const s of [-1, 1]) {
      strip(
        34,
        (t) => [STAGE.paForward + 0.32, 0.8 + t * (STAGE.paHeight - 1.2), s * (STAGE.paLateral - 0.32)],
        ['#9ad4ff', '#ff6bd0'],
        2.4,
      )
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('aColor', new BufferAttribute(new Float32Array(colors), 3))
  geometry.setAttribute('aKind', new BufferAttribute(new Float32Array(kinds), 1))
  geometry.setAttribute('aSeed', new BufferAttribute(new Float32Array(seeds), 1))
  geometry.setAttribute('aSize', new BufferAttribute(new Float32Array(sizes), 1))
  geometry.computeBoundingSphere()
  return geometry
}

/**
 * Everything rigid in the setup, welded into one vertex-coloured geometry:
 * 7,304 triangles (10,626 vertices, no groups) covering the platform, console,
 * both speaker stacks, the truss, ten fixture bodies, the cable runs, the
 * barricade and the props — in a single draw call. Exported so the triangle
 * budget can be measured without a browser.
 */
export function buildRigGeometry(seed: number): BufferGeometry {
  const painter = createPainter()
  addPlatform(painter)
  addConsole(painter)
  addSpeakerStack(painter, -1)
  addSpeakerStack(painter, 1)
  addTowers(painter)
  addFixtureBodies(painter, seed)
  addCables(painter)
  addBarrier(painter)
  return painter.build()
}

/**
 * BIG STAGE: everything rigid in the stage, for `DjSetup`'s SCALED group, in
 * one geometry and so still ONE draw call.
 *
 * Three parts, all in the scaled group's local space:
 *   1. the old rig's flown structure -- towers, header, wings, line arrays and
 *      fixture bodies -- as authored, which the group's `STAGE.scale` makes
 *      the stage's main frame and wall rigging;
 *   2. the DJ booth -- the old platform and console -- LIFE SIZE, on the deck
 *      at `STAGE.boothForward` (built unscaled, then divided by the scale);
 *   3. the big stage shell from `megaStage.ts`, likewise divided.
 *
 * The old ground parts -- speaker stacks, barricade, cables -- are left out:
 * at scale they would be under the deck or in the pit the new subs and
 * barrier now fill. `buildRigGeometry` above is unchanged.
 */
export function buildStageGeometry(seed: number): BufferGeometry {
  const k = 1 / STAGE.scale

  const flown = createPainter()
  addTowers(flown)
  addFixtureBodies(flown, seed)
  const rig = flown.build()

  const boothPainter = createPainter()
  addPlatform(boothPainter)
  addConsole(boothPainter)
  const booth = boothPainter.build()
  booth.translate(STAGE.boothForward, STAGE.deckTop, 0)
  booth.scale(k, k, k)

  const shellPainter = createPainter()
  addMegaStage(shellPainter)
  const shell = shellPainter.build()
  shell.scale(k, k, k)

  const merged = mergeGeometries([rig, booth, shell], false)
  rig.dispose()
  booth.dispose()
  shell.dispose()
  if (!merged) throw new Error('buildStageGeometry: nothing to merge')
  merged.computeBoundingSphere()
  return merged
}
