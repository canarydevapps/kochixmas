import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Euler,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  Sphere,
  TorusGeometry,
  Vector3,
  type Group,
  type PointLight,
} from 'three'
import { createRng } from '../layout'
import {
  BODY_UNIT as BODY,
  EFFIGY_HEIGHT,
  EFFIGY_SCALE,
  LEGACY_EFFIGY_HEIGHT,
  burnStateAt,
} from './burn'
import { fireLightAt } from './islandLighting'
import ClubEffigies from './clubEffigies'
import Fire from './Fire'
import Smoke from './Smoke'
import { IDLE_T, liveSequenceSeconds, useMidnightSequence } from './midnightSequence'
import { PAPPANJI_SITE } from '../stage/site'
import {
  BRIDGE_BEARING_FROM_ISLAND,
  EFFIGY_GROUND_Y,
  EFFIGY_STANCE,
} from '../marine/island/islandSite'

/**
 * The Pappanji — Fort Kochi's New Year effigy.
 *
 * Every 31 December a giant old man in a suit is built at Parade Ground and
 * burned at midnight; hundreds of smaller ones go up on street corners, made by
 * local clubs. This is the big one: ~16 m (over 50 ft) of stuffed cloth over a
 * bamboo and timber frame, arms straight out, hat on, moustache enormous.
 *
 * It is a GENERIC old man and nothing else. No real person's face, no
 * recognisable features borrowed from anybody, no brand, no logo, no text
 * anywhere on it. That is a hard requirement, not a style choice.
 *
 * ## Why it is built this way
 *
 * Everything is assembled from lumpy low-poly primitives and merged into ONE
 * geometry for the cloth and ONE for the frame — two draw calls for a landmark
 * you can see from anywhere on the ground. The alternative (forty separate
 * meshes) reads identically and costs forty draw calls on a phone.
 *
 * The lumpiness is the point. A Pappanji is cloth stuffed with straw and old
 * clothes, stitched by hand in a week: it sags, it is slightly lopsided, the
 * hat sits crooked, one eye is bigger than the other. `lumpify` pushes every
 * vertex along its normal by low-frequency noise sampled in world space, so
 * vertices that two parts share move together and the seams stay shut. Flat
 * shading then catches the lumps as facets, the way light catches creased cloth.
 */

/**
 * Parade Ground centre — the area centroid of the real OSM outline in
 * data/fort-kochi-layout.json (way/722602635). Geometry derived from
 * OpenStreetMap data, © OpenStreetMap contributors (ODbL).
 *
 * KEPT AS A FACT, NOT USED AS A POSITION. The world is measured from Marine
 * Drive Ground now, and a child at this coordinate inside Scene.tsx's Veli
 * group lands 1.67 km from the festival — past the fog, where the one thing
 * this entire world exists to burn was rendering every frame with nobody able
 * to see it. The effigy now stands at `PAPPANJI_SITE`; see stage/site.ts.
 */
export const PARADE_GROUND_CENTRE: readonly [number, number, number] = [-2.9, 0, -5.8]

/**
 * Where the effigy actually stands: on the bank of the channel, 65 m north and
 * 6 m east of the rain tree, with the water and the firework barges behind it
 * and the stage 68 m away facing it. See stage/site.ts for why, and for the one
 * line to change if the Scene's mount moves.
 */
export const PAPPANJI_POSITION: readonly [number, number, number] = [
  PAPPANJI_SITE[0],
  0,
  PAPPANJI_SITE[1],
]

/**
 * Which way he faces, in radians about y.
 *
 * The brief: "standing upright FACING THE BRIDGE AND WALKWAY". He used to face
 * the stage, 68 m west, because the stage was what the crowd stood in front of.
 * The crowd is on the walkway and the bridge now, and both are EAST, so he has
 * turned about 180°.
 *
 * ## The two yaw conventions, and why this is not a sign flip
 *
 * The figure is modelled facing **-z** at yaw 0. `island/islandSite.ts`
 * publishes `BRIDGE_BEARING_FROM_ISLAND` as `atan2(dx, dz)` — the **+z**
 * convention `stage/site.ts` uses, and it says so in its own comment, precisely
 * so that nobody reconciles the two by trying signs until the figure looks
 * right. Converting between them is a half turn and nothing else:
 *
 *     model forward at yaw θ = (-sin θ, 0, -cos θ)
 *     want forward          = ( sin b, 0,  cos b)     where b is the bearing
 *     ⇒ θ = b + π
 *
 * Checked in `tests/unit/pappanji.test.ts` by rotating (0, 0, -1) by this yaw
 * and asserting the result points at the bridge, which is the only honest way
 * to test a yaw: assert where he LOOKS, never what the number is.
 *
 * ## The 0.21 rad
 *
 * The hand-built tilt that was always here. It is not a mistake and it is not a
 * bearing correction — nobody raises a 33 m effigy on a compass, it goes up
 * whichever way the ropes ran, and twelve degrees off-axis is what keeps him
 * from looking like a street sign. Kept. It is inside the tolerance the facing
 * test allows, and the test states that tolerance as "the hand-built tilt"
 * rather than as a magic epsilon, so removing the tilt one day will not
 * silently loosen the check.
 */
export const PAPPANJI_FACING = BRIDGE_BEARING_FROM_ISLAND + Math.PI + 0.21

/**
 * Where the effigy stands once it is mounted on the soil island, in WORLD
 * coordinates, with `y` the SOIL UNDER IT read out of the island's height
 * field — never the nominal crown, and never a number typed here.
 *
 * NOT used by this module. `Pappanji`'s default `position` is still
 * `PAPPANJI_POSITION`, which is a **Veli-frame** coordinate because Scene.tsx
 * mounts this component inside the `VELI_TO_MARINE` group. Mixing the two
 * frames is the exact bug that had the player walking 2.4 m above the handrails
 * for a development cycle, so this module does not guess which group Agent 4
 * will hang the figure in. It publishes the world-frame answer and stops.
 *
 * Agent 4: mount OUTSIDE `VELI_TO_MARINE` and pass this as `position`, or
 * mount inside it and subtract the group offset. Either way the `y` comes from
 * here and not from `ISLAND_CROWN_Y`.
 */
export const PAPPANJI_ISLAND_MOUNT: readonly [number, number, number] = [
  EFFIGY_STANCE[0],
  EFFIGY_GROUND_Y,
  EFFIGY_STANCE[1],
]

/* -------------------------------------------------------------------------- */
/* Hand-made-ness                                                              */
/* -------------------------------------------------------------------------- */

/** Hash of an integer lattice point, 0..1. */
function hash3(i: number, j: number, k: number): number {
  const s = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453123
  return s - Math.floor(s)
}

/** Smooth 3D value noise, -1..1. Same position always gives the same answer. */
function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const zi = Math.floor(z)
  const xf = x - xi
  const yf = y - yi
  const zf = z - zi
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const w = zf * zf * (3 - 2 * zf)

  const corner = (a: number, b: number, c: number) => hash3(xi + a, yi + b, zi + c)

  const x00 = corner(0, 0, 0) + (corner(1, 0, 0) - corner(0, 0, 0)) * u
  const x10 = corner(0, 1, 0) + (corner(1, 1, 0) - corner(0, 1, 0)) * u
  const x01 = corner(0, 0, 1) + (corner(1, 0, 1) - corner(0, 0, 1)) * u
  const x11 = corner(0, 1, 1) + (corner(1, 1, 1) - corner(0, 1, 1)) * u

  const y0 = x00 + (x10 - x00) * v
  const y1 = x01 + (x11 - x01) * v
  return (y0 + (y1 - y0) * w) * 2 - 1
}

/**
 * Push every vertex along its normal by `amount` metres of noise, so the part
 * reads as stuffed cloth rather than a machined solid.
 *
 * Sampled in the effigy's own space AFTER the part has been placed, which is
 * what makes shared seams move together: two vertices at the same point get the
 * same noise, so the belly and the jacket stay joined.
 */
function lumpify(geometry: BufferGeometry, amount: number): void {
  if (amount <= 0) return
  const position = geometry.getAttribute('position') as BufferAttribute
  const normal = geometry.getAttribute('normal') as BufferAttribute

  for (let i = 0; i < position.count; i++) {
    const px = position.getX(i)
    const py = position.getY(i)
    const pz = position.getZ(i)

    // Two octaves: broad sag plus a finer crease.
    const broad = noise3(px * 0.62, py * 0.62, pz * 0.62)
    const fine = noise3(px * 2.3 + 11.3, py * 2.3 + 5.1, pz * 2.3 + 23.7)
    const push = (broad + fine * 0.35) * amount

    position.setXYZ(
      i,
      px + normal.getX(i) * push,
      py + normal.getY(i) * push,
      pz + normal.getZ(i) * push,
    )
  }
  position.needsUpdate = true
}

/* -------------------------------------------------------------------------- */
/* Assembly                                                                    */
/* -------------------------------------------------------------------------- */

type PlaceOptions = {
  position?: readonly [number, number, number]
  rotation?: readonly [number, number, number]
  scale?: readonly [number, number, number] | number
  /** Metres of hand-stuffed lumpiness. 0 for sawn timber and bamboo. */
  lump?: number
}

type Part = { geometry: BufferGeometry; color: Color }

/**
 * Collects placed, coloured primitives and merges them into one geometry.
 *
 * Keeps a transform stack so a sub-assembly (the hat, the moustache) can be
 * built upright and then tilted as a unit — which is how you get a hat that
 * sits crooked without hand-tilting six separate pieces.
 */
