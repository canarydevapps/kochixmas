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
  ExtrudeGeometry,
  Matrix4,
  MeshStandardMaterial,
  OctahedronGeometry,
  Quaternion,
  Shape,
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
import { EFFIGY_GROUND_Y, EFFIGY_STANCE } from '../marine/island/islandSite'
import { bearingToOpeningCamera } from '../openingView'

/**
 * The Pappanji — Fort Kochi's New Year effigy.
 *
 * Every 31 December a giant old man is built at Parade Ground and burned at
 * midnight; hundreds of smaller ones go up on street corners, made by local
 * clubs. This is the big one, and since 24 December 2026 it is modelled on the
 * REAL 2027 figure, unveiled that day: a white-bearded old man in a long
 * royal-blue velvet robe with a white panel down the front, a red cloak and a
 * red cap trimmed in white fur, a tan belt with a round gold buckle, and a tall
 * staff topped with a gold crescent moon in his right hand. Behind him stands
 * the pole frame he was raised against.
 *
 * It is still a GENERIC old man and nothing else. No real person's face, no
 * recognisable features borrowed from anybody, no brand, no logo, no text
 * anywhere on it. That is a hard requirement, not a style choice.
 *
 * ## Why it is built this way
 *
 * Everything is assembled from low-poly parts and merged into ONE geometry for
 * the cloth and ONE for the frame — two draw calls for a landmark you can see
 * from anywhere on the ground. The alternative (a hundred separate meshes)
 * reads identically and costs a hundred draw calls on a phone.
 *
 * The robe, the cloak and the cap are swept shells (`shell`), the sleeves, the
 * beard and the fur edges are swept tubes (`tube`); the rest are primitives.
 * `lumpify` still pushes every vertex along its normal by low-frequency noise
 * sampled in world space, so vertices that two parts share move together and
 * the seams stay shut — but gently now. The suit this replaced was stuffed
 * sacking and lumpy on purpose; the real 2027 figure is a finished sculpture in
 * velvet, so the noise is a crease in the cloth rather than a sag in the
 * stuffing. Flat shading catches both the creases and the skirt's folds.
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
 * Where the effigy actually stands: on the soil island in the canal, 65 m north
 * and 6 m east of the rain tree, with the stage 103 m south-west on Tree Side
 * facing him. See stage/site.ts for why, and for the one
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
 * TURNED TO THE OPENING CAMERA, 2026-12-24. The owner, on the countdown
 * screenshot: "this is the front-facing view, so the wheel and Pappanji and
 * stage [should be] straight to this view, for the best viewing angle." He
 * used to face the bridge and walkway (`BRIDGE_BEARING_FROM_ISLAND`, plus a
 * 0.21 rad hand-built tilt); before that, the stage. Now his front looks
 * straight at the opening camera's ground point (`openingView.ts`), so the
 * establishing shot - the most-seen frame in the project - has him (nearly)
 * square-on. The camera is south-south-east of him, so he still faces the
 * bridge side and the Tree Side crowd across the canal, about 43 degrees round
 * from the old line.
 *
 * ## The two yaw conventions, and why this is not a sign flip
 *
 * The figure is modelled facing **-z** at yaw 0. `bearingToOpeningCamera`
 * returns `atan2(dx, dz)` - the **+z** convention `stage/site.ts` uses.
 * Converting between them is a half turn and nothing else:
 *
 *     model forward at yaw θ = (-sin θ, 0, -cos θ)
 *     want forward          = ( sin b, 0,  cos b)     where b is the bearing
 *     ⇒ θ = b + π
 *
 * Checked in `tests/unit/pappanji.test.ts` by rotating (0, 0, -1) by this yaw
 * and asserting the result points at the camera, which is the only honest way
 * to test a yaw: assert where he LOOKS, never what the number is.
 *
 * ## The 0.42 rad (24 degrees) toward the bridge
 *
 * Square-on (0) does not fit the island. The bank is long east-west and
 * narrow north-south, and his pole frame and back strut stand BEHIND him: face
 * him straight at the camera (south-south-east) and behind is north-north-west,
 * across the narrow way, where the west upright stands 0.5 m under the canal
 * and the strut's feet hang 0.5 m over the falling bank. The island stays where
 * it is and keeps its shape, so he turns only as far as the soil allows: 24
 * degrees east of the camera line, toward the bridge, is the first facing with
 * every foot on soil and both uprights above the water (`pappanji.test.ts`).
 * From the camera that is still 91% of his front width, against 39% before.
 * (The old 0.21 rad hand-built tilt is folded into this.)
 */
export const PAPPANJI_SOIL_TURN = 0.42

export const PAPPANJI_FACING =
  bearingToOpeningCamera(EFFIGY_STANCE[0], EFFIGY_STANCE[1]) + Math.PI + PAPPANJI_SOIL_TURN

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
      // (`ExtrudeGeometry` arrives non-indexed already, and three warns if asked
      // to convert it again.)
      const geometry = source.index ? source.toNonIndexed() : source.clone()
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
 * The palette, taken from the photograph of the real 2027 figure.
 *
 * ROYAL-BLUE ROBE, white front panel piped in gold, red cloak and red cap with
 * white fur, tan belt, gold buckle and gold crescent, brown boots, white hair.
 * The suit this replaced was bright red, and before that navy; it is blue again
 * because that is what was unveiled, and a much brighter blue than the navy —
 * which read as a dark silhouette against the night sky from the far bank.
 *
 * `robe` and `robeShade` are the SAME velvet at two values, not two colours.
 *
 * A note for anyone retinting this: `tests/unit/pappanji.test.ts` measures the
 * vertex colours that are actually drawn — blue over most of the figure, red at
 * the cap and the cloak, white in the beard, gold on the staff. Change the hues
 * and that test fails on purpose.
 */
