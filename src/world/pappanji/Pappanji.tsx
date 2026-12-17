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
import { BODY, EFFIGY_HEIGHT, burnStateAt } from './burn'
import ClubEffigies from './clubEffigies'
import Fire from './Fire'
import Smoke from './Smoke'
import { IDLE_T, liveSequenceSeconds, useMidnightSequence } from './midnightSequence'
import { PAPPANJI_SITE, PAPPANJI_SITE_YAW } from '../stage/site'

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
 * Which way he faces, in radians about y. The figure is modelled facing -z at
 * yaw 0, and `PAPPANJI_SITE_YAW` turns him to face the stage — which is to say,
 * to face the crowd standing between the two, with the water and the fireworks
 * behind him. The extra 0.21 rad is the hand-built tilt that was always here:
 * nobody raises a 16 m effigy on a compass bearing, it goes up whichever way
 * the ropes ran.
 */
export const PAPPANJI_FACING = PAPPANJI_SITE_YAW + 0.21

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
function createBuilder(lumpScale: number) {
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
      // Fixed bounds: the effigy never leaves this sphere, and recomputing them
      // after the collapse transform would be wasted work.
      merged.boundingSphere = new Sphere(new Vector3(0, 8, 0), 13)
      parts.length = 0
      return merged
    },
  }
}

/** The palette. A dark suit, a pale shirt, white hair — a generic old man. */
const PALETTE = {
  suit: '#2b3350',
  suitShade: '#232a42',
  shirt: '#e6e0cf',
  tie: '#8d2433',
  skin: '#d9ad8d',
  skinShade: '#c7937a',
  cheek: '#c2715f',
  hair: '#eae7e0',
  eyeWhite: '#f3f1ea',
  pupil: '#241f26',
  mouth: '#3a2222',
  hat: '#1e1b19',
  hatBand: '#564334',
  boot: '#231f1d',
  glove: '#d9d2c2',
  button: '#15181f',
  bamboo: '#9c7d47',
  timber: '#6d5433',
  rope: '#b9a071',
} as const

/**
 * Build the whole figure. Two geometries come back:
 *
 * - `cloth`, everything made of fabric and stuffing. This is what chars, burns
 *   through and finally disappears.
 * - `frame`, the bamboo and timber it is built on. This chars but survives, so
 *   there is something left to smoulder once the cloth has gone — which is what
 *   is actually standing on Parade Ground at one in the morning.
 */
function buildEffigy(seed: number): { cloth: BufferGeometry; frame: BufferGeometry } {
  const rng = createRng(seed)

  /** Small deterministic wobble, in radians or metres. Nothing is square. */
  const wobble = (amount: number) => (rng() - 0.5) * 2 * amount

  const cloth = createBuilder(1)
  const frame = createBuilder(0.25)

  /* ---------------------------------------------------------------- frame */

  // Timber platform the feet stand on.
  frame.add(new CylinderGeometry(3.4, 3.8, 0.8, 12), PALETTE.timber, {
    position: [0, BODY.platformTop / 2, 0],
    lump: 0.05,
  })

  // Four corner poles leaning inward, lashed with cross braces — the frame you
  // can see at the base of the real thing before the cloth starts.
  const POLE_TOP = 4.6
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 4 + wobble(0.05)
    const base = 3.1
    const lean = 0.42
    frame.add(new CylinderGeometry(0.1, 0.14, POLE_TOP, 7), PALETTE.bamboo, {
      position: [
        Math.cos(angle) * (base - lean / 2),
        BODY.platformTop + POLE_TOP / 2,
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
      frame.add(new BoxGeometry(0.1, 0.1, 4.3), PALETTE.bamboo, {
        position: [Math.cos(angle) * 2.1, height + wobble(0.09), Math.sin(angle) * 2.1],
        rotation: [0, -angle + wobble(0.03), wobble(0.025)],
        lump: 0.06,
      })
    }
  }

  // Diagonal braces, deliberately not matching.
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI * 2 + 0.4
    frame.add(new CylinderGeometry(0.07, 0.07, 3.6, 6), PALETTE.bamboo, {
      position: [Math.cos(angle) * 2.9, 2.7, Math.sin(angle) * 2.9],
      rotation: [0, -angle, 0.55 + wobble(0.1)],
      lump: 0.05,
    })
  }

  // Rope lashings at the joints.
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 4
    for (const height of [1.9, 3.8]) {
      frame.add(new TorusGeometry(0.17, 0.045, 5, 8), PALETTE.rope, {
        position: [Math.cos(angle) * 2.95, height, Math.sin(angle) * 2.95],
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

  /* ----------------------------------------------------------------- arms */

  // Straight out, with a droop — and not at the same angle on both sides.
  const armAngles = [Math.PI / 2 + 0.2, -(Math.PI / 2 + 0.15)] as const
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
  cloth.add(new CylinderGeometry(1.42, 1.52, EFFIGY_HEIGHT - BODY.hatBrimY, 16), PALETTE.hat, {
    position: [0, (EFFIGY_HEIGHT - BODY.hatBrimY) / 2, 0],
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

    // Flicker: two incommensurate sines plus a faster tremor, so it never
    // settles into a visible rhythm.
    const flicker =
      0.74 +
      0.16 * Math.sin(time * 11.3) +
      0.1 * Math.sin(time * 27.1 + 1.7) +
      0.06 * Math.sin(time * 43.7 + 0.3)

    // Dimmed in daylight so a preview at noon is not blown out, but never off:
    // it is a real fire.
    const dayScale = 0.45 + 0.55 * night
    light.intensity = burn.lightIntensity * flicker * 2600 * dayScale
    light.distance = 95
    // Rides up with the flames, then sinks into the pile.
    light.position.y = 2 + burn.fireTop * 0.42
    // Orange while it flames, deep red once it is only embers.
    const toEmber = burn.fireIntensity < 0.2 ? 1 - burn.fireIntensity / 0.2 : 0
    light.color.setRGB(1, 0.52 - toEmber * 0.26, 0.2 - toEmber * 0.16)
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
