import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  BoxGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  DoubleSide,
  type InstancedMesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Points,
  type PointLight,
  type ShaderMaterial,
  SRGBColorSpace,
  TorusGeometry,
  TubeGeometry,
  Vector3,
} from 'three'
import { createRng } from '../../layout'
import Dj from './Dj'
import { createBeatClock, type BeatClock } from './beat'
import {
  RAIN_TREE_CENTRE,
  RIG_DECK_HEIGHT,
  RIG_OFFSET_FROM_TREE,
  type Vec2,
} from './danceZone'
import {
  createDjLightRig,
  createFixtures,
  FIXTURE_COUNT,
  TRUSS_HALF_SPAN,
  TRUSS_HEIGHT,
  TRUSS_X,
} from './djLights'
import { createPainter, type Painter } from './geometryKit'

/**
 * The DJ setup on the west side of the Veli Ground rain tree: a scaffold deck
 * with a console on it, a stack of speakers either side, a goalpost truss of
 * par cans, a painted tarpaulin behind and a barricade in front. A hired
 * neighbourhood rig, 7.5 m across, not a festival stage — the big one is being
 * built at Parade Ground by somebody else.
 *
 * Rig space: origin on the ground at the centre of the platform, +x forward
 * (east, at the tree and the dance floor), +z the DJ's right. Nothing is
 * rotated, because `RIG_YAW` is zero by construction.
 *
 * HEIGHT: the tallest thing here is a moving head on a truss tower at 5.11 m,
 * standing 52.9 m west of the trunk. The canopy reaches 34.6 m and its rim
 * hangs 6.97 m up at the lowest, so the rig clears the crown by 18 m
 * horizontally and would still fit under it if it were moved in.
 *
 * DRAW CALLS — 15 colour-pass, 2 shadow-pass, 1 real light:
 *   1  merged rig: platform, console, speakers, truss, cables, barricade, props
 *   1  tarpaulin banner (its own canvas texture)
 *   1  equipment LEDs, fairy lights and VU meters (one Points shader)
 *   1  beam cones            (instanced, 12)
 *   1  fixture lenses        (instanced, 12)
 *   1  floor light pools     (instanced, 12)
 *   1  moving-head bodies    (instanced, 2)
 *   7  the DJ figure         (see Dj.tsx)
 *   1  pointLight over the console — the ONLY real light in this component
 * Everything emissive is additive geometry; nothing here adds a shader
 * permutation beyond the two custom materials.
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

const DECK = RIG_DECK_HEIGHT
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
 */
function addTruss(
  painter: Painter,
  axis: 'y' | 'z',
  from: number,
  to: number,
  a: number,
  b: number,
): void {
  const half = TRUSS_SECTION / 2
  const length = Math.abs(to - from)
  const mid = (from + to) / 2
  const rotation: [number, number, number] = axis === 'y' ? [0, 0, 0] : [Math.PI / 2, 0, 0]

  for (const sa of [-1, 1]) {
    for (const sb of [-1, 1]) {
      const position: [number, number, number] =
        axis === 'y' ? [a + sa * half, mid, b + sb * half] : [a + sa * half, b + sb * half, mid]
      painter.add(
        new CylinderGeometry(CHORD_RADIUS, CHORD_RADIUS, length, 6),
        STEEL,
        position,
        rotation,
      )
    }
  }

  const steps = Math.max(2, Math.round(length / BRACE_PITCH))
  const step = length / steps
  const braceLength = Math.hypot(step, TRUSS_SECTION)
  const direction = to >= from ? 1 : -1
  for (let i = 0; i < steps; i++) {
    const along = from + direction * (i + 0.5) * step
    const tilt = (i % 2 === 0 ? 1 : -1) * Math.atan2(TRUSS_SECTION, step)
    for (const face of [-1, 1]) {
      if (axis === 'y') {
        // Vertical run: braces live on the two x faces and span in z.
        painter.add(
          new BoxGeometry(0.02, braceLength, 0.02),
          STEEL_DARK,
          [a + face * half, along, b],
          [tilt, 0, 0],
        )
      } else {
        // Horizontal run along z: braces live on the two x faces and span in y.
        painter.add(
          new BoxGeometry(0.02, braceLength, 0.02),
          STEEL_DARK,
          [a + face * half, b, along],
          [Math.PI / 2 - tilt, 0, 0],
        )
      }
    }
  }
}

/* --------------------------------------------------- rig construction --- */