function createBuilder(lumpScale: number, scale: number) {
  const parts: Part[] = []
  const stack: Matrix4[] = [new Matrix4()]
  const euler = new Euler()
  const quaternion = new Quaternion()
  const offset = new Vector3()
  const scaling = new Vector3()

  const localMatrix = (options: PlaceOptions): Matrix4 => {
    const [px, py, pz] = options.position ?? [0, 0, 0]
    const [rx, ry, rz] = options.rotation ?? [0, 0, 0]
    const scale = options.scale ?? 1
    const [sx, sy, sz] = typeof scale === 'number' ? [scale, scale, scale] : scale

    euler.set(rx, ry, rz, 'XYZ')
    quaternion.setFromEuler(euler)
    return new Matrix4().compose(
      offset.set(px, py, pz),
      quaternion,
      scaling.set(sx, sy, sz),
    )
  }

  return {
    /** Everything added until the matching `pop()` is placed inside this frame. */
    push(options: PlaceOptions): void {
      stack.push(stack[stack.length - 1].clone().multiply(localMatrix(options)))
    },
    pop(): void {
      if (stack.length > 1) stack.pop()
    },
    add(source: BufferGeometry, color: string, options: PlaceOptions = {}): void {
      const matrix = stack[stack.length - 1].clone().multiply(localMatrix(options))
      // Non-indexed up front: merging indexed geometries means rebuilding the
      // index buffer, and flat shading wants unshared vertices anyway.
      const geometry = source.toNonIndexed()
      source.dispose()
      geometry.applyMatrix4(matrix)
      lumpify(geometry, (options.lump ?? 0) * lumpScale)
      // After displacement the primitive's normals are wrong; recompute so
      // anything not flat-shaded still lights correctly.
      geometry.computeVertexNormals()
      parts.push({ geometry, color: new Color(color) })
    },
    /** One geometry, one draw call. Vertex colours carry the palette. */
    merge(): BufferGeometry {
      let vertexCount = 0
      for (const part of parts) vertexCount += part.geometry.getAttribute('position').count

      const positions = new Float32Array(vertexCount * 3)
      const normals = new Float32Array(vertexCount * 3)
      const colors = new Float32Array(vertexCount * 3)

      let offset = 0
      for (const part of parts) {
        const position = part.geometry.getAttribute('position') as BufferAttribute
        const normal = part.geometry.getAttribute('normal') as BufferAttribute
        positions.set(position.array as Float32Array, offset * 3)
        normals.set(normal.array as Float32Array, offset * 3)
        for (let i = 0; i < position.count; i++) {
          colors[(offset + i) * 3] = part.color.r
          colors[(offset + i) * 3 + 1] = part.color.g
          colors[(offset + i) * 3 + 2] = part.color.b
        }
        offset += position.count
        part.geometry.dispose()
      }

      const merged = new BufferGeometry()
      merged.setAttribute('position', new BufferAttribute(positions, 3))
      merged.setAttribute('normal', new BufferAttribute(normals, 3))
      merged.setAttribute('color', new BufferAttribute(colors, 3))
      // Every part was placed in UNIT space — the old 16.4 m figure's
      // coordinates, which the new one keeps the proportions of exactly. One
      // uniform scale at the end is what makes him twice as tall, and it
      // carries the lumpiness with it: a 0.17 m crease becomes a 0.51 m fold,
      // which is what cloth that size actually does.
      if (scale !== 1) merged.applyMatrix4(new Matrix4().makeScale(scale, scale, scale))

      // Fixed bounds: the effigy never leaves this sphere, and recomputing them
      // after the collapse transform would be wasted work. Scaled with him —
      // a bound left at unit size would cull a 33 m landmark out of the frame.
      merged.boundingSphere = new Sphere(new Vector3(0, 8 * scale, 0), 13 * scale)
      parts.length = 0
      return merged
    },
  }
}

/**
 * The palette.
 *
 * BRIGHT RED SUIT AND TROUSERS, white shirt, dark tie, black hat with a red
 * band, black shoes — the brief, exactly, and the colour the real Fort Kochi
 * Pappanji is most often dressed in. The suit used to be navy; it is red now
 * because a 33 m figure read as a dark silhouette against a night sky from the
 * far bank, and red is the one colour that still reads at that distance under
 * nothing but floodlight.
 *
 * `suit` and `suitShade` are the SAME red at two values, not two colours: the
 * jacket, the trousers, the lapels and the cuffs are one bolt of cloth, and the
 * shade is where it folds. The hat band is the same red again, so the black hat
 * is banded in the suit's own cloth the way a home-made one would be.
 *
 * A note for anyone retinting this: `tests/unit/pappanji.test.ts` asserts that
 * the suit is red (r clearly dominant, and bright), that the hat and shoes are
 * near-black and that the shirt is near-white. Change the hues and that test
 * fails on purpose — a silent revert to navy is the failure it exists to catch.
 */
const PALETTE = {
  /** Bright pillar-box red. The jacket and the trousers. */
  suit: '#d01b1b',
  /** The same red in shadow — folds, lapels, cuffs, jacket hem. */
  suitShade: '#a81214',
  /** White shirt. */
  shirt: '#f2efe6',
  /** Dark tie. Near-black with a hint of blue, so it is not a black hole. */
  tie: '#1c1f2b',
  skin: '#d9ad8d',
  skinShade: '#c7937a',
  cheek: '#c2715f',
  /** White hair, white moustache, white beard. */
  hair: '#eceae4',
  eyeWhite: '#f3f1ea',
  pupil: '#241f26',
  mouth: '#3a2222',
  /** Black hat. */
  hat: '#141210',
  /** Red band round the black hat. */
  hatBand: '#d01b1b',
  /** Black shoes. */
  boot: '#121110',
  glove: '#d9d2c2',
  button: '#15181f',
  /** Seams: a darker thread showing where two panels are stitched together. */
  seam: '#7d0d10',
  bamboo: '#9c7d47',
  timber: '#6d5433',
  rope: '#b9a071',
  /** Guy-rope stakes driven into the island soil. */
  stake: '#5a4526',
  /** Straw bundles piled at the feet, and the stuffing showing at the seams. */
  straw: '#c9a860',
  firewood: '#5e4a32',
  firewoodCut: '#9d8054',
} as const

/* -------------------------------------------------------------------------- */
/* The footing, in UNIT metres                                                 */
/* -------------------------------------------------------------------------- */

/*
 * Every number below is in the figure's own UNIT space — the old 16.4 m
 * figure's coordinates, which `createBuilder` multiplies by `EFFIGY_SCALE` when
 * it merges. Multiply by three to read them in world metres, or read
 * `PAPPANJI_CONTRACT` at the bottom of this file, which does it for you.
 *
 * They are sized against the soil island (`marine/island/islandSite.ts`), whose
 * narrowest waterline radius is 4.92 m: everything that touches the ground is
 * inside that, so no part of the footing stands in the canal on any bearing.
 * Nothing here reads the island's HEIGHT — the figure's feet are at local
 * y = 0 and whoever mounts it supplies the ground.
 */

/** Trestle ring under the mast. 3.30 m scaled. */
const CRADLE_RADIUS = 1.1
/** The lashed box frame round the legs. 4.80 m scaled. */
const FRAME_RADIUS = 1.6
/** Guy-rope stakes. 4.65 m scaled — inside the narrowest waterline radius. */
const STAKE_RADIUS = 1.55
/**
 * Where the back strut's foot lands, in UNIT metres along +z — which is
 * BEHIND him, and therefore ALONG the canal once he is turned to face the
 * bridge. 5.22 m scaled, plus the pad, is the widest thing the figure puts on
 * the soil; it is outside the island's NARROWEST waterline radius (5.50 m) and
 * comfortably inside its extent in that direction (7.6 m along the canal), so
 * the test for this asks `islandHeightAt` where the pad actually is rather
 * than comparing a radius to the worst bearing on the island.
 */
const STRUT_FOOT_Z = 1.74
/** Half-width of the pad under that foot, unit metres. */
const STRUT_PAD_HALF = 0.35

/**
 * How far below local y = 0 every foot of the frame is driven, WORLD metres.
 *
 * NOT a unit-space number, and that is the whole point: it answers to the
 * island's surface relief, which is a fact about the ground and does not change
 * when the effigy does. `islandHeightAt` carries up to 9 cm of hummock, and the
 * mound falls away from the crown as well — measured, the soil under the
 * trestle's stub-leg ring is 0.15 m below the crown at the furthest leg. A
 * trestle whose legs stopped dead at y = 0 therefore stood on its two highest
 * legs with the rest hanging in the air by up to 15 cm, which at this size is
 * a visible gap under the foot of the tallest thing in the world.
 *
 * 0.45 m swallows that with margin, and sinking a leg into mud is what actually
 * happens. Divided by `EFFIGY_SCALE` wherever it is used, because the builder
 * works in unit space and multiplies everything back up again.
 *
 * 0.45 and not 0.30: at 0.30 the worst remaining hang was 8.4 cm, under the
 * guy stakes at r = 3.1 m and the back strut's pad at r = 4.24 m, where the
 * mound has fallen furthest. Found by the "seats every foot ON the soil" test,
 * which checks the WORST vertex rather than the average — an 8 cm gap under
 * one foot of a 33 m figure is exactly the kind of thing that survives a
 * reviewer's glance and then turns up in a screenshot.
 */