const PALETTE = {
  /** Royal-blue velvet. The robe and both sleeves. */
  robe: '#2b2fc4',
  /** The same velvet in shadow: the lining you see under the hem. */
  robeShade: '#1b1c86',
  /** The white panel down the front of the robe. */
  band: '#ecebf2',
  /** White fur: hem, cuffs, the cloak's edges, the band on the cap. */
  fur: '#f6f5f0',
  /** Gold: piping, braid, buckle, the staff's lattice and its crescent. */
  gold: '#e3b53c',
  goldDark: '#b98a2a',
  /** The red cloak and the shoulder cape. */
  cloak: '#b3122b',
  /** The red cap. A touch brighter than the cloak, as in the photograph. */
  hat: '#c4162c',
  /** Tan leather belt. */
  belt: '#c97a34',
  skin: '#e8b796',
  skinShade: '#d39f80',
  cheek: '#d98774',
  /** White hair, white moustache, white beard — and the locks in between. */
  hair: '#f1f0ea',
  hairShade: '#d9d8d2',
  eyeWhite: '#f3f1ea',
  pupil: '#241f26',
  mouth: '#5a2a2a',
  /** Brown boots. */
  boot: '#6b4423',
  /** The staff's shaft. */
  staff: '#8c4a26',
  bamboo: '#9c7d47',
  timber: '#6d5433',
  rope: '#b9a071',
  /** The pale poles of the frame behind him. */
  scaffold: '#b7b2a3',
  /** Guy-rope stakes driven into the island soil. */
  stake: '#5a4526',
  /** Straw bundles piled at the feet. */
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

/* -------------------------------------------------------------------------- */
/* The figure, measured                                                        */
/* -------------------------------------------------------------------------- */

/*
 * Every number below is UNIT metres on a 16.4 m figure, read off a photograph
 * of the real 2027 Fort Kochi Pappanji (unveiled 24 December 2026): hat top to
 * boot soles is 912 px in that frame, which is 0.0171 unit-m a pixel. The
 * builder multiplies everything by `EFFIGY_SCALE` when it merges.
 */

/** The front of the figure, as an angle. Shells measure from the BACK (+z). */
const FRONT = Math.PI

/** Where the robe's hem hangs, just clear of the trestle the boots stand on. */
const HEM_Y = 1.2

/**
 * Front-to-back as a fraction of side-to-side. A standing figure in a long coat
 * is an ellipse in plan, not a circle, and a circular robe 6.9 m across reads
 * as a bell.
 */
const ROBE_DEPTH = 0.64
/** The cloak hangs a little shallower still, so the scaffold clears it. */
const CLOAK_DEPTH = 0.62

/** Half-width of the robe at each height: `[y, radius]`, hem to neck. */
const ROBE_PROFILE: readonly (readonly [number, number])[] = [
  [HEM_Y, 3.45],
  [2.0, 3.36],
  [3.0, 3.16],
  [4.5, 2.84],
  [6.0, 2.52],
  [7.4, 2.23],
  [8.8, 1.98],
  [BODY.bellyY, 1.85],
  [10.8, 1.95],
  [11.8, 2.1],
  [12.6, 2.15],
  [13.1, 2.02],
  [BODY.shoulderY, 1.55],
  [13.75, 0.8],
]

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** The robe's half-width at height `y`, straight off `ROBE_PROFILE`. */
function robeRadius(y: number): number {
  const first = ROBE_PROFILE[0]
  if (y <= first[0]) return first[1]
  for (let i = 1; i < ROBE_PROFILE.length; i++) {
    const [y1, r1] = ROBE_PROFILE[i]
    if (y <= y1) {
      const [y0, r0] = ROBE_PROFILE[i - 1]
      return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0)
    }
  }
  return ROBE_PROFILE[ROBE_PROFILE.length - 1][1]
}

/** How many folds hang round the skirt. Four mesh columns to a fold. */
const PLEATS = 14
const ROBE_SEGMENTS = PLEATS * 4

/**
 * The folds in the skirt, metres in or out at (`y`, `phi`).
 *
 * Deepest at the hem and gone by the belt, the way a heavy cloth hangs from a
 * waist; and flat under the white front band, which is a stiff panel. EVERY
 * layer that lies on the robe — the band, its gold piping, the fur hem — adds
 * this same function, so a trim cannot sink into a fold or float off one.
 */
function pleat(y: number, phi: number): number {
  const top = BODY.bellyY - 0.6
  const fade = clamp01((top - y) / (top - HEM_Y))
  let off = Math.abs(phi - FRONT) % (Math.PI * 2)
  if (off > Math.PI) off = Math.PI * 2 - off
  const flat = clamp01((off - 0.3) / 0.3)
  return Math.cos(phi * PLEATS) * 0.11 * fade * flat
}

/** A point on the robe's surface, `offset` metres proud of the cloth. */
const onRobe = (offset: number) => (y: number, phi: number) =>
  robeRadius(Math.max(y, HEM_Y)) + pleat(y, phi) + offset

/** How far the red cloak stands off the robe: close at the shoulder, flared at the hem. */
function cloakGap(y: number): number {
  return y > 10 ? 0.12 + (13.2 - y) * 0.031 : 0.22 + (10 - y) * 0.07
}

/**
 * How far round from the back the cloak reaches at each height, radians.
 *
 * 79 degrees above the hips, so it hangs BEHIND the arms; opening to 113 at
 * the hem, which is what puts a red panel with a fur edge either side of the
 * blue skirt from the front, as in the photograph.
 */
function cloakHalf(y: number): number {
  return y >= 9 ? 1.38 : 1.38 + ((9 - y) / 8) * 0.6
}

const CLOAK_BOTTOM = 1.0
const cloakRadius = (y: number, phi: number) =>
  robeRadius(Math.max(y, HEM_Y)) +
  cloakGap(y) +
  Math.cos(phi * 9) * 0.07 * clamp01((10 - y) / 8)

/** A point on the cloak, in the figure's own space. */
function cloakPoint(y: number, phi: number, offset = 0): [number, number, number] {
  const r = cloakRadius(y, phi) + offset
  return [r * Math.sin(phi), y, r * Math.cos(phi) * CLOAK_DEPTH]
}

/** Where the staff stands: at his right hand, forward of the cloak's edge. */
const STAFF_X = 3.3
const STAFF_Z = -1.5
/** The height his fist closes round it. */
const STAFF_GRIP_Y = 10.3
/** Top of the wooden shaft, where the gold finial starts. */
const STAFF_SHAFT_TOP = 14.3
/** Centre and outer radius of the gold crescent. Its tip clears the hat. */
const CRESCENT_Y = 15.72
const CRESCENT_RADIUS = 0.9

/** The pole frame behind him: two uprights and a bar over his head. */
const SCAFFOLD_X = 2.0
const SCAFFOLD_Z = 2.4
const SCAFFOLD_TOP = 17.6
/**
 * How far below local y = 0 the uprights are driven, WORLD metres. They stand
 * 6.2 m out from the crown, where the bank has fallen about a metre, so the
 * 0.45 m the trestle legs get would leave them hanging.
 */
const SCAFFOLD_SINK_WORLD = 1.4

/* -------------------------------------------------------------------------- */
/* Shapes the primitives cannot make                                           */
/* -------------------------------------------------------------------------- */