function addPlatform(painter: Painter): void {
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
    painter.add(
      new BoxGeometry(0.03, 1.95, 0.03),
      STEEL_DARK,
      [sx * (DECK_HALF_X - 0.12), 0.36, -0.95],
      [0.78, 0, 0],
    )
    painter.add(
      new BoxGeometry(0.03, 1.95, 0.03),
      STEEL_DARK,
      [sx * (DECK_HALF_X - 0.12), 0.36, 0.95],
      [-0.78, 0, 0],
    )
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
  // Two steps up at the back corner.
  for (let i = 0; i < 2; i++) {
    painter.add(
      new BoxGeometry(0.46, 0.05, 0.9),
      PLY_DARK,
      [-DECK_HALF_X - 0.24 - i * 0.44, DECK - 0.3 - i * 0.3, -1.1],
    )
  }
}

function addConsole(painter: Painter): void {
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

function addSpeakerStack(painter: Painter, sign: number): void {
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

function addTrussTowers(painter: Painter): void {
  for (const sz of [-1, 1]) {
    const z = sz * TRUSS_HALF_SPAN
    painter.add(new BoxGeometry(0.62, 0.05, 0.62), STEEL_DARK, [TRUSS_X, 0.025, z])
    addTruss(painter, 'y', 0.06, TRUSS_HEIGHT, TRUSS_X, z)
    // Ballast, because a 4.5 m tower with lamps on it does not stand on hope.
    for (let i = 0; i < 2; i++) {
      painter.add(
        new BoxGeometry(0.45, 0.13, 0.6),
        SANDBAG,
        [TRUSS_X + (i === 0 ? -0.42 : 0.42), 0.095, z],
      )
    }
    // Yoke for the moving head that sits on top; the head itself is instanced.
    painter.add(new BoxGeometry(0.2, 0.08, 0.2), GEAR, [TRUSS_X, TRUSS_HEIGHT + 0.1, z])
    for (const sy of [-1, 1]) {
      painter.add(
        new BoxGeometry(0.035, 0.3, 0.03),
        GEAR,
        [TRUSS_X, TRUSS_HEIGHT + 0.29, z + sy * 0.15],
      )
    }
  }
  addTruss(painter, 'z', -TRUSS_HALF_SPAN, TRUSS_HALF_SPAN, TRUSS_X, TRUSS_HEIGHT)
}

/**
 * Par can and blinder bodies, baked at their resting aim.
 *
 * The pars fan by only ±0.12 rad in `djLights`, which is far too little to see
 * on a 0.2 m barrel from the floor, so there is no reason to pay for twelve
 * animated transforms. The two moving heads, which swing through 1.4 rad, are
 * instanced separately and really do move.
 */
function addFixtureBodies(painter: Painter, seed: number): void {
  for (const fixture of createFixtures(seed)) {
    if (fixture.kind === 'moving') continue
    const { position, yaw, pitch } = fixture
    const place: [number, number, number] = [position.x, position.y, position.z]
    const aim: [number, number, number] = [0, -yaw, -pitch]
    const wide = fixture.kind === 'blinder'

    // Barrels are built along +y and turned to +x, so the Euler above aims them.
    const barrel = new CylinderGeometry(wide ? 0.13 : 0.082, wide ? 0.14 : 0.095, 0.22, 10)
    barrel.rotateZ(-Math.PI / 2)
    painter.add(barrel, GEAR, place, aim)

    const ring = new TorusGeometry(wide ? 0.132 : 0.086, 0.012, 4, 12)
    ring.rotateY(Math.PI / 2)
    painter.add(ring, CAB_TRIM, place, aim)

    // Yoke and the clamp that hangs it off the truss chord.
    painter.add(
      new BoxGeometry(0.04, 0.26, 0.03),
      STEEL_DARK,
      [position.x, position.y + 0.17, position.z],
    )
    painter.add(
      new CylinderGeometry(0.03, 0.03, 0.09, 6),
      STEEL,
      [position.x, position.y + 0.32, position.z],
      [0, 0, Math.PI / 2],
    )
  }
}

/** Mains, DMX and speaker runs, sagging the way slack cable sags. */
function addCables(painter: Painter): void {
  const runs: Vector3[][] = [
    // Tower top down to the rack.
    [
      new Vector3(TRUSS_X, TRUSS_HEIGHT - 0.1, -TRUSS_HALF_SPAN),
      new Vector3(TRUSS_X - 0.12, 2.4, -2.6),
      new Vector3(-1.05, DECK + 0.9, -1.7),
    ],
    [
      new Vector3(TRUSS_X, TRUSS_HEIGHT - 0.1, TRUSS_HALF_SPAN),
      new Vector3(TRUSS_X - 0.1, 2.3, 2.7),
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
    // The mains lead, running off west towards somebody's meter box.
    [
      new Vector3(-1.1, DECK + 0.05, -1.8),
      new Vector3(-2.0, 0.08, -2.4),
      new Vector3(-3.4, 0.05, -3.1),
      new Vector3(-5.2, 0.04, -3.4),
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
function addBarrier(painter: Painter): void {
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
function createBannerTexture(): CanvasTexture {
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

const BANNER_WIDTH = 6.6
const BANNER_HEIGHT = 3.15
const BANNER_X = -1.56
const BANNER_Y = 1.78

/**
 * The banner, with its sag baked into the vertices rather than simulated: it
 * bellies out between the two towers and scallops between the cable ties along
 * the top hem, which is the only thing that stops a flat plane reading as card.
 */
function createBannerGeometry(): BufferGeometry {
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

const ledVertexShader = /* glsl */ `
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
      gain = smoothstep(0.18, 0.0, d) * (0.4 + 0.6 * uPunch) + 0.07;
    } else if (aKind > 0.5) {
      // VU ladder: aSeed is the rung's height up the meter.
      gain = aSeed <= 0.3 + 0.7 * uPunch ? 1.0 : 0.05;
    } else {
      // Screens and standby lamps: a faint flicker, nothing more.
      gain = 0.85 + 0.15 * sin(uTime * 9.0 + aSeed * 12.0);
    }

    // Screens stay readable by day; decorative lights go out with the sun.
    float dim = aKind > 1.5 ? uLevel : mix(0.4, 1.0, uLevel);

    vColor = aColor * gain * dim;
    vAlpha = gain * dim;

    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * (260.0 / max(-mv.z, 0.001));
  }
`

const ledFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 offset = gl_PointCoord - vec2(0.5);
    float dist = length(offset);
    if (dist > 0.5) discard;
    float falloff = smoothstep(0.5, 0.0, dist);
    gl_FragColor = vec4(vColor * (falloff + pow(falloff, 4.0) * 2.0), vAlpha * falloff);
  }
`

/**
 * Every small light on the rig in one Points draw call: the laptop screen, the
 * mixer's VU ladders, the rings round the jog wheels, the rack's standby lamps,
 * an LED strip taped along the truss and the fairy lights round the banner.
 */
function createLedGeometry(seed: number): BufferGeometry {
  const rng = createRng(seed)
  const positions: number[] = []
  const colors: number[] = []
  const kinds: number[] = []
  const seeds: number[] = []
  const sizes: number[] = []
  const color = new Color()

  const push = (
    x: number,
    y: number,
    z: number,
    hex: string,
    kind: number,
    size: number,
    value = rng(),
  ) => {
    positions.push(x, y, z)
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

  // LED strip gaffered along the front of the horizontal truss.
  for (let i = 0; i < 44; i++) {
    const t = i / 43
    push(
      TRUSS_X + 0.16,
      TRUSS_HEIGHT - 0.14,
      (t * 2 - 1) * TRUSS_HALF_SPAN,
      i % 4 === 0 ? '#ff4d8a' : i % 4 === 2 ? '#4dd2ff' : '#ffd24d',
      LED_CHASE,
      2.1,
      t,
    )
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
  addTrussTowers(painter)
  addFixtureBodies(painter, seed)
  addCables(painter)
  addBarrier(painter)
  return painter.build()
}

/* --------------------------------------------------------- component --- */

/**
 * Where the DJ stands on the deck: 0.58 m behind the console's centre line,
 * which leaves 5 cm between his chest and the back edge of the table. See the
 * note in `Dj.tsx` — this distance is what keeps his elbows bent.
 */
export const DJ_STAND_X = -0.58

export type DjSetupProps = {
  /** 0 = daylight, 1 = night. The component never reads a clock itself. */
  night: number
  /** 0 = early evening, 1 = packed and going hard. */
  phase: number
  /** Shared beat clock, so the rig and the DJ are on the same grid. */
  clock: BeatClock
  seed?: number
}

export default function DjSetup({ night, phase, clock, seed = 7701 }: DjSetupProps) {
  const beams = useRef<InstancedMesh>(null)
  const lenses = useRef<InstancedMesh>(null)
  const pools = useRef<InstancedMesh>(null)
  const heads = useRef<InstancedMesh>(null)
  const keyLight = useRef<PointLight>(null)
  const leds = useRef<Points>(null)
  const ledMaterial = useRef<ShaderMaterial>(null)

  const rigGeometry = useMemo(() => buildRigGeometry(seed), [seed])

  const rigMaterial = useMemo(
    () => new MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.12 }),
    [],
  )

  const banner = useMemo(() => {
    const texture = createBannerTexture()
    return {
      geometry: createBannerGeometry(),
      material: new MeshStandardMaterial({
        map: texture,
        roughness: 0.95,
        side: DoubleSide,
      }),
      texture,
    }
  }, [])

  const ledGeometry = useMemo(() => createLedGeometry(seed + 3), [seed])
  const ledUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPunch: { value: 0 },
      uLevel: { value: 0 },
      uBeats: { value: 0 },
    }),
    [],
  )

  const lightRig = useMemo(() => createDjLightRig(seed + 1), [seed])

  useEffect(
    () => () => {
      rigGeometry.dispose()
      rigMaterial.dispose()
      banner.geometry.dispose()
      banner.material.dispose()
      banner.texture.dispose()
      ledGeometry.dispose()
      lightRig.dispose()
    },
    [rigGeometry, rigMaterial, banner, ledGeometry, lightRig],
  )

  useFrame((state) => {
    const beat = clock.advance(state.clock.elapsedTime, phase)

    lightRig.update(
      {
        beams: beams.current,
        lenses: lenses.current,
        pools: pools.current,
        heads: heads.current,
      },
      beat,
      night,
      phase,
    )

    if (keyLight.current) {
      keyLight.current.color.copy(lightRig.keyColor)
      keyLight.current.intensity = lightRig.keyIntensity
    }

    if (ledMaterial.current) {
      const uniforms = ledMaterial.current.uniforms
      uniforms.uTime.value = state.clock.elapsedTime
      uniforms.uPunch.value = beat.punch
      uniforms.uBeats.value = beat.beats
      uniforms.uLevel.value = night * (0.2 + 0.8 * phase)
    }
  })

  // Beams, pools and lenses are pure decoration in daylight; skipping them
  // removes three draw calls and twelve transparent sorts before noon.
  const lightsVisible = night > 0.02

  return (
    <group>
      <mesh geometry={rigGeometry} material={rigMaterial} castShadow receiveShadow />
      <mesh
        geometry={banner.geometry}
        material={banner.material}
        position={[BANNER_X, BANNER_Y, 0]}
        castShadow
      />
      <points ref={leds} geometry={ledGeometry} frustumCulled={false}>
        <shaderMaterial
          ref={ledMaterial}
          vertexShader={ledVertexShader}
          fragmentShader={ledFragmentShader}
          uniforms={ledUniforms}
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
        />
      </points>

      <instancedMesh
        ref={heads}
        args={[lightRig.headGeometry, lightRig.headMaterial, 2]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={lenses}
        args={[lightRig.lensGeometry, lightRig.lensMaterial, FIXTURE_COUNT]}
        frustumCulled={false}
        visible={lightsVisible}
      />
      <instancedMesh
        ref={pools}
        args={[lightRig.poolGeometry, lightRig.poolMaterial, FIXTURE_COUNT]}
        frustumCulled={false}
        visible={lightsVisible}
      />
      <instancedMesh
        ref={beams}
        args={[lightRig.beamGeometry, lightRig.beamMaterial, FIXTURE_COUNT]}
        frustumCulled={false}
        visible={lightsVisible}
      />

      {/*
        The one real light in this component. It hangs over the console and takes
        its colour from whichever gels are lit, so the DJ's face and the first few
        rows genuinely change colour with the set. Everything else is emissive.
      */}
      <pointLight
        ref={keyLight}
        position={[0.3, 3.2, 0]}
        distance={44}
        decay={1.8}
        color="#fff0dc"
        intensity={0}
      />
    </group>
  )
}

/* -------------------------------------------------------- the corner --- */

export type VeliDjProps = {
  /** 0 = daylight, 1 = night. Dims the whole setup. */
  night: number
  /** 0 = quiet early evening, 1 = packed by 23:00. */
  phase: number
  /**
   * Surveyed centre of the rain tree. The rig is placed relative to it, so a
   * re-survey of the trunk moves the whole corner rather than splitting it.
   */
  treeCentre?: Vec2
  /** Ground height at Veli Ground, if the park is not at y = 0. */
  groundY?: number
  /**
   * `false` renders in rig-local space (origin on the ground at the centre of
   * the platform, +x towards the tree) so a parent can position the group.
   */
  placed?: boolean
  seed?: number
}

/**
 * The whole DJ corner: rig, lights and the DJ working them.
 *
 * `phase` is supplied by the caller rather than derived here, because the event
 * timeline belongs to the scene — this component has no business knowing what
 * time it is.
 */
export function VeliDj({
  night,
  phase,
  treeCentre = RAIN_TREE_CENTRE,
  groundY = 0,
  placed = true,
  seed = 7701,
}: VeliDjProps) {
  // One clock for the rig and the DJ. Both call `advance` and the first caller
  // each frame does the work, so they can never disagree about the beat.
  const clock = useMemo(() => createBeatClock(seed), [seed])

  const content = (
    <>
      <DjSetup night={night} phase={phase} clock={clock} seed={seed} />
      <group position={[DJ_STAND_X, DECK, 0]}>
        <Dj night={night} phase={phase} clock={clock} seed={seed + 11} />
      </group>
    </>
  )

  if (!placed) return <group>{content}</group>

  return (
    <group
      position={[
        treeCentre[0] + RIG_OFFSET_FROM_TREE[0],
        groundY,
        treeCentre[1] + RIG_OFFSET_FROM_TREE[1],
      ]}
    >
      {content}
    </group>
  )
}