const FOOT_SINK_WORLD = 0.45
const STAKE_COUNT = 8
/**
 * Inner and outer radius of the firewood and straw pile. 3.00–3.90 m scaled.
 *
 * It starts at the trestle, not clear of it: a pyre is packed AGAINST the
 * footing, which is why the footing is the first thing to char. The outer
 * figure is set so that a log lying tangentially at `PYRE_OUTER`, plus its own
 * radius, is still inside the island's narrowest waterline radius — see the
 * "keeps everything that touches the ground inside the waterline" test.
 */
const PYRE_INNER = 1.0
const PYRE_OUTER = 1.3

/**
 * How far the raised arm lifts above the horizontal, radians. 0.46 = 26°.
 *
 * Module scope, not inside the builder, because `PAPPANJI_CONTRACT` has to
 * publish where the raised hand ENDS UP and deriving that from the same number
 * the mesh is built from is the only way the two cannot drift apart.
 */
const ARM_RAISE = 0.46

/** Shoulder-socket x and arm length in UNIT metres, as the builder uses them. */
const ARM_SHOULDER_X = 2.2
const ARM_LENGTH = 5.0

/**
 * Build the whole figure. Two geometries come back:
 *
 * - `cloth`, everything made of fabric and stuffing. This is what chars, burns
 *   through and finally disappears.
 * - `frame`, the bamboo and timber it is built on. This chars but survives, so
 *   there is something left to smoulder once the cloth has gone — which is what
 *   is actually standing on Parade Ground at one in the morning.
 *
 * EXPORTED for `tests/unit/pappanji.test.ts` only, which is the one place the
 * scale and the colour can be checked against the geometry that actually gets
 * drawn rather than against the constants it was built from. Nothing in the
 * app calls this directly — `PappanjiEffigy` memoises it.
 */