type ShellOptions = {
  /** Height of each ring, bottom to top. */
  rows: readonly number[]
  /** Distance from the axis at (`y`, `phi`), before the depth squash. */
  radius: (y: number, phi: number) => number
  /** Front-to-back squash. 1 is round. */
  depth?: number
  /** Angle the sweep is centred on: 0 is his back, `FRONT` his front. */
  centre?: number
  /** Half the sweep at each height, radians. Omit for a closed tube. */
  half?: (y: number) => number
  segments: number
}

/**
 * A sheet of cloth wrapped round the vertical axis: the robe, the cloak, the
 * cape, the hat, and every band of trim that lies on one of them.
 *
 * A lathe cannot do this — it has one radius per height, and cloth has folds,
 * an oval plan and edges that open as they fall.
 */
function shell(options: ShellOptions): BufferGeometry {
  const { rows, radius, segments } = options
  const depth = options.depth ?? 1
  const centre = options.centre ?? 0
  const cols = segments + 1
  const positions = new Float32Array(rows.length * cols * 3)

  for (let i = 0; i < rows.length; i++) {
    const y = rows[i]
    const half = options.half ? options.half(y) : Math.PI
    for (let j = 0; j < cols; j++) {
      const phi = centre - half + (2 * half * j) / segments
      const r = radius(y, phi)
      const at = (i * cols + j) * 3
      positions[at] = r * Math.sin(phi)
      positions[at + 1] = y
      positions[at + 2] = r * Math.cos(phi) * depth
    }
  }

  const index: number[] = []
  for (let i = 0; i < rows.length - 1; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * cols + j
      const b = a + 1
      const c = a + cols
      const d = c + 1
      index.push(a, b, c, b, d, c)
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()

  // A closed tube meets itself along one seam, where the two coincident
  // columns were given different normals. `lumpify` pushes along the normal,
  // so left alone the seam opens into a slit down his back.
  if (!options.half) {
    const normal = geometry.getAttribute('normal') as BufferAttribute
    for (let i = 0; i < rows.length; i++) {
      const first = i * cols
      const last = first + segments
      const nx = normal.getX(first) + normal.getX(last)
      const ny = normal.getY(first) + normal.getY(last)
      const nz = normal.getZ(first) + normal.getZ(last)
      const length = Math.hypot(nx, ny, nz) || 1
      normal.setXYZ(first, nx / length, ny / length, nz / length)
      normal.setXYZ(last, nx / length, ny / length, nz / length)
    }
  }
  return geometry
}

type Point3 = readonly [number, number, number]

/**
 * A round section swept along a path, with its own radius at every point: a
 * sleeve, a lock of beard, a fur edge, the gold wound round the staff.
 */
function tube(path: readonly Point3[], radii: readonly number[] | number, sides: number): BufferGeometry {
  const count = path.length
  const positions = new Float32Array((count * sides + 2) * 3)
  const tangent = new Vector3()
  const normal = new Vector3()
  const binormal = new Vector3()
  const scratch = new Vector3()

  for (let i = 0; i < count; i++) {
    const before = path[Math.max(i - 1, 0)]
    const after = path[Math.min(i + 1, count - 1)]
    tangent.set(after[0] - before[0], after[1] - before[1], after[2] - before[2]).normalize()

    if (i === 0) {
      scratch.set(0, 0, 1)
      if (Math.abs(tangent.dot(scratch)) > 0.9) scratch.set(1, 0, 0)
      normal.crossVectors(tangent, scratch).normalize()
    } else {
      // Carry the previous ring's frame along rather than rebuilding it, or the
      // tube twists wherever the path swings past the reference axis.
      normal.addScaledVector(tangent, -normal.dot(tangent)).normalize()
    }
    binormal.crossVectors(tangent, normal)

    const r = typeof radii === 'number' ? radii : radii[i]
    for (let k = 0; k < sides; k++) {
      const angle = (k / sides) * Math.PI * 2
      const cos = Math.cos(angle) * r
      const sin = Math.sin(angle) * r
      const at = (i * sides + k) * 3
      positions[at] = path[i][0] + normal.x * cos + binormal.x * sin
      positions[at + 1] = path[i][1] + normal.y * cos + binormal.y * sin
      positions[at + 2] = path[i][2] + normal.z * cos + binormal.z * sin
    }
  }

  const startCap = count * sides
  const endCap = startCap + 1
  positions.set(path[0], startCap * 3)
  positions.set(path[count - 1], endCap * 3)

  const index: number[] = []
  for (let i = 0; i < count - 1; i++) {
    for (let k = 0; k < sides; k++) {
      const a = i * sides + k
      const b = i * sides + ((k + 1) % sides)
      const c = a + sides
      const d = b + sides
      index.push(a, b, c, b, d, c)
    }
  }
  for (let k = 0; k < sides; k++) {
    const next = (k + 1) % sides
    index.push(startCap, next, k)
    index.push(endCap, (count - 1) * sides + k, (count - 1) * sides + next)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

/**
 * The crescent on the staff: a disc with a smaller disc bitten out of it,
 * `opening` being the direction the horns point, radians from +x.
 */
function crescent(outer: number, inner: number, bite: number, opening: number, thickness: number): BufferGeometry {
  // Where the two circles cross, as an angle from the opening direction —
  // measured round the outer circle, then round the inner one.
  const outerFrom = Math.acos((outer * outer + bite * bite - inner * inner) / (2 * outer * bite))
  const innerFrom = Math.acos((outer * outer - bite * bite - inner * inner) / (2 * bite * inner))
  const cx = Math.cos(opening) * bite
  const cy = Math.sin(opening) * bite

  const STEPS = 18
  const outline = new Shape()
  for (let i = 0; i <= STEPS; i++) {
    const angle = opening + outerFrom + ((Math.PI * 2 - 2 * outerFrom) * i) / STEPS
    const x = Math.cos(angle) * outer
    const y = Math.sin(angle) * outer
    if (i === 0) outline.moveTo(x, y)
    else outline.lineTo(x, y)
  }
  // Back along the bite, the other way round, to close the horns.
  for (let i = 1; i < STEPS; i++) {
    const angle = opening + (Math.PI * 2 - innerFrom) - ((Math.PI * 2 - 2 * innerFrom) * i) / STEPS
    outline.lineTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner)
  }
  outline.closePath()

  const geometry = new ExtrudeGeometry(outline, { depth: thickness, bevelEnabled: false, steps: 1 })
  geometry.translate(0, 0, -thickness / 2)
  return geometry
}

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
      position: [side * 1.45, (BODY.platformTop + BODY.legTop) / 2, 1.0],
      rotation: [-0.1, 0, side * -0.06],
      lump: 0.06,
    })
  }
  // Ladder rungs between the two back posts.
  for (let i = 0; i < 4; i++) {
    const height = BODY.platformTop + 0.9 + i * 1.5
    frame.add(new BoxGeometry(3.1, 0.1, 0.1), PALETTE.bamboo, {
      position: [0, height + wobble(0.07), 1.0],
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
      frame.add(new BoxGeometry(0.1, 0.1, FRAME_RADIUS * 2.0), PALETTE.bamboo, {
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

  // Central mast up through the body, and the spar across the shoulders.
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

  // ------------------------------------------------ what the boots stand on
  //
  // The robe's hem is 4.4 m out in front of the mast and the toes of the boots
  // show under it, well forward of the trestle ring. Two toe boards carry them,
  // and an outrigger carries the foot of the staff, which stands 7.2 m from the
  // axis — past the island's waterline on that side, measured, so it CANNOT
  // stand on soil. All three are at trestle height, clear of the ground band
  // the island tests police.
  for (const side of [-1, 1]) {
    frame.add(new BoxGeometry(0.95, 0.12, 2.2), PALETTE.timber, {
      position: [side * 0.8, BODY.platformTop - 0.07, -1.65],
      rotation: [0, wobble(0.03), 0],
      lump: 0.04,
    })
  }
  frame.add(new BoxGeometry(2.5, 0.12, 0.45), PALETTE.timber, {
    position: [2.45, BODY.platformTop - 0.07, -1.3],
    rotation: [0, 0.22, 0],
    lump: 0.04,
  })
  frame.add(new BoxGeometry(0.6, 0.1, 0.6), PALETTE.timber, {
    position: [STAFF_X, BODY.platformTop - 0.01, STAFF_Z],
    rotation: [0, wobble(0.2), 0],
  })

  // ------------------------------------------------------- the pole frame
  //
  // The real figure stands against a goalpost of poles: two uprights and a bar
  // over his head. In the photograph the uprights stand wide of him; here they
  // cannot, because he is wider than the island he stands on and a pole wide of
  // his cloak would be standing in the boat lane. So they stand BEHIND him, 4 m
  // either side of the mast, where there is soil — you see them rise past his
  // shoulders to the bar, which is free to overhang.
  const scaffoldSink = SCAFFOLD_SINK_WORLD / EFFIGY_SCALE
  for (const side of [-1, 1]) {
    frame.add(
      new CylinderGeometry(0.07, 0.085, SCAFFOLD_TOP + scaffoldSink, 6),
      PALETTE.scaffold,
      {
        position: [side * SCAFFOLD_X, (SCAFFOLD_TOP - scaffoldSink) / 2, SCAFFOLD_Z],
        rotation: [0, 0, wobble(0.004)],
      },
    )
    // A knee brace up to the bar.
    frame.add(new CylinderGeometry(0.05, 0.05, 2.02, 5), PALETTE.scaffold, {
      position: [side * (SCAFFOLD_X + 0.65), SCAFFOLD_TOP - 0.92, SCAFFOLD_Z],
      rotation: [0, 0, side * -0.698],
    })
    // And a tie back to the mast at shoulder height, which is what he leans on.
    frame.add(new BoxGeometry(0.1, 0.1, 2.1), PALETTE.bamboo, {
      position: [side * (SCAFFOLD_X - 0.5), 12.5, SCAFFOLD_Z - 0.9],
      rotation: [0, side * 0.507, 0],
      lump: 0.03,
    })
    frame.add(new TorusGeometry(0.13, 0.04, 5, 8), PALETTE.rope, {
      position: [side * SCAFFOLD_X, 12.5, SCAFFOLD_Z],
      rotation: [Math.PI / 2, 0, 0],
    })
  }
  // The bar. A little off-centre and not quite level, as it is in the picture.
  frame.add(new CylinderGeometry(0.065, 0.065, 8.6, 6), PALETTE.scaffold, {
    position: [0.3, SCAFFOLD_TOP - 0.15, SCAFFOLD_Z],
    rotation: [0, 0, Math.PI / 2 + 0.012],
  })

  /* ---------------------------------------------------------------- boots */

  // Brown boots, and only the toes of them: the hem hangs to within 0.4 unit-m
  // of the trestle, so what shows from the walkway is a pair of toe caps poking
  // out from under the fur. One is a size bigger — it is still a home-made pair.
  for (const side of [-1, 1]) {
    const size = side > 0 ? 1 : 0.94
    cloth.add(new CylinderGeometry(0.42 * size, 0.5 * size, 0.7, 9), PALETTE.boot, {
      position: [side * 0.8, BODY.platformTop + 0.5, -1.5],
      lump: 0.03,
    })
    cloth.add(new SphereGeometry(0.55 * size, 10, 8), PALETTE.boot, {
      position: [side * 0.8, BODY.platformTop + 0.32, -1.95],
      scale: [0.85, 0.62, 1.35],
      rotation: [0, side * -0.12, 0],
      lump: 0.03,
    })
  }

  /* ----------------------------------------------------------------- robe */

  // THE ROBE. Royal-blue velvet from the neck to the hem in one piece — not a
  // jacket and trousers, which is the single biggest difference from the suit
  // this figure used to wear. Everything else on the torso is trim laid on it.
  const robeRows = ROBE_PROFILE.map((point) => point[0])
  cloth.add(
    shell({ rows: robeRows, radius: onRobe(0), depth: ROBE_DEPTH, segments: ROBE_SEGMENTS }),
    PALETTE.robe,
    { lump: 0.05 },
  )
  // The underside, so a viewer on the walkway looking up under the hem sees a
  // shadowed lining and the trestle below it, not the inside of a hollow cone.
  cloth.add(new CylinderGeometry(3.2, 3.2, 0.06, 30), PALETTE.robeShade, {
    position: [0, HEM_Y + 0.22, 0],
    scale: [1, 1, ROBE_DEPTH],
  })

  // White fur round the hem, and a gold braid lying on the velvet above it.
  const furRows = [HEM_Y - 0.14, HEM_Y + 0.04, HEM_Y + 0.3, HEM_Y + 0.5]
  cloth.add(
    shell({
      rows: furRows,
      radius: (y, phi) =>
        onRobe(0.05)(y, phi) + 0.13 * Math.sin(clamp01((y - furRows[0]) / 0.64) * Math.PI),
      depth: ROBE_DEPTH,
      segments: ROBE_SEGMENTS,
    }),
    PALETTE.fur,
    { lump: 0.04 },
  )
  for (const y of [HEM_Y + 0.52, HEM_Y + 0.86]) {
    cloth.add(
      shell({
        rows: [y, y + 0.12, y + 0.24],
        radius: onRobe(0.06),
        depth: ROBE_DEPTH,
        segments: ROBE_SEGMENTS,
      }),
      PALETTE.gold,
    )
  }

  // The white panel down the front, neck to hem, piped in gold on both edges
  // with a finer gold line inside each. It is what makes the figure read as
  // this year's Pappanji from the bridge, before any other detail resolves.
  const bandRows = [HEM_Y + 0.5, ...robeRows.filter((y) => y > HEM_Y + 0.6 && y < 13.3), 13.3]
  const BAND_HALF = 0.21
  cloth.add(
    shell({
      rows: bandRows,
      radius: onRobe(0.05),
      depth: ROBE_DEPTH,
      centre: FRONT,
      half: () => BAND_HALF,
      segments: 4,
    }),
    PALETTE.band,
    { lump: 0.02 },
  )
  for (const side of [-1, 1]) {
    for (const piping of [
      { at: BAND_HALF + 0.022, half: 0.03 },
      { at: BAND_HALF - 0.075, half: 0.012 },
    ]) {
      cloth.add(
        shell({
          rows: bandRows,
          radius: onRobe(0.08),
          depth: ROBE_DEPTH,
          centre: FRONT + side * piping.at,
          half: () => piping.half,
          segments: 1,
        }),
        PALETTE.gold,
      )
    }
  }

  // The belt: tan leather with a gold rim top and bottom, and a round gold
  // buckle a metre across.
  const beltY = BODY.bellyY
  cloth.add(
    shell({
      rows: [beltY - 0.3, beltY, beltY + 0.3],
      radius: onRobe(0.09),
      depth: ROBE_DEPTH,
      segments: 36,
    }),
    PALETTE.belt,
  )
  for (const y of [beltY - 0.37, beltY + 0.29]) {
    cloth.add(
      shell({ rows: [y, y + 0.08], radius: onRobe(0.12), depth: ROBE_DEPTH, segments: 36 }),
      PALETTE.gold,
    )
  }
  const buckleZ = -(robeRadius(beltY) + 0.09) * ROBE_DEPTH
  cloth.add(new CylinderGeometry(0.52, 0.52, 0.14, 20), PALETTE.gold, {
    position: [0, beltY, buckleZ - 0.07],
    rotation: [Math.PI / 2, 0, 0],
  })
  cloth.add(new CylinderGeometry(0.37, 0.37, 0.18, 16), PALETTE.goldDark, {
    position: [0, beltY, buckleZ - 0.09],
    rotation: [Math.PI / 2, 0, 0],
  })
  cloth.add(new SphereGeometry(0.17, 10, 8), PALETTE.gold, {
    position: [0, beltY, buckleZ - 0.18],
    scale: [1, 1, 0.6],
  })
  // Eight studs round the buckle's face: the ornament, at the size it reads.
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2
    cloth.add(new SphereGeometry(0.05, 6, 5), PALETTE.gold, {
      position: [Math.cos(angle) * 0.27, beltY + Math.sin(angle) * 0.27, buckleZ - 0.19],
    })
  }

  /* ---------------------------------------------------------------- cloak */

  // THE RED CLOAK, worn over the robe and open down the front. It hangs behind
  // the arms and flares at the hem, so from the bridge it shows as a red panel
  // with a white fur edge either side of the blue skirt.
  const cloakRows = [CLOAK_BOTTOM, 1.6, 2.6, 4, 5.5, 7, 8.5, 10, 11.5, 12.6, 13.2]
  cloth.add(
    shell({
      rows: cloakRows,
      radius: cloakRadius,
      depth: CLOAK_DEPTH,
      half: cloakHalf,
      segments: 30,
    }),
    PALETTE.cloak,
    { lump: 0.06 },
  )
  // Fur down both open edges, and along the bottom.
  for (const side of [-1, 1]) {
    cloth.add(
      tube(
        cloakRows.map((y) => cloakPoint(y, side * cloakHalf(y), 0.04)),
        cloakRows.map((y) => 0.12 + 0.11 * clamp01((12 - y) / 10)),
        6,
      ),
      PALETTE.fur,
      { lump: 0.04 },
    )
  }
  const cloakHem: [number, number, number][] = []
  for (let i = 0; i <= 30; i++) {
    const half = cloakHalf(CLOAK_BOTTOM)
    cloakHem.push(cloakPoint(CLOAK_BOTTOM, -half + (2 * half * i) / 30, 0.04))
  }
  cloth.add(tube(cloakHem, 0.23, 6), PALETTE.fur, { lump: 0.04 })

  // The shoulder cape: the same red, over both shoulders, open at the throat
  // where the beard falls through it, with fur round its lower edge.
  const CAPE_GAP = 0.42
  const capeProfile: readonly (readonly [number, number])[] = [
    [12.55, 2.9],
    [12.75, 2.86],
    [13.2, 2.45],
    [13.6, 1.55],
    [13.85, 0.9],
  ]
  const capeRadius = (y: number): number => {
    for (let i = 1; i < capeProfile.length; i++) {
      const [y1, r1] = capeProfile[i]
      if (y <= y1) {
        const [y0, r0] = capeProfile[i - 1]
        return r0 + ((r1 - r0) * clamp01((y - y0) / (y1 - y0)))
      }
    }
    return capeProfile[capeProfile.length - 1][1]
  }
  const CAPE_DEPTH = 0.7
  cloth.add(
    shell({
      rows: capeProfile.map((point) => point[0]),
      radius: capeRadius,
      depth: CAPE_DEPTH,
      half: () => Math.PI - CAPE_GAP,
      segments: 30,
    }),
    PALETTE.cloak,
    { lump: 0.04 },
  )
  const capePoint = (y: number, phi: number, offset: number): [number, number, number] => {
    const r = capeRadius(y) + offset
    return [r * Math.sin(phi), y, r * Math.cos(phi) * CAPE_DEPTH]
  }
  const capeRim: [number, number, number][] = []
  for (let i = 0; i <= 32; i++) {
    const half = Math.PI - CAPE_GAP
    capeRim.push(capePoint(12.52, -half + (2 * half * i) / 32, 0.03))
  }
  cloth.add(tube(capeRim, 0.2, 6), PALETTE.fur, { lump: 0.04 })
  for (const side of [-1, 1]) {
    cloth.add(
      tube(
        capeProfile.map((point) => capePoint(point[0], side * (Math.PI - CAPE_GAP), 0.03)),
        [0.2, 0.19, 0.17, 0.14, 0.1],
        6,
      ),
      PALETTE.fur,
      { lump: 0.03 },
    )
  }

  /* ----------------------------------------------------------------- arms */

  // BOTH ARMS DOWN. The suit held its arms straight out, one raised; this
  // figure stands like a man, with his right hand closed round a staff and his
  // left hanging open at his side. His right is +x — the model faces -z — which
  // is the viewer's LEFT from the bridge, where the staff is in the photograph.
  // The sleeves start UNDER the shoulder cape, which is what hides their tops.
  const sleeveY = BODY.shoulderY - 0.75

  // His left arm: straight down and a little out, into a wide fur cuff.
  cloth.add(
    tube(
      [
        [-1.6, sleeveY, -0.1],
        [-2.3, 11.95, -0.15],
        [-2.78, 10.6, -0.25],
        [-3.02, 8.9, -0.4],
      ],
      [0.66, 0.7, 0.66, 0.82],
      10,
    ),
    PALETTE.robe,
    { lump: 0.04 },
  )
  cloth.add(
    tube(
      [
        [-3.0, 9.12, -0.39],
        [-3.02, 8.98, -0.4],
      ],
      0.86,
      10,
    ),
    PALETTE.gold,
  )
  cloth.add(
    tube(
      [
        [-3.02, 8.95, -0.4],
        [-3.05, 8.7, -0.42],
        [-3.07, 8.42, -0.44],
      ],
      [0.9, 0.96, 0.9],
      10,
    ),
    PALETTE.fur,
    { lump: 0.04 },
  )
  // The open hand: a palm, four fingers a little spread, and a thumb. Over a
  // metre long at this scale, as it is in the photograph.
  cloth.add(new SphereGeometry(0.5, 10, 8), PALETTE.skin, {
    position: [-3.1, 7.9, -0.46],
    scale: [0.62, 1.1, 0.74],
    lump: 0.02,
  })
  for (let i = 0; i < 4; i++) {
    const spread = i - 1.5
    cloth.add(new CapsuleGeometry(0.105, 0.5 - Math.abs(spread) * 0.07, 3, 6), PALETTE.skin, {
      position: [-3.13, 7.18 + Math.abs(spread) * 0.03, -0.46 + spread * 0.21],
      rotation: [spread * 0.1, 0, 0.05],
    })
  }
  cloth.add(new CapsuleGeometry(0.11, 0.34, 3, 6), PALETTE.skin, {
    position: [-3.0, 7.7, -0.9],
    rotation: [-0.55, 0, 0],
  })

  // His right arm: down to the elbow, then forward to the staff.
  cloth.add(
    tube(
      [
        [1.6, sleeveY, -0.1],
        [2.35, 11.95, -0.1],
        [2.8, 10.75, -0.15],
        [3.05, 10.45, -0.75],
        [3.2, 10.35, -1.12],
      ],
      [0.66, 0.7, 0.68, 0.62, 0.56],
      10,
    ),
    PALETTE.robe,
    { lump: 0.04 },
  )
  // The bell of the sleeve, hanging from the bent forearm, with its fur edge.
  cloth.add(
    tube(
      [
        [3.0, 10.4, -0.72],
        [3.0, 9.6, -0.7],
        [3.0, 8.85, -0.68],
      ],
      [0.6, 0.74, 0.84],
      10,
    ),
    PALETTE.robe,
    { lump: 0.04 },
  )
  cloth.add(
    tube(
      [
        [3.0, 8.88, -0.68],
        [3.0, 8.62, -0.68],
        [3.0, 8.36, -0.68],
      ],
      [0.88, 0.94, 0.88],
      10,
    ),
    PALETTE.fur,
    { lump: 0.04 },
  )
  cloth.add(
    tube(
      [
        [3.2, 10.35, -1.02],
        [3.24, 10.33, -1.2],
      ],
      [0.6, 0.62],
      10,
    ),
    PALETTE.fur,
    { lump: 0.03 },
  )
  // The fist, fingers wrapped round the front of the shaft.
  cloth.add(new SphereGeometry(0.42, 10, 8), PALETTE.skin, {
    position: [STAFF_X, STAFF_GRIP_Y, STAFF_Z + 0.1],
    scale: [1, 0.95, 0.95],
    lump: 0.02,
  })
  for (let i = 0; i < 4; i++) {
    cloth.add(new CapsuleGeometry(0.09, 0.36, 3, 6), PALETTE.skin, {
      position: [STAFF_X - 0.02, STAFF_GRIP_Y - 0.21 + i * 0.14, STAFF_Z - 0.2],
      rotation: [0, 0, Math.PI / 2],
    })
  }
  cloth.add(new CapsuleGeometry(0.1, 0.28, 3, 6), PALETTE.skin, {
    position: [STAFF_X - 0.3, STAFF_GRIP_Y + 0.12, STAFF_Z - 0.1],
    rotation: [0.5, 0, 0.3],
  })

  /* ---------------------------------------------------------------- staff */

  // THE STAFF: a brown shaft wound with a gold lattice, a gold finial, and a
  // crescent moon standing a little higher than the hat. It is in the CLOTH
  // geometry, not the frame, so it burns with him rather than being left
  // standing alone over the embers.
  const staffFoot = BODY.platformTop
  cloth.add(new CylinderGeometry(0.1, 0.12, STAFF_SHAFT_TOP - staffFoot, 8), PALETTE.staff, {
    position: [STAFF_X, (STAFF_SHAFT_TOP + staffFoot) / 2, STAFF_Z],
  })
  // Two helices wound opposite ways make the diamonds.
  for (const hand of [-1, 1]) {
    const winding: [number, number, number][] = []
    const TURNS = 9
    const STEPS = TURNS * 8
    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS
      const angle = hand * t * TURNS * Math.PI * 2
      winding.push([
        STAFF_X + Math.cos(angle) * 0.13,
        staffFoot + 0.3 + t * (STAFF_SHAFT_TOP - staffFoot - 0.5),
        STAFF_Z + Math.sin(angle) * 0.13,
      ])
    }
    cloth.add(tube(winding, 0.03, 3), PALETTE.gold)
  }
  // The finial: a collar, a knop, a neck and a bead under the moon.
  cloth.add(new CylinderGeometry(0.2, 0.24, 0.2, 10), PALETTE.gold, {
    position: [STAFF_X, STAFF_SHAFT_TOP - 0.05, STAFF_Z],
  })
  cloth.add(new SphereGeometry(0.27, 10, 8), PALETTE.gold, {
    position: [STAFF_X, STAFF_SHAFT_TOP + 0.22, STAFF_Z],
    scale: [1, 1.15, 1],
  })
  cloth.add(new CylinderGeometry(0.1, 0.2, 0.3, 8), PALETTE.goldDark, {
    position: [STAFF_X, STAFF_SHAFT_TOP + 0.55, STAFF_Z],
  })
  cloth.add(new SphereGeometry(0.15, 8, 6), PALETTE.gold, {
    position: [STAFF_X, CRESCENT_Y - CRESCENT_RADIUS + 0.02, STAFF_Z],
  })
  // The crescent faces the walkway, horns up and to his left.
  const CRESCENT_OPENING = 2.26
  cloth.add(crescent(CRESCENT_RADIUS, 0.76, 0.36, CRESCENT_OPENING, 0.18), PALETTE.gold, {
    position: [STAFF_X, CRESCENT_Y, STAFF_Z],
  })
  cloth.add(new OctahedronGeometry(0.2), PALETTE.gold, {
    position: [
      STAFF_X + Math.cos(CRESCENT_OPENING) * 0.36,
      CRESCENT_Y + Math.sin(CRESCENT_OPENING) * 0.36,
      STAFF_Z,
    ],
    scale: [1, 1.25, 0.5],
  })

  /* ----------------------------------------------------------- neck, head */

  const HEAD_Z = -0.25
  cloth.add(new CylinderGeometry(0.45, 0.55, 0.9, 10), PALETTE.skinShade, {
    position: [0, 14.0, HEAD_Z + 0.1],
  })
  cloth.add(new SphereGeometry(BODY.headRadius, 18, 14), PALETTE.skin, {
    position: [0, BODY.headY, HEAD_Z],
    scale: [0.95, 1.08, 1],
    lump: 0.02,
  })

  // Nose and two red cheeks.
  cloth.add(new SphereGeometry(0.17, 9, 7), PALETTE.cheek, {
    position: [0, BODY.headY - 0.08, HEAD_Z - 0.82],
    scale: [0.95, 1.1, 1.1],
  })
  for (const side of [-1, 1]) {
    cloth.add(new SphereGeometry(0.2, 8, 6), PALETTE.cheek, {
      position: [side * 0.42, BODY.headY - 0.17, HEAD_Z - 0.64],
      scale: [1, 0.85, 0.6],
    })
  }

  // Eyes under white brows.
  for (const side of [-1, 1]) {
    cloth.add(new SphereGeometry(0.1, 8, 6), PALETTE.eyeWhite, {
      position: [side * 0.29, BODY.headY + 0.12, HEAD_Z - 0.71],
      scale: [1.15, 1, 0.6],
    })
    cloth.add(new SphereGeometry(0.055, 7, 5), PALETTE.pupil, {
      position: [side * 0.29, BODY.headY + 0.115, HEAD_Z - 0.77],
      scale: [1, 1, 0.6],
    })
    cloth.add(new CapsuleGeometry(0.07, 0.26, 3, 6), PALETTE.hair, {
      position: [side * 0.31, BODY.headY + 0.27, HEAD_Z - 0.75],
      rotation: [0, 0, Math.PI / 2 - side * 0.14],
      lump: 0.02,
    })
  }

  // THE MOUSTACHE: two long white sweeps from under the nose out past the
  // corners of the mouth.
  for (const side of [-1, 1]) {
    cloth.add(
      tube(
        [
          [side * 0.05, BODY.headY - 0.31, HEAD_Z - 0.85],
          [side * 0.4, BODY.headY - 0.37, HEAD_Z - 0.87],
          [side * 0.78, BODY.headY - 0.6, HEAD_Z - 0.73],
          [side * 0.97, BODY.headY - 0.88, HEAD_Z - 0.6],
        ],
        [0.15, 0.19, 0.13, 0.04],
        7,
      ),
      PALETTE.hair,
      { lump: 0.03 },
    )
  }
  cloth.add(new BoxGeometry(0.26, 0.07, 0.1), PALETTE.mouth, {
    position: [0, BODY.headY - 0.5, HEAD_Z - 0.77],
  })

  // THE BEARD. Long, white and wavy, from the jaw to the middle of the chest:
  // two masses under the chin for body, then nine locks fanned over them, the
  // middle one longest. Alternate locks are a shade greyer, which is what makes
  // it read as hair rather than as one white bib.
  cloth.add(new SphereGeometry(0.8, 12, 9), PALETTE.hair, {
    position: [0, 14.2, HEAD_Z - 0.5],
    scale: [1.2, 1, 0.7],
    lump: 0.05,
  })
  cloth.add(new SphereGeometry(0.62, 10, 8), PALETTE.hairShade, {
    position: [0, 13.3, -1.12],
    scale: [1.1, 1.4, 0.5],
    lump: 0.05,
  })
  for (let k = -4; k <= 4; k++) {
    const u = k / 4
    const startX = u * 0.78
    const startZ = HEAD_Z - Math.sqrt(Math.max(0.64 - startX * startX, 0)) * 0.85
    const startY = 14.55 - Math.abs(u) * 0.08
    const length = 2.65 - u * u * 1.5
    const endY = startY - length
    const endX = u * 0.42
    // The chest under the lock's tip, so it lies on the robe instead of in it.
    const chestZ = -robeRadius(Math.min(endY, 13.0)) * ROBE_DEPTH - 0.14
    const wave = (i: number) => Math.sin(k * 1.7 + i * 1.9) * 0.07
    const thickness = 1 - Math.abs(u) * 0.25
    cloth.add(
      tube(
        [
          [startX, startY, startZ - 0.05],
          [startX * 0.95 + wave(1), startY - length * 0.3, Math.min(startZ - 0.3, -1.25)],
          [startX * 0.75 + endX * 0.25 + wave(2), startY - length * 0.68, chestZ - 0.1],
          [endX + wave(3), endY, chestZ],
        ],
        [0.34 * thickness, 0.4 * thickness, 0.28 * thickness, 0.06],
        6,
      ),
      k % 2 === 0 ? PALETTE.hair : PALETTE.hairShade,
      { lump: 0.04 },
    )
  }

  // White hair: a puff over each ear, a mass behind, and a length down the
  // back of the neck onto the cape.
  for (const side of [-1, 1]) {
    cloth.add(new SphereGeometry(0.4, 9, 7), PALETTE.hair, {
      position: [side * 0.8, BODY.headY - 0.1, HEAD_Z + 0.1],
      scale: [0.7, 1.2, 1],
      lump: 0.04,
    })
  }
  cloth.add(new SphereGeometry(0.78, 11, 8), PALETTE.hair, {
    position: [0, BODY.headY - 0.2, HEAD_Z + 0.6],
    scale: [1.05, 1.15, 0.9],
    lump: 0.05,
  })
  cloth.add(new SphereGeometry(0.6, 10, 7), PALETTE.hairShade, {
    position: [0, 14.1, HEAD_Z + 0.7],
    scale: [1.2, 1.2, 0.7],
    lump: 0.05,
  })

  /* ------------------------------------------------------------------ hat */

  // THE RED CAP: a soft, round-topped cap with a white fur band on the brow.
  // Built upright, then tilted as a unit, because nobody puts a hat on straight.
  cloth.push({
    position: [0, BODY.hatBrimY, HEAD_Z + 0.03],
    rotation: [-0.05, 0.1, 0.06],
  })
  cloth.add(
    shell({
      rows: [-0.1, -0.03, 0.06, 0.12],
      radius: (y) => 0.89 + 0.08 * Math.sin(clamp01((y + 0.1) / 0.22) * Math.PI),
      segments: 18,
    }),
    PALETTE.fur,
    { lump: 0.03 },
  )
  const capProfile: readonly (readonly [number, number])[] = [
    [0.08, 0.89],
    [0.32, 0.93],
    [0.56, 0.88],
    [0.74, 0.7],
    [0.85, 0.42],
    [BODY.hatTop - BODY.hatBrimY, 0.03],
  ]
  cloth.add(
    shell({
      rows: capProfile.map((point) => point[0]),
      radius: (y) => {
        for (let i = 1; i < capProfile.length; i++) {
          const [y1, r1] = capProfile[i]
          if (y <= y1 + 1e-9) {
            const [y0, r0] = capProfile[i - 1]
            return r0 + (r1 - r0) * clamp01((y - y0) / (y1 - y0))
          }
        }
        return 0.03
      },
      segments: 18,
    }),
    PALETTE.hat,
    { lump: 0.03 },
  )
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
        // The robe keeps its blue after dark. The island floodlights are warm,
        // and a warm lamp has almost no blue in it to give back, so a royal
        // blue cloth lit only by them reads as black from the walkway. Real
        // velvet under real floodlights is rescued by the camera's white
        // balance; here the saturated blue is given a little of its own colour
        // instead. Weighted by how blue the fragment is, so fur, gold, skin,
        // bamboo and the red cloak are untouched, and it is taken from
        // diffuseColor AFTER the char mix, so burnt cloth goes dark as before.
        float robeBlue = clamp(
          (diffuseColor.b - max(diffuseColor.r, diffuseColor.g)) * 2.5, 0.0, 1.0);
        totalEmissiveRadiance += diffuseColor.rgb * robeBlue * 0.42;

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
   * back strut, 6.45 m, directly behind him. He faces (24 degrees off) the
   * opening camera, so "behind him" is north-west, toward the island's broad
   * west end — which is why this is larger than `baseRadius` and still on
   * soil, and why he cannot turn square to the camera (`PAPPANJI_SOIL_TURN`).
   * If the figure is ever re-aimed, THIS is the number that has to be
   * re-checked against the island, because it is the only part of the footing
   * that is not radially symmetric.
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
   * The widest the figure gets at ANY height: the fur edge of the cloak at its
   * hem, 8.9 m from the axis and 2 m above the soil. It overhangs the canal on
   * both sides — the island is 13 m across and he is 17 — but it does so in the
   * air, above anything on the water. Use `baseRadius` for anything on the
   * ground and `silhouetteRadiusAt` for anything that cares how wide he is at a
   * particular height, which is most things: he tapers to 4 m at the belt.
   */
  silhouetteRadius:
    (ROBE_PROFILE[0][1] + cloakGap(CLOAK_BOTTOM) + 0.07 + 0.27) * EFFIGY_SCALE,
  /**
   * Half-width of the figure at `y` metres above his soles, cloak and arms
   * included. A cone, not a cylinder: the hem is more than twice the belt.
   */
  silhouetteRadiusAt(y: number): number {
    const unitY = y / EFFIGY_SCALE
    if (unitY > BODY.shoulderY) return BODY.radius.head * EFFIGY_SCALE * 1.2
    // The cloak below the hips, the sleeves and the cape above them.
    const cloak = robeRadius(Math.max(unitY, HEM_Y)) + cloakGap(unitY) + 0.34
    const arms = unitY > 7 ? 3.75 : 0
    return Math.max(cloak, arms) * EFFIGY_SCALE
  },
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
   * `brimY` is the fur band on the brow, `topY` is the crown of the red cap.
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
   * The staff in his right hand, local metres: where it stands, where his fist
   * closes round it, and the tip of the crescent — the highest point of the
   * figure, a hand's breadth above the cap.
   */
  staff: {
    x: STAFF_X * EFFIGY_SCALE,
    z: STAFF_Z * EFFIGY_SCALE,
    footY: BODY.platformTop * EFFIGY_SCALE,
    gripY: STAFF_GRIP_Y * EFFIGY_SCALE,
    topY: (CRESCENT_Y + CRESCENT_RADIUS) * EFFIGY_SCALE,
  },

  /**
   * The pole frame behind him: where its two uprights stand, and the height of
   * the bar across them. The uprights are the only part of the figure, other
   * than the trestle, that is driven into the soil.
   */
  scaffold: {
    uprights: [
      [SCAFFOLD_X * EFFIGY_SCALE, 0, SCAFFOLD_Z * EFFIGY_SCALE],
      [-SCAFFOLD_X * EFFIGY_SCALE, 0, SCAFFOLD_Z * EFFIGY_SCALE],
    ] as const,
    barY: (SCAFFOLD_TOP - 0.15) * EFFIGY_SCALE,
    sinkY: -SCAFFOLD_SINK_WORLD,
  },

  /**
   * How high a light has to reach to cover the whole figure, local metres.
   * The hat plus a metre of air, so an uplight's cone does not clip the crown.
   */
  lightTo: EFFIGY_HEIGHT + 1,

  /**
   * Horizontal half-extent to budget for in the water reflection, metres.
   * The hem of the cloak, which is the widest thing on him now that his arms
   * are at his sides.
   */
  reflectionRadius:
    (ROBE_PROFILE[0][1] + cloakGap(CLOAK_BOTTOM) + 0.07 + 0.27) * EFFIGY_SCALE,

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