export function buildEffigy(seed: number): { cloth: BufferGeometry; frame: BufferGeometry } {
  const rng = createRng(seed)

  /** Small deterministic wobble, in radians or metres. Nothing is square. */
  const wobble = (amount: number) => (rng() - 0.5) * 2 * amount

  const cloth = createBuilder(1, EFFIGY_SCALE)
  const frame = createBuilder(0.25, EFFIGY_SCALE)

  /* ---------------------------------------------------------------- frame */

  // ------------------------------------------------------------- footing
  //
  // There used to be a solid timber disc here, 3.4 m in radius. Scaled by three
  // it is 7.6 m in radius, 15.2 m across — wider than the 13.0 m soil island,
  // so it would hang five metres out over the canal on both sides and read as a
  // dinner plate under his feet. It is gone, and the brief is what replaces it:
  // "visible bamboo or wooden frame at the feet and behind the legs, ropes
  // staked into the island soil, firewood and straw bundles piled at the base".
  //
  // What is here instead is how a 33 m effigy is actually stood up: a small
  // lashed trestle under the mast carrying most of the weight, raking props out
  // under each boot carrying the rest, and guy ropes to stakes in the bank
  // keeping it from going over. All of it is bamboo and rope and all of it
  // SHOWS, which is the point — the frame is part of the look now, not
  // something the cloth hides.
  //
  // Numbers are UNIT metres (multiply by EFFIGY_SCALE for the world). They are
  // published as `PAPPANJI_CONTRACT` so Agents 3 and 4 do not have to re-derive
  // them from the geometry.

  // Ring beam the boots bear on, and the sleepers across it.
  frame.add(new TorusGeometry(CRADLE_RADIUS, 0.09, 6, 18), PALETTE.timber, {
    position: [0, BODY.platformTop - 0.07, 0],
    rotation: [Math.PI / 2, 0, 0],
    lump: 0.05,
  })
  for (let i = 0; i < 5; i++) {
    frame.add(new BoxGeometry(CRADLE_RADIUS * 2.05, 0.14, 0.18), PALETTE.timber, {
      position: [0, BODY.platformTop - 0.07, (i / 4 - 0.5) * CRADLE_RADIUS * 1.5],
      rotation: [0, wobble(0.02), wobble(0.015)],
      lump: 0.05,
    })
  }

  // Stub legs from the ring beam down INTO the soil. See `FOOT_SINK_WORLD`:
  // they run from the ring beam to `-sink`, not to zero, because the bank is
  // not flat and the far legs sit 15 cm below the crown the figure is mounted
  // on. Measured, not assumed, and checked by the trestle-seating test.
  const sink = FOOT_SINK_WORLD / EFFIGY_SCALE
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2 + wobble(0.05)
    frame.add(new CylinderGeometry(0.11, 0.13, BODY.platformTop + sink, 7), PALETTE.bamboo, {
      position: [
        Math.cos(angle) * CRADLE_RADIUS * 0.82,
        (BODY.platformTop - sink) / 2,
        Math.sin(angle) * CRADLE_RADIUS * 0.82,
      ],
      lump: 0.06,
    })
  }

  // Raking props out under each boot. The boots sit at x = ±1.45 with a 0.86
  // sole, so their outer edge is well past the trestle: these carry it, and
  // they are the "frame at the feet" you see first from the walkway.
  for (const side of [-1, 1]) {
    for (const dz of [-0.75, 0.75]) {
      // Length and centre SOLVED so the foot lands on y = 0: at 0.45 rad off
      // vertical a 1.3 unit-m prop has a 0.585 vertical half-extent, so a
      // centre at that height puts its foot exactly on the soil. The typed
      // version had the props driven 1.07 m into the island.
      const PROP_LENGTH = 1.3
      const PROP_LEAN = 0.45
      frame.add(new CylinderGeometry(0.1, 0.12, PROP_LENGTH, 7), PALETTE.bamboo, {
        position: [side * 1.2, (PROP_LENGTH / 2) * Math.cos(PROP_LEAN) - sink, dz * 0.8],
        rotation: [0, 0, side * -PROP_LEAN + wobble(0.03)],
        lump: 0.05,
      })
    }
    // A short head-piece spreading the prop's load under the sole.
    frame.add(new BoxGeometry(1.5, 0.12, 1.9), PALETTE.timber, {
      position: [side * 1.5, BODY.platformTop - 0.05, 0],
      rotation: [0, 0, wobble(0.02)],
      lump: 0.04,
    })
  }

  // ------------------------------------------------- the frame BEHIND the legs
  //
  // A back frame is what actually stops a figure this tall from folding
  // backwards, and from the walkway — which is in FRONT of him, at -z — it is
  // visible between and behind the trousers rather than hidden by them.
  for (const side of [-1, 1]) {
    frame.add(new CylinderGeometry(0.11, 0.14, BODY.legTop - BODY.platformTop, 7), PALETTE.bamboo, {
      position: [side * 1.45, (BODY.platformTop + BODY.legTop) / 2, 1.5],
      rotation: [-0.1, 0, side * -0.06],
      lump: 0.06,
    })
  }
  // Ladder rungs between the two back posts.
  for (let i = 0; i < 4; i++) {
    const height = BODY.platformTop + 0.9 + i * 1.5
    frame.add(new BoxGeometry(3.1, 0.1, 0.1), PALETTE.bamboo, {
      position: [0, height + wobble(0.07), 1.5],
      rotation: [0, 0, wobble(0.02)],
      lump: 0.05,
    })
  }
  // One long raking strut from the back frame down to the soil behind him.
  //
  // The angle and the centre are SOLVED, not typed: at 0.22 rad off vertical a
  // 4.8 unit-m strut has a 2.342 vertical half-extent and a 0.523 along-z one,
  // so a centre at (0, 2.342, 1.22) puts its foot exactly on y = 0 at z = 1.74
  // — 5.2 m behind him once scaled, which is inside the island's narrowest
  // waterline radius. Typed numbers here had it hanging 1.8 m clear of the soil
  // with its foot 16 m out in the canal.
  const STRUT_LENGTH = 4.8
  const STRUT_LEAN = 0.22
  frame.add(new CylinderGeometry(0.12, 0.15, STRUT_LENGTH, 7), PALETTE.bamboo, {
    position: [
      0,
      (STRUT_LENGTH / 2) * Math.cos(STRUT_LEAN) - sink,
      STRUT_FOOT_Z - (STRUT_LENGTH / 2) * Math.sin(STRUT_LEAN),
    ],
    rotation: [STRUT_LEAN, 0, 0],
    lump: 0.06,
  })
  // A pad under its foot so it is not a pole pushed into mud.
  frame.add(new BoxGeometry(STRUT_PAD_HALF * 2, 0.14, STRUT_PAD_HALF * 2), PALETTE.timber, {
    position: [0, 0.07 - sink, STRUT_FOOT_Z],
    rotation: [0, wobble(0.1), 0],
    lump: 0.04,
  })

  // ------------------------------------------------------------ guy ropes
  //
  // Four ropes from the shoulder spar and four from the hips, each down to a
  // stake in the soil at `STAKE_RADIUS`. Drawn as thin tapered cylinders rather
  // than catenaries: a rope under tension is straight, and a sagging guy rope
  // would read as a mistake rather than as slack.
  for (let i = 0; i < STAKE_COUNT; i++) {
    const angle = (i / STAKE_COUNT) * Math.PI * 2 + Math.PI / STAKE_COUNT
    // Work in a frame turned so this rope's bearing is local +x. Everything
    // below is then a 2D problem in the xy plane, which is the only way to aim
    // a cylinder correctly with Euler angles: composing a pitch and a roll to
    // point a +y cylinder at an arbitrary direction DOES NOT WORK — XYZ order
    // applies them in sequence, so the second rotation acts on an axis the
    // first has already moved. The first version of this did exactly that and
    // put rope ends 2.9 m under the island.
    frame.push({ rotation: [0, -angle, 0] })

    // Alternate which height the rope leaves from, so they are not a fan.
    const topY = i % 2 === 0 ? BODY.shoulderY - 1.4 : BODY.legTop - 0.6
    const topX = 1.1
    const footY = 0.05
    const dx = topX - STAKE_RADIUS
    const dy = topY - footY
    const run = Math.hypot(dx, dy)
    // A +y cylinder rotated about z by phi points along (-sin phi, cos phi, 0);
    // solve phi for the rope's own direction. Provable, and checked by the
    // "hanging in the air or buried in the mud" test.
    const phi = Math.atan2(-dx / run, dy / run)

    frame.add(new CylinderGeometry(0.035, 0.05, run, 5), PALETTE.rope, {
      position: [(topX + STAKE_RADIUS) / 2, (topY + footY) / 2, 0],
      rotation: [0, 0, phi],
    })
    // The stake itself, driven in leaning away from the pull.
    //
    // Long enough to reach soil that is LOWER than the shoes' plane: measured,
    // the island drops 0.36..0.90 m between the crown and the stake ring, so a
    // stake reaching only 0.37 m down floated at six of the eight.
    frame.add(new CylinderGeometry(0.1, 0.03, 0.62, 6), PALETTE.stake, {
      position: [STAKE_RADIUS, -sink, 0],
      rotation: [0, 0, -0.28],
      lump: 0.03,
    })
    frame.pop()
  }

  // ------------------------------------------- firewood and straw at the base
  //
  // What he is burned with. Piled round the boots, clear of the stakes, and the
  // reason the fire starts at the feet: Agent 3's ignition reads
  // `PAPPANJI_CONTRACT.pyre` for where the pile is.
  //
  // Each log is laid TANGENTIALLY in a frame turned to its own bearing, with a
  // small tilt. The first version rotated every log freely in 3D, which is what
  // a random pile looks like — and drove log ends 3 m into the island and 8 m
  // out into the canal, because a 2.4 m cylinder pointing straight down from
  // y = 0.5 goes straight down. Stacked firewood is laid along the stack
  // anyway; this both looks more like a pyre and stays on the bank.
  for (let i = 0; i < 26; i++) {
    const angle = rng() * Math.PI * 2
    const radius = PYRE_INNER + rng() * (PYRE_OUTER - PYRE_INNER)
    const length = 0.9 + rng() * 0.7
    frame.push({ rotation: [0, -angle, 0] })
    frame.add(
      new CylinderGeometry(0.1 + rng() * 0.07, 0.12 + rng() * 0.06, length, 6),
      PALETTE.firewood,
      {
        // Tangential: a +y cylinder pitched by pi/2 about x lies along +z,
        // which in this turned frame is along the circumference.
        position: [radius, 0.2 + rng() * 0.45, 0],
        rotation: [Math.PI / 2 + (rng() - 0.5) * 0.5, 0, (rng() - 0.5) * 0.4],
        lump: 0.04,
      },
    )
    frame.pop()
  }
  // Split faces showing pale in the stack.
  for (let i = 0; i < 8; i++) {
    const angle = rng() * Math.PI * 2
    const radius = PYRE_INNER + rng() * (PYRE_OUTER - PYRE_INNER) * 0.8
    frame.push({ rotation: [0, -angle, 0] })
    frame.add(new BoxGeometry(0.22, 0.22, 0.9), PALETTE.firewoodCut, {
      position: [radius, 0.3 + rng() * 0.35, 0],
      rotation: [(rng() - 0.5) * 0.4, 0, (rng() - 0.5) * 0.4],
      lump: 0.03,
    })
    frame.pop()
  }
  // Straw bundles, tied round the middle, leaning on the pile.
  for (let i = 0; i < 9; i++) {
    const angle = (i / 9) * Math.PI * 2 + wobble(0.2)
    const radius = PYRE_INNER + rng() * 0.25
    frame.push({
      position: [Math.cos(angle) * radius, 0.5, Math.sin(angle) * radius],
      rotation: [0.18 + wobble(0.08), -angle, 0],
    })
    frame.add(new CylinderGeometry(0.34, 0.4, 1.5, 7), PALETTE.straw, { lump: 0.09 })
    frame.add(new TorusGeometry(0.37, 0.05, 5, 9), PALETTE.rope, {
      rotation: [Math.PI / 2, 0, 0],
    })
    frame.pop()
  }

  // Four corner poles leaning inward, lashed with cross braces — the frame you
  // can see at the base of the real thing before the cloth starts.
  //
  // `base` was 3.1 unit-m, which is 9.3 m once scaled: the poles would have
  // stood in open water on every bearing. Pulled in to `FRAME_RADIUS` (4.8 m
  // scaled), which is inside the island's narrowest waterline radius, so all
  // four stand on soil. The bracing rings and the diagonals below came in with
  // them — they are the same box frame, just a box that fits the bank.
  const POLE_TOP = 4.6
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 4 + wobble(0.05)
    const base = FRAME_RADIUS
    const lean = 0.42
    frame.add(new CylinderGeometry(0.1, 0.14, POLE_TOP + sink, 7), PALETTE.bamboo, {
      position: [
        Math.cos(angle) * (base - lean / 2),
        BODY.platformTop + POLE_TOP / 2 - sink,
        Math.sin(angle) * (base - lean / 2),
      ],
      rotation: [Math.sin(angle) * lean * 0.3, 0, -Math.cos(angle) * lean * 0.3],
      lump: 0.08,
    })
  }

  // Two lashed rings of horizontal bracing between the poles.
  for (const height of [1.9, 3.8]) {
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2
      frame.add(new BoxGeometry(0.1, 0.1, FRAME_RADIUS * 2.7), PALETTE.bamboo, {
        position: [
          Math.cos(angle) * FRAME_RADIUS * 0.68,
          height + wobble(0.09),
          Math.sin(angle) * FRAME_RADIUS * 0.68,
        ],
        rotation: [0, -angle + wobble(0.03), wobble(0.025)],
        lump: 0.06,
      })
    }
  }

  // Diagonal braces, deliberately not matching.
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI * 2 + 0.4
    frame.add(new CylinderGeometry(0.07, 0.07, 3.6, 6), PALETTE.bamboo, {
      position: [
        Math.cos(angle) * FRAME_RADIUS * 0.94,
        2.7,
        Math.sin(angle) * FRAME_RADIUS * 0.94,
      ],
      rotation: [0, -angle, 0.55 + wobble(0.1)],
      lump: 0.05,
    })
  }

  // Rope lashings at the joints.
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 4
    for (const height of [1.9, 3.8]) {
      frame.add(new TorusGeometry(0.17, 0.045, 5, 8), PALETTE.rope, {
        position: [
          Math.cos(angle) * FRAME_RADIUS * 0.95,
          height,
          Math.sin(angle) * FRAME_RADIUS * 0.95,
        ],
        rotation: [Math.PI / 2, 0, 0],
      })
    }
  }

  // Central mast up through the body, and the spar that holds the arms out.
  // Hidden under the cloth until the cloth burns off it.
  frame.add(new CylinderGeometry(0.16, 0.26, BODY.neckTop, 8), PALETTE.timber, {
    position: [0, BODY.neckTop / 2, 0],
    lump: 0.04,
  })
  frame.add(new CylinderGeometry(0.12, 0.12, BODY.armSpan * 1.7, 7), PALETTE.bamboo, {
    position: [0, BODY.shoulderY - 0.2, 0],
    rotation: [0, 0, Math.PI / 2 + 0.03],
    lump: 0.05,
  })
  // A short cross-brace behind the shoulders.
  frame.add(new CylinderGeometry(0.09, 0.09, 3.2, 6), PALETTE.bamboo, {
    position: [0, BODY.shoulderY - 1.6, 0.3],
    rotation: [0, 0, Math.PI / 2],
    lump: 0.04,
  })

  /* ---------------------------------------------------------------- boots */

  for (const side of [-1, 1]) {
    const x = side * 1.45
    // Deliberately mismatched: a home-made pair.
    const size = side > 0 ? 1 : 0.94
    cloth.add(new CylinderGeometry(0.72 * size, 0.86 * size, 1.6, 10), PALETTE.boot, {
      position: [x, BODY.platformTop + 0.8, 0],
      rotation: [0, 0, wobble(0.04)],
      lump: 0.07,
    })
    // Toe, pointing the way he faces (-z).
    cloth.add(new BoxGeometry(1.45 * size, 0.6, 1.5), PALETTE.boot, {
      position: [x, BODY.platformTop + 0.3, -0.85],
      rotation: [wobble(0.05), wobble(0.06), 0],
      lump: 0.08,
    })
  }

  /* ----------------------------------------------------------------- legs */

  for (const side of [-1, 1]) {
    const x = side * 1.4
    cloth.add(
      new CylinderGeometry(0.92, 1.02, BODY.legTop - BODY.bootTop + 0.4, 11),
      PALETTE.suit,
      {
        position: [x, (BODY.bootTop + BODY.legTop) / 2, 0],
        rotation: [0, 0, side * 0.02 + wobble(0.02)],
        lump: 0.11,
      },
    )
    // Trouser cuff bunched over the boot.
    cloth.add(new CylinderGeometry(1.0, 0.86, 0.55, 11), PALETTE.suitShade, {
      position: [x, BODY.bootTop + 0.1, 0],
      lump: 0.09,
    })
  }

  // Seat of the trousers, filling the gap between the legs.
  cloth.add(new SphereGeometry(1.95, 14, 10), PALETTE.suit, {
    position: [0, BODY.legTop - 0.7, 0],
    scale: [1.25, 0.8, 1],
    lump: 0.13,
  })

  /* ---------------------------------------------------------------- torso */

  // The belly. A Pappanji is stuffed, and it shows.
  cloth.add(new SphereGeometry(BODY.radius.belly, 18, 14), PALETTE.suit, {
    position: [0, BODY.bellyY, -0.25],
    scale: [1, 0.92, 0.95],
    lump: 0.17,
  })
  // Chest and shoulders above it.
  cloth.add(
    new CylinderGeometry(BODY.radius.chest, BODY.radius.belly * 0.98, 3.4, 18),
    PALETTE.suit,
    {
      position: [0, BODY.shoulderY - 1.6, -0.1],
      rotation: [0, 0, wobble(0.015)],
      lump: 0.15,
    },
  )
  // Rounded shoulder line.
  cloth.add(new SphereGeometry(BODY.radius.chest, 16, 10), PALETTE.suit, {
    position: [0, BODY.shoulderY - 0.5, -0.1],
    scale: [1.08, 0.55, 0.9],
    lump: 0.12,
  })

  // Shirt front showing between the jacket edges.
  cloth.add(new BoxGeometry(1.5, 2.6, 0.5), PALETTE.shirt, {
    position: [0, BODY.shoulderY - 1.9, -BODY.radius.chest - 0.08],
    rotation: [0.06, 0, wobble(0.03)],
    lump: 0.06,
  })

  // Lapels, one a little wider than the other.
  for (const side of [-1, 1]) {
    const width = side > 0 ? 1.05 : 0.95
    cloth.add(new BoxGeometry(1.5 * width, 3.1, 0.34), PALETTE.suitShade, {
      position: [side * 1.25, BODY.shoulderY - 1.7, -BODY.radius.chest - 0.12],
      rotation: [0.05, side * 0.1, side * -0.19 + wobble(0.03)],
      lump: 0.07,
    })
  }

  // Tie, hanging over the belly.
  cloth.add(new BoxGeometry(0.42, 0.42, 0.3), PALETTE.tie, {
    position: [0, BODY.shoulderY - 0.95, -BODY.radius.chest - 0.3],
    rotation: [0, 0, 0.1],
    lump: 0.03,
  })
  cloth.add(new BoxGeometry(0.72, 2.5, 0.28), PALETTE.tie, {
    position: [0.07, BODY.shoulderY - 2.4, -BODY.radius.chest - 0.42],
    rotation: [0.1, 0, 0.05 + wobble(0.04)],
    lump: 0.05,
  })

  // Three buttons down the jacket.
  for (let i = 0; i < 3; i++) {
    cloth.add(new CylinderGeometry(0.26, 0.26, 0.12, 9), PALETTE.button, {
      position: [
        wobble(0.09),
        BODY.bellyY + 0.9 - i * 1.15,
        -BODY.radius.belly - 0.12 + i * 0.07,
      ],
      rotation: [Math.PI / 2, 0, 0],
    })
  }

  // Jacket hem, flaring over the trousers.
  cloth.add(new CylinderGeometry(BODY.radius.belly * 0.96, 2.35, 0.7, 18), PALETTE.suitShade, {
    position: [0, BODY.legTop + 0.2, -0.2],
    lump: 0.1,
  })

  /* ---------------------------------------------------------------- seams */

  // STITCHED FABRIC. The brief asks for cloth that "looks like stitched fabric
  // stuffed with straw, with seams and folds". The folds are `lumpify`'s job —
  // it is already pushing every vertex along its normal by two octaves of noise
  // and flat shading is already catching them as creases. What was missing is
  // the stitching: a Pappanji this size is sewn out of panels, because no bolt
  // of cloth is 16 m wide, and the horizontal seams where those panels butt are
  // the single most legible piece of hand-made-ness on the figure.
  //
  // Thin torus rings in `seam` — the suit red a couple of stops darker, the way
  // a double-stitched join actually reads — round the trousers, the belly and
  // the chest, deliberately not level and not evenly spaced.
  const seamRings = [
    { y: BODY.bootTop + 1.6, r: 1.05, x: 1.4 },
    { y: BODY.bootTop + 3.4, r: 1.0, x: 1.4 },
    { y: BODY.legTop + 0.6, r: BODY.radius.belly * 0.99, x: 0 },
    { y: BODY.bellyY + 0.3, r: BODY.radius.belly * 1.0, x: 0 },
    { y: BODY.shoulderY - 2.5, r: BODY.radius.chest * 1.01, x: 0 },
  ] as const
  for (const ring of seamRings) {
    for (const side of ring.x === 0 ? [0] : [-1, 1]) {
      cloth.add(new TorusGeometry(ring.r, 0.055, 5, 20), PALETTE.seam, {
        position: [side * ring.x, ring.y + wobble(0.12), -0.15],
        rotation: [Math.PI / 2 + wobble(0.035), 0, wobble(0.03)],
      })
    }
  }
  // Vertical seams down the back of the jacket and each trouser leg.
  for (const seam of [
    { x: 0, y: BODY.bellyY, h: 4.4, z: BODY.radius.belly * 0.97 },
    { x: 1.4, y: (BODY.bootTop + BODY.legTop) / 2, h: 4.6, z: 0.95 },
    { x: -1.4, y: (BODY.bootTop + BODY.legTop) / 2, h: 4.6, z: 0.95 },
  ]) {
    cloth.add(new BoxGeometry(0.11, seam.h, 0.11), PALETTE.seam, {
      position: [seam.x, seam.y, seam.z],
      rotation: [0, 0, wobble(0.02)],
    })
  }

  // STUFFED WITH STRAW, and it shows where the cloth ends: tufts escaping at
  // the trouser cuffs and at the collar, which is where the stuffing always
  // works its way out of the real thing by the time it is stood up.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const angle = rng() * Math.PI * 2
      cloth.add(new CapsuleGeometry(0.07, 0.5, 3, 5), PALETTE.straw, {
        position: [
          side * 1.4 + Math.cos(angle) * 0.85,
          BODY.bootTop + 0.25,
          Math.sin(angle) * 0.85,
        ],
        rotation: [rng() * 0.9 - 0.45, angle, rng() * 1.1 - 0.55],
      })
    }
  }
  for (let i = 0; i < 5; i++) {
    const angle = (i / 5) * Math.PI * 2 + wobble(0.3)
    cloth.add(new CapsuleGeometry(0.06, 0.42, 3, 5), PALETTE.straw, {
      position: [Math.cos(angle) * 1.2, BODY.shoulderY + 0.3, Math.sin(angle) * 1.2 - 0.1],
      rotation: [rng() * 0.7 - 0.35, angle, rng() * 0.9 - 0.45],
    })
  }

  /* ----------------------------------------------------------------- arms */

  // ONE ARM SLIGHTLY RAISED, the other out with a droop.
  //
  // `rotation.z` on the limb, so `Math.PI / 2` is straight out sideways and
  // less than that is lifted. The brief asks for "one arm slightly raised": the
  // right arm (his right, which is -x and therefore the walkway side) comes up
  // to 0.46 rad — 26° above the horizontal, a raised hand rather than a salute.
  // The left stays at the old droop so the two are not a mirror, which is the
  // whole character of a hand-built effigy.
  //
  // Agent 3 note: the raised hand is the highest point of the figure after the
  // hat, and it is where fire reaches last on that side.
  const armAngles = [Math.PI / 2 + 0.2, -(Math.PI / 2 - ARM_RAISE)] as const
  for (const angle of armAngles) {
    const side = angle > 0 ? -1 : 1
    const dirX = Math.sin(-angle)
    const dirY = Math.cos(-angle)
    const shoulderX = side * 2.2
    const length = 5.0

    cloth.add(new SphereGeometry(1.15, 14, 10), PALETTE.suit, {
      position: [shoulderX, BODY.shoulderY - 0.35, -0.1],
      scale: [1, 0.95, 0.95],
      lump: 0.1,
    })
    cloth.add(new CapsuleGeometry(0.78, length - 1.2, 4, 10), PALETTE.suit, {
      position: [
        shoulderX + dirX * (length / 2),
        BODY.shoulderY - 0.35 + dirY * (length / 2),
        -0.1,
      ],
      rotation: [0, 0, angle],
      lump: 0.09,
    })
    // Cuff, then a cloth glove for a hand.
    cloth.add(new CylinderGeometry(0.84, 0.8, 0.45, 10), PALETTE.suitShade, {
      position: [
        shoulderX + dirX * (length - 0.6),
        BODY.shoulderY - 0.35 + dirY * (length - 0.6),
        -0.1,
      ],
      rotation: [0, 0, angle],
      lump: 0.05,
    })
    cloth.add(new SphereGeometry(0.86, 12, 9), PALETTE.glove, {
      position: [
        shoulderX + dirX * (length + 0.3),
        BODY.shoulderY - 0.35 + dirY * (length + 0.3),
        -0.1,
      ],
      scale: [1.1, 1, 0.9],
      lump: 0.08,
    })
  }

  /* ----------------------------------------------------------- neck, head */

  cloth.add(new CylinderGeometry(1.25, BODY.radius.chest * 0.62, 0.5, 14), PALETTE.shirt, {
    position: [0, BODY.shoulderY + 0.1, -0.1],
    lump: 0.05,
  })
  cloth.add(new CylinderGeometry(0.76, 0.86, 1.3, 11), PALETTE.skinShade, {
    position: [0, BODY.shoulderY + 0.6, -0.08],
    lump: 0.06,
  })

  // The head — slightly oversized, the way an effigy's head always is, so it
  // still reads as a face from the far side of the ground.
  cloth.add(new SphereGeometry(BODY.headRadius, 20, 15), PALETTE.skin, {
    position: [0, BODY.headY, -0.05],
    scale: [1, 1.06, 0.98],
    lump: 0.09,
  })

  // Ears, one lower than the other.
  cloth.add(new SphereGeometry(0.4, 10, 8), PALETTE.skinShade, {
    position: [1.26, BODY.headY - 0.02, 0],
    scale: [0.5, 1.15, 0.9],
    lump: 0.04,
  })
  cloth.add(new SphereGeometry(0.42, 10, 8), PALETTE.skinShade, {
    position: [-1.26, BODY.headY - 0.14, 0],
    scale: [0.5, 1.1, 0.9],
    lump: 0.04,
  })

  // Bulbous nose.
  cloth.add(new SphereGeometry(0.46, 11, 9), PALETTE.cheek, {
    position: [0.03, BODY.headY - 0.22, -1.22],
    scale: [0.95, 1.15, 1.1],
    lump: 0.05,
  })

  // Eyes — one noticeably bigger, because it was sewn on by hand at night.
  const eyes = [
    { x: 0.56, size: 1.0, lid: 0.0 },
    { x: -0.58, size: 1.09, lid: -0.05 },
  ] as const
  for (const eye of eyes) {
    cloth.add(new SphereGeometry(0.33 * eye.size, 11, 9), PALETTE.eyeWhite, {
      position: [eye.x, BODY.headY + 0.42 + eye.lid, -1.06],
      scale: [1.15, 1, 0.75],
    })
    cloth.add(new SphereGeometry(0.16 * eye.size, 9, 7), PALETTE.pupil, {
      position: [eye.x, BODY.headY + 0.4 + eye.lid, -1.25],
      scale: [1, 1, 0.6],
    })
  }

  // Bushy eyebrows, at different angles.
  const brows = [
    { x: 0.62, tilt: 0.22 },
    { x: -0.64, tilt: -0.34 },
  ] as const
  for (const brow of brows) {
    cloth.add(new CapsuleGeometry(0.15, 0.6, 3, 8), PALETTE.hair, {
      position: [brow.x, BODY.headY + 0.84, -1.08],
      rotation: [0, 0, Math.PI / 2 + brow.tilt],
      lump: 0.05,
    })
  }

  // The moustache. The single most recognisable thing about a Pappanji, and
  // the reason it reads as "old man" from 80 m away.
  for (const side of [-1, 1]) {
    const sweep = side > 0 ? 0.52 : 0.44
    cloth.add(new CapsuleGeometry(0.22, 1.0, 4, 9), PALETTE.hair, {
      position: [side * 0.62, BODY.headY - 0.66, -1.08],
      rotation: [0, side * -0.25, side * (Math.PI / 2 - sweep)],
      lump: 0.07,
    })
  }
  cloth.add(new SphereGeometry(0.3, 10, 8), PALETTE.hair, {
    position: [0, BODY.headY - 0.62, -1.16],
    scale: [1.2, 0.8, 1],
    lump: 0.05,
  })

  // THE BEARD. A generic old man's — full, white, rounded at the chin, no
  // shape anybody could claim. It hangs below the moustache and over the knot
  // of the tie, which is what tells you at 200 m that the figure is old: the
  // moustache alone reads as a face, the beard reads as an age.
  //
  // Built as a stack of lumpy spheres rather than one, so flat shading catches
  // the facets as matted hair instead of a smooth white egg.
  cloth.add(new SphereGeometry(1.02, 14, 11), PALETTE.hair, {
    position: [0, BODY.headY - 1.12, -0.72],
    scale: [1, 1.18, 0.95],
    lump: 0.13,
  })
  cloth.add(new SphereGeometry(0.78, 12, 9), PALETTE.hair, {
    position: [wobble(0.06), BODY.headY - 2.0, -0.78],
    scale: [0.92, 1.1, 0.88],
    lump: 0.14,
  })
  // Sideburns joining the beard to the hair under the hat brim.
  for (const side of [-1, 1]) {
    cloth.add(new CapsuleGeometry(0.26, 1.1, 3, 8), PALETTE.hair, {
      position: [side * 1.04, BODY.headY - 0.28, -0.56],
      rotation: [0, 0, side * -0.16],
      lump: 0.08,
    })
  }

  // Mouth, mostly hidden under the moustache.
  cloth.add(new BoxGeometry(0.72, 0.2, 0.2), PALETTE.mouth, {
    position: [0, BODY.headY - 0.95, -1.18],
    rotation: [0, 0, wobble(0.08)],
  })

  // White hair showing under the hat brim, round the back and sides.
  cloth.add(new TorusGeometry(BODY.headRadius * 0.98, 0.3, 6, 18), PALETTE.hair, {
    position: [0, BODY.headY + 0.55, -0.05],
    rotation: [Math.PI / 2, 0, 0],
    scale: [1, 1, 0.8],
    lump: 0.07,
  })

  /* ------------------------------------------------------------------ hat */

  // Built upright, then tilted as a unit. Nobody ever puts the hat on straight.
  cloth.push({
    position: [0, BODY.hatBrimY, -0.05],
    rotation: [-0.045, 0.12, 0.075],
  })
  cloth.add(new CylinderGeometry(BODY.radius.hat, BODY.radius.hat * 1.02, 0.2, 20), PALETTE.hat, {
    lump: 0.05,
  })
  cloth.add(new CylinderGeometry(1.42, 1.52, BODY.hatTop - BODY.hatBrimY, 16), PALETTE.hat, {
    position: [0, (BODY.hatTop - BODY.hatBrimY) / 2, 0],
    lump: 0.07,
  })
  cloth.add(new CylinderGeometry(1.56, 1.56, 0.36, 16), PALETTE.hatBand, {
    position: [0, 0.3, 0],
    lump: 0.03,
  })
  cloth.pop()

  return { cloth: cloth.merge(), frame: frame.merge() }
}

/* -------------------------------------------------------------------------- */
/* The char material                                                           */
/* -------------------------------------------------------------------------- */

export type CharUniforms = {
  /** World y of the effigy's base, so the shader can work in "height up the figure". */
  uBaseY: { value: number }
  /** Metres up the figure that the char line has reached. */
  uBurnFront: { value: number }
  /** Metres over which char fades to clean cloth. */
  uSoft: { value: number }
  /** 0..1 how much charred cloth has burned away entirely. */
  uConsumed: { value: number }
  /** 0..1 glow at the burn line and in fresh char. */
  uGlow: { value: number }
  uTime: { value: number }
}

/**
 * A MeshStandardMaterial that chars from the bottom up.
 *
 * WHY patch the standard material instead of writing one from scratch: the
 * effigy has to be lit by the scene — the string lights, the rain tree, the
 * moon, and later its own fire. Reimplementing physical lighting to get a
 * gradient would be madness. Three small injections give us char, burn-through
 * and an ember line while every other lighting feature keeps working.
 *
 * The three things it does, in order up the figure:
 *
 * 1. Below `uBurnFront - uSoft`: cloth is black ash, and `uConsumed` of it has
 *    burned away completely (fragments discarded on a position hash, so the
 *    holes are stable rather than crawling about between frames).
 * 2. At the front itself: a bright orange band that crawls and flickers — the
 *    line of actual combustion eating upwards.
 * 3. Above `uBurnFront + uSoft`: untouched suit.
 *
 * Because the height is derived from `modelMatrix`, it is correct no matter how
 * the mesh is nested or placed. Once the figure starts to collapse the front is
 * already above the hat, so the collapse transform changing those world heights
 * is harmless.
 */
export function createCharMaterial(options: {
  roughness?: number
  flatShading?: boolean
}): { material: MeshStandardMaterial; uniforms: CharUniforms } {
  const uniforms: CharUniforms = {
    uBaseY: { value: 0 },
    uBurnFront: { value: -1 },
    uSoft: { value: 0.6 },
    uConsumed: { value: 0 },
    uGlow: { value: 0 },
    uTime: { value: 0 },
  }

  const material = new MeshStandardMaterial({
    vertexColors: true,
    roughness: options.roughness ?? 0.95,
    metalness: 0,
    // Flat shading makes the lumps read as creased cloth, and — because three
    // derives flat normals from the view position in the fragment shader — it
    // also means the heat wobble below gets correct lighting for free.
    flatShading: options.flatShading ?? true,
    // The cloth is a thin shell; once it burns through you see the inside.
    side: DoubleSide,
  })

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uBaseY;
        uniform float uBurnFront;
        uniform float uSoft;
        uniform float uConsumed;
        uniform float uTime;
        varying float vCharHeight;
        varying vec3 vCharPos;
        `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        vec3 charWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vCharPos = charWorld;
        vCharHeight = charWorld.y - uBaseY;

        // Cloth right at the burn line writhes as it goes.
        float charEdge = exp(-pow((vCharHeight - uBurnFront) * 0.6, 2.0));
        transformed += objectNormal * charEdge * 0.11 *
          sin(uTime * 6.5 + charWorld.y * 2.7 + charWorld.x * 1.9);

        // Charred cloth shrinks onto the frame underneath it.
        float charShrink = 1.0 - smoothstep(uBurnFront - uSoft, uBurnFront + uSoft, vCharHeight);
        transformed.xz *= 1.0 - charShrink * uConsumed * 0.13;
        `,
      )

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uBaseY;
        uniform float uBurnFront;
        uniform float uSoft;
        uniform float uConsumed;
        uniform float uGlow;
        uniform float uTime;
        varying float vCharHeight;
        varying vec3 vCharPos;

        float charHash(vec3 p) {
          return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453123);
        }
        `,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>
        float charMix = 1.0 - smoothstep(uBurnFront - uSoft, uBurnFront + uSoft, vCharHeight);

        // Burn-through. Hashed on a quantised world position so a hole stays
        // where it is instead of crawling over the cloth every frame.
        float charEaten = charHash(floor(vCharPos * 4.5));
        if (charEaten < charMix * uConsumed - 0.1) discard;

        vec3 charAsh = vec3(0.052, 0.045, 0.041) * (0.65 + 0.75 * charEaten);
        diffuseColor.rgb = mix(diffuseColor.rgb, charAsh, charMix);
        `,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
        #include <emissivemap_fragment>
        // The combustion line itself.
        float charBand = exp(-pow((vCharHeight - uBurnFront) * 1.15, 2.0));
        float charCrawl = 0.6 + 0.4 *
          sin(uTime * 8.0 + vCharPos.y * 2.3 + vCharPos.x * 1.6 + charEaten * 6.28);
        totalEmissiveRadiance += vec3(1.0, 0.36, 0.06) * charBand * charCrawl * uGlow * 3.0;

        // Residual heat still in cloth that has only just charred.
        totalEmissiveRadiance +=
          vec3(0.85, 0.17, 0.02) * charMix * uGlow * 0.45 * (0.5 + 0.5 * charCrawl);
        `,
      )
  }

  // Changing onBeforeCompile after a program exists needs a new key; set one so
  // this material never shares a cached program with a plain standard material.
  material.customProgramCacheKey = () => 'pappanji-char'

  return { material, uniforms }
}

/* -------------------------------------------------------------------------- */
/* The effigy                                                                  */
/* -------------------------------------------------------------------------- */

type PappanjiEffigyProps = {
  /** Seconds since ignition. Negative means it is still standing clean. */
  burnSeconds: number
  /** World y the effigy stands on, so the char shader knows where its feet are. */
  baseY?: number
  seed?: number
}

/**
 * Just the figure — no fire, no smoke. Exported on its own so a preview or a
 * test can scrub the burn without lighting up the whole sky.
 */
export function PappanjiEffigy({
  burnSeconds,
  baseY = 0,
  seed = 20261231,
}: PappanjiEffigyProps) {
  const clothGroup = useRef<Group>(null)
  const frameGroup = useRef<Group>(null)

  // Keyed on the seed alone: `baseY` is fed to the shader as a uniform every
  // frame instead, so moving the effigy never rebuilds 16 m of geometry.
  const { cloth, frame, clothMat, frameMat } = useMemo(() => {
    const built = buildEffigy(seed)
    return {
      cloth: built.cloth,
      frame: built.frame,
      clothMat: createCharMaterial({ roughness: 0.96 }),
      // Timber chars but does not burn away: it has to be left standing.
      frameMat: createCharMaterial({ roughness: 0.88 }),
    }
  }, [seed])

  useEffect(() => {
    return () => {
      cloth.dispose()
      frame.dispose()
      clothMat.material.dispose()
      frameMat.material.dispose()
    }
  }, [cloth, frame, clothMat, frameMat])

  useFrame((state) => {
    // `burnSeconds` is only the prop value at the last render, which changes a
    // few times a second at best. The live value comes from the sequence anchor
    // so the char front advances every frame. With no driver mounted (a preview
    // scrubbing the burn by hand) the anchor reports idle and the prop wins.
    const live = liveSequenceSeconds()
    const t = live <= IDLE_T / 2 ? burnSeconds : live
    const burn = burnStateAt(t)

    for (const target of [clothMat, frameMat]) {
      target.uniforms.uBaseY.value = baseY
      target.uniforms.uBurnFront.value = burn.burnFront
      target.uniforms.uSoft.value = burn.charSoftness
      target.uniforms.uGlow.value = Math.max(burn.fireIntensity, burn.emberGlow)
      target.uniforms.uTime.value = state.clock.elapsedTime
    }
    // Only the cloth is consumed. The frame stays, blackened.
    clothMat.uniforms.uConsumed.value = burn.consumed
    frameMat.uniforms.uConsumed.value = 0

    // The fold. The cloth body sinks and slumps sideways onto the frame; the
    // frame itself only leans, because bamboo survives this.
    const fold = burn.collapse
    if (clothGroup.current) {
      clothGroup.current.scale.set(1 + fold * 0.14, 1 - fold * 0.78, 1 + fold * 0.14)
      clothGroup.current.rotation.z = fold * 0.26
      clothGroup.current.rotation.x = fold * 0.1
      clothGroup.current.position.y = -fold * 0.35
    }
    if (frameGroup.current) {
      frameGroup.current.rotation.z = fold * 0.07
      frameGroup.current.rotation.x = fold * -0.04
    }
  })

  return (
    <group>
      <group ref={frameGroup}>
        <mesh geometry={frame} material={frameMat.material} castShadow receiveShadow />
      </group>
      <group ref={clothGroup}>
        <mesh geometry={cloth} material={clothMat.material} castShadow receiveShadow />
      </group>
    </group>
  )
}

/* -------------------------------------------------------------------------- */
/* The composite                                                               */
/* -------------------------------------------------------------------------- */

export type PappanjiProps = {
  /** 0 = daylight, 1 = night. Never read the clock here — Scene owns this. */
  night: number
  /**
   * Seconds until midnight, from the SERVER clock. Positive before, negative
   * after. See midnightSequence.ts for why this is a prop and not a `Date.now()`.
   */
  secondsToMidnight: number
  /** Put the smaller club-made effigies on street corners too. Default true. */
  clubs?: boolean
  /** Re-run the whole midnight sequence at the top of each hour. Default true. */
  replayHourly?: boolean
  /** Where the effigy stands. Defaults to the real Parade Ground centre. */
  position?: readonly [number, number, number]
  seed?: number
}

/**
 * The whole midnight moment: the effigy, its fire, its smoke, the club effigies
 * across town, and the one real light the burn is allowed.
 *
 * This component is also the sequence DRIVER — it calls `useMidnightSequence`
 * once and everything else in the app subscribes to `midnightBus`. Mount it
 * exactly once.
 */
export default function Pappanji({
  night,
  secondsToMidnight,
  clubs = true,
  replayHourly = true,
  position = PAPPANJI_POSITION,
  seed = 20261231,
}: PappanjiProps) {
  const sequence = useMidnightSequence(secondsToMidnight, { replayHourly })
  const lightRef = useRef<PointLight>(null)

  // The ONE real light the whole burn gets. Everything else is emissive.
  // A 16 m bonfire that did not light the faces around it would be worthless,
  // but a second shadow-casting light on a phone is not affordable.
  useFrame((state) => {
    const light = lightRef.current
    if (!light) return

    const live = liveSequenceSeconds()
    const burn = burnStateAt(live)
    const time = state.clock.elapsedTime

    /*
     * STROBE SAFETY -- NOT OPTIONAL, AND THIS IS WHERE IT WAS MISSING.
     *
     * This light flickered on three summed sines at 11.3, 27.1 and 43.7 Hz:
     * 11 to 44 brightness reversals a second, on the brightest light in the
     * world, at midnight. That is squarely inside the 3-30 Hz band WCAG 2.3.1
     * exists to keep content out of, and it was never routed through
     * `flashSafety.ts` because "flicker" does not look like "strobe". The DJ
     * rig and the stage were fixed; the fire was not.
     *
     * `fireLightAt` is the same fire through `safeFlicker`: bound to three
     * flashes a second, bound in DEPTH as well so a reversal stays under the
     * threshold that makes it count as a flash at all, and flat at 1.0 under
     * prefers-reduced-motion. Peak intensity, colour and the ride up the
     * column are unchanged, so before and after screenshots show the same fire
     * flickering more slowly -- not a dimmer one.
     *
     * The arithmetic lives in `islandLighting.ts` and not in this closure
     * because a `useFrame` closure cannot be asserted, and
     * `tests/unit/midnightBurn.test.ts` counts the real reversals second by
     * second through the whole burn and across zero.
     */
    const fire = fireLightAt(burn, night, time)
    light.intensity = fire.intensity
    light.distance = fire.distance
    /*
     * `yAboveFeet`, NOT `y`. This light is a child of the effigy's own group,
     * where y = 0 is the figure's feet; `fire.y` is the same height in world
     * space. Taking the world value here is exactly the frame mix-up that put
     * a player 2.4 m above the handrails for a development cycle with every
     * test passing, so both are published and neither is a subtraction anyone
     * has to remember to do.
     */
    light.position.y = fire.yAboveFeet
    light.color.setRGB(fire.color.r, fire.color.g, fire.color.b)
  })

  return (
    <>
      <group position={[position[0], position[1], position[2]]} rotation={[0, PAPPANJI_FACING, 0]}>
        <PappanjiEffigy
          burnSeconds={sequence.burn.t}
          baseY={position[1]}
          seed={seed}
        />
        {/* Both render in the effigy's own space: y = 0 is its feet. */}
        <Fire />
        <Smoke />
        <pointLight
          ref={lightRef}
          position={[0, 8, 0]}
          intensity={0}
          distance={95}
          decay={1.8}
          color="#ff8a33"
        />
      </group>

      {clubs && <ClubEffigies night={night} seed={seed} />}
    </>
  )
}

/* -------------------------------------------------------------------------- */
/* The published contract                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Everything another module needs to know about the figure, in WORLD metres,
 * measured in the effigy's OWN frame: **y = 0 is the soles of its shoes**.
 *
 * ## Read this before you use a number out of it
 *
 * These are all LOCAL heights. Add the ground the figure is mounted on — which
 * is `PAPPANJI_ISLAND_MOUNT[1]` today and must be read from there or from the
 * island's height field, NEVER typed. A copied ground height used in the wrong
 * frame is the most expensive bug this project has had: it put the player 2.4 m
 * above the handrails for a whole development cycle while every test passed,
 * because every test was also in the wrong frame.
 *
 * So: `PAPPANJI_CONTRACT.hat.topY` is 32.8, not 31.67. Light to
 * `mountY + hat.topY`.
 *
 * ## Who reads what
 *
 * **Agent 3 — floodlights, reflection, burn.** `lightTo` is the height to light
 * up to. `hat` is where the fire has to climb to and the last thing to go.
 * `collapse` is where the frame buckles. `pyre` is where the fire is lit.
 * `reflectionRadius` is the horizontal half-extent to budget for in the water.
 *
 * **Agent 4 — mounting and the camera.** `baseRadius` is the footprint ON THE
 * SOIL; `silhouetteRadius` is the widest the figure gets at any height, which
 * is what a keep-out or a culling volume wants. `boundingRadius` is the sphere
 * the renderer culls against.
 */
export const PAPPANJI_CONTRACT = {
  /** Soles to the top of the hat, metres. 32.8. */
  totalHeight: EFFIGY_HEIGHT,
  /** The figure this replaced, and the multiple. 16.4 and exactly 3. */
  legacyHeight: LEGACY_EFFIGY_HEIGHT,
  heightMultiple: EFFIGY_HEIGHT / LEGACY_EFFIGY_HEIGHT,

  /**
   * Radius of the footprint that actually TOUCHES THE SOIL: the lashed box
   * frame round the legs, which is the widest thing standing on the ground.
   * 4.80 m. Inside the island's narrowest waterline radius (4.92 m), so the
   * footing is on soil on every bearing.
   */
  baseRadius: FRAME_RADIUS * EFFIGY_SCALE,
  /**
   * The FURTHEST any part of the figure reaches out along the soil, metres,
   * derived from the parts rather than typed: the corner of the pad under the
   * back strut, 6.45 m, directly behind him. He faces the bridge, so "behind
   * him" is along the canal, where the bank runs 7.6 m out — which is why this
   * is larger than `baseRadius` and still on soil. Agent 4: if the figure is
   * ever re-aimed, THIS is the number that has to be re-checked against the
   * island, because it is the only part of the footing that is not radially
   * symmetric.
   */
  groundContactMaxRadius:
    Math.max(
      FRAME_RADIUS,
      STAKE_RADIUS,
      PYRE_OUTER + 0.18,
      Math.hypot(STRUT_PAD_HALF, STRUT_FOOT_Z + STRUT_PAD_HALF),
    ) * EFFIGY_SCALE,
  /** Local +z offset of the back strut's foot, metres. Behind him. */
  backStrutFootZ: STRUT_FOOT_Z * EFFIGY_SCALE,
  /** The trestle ring directly under the shoes. 3.30 m. */
  cradleRadius: CRADLE_RADIUS * EFFIGY_SCALE,
  /** Top of the trestle — the height the shoes stand at, local. 1.60 m. */
  footingTopY: BODY.platformTop * EFFIGY_SCALE,
  /**
   * How far below local y = 0 every foot of the frame is driven, metres.
   *
   * Agent 4: this is why the figure does not hover. The bank falls away from
   * the crown — measured, 0.15 m under the trestle's furthest stub leg and up
   * to 0.41 m under the furthest guy stake — so the feet are sunk rather than
   * cut off at the mount's plane. If the figure is ever re-seated off the
   * crown, re-measure this against `islandHeightAt` at the new x, z; do NOT
   * mix the crown's y with an off-crown x, z.
   */
  footSinkY: -FOOT_SINK_WORLD,

  /**
   * The widest the figure gets at ANY height: the outer edge of a shoe, 6.93 m
   * from the axis at y = 2.4. The trousers reach 7.26 m at y = 19.8–25.8, which
   * is twenty metres in the air and over water that no boat is twenty metres
   * tall, so it constrains nothing. Use `baseRadius` for anything on the
   * ground and this for culling and for keep-out.
   */
  silhouetteRadius: (1.4 + 1.02) * EFFIGY_SCALE,
  /** The sphere the renderer culls the merged geometry against, local. */
  boundingRadius: 13 * EFFIGY_SCALE,

  /**
   * The guy-rope stakes, local metres, y = 0 because they are driven into the
   * soil the shoes' plane sits on. Eight of them, ringed at 4.65 m.
   *
   * Agent 4: these are the points that must land on firm ground. Add the mount
   * and check each against `islandHeightAt`.
   */
  stakes: Array.from({ length: STAKE_COUNT }, (_, i) => {
    const angle = (i / STAKE_COUNT) * Math.PI * 2 + Math.PI / STAKE_COUNT
    return [
      Math.cos(angle) * STAKE_RADIUS * EFFIGY_SCALE,
      0,
      Math.sin(angle) * STAKE_RADIUS * EFFIGY_SCALE,
    ] as const
  }),
  stakeRadius: STAKE_RADIUS * EFFIGY_SCALE,

  /**
   * The firewood and straw piled round the feet — where the fire starts.
   * A ring, not a disc: the middle is under the trestle.
   */
  pyre: {
    innerRadius: PYRE_INNER * EFFIGY_SCALE,
    outerRadius: PYRE_OUTER * EFFIGY_SCALE,
    /** Top of the pile, local metres. The flame base for the ignition phase. */
    topY: 1.3 * EFFIGY_SCALE,
  },

  /**
   * The hat — the last thing to burn and the top of the figure.
   * `brimY` is where the black crown starts, `topY` is the crown.
   */
  hat: {
    brimY: BODY.hatBrimY * EFFIGY_SCALE,
    topY: EFFIGY_HEIGHT,
    radius: BODY.radius.hat * EFFIGY_SCALE,
  },

  /** The head, for anybody aiming a light or a camera at the face. */
  head: { y: BODY.headY * EFFIGY_SCALE, radius: BODY.headRadius * EFFIGY_SCALE },
  shoulderY: BODY.shoulderY * EFFIGY_SCALE,

  /**
   * The tip of the RAISED hand, local metres, derived from the same `ARM_RAISE`
   * the mesh is built from. The highest point of the figure after the hat.
   */
  raisedHand: [
    (ARM_SHOULDER_X + Math.sin(Math.PI / 2 - ARM_RAISE) * (ARM_LENGTH + 0.3)) * EFFIGY_SCALE,
    (BODY.shoulderY - 0.35 + Math.cos(Math.PI / 2 - ARM_RAISE) * (ARM_LENGTH + 0.3)) *
      EFFIGY_SCALE,
    -0.1 * EFFIGY_SCALE,
  ] as const,

  /**
   * How high a light has to reach to cover the whole figure, local metres.
   * The hat plus a metre of air, so an uplight's cone does not clip the crown.
   */
  lightTo: EFFIGY_HEIGHT + 1,

  /**
   * Horizontal half-extent to budget for in the water reflection, metres.
   * The arm span, which is wider than the body and wider than the hat.
   */
  reflectionRadius: BODY.armSpan * EFFIGY_SCALE + ARM_SHOULDER_X * EFFIGY_SCALE,

  /**
   * What the figure does when the frame buckles, as the numbers
   * `PappanjiEffigy`'s frame loop actually applies at `collapse = 1`. Agent 3's
   * fire has to come down with it or it hangs in the air over the wreckage.
   *
   * The cloth group sinks and folds; the frame only leans, because bamboo
   * survives this. Heights are LOCAL and scale with the figure.
   */
  collapse: {
    /** Cloth: vertical scale at full collapse, so the body ends up this tall. */
    clothHeightFactor: 1 - 0.78,
    /** Cloth: metres it sinks, and the two angles it folds through, radians. */
    clothSink: 0.35 * EFFIGY_SCALE,
    clothRollZ: 0.26,
    clothPitchX: 0.1,
    /** Frame: it only leans. */
    frameRollZ: 0.07,
    framePitchX: -0.04,
    /**
     * Where the pile ends up: the hat is at `32.8 * 0.22` = 7.2 m once the
     * body has folded, so a fire still climbing to `hat.topY` at that point is
     * burning twenty-five metres of empty sky.
     */
    heapTopY: EFFIGY_HEIGHT * (1 - 0.78),
  },

  /** Which way he looks, radians about y, and the bearing it came from. */
  facing: PAPPANJI_FACING,
} as const
