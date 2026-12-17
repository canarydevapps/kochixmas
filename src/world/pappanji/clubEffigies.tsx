import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Euler,
  Matrix4,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  SphereGeometry,
  Sphere,
  Vector3,
  type InstancedMesh,
} from 'three'
import { createRng } from '../layout'
import { EFFIGY_HEIGHT, burnStateAt } from './burn'
import { IDLE_T, liveSequenceSeconds } from './midnightSequence'
import { CLUB_SITES } from '../stage/site'

/**
 * clubEffigies.tsx — the other few dozen Pappanjis.
 *
 * The big one at Parade Ground gets the crowd, but the thing that actually
 * makes Fort Kochi's New Year is that every club, street and junction puts up
 * its own. They are made in a week out of whatever is around, by people who are
 * not sculptors, and they look it: wonky, lopsided, too small a head, arms on
 * crooked, a cone for a hat. That roughness is the charm, and getting it wrong
 * — making them neat miniatures of the big one — would be the worst outcome
 * here, so these are built from the crudest possible shapes and then knocked
 * about with deterministic noise.
 *
 * Every one stands at a REAL street corner: `CLUB_CORNERS` is the set of
 * junctions where two or more named roads meet in the master layout, within
 * ~620 m of Parade Ground. Derived from OpenStreetMap data,
 * © OpenStreetMap contributors (ODbL).
 *
 * ## Budget
 *
 * Three archetypes, three instanced draw calls, eighty-odd effigies. Each
 * archetype is one merged geometry with vertex colours; `instanceColor` tints
 * each club's cloth differently on top. They char with the same bottom-up burn
 * front as the big one, driven by a single uniform — no particles and no lights
 * out here, because eighty fires with their own emitters is not a thing a phone
 * is going to do. The ember band in the shader is what reads as fire at the
 * distance you ever see these from.
 */

/**
 * Junctions of two or more named roads, nearest Parade Ground first, with the
 * ground itself excluded so the big Pappanji stands alone. Baked rather than
 * read from data/fort-kochi-layout.json at runtime: that file is a megabyte,
 * and this is 61 pairs of numbers.
 *
 * KEPT AS A FACT, NOT USED AS A PLACEMENT. These are Parade-Ground-frame
 * coordinates on a street network this scene does not render, so an effigy at
 * one of them would be standing 1.67 km away on a pavement that is not there.
 * The effigies now stand at `CLUB_SITES` in stage/site.ts, which is eight
 * hand-checked spots around this festival. Keep this here: if the city and its
 * streets ever come back, this is where the eighty go.
 */
export const CLUB_CORNERS: readonly (readonly [number, number])[] = [
  [-50.3, -40.6], [-49.2, 64], [19.1, 88.1], [7.7, 122.2],
  [80.1, 99], [-123.8, 38.4], [97.9, -94.5], [31.1, -133.9],
  [101.5, -105.1], [120.2, 85.6], [66.3, 137.3], [138.6, -84.3],
  [-179.5, 12.4], [180, -84.9], [-11.9, 209.3], [130.1, 164.7],
  [216.8, -69.2], [-101.1, 214.8], [-1.7, 252], [183.8, 182.7],
  [-178.5, 197.2], [159.9, -226.1], [268.6, 68.7], [269.4, 73],
  [290.1, 116.6], [290.7, 124.8], [253, -207], [256.8, 205.3],
  [24.8, 328.1], [182.4, -278.3], [-270.7, 213.5], [348.2, -29.9],
  [267.7, -242.1], [297.8, 216.6], [292.8, -233.3], [373.7, -88.9],
  [273.7, 282.8], [26.4, 416.7], [413.8, -77.2], [443.8, 10.2],
  [25.3, 448.3], [289.8, -344.8], [418.2, -212.9], [-20.6, 477],
  [454.1, -201.5], [23.5, 503.3], [190, 478.6], [272.2, 466.9],
  [541.2, 87.6], [548.9, -36], [-32.4, 555.9], [556.8, 18.4],
  [19.4, 558.4], [-93.1, 553.7], [545.6, -138.4], [542, -174.2],
  [563.2, 99.2], [269.7, 507.8], [431.4, -390.1], [-225.1, 553.6],
  [554.9, 251.7],
] as const

/** Chance a corner gets a second effigy — two clubs, one junction, no agreement. */
const SECOND_EFFIGY_CHANCE = 0.35

/**
 * Seconds after the big one that each archetype's clubs light theirs. Nobody
 * co-ordinates: some are lit before midnight by the impatient, most just after.
 */
const VARIANT_IGNITION_LAG = [-8, 14, 46] as const

/**
 * Small effigies burn out far faster than a 16 m one, so their clock runs fast.
 * Same burn model, different rate — which is roughly true of the real thing.
 */
const CLUB_BURN_RATE = 2.4

/* -------------------------------------------------------------------------- */
/* Crude assembly                                                              */
/* -------------------------------------------------------------------------- */

/** Blocky hash noise. Cruder than the big effigy's on purpose. */
function crudeNoise(x: number, y: number, z: number): number {
  const s = Math.sin(x * 92.3 + y * 181.7 + z * 47.1) * 28461.731
  return (s - Math.floor(s)) * 2 - 1
}

type Placement = {
  position?: readonly [number, number, number]
  rotation?: readonly [number, number, number]
  scale?: readonly [number, number, number] | number
  lump?: number
}

/**
 * Minimal merge-into-one builder. Deliberately simpler than the big effigy's
 * — no transform stack, one octave of noise — because these parts are a dozen
 * boxes and spheres and nothing needs to be subtle.
 */
function createCrudeBuilder() {
  const geometries: BufferGeometry[] = []
  const colors: Color[] = []
  const euler = new Euler()
  const quaternion = new Quaternion()
  const offset = new Vector3()
  const scaling = new Vector3()

  return {
    add(source: BufferGeometry, color: string, place: Placement = {}): void {
      const [px, py, pz] = place.position ?? [0, 0, 0]
      const [rx, ry, rz] = place.rotation ?? [0, 0, 0]
      const scale = place.scale ?? 1
      const [sx, sy, sz] = typeof scale === 'number' ? [scale, scale, scale] : scale

      euler.set(rx, ry, rz, 'XYZ')
      quaternion.setFromEuler(euler)
      const matrix = new Matrix4().compose(
        offset.set(px, py, pz),
        quaternion,
        scaling.set(sx, sy, sz),
      )

      const geometry = source.toNonIndexed()
      source.dispose()
      geometry.applyMatrix4(matrix)

      const lump = place.lump ?? 0
      if (lump > 0) {
        const position = geometry.getAttribute('position') as BufferAttribute
        const normal = geometry.getAttribute('normal') as BufferAttribute
        for (let i = 0; i < position.count; i++) {
          const nx = position.getX(i)
          const ny = position.getY(i)
          const nz = position.getZ(i)
          const push = crudeNoise(nx * 1.9, ny * 1.9, nz * 1.9) * lump
          position.setXYZ(
            i,
            nx + normal.getX(i) * push,
            ny + normal.getY(i) * push,
            nz + normal.getZ(i) * push,
          )
        }
        position.needsUpdate = true
      }
      geometry.computeVertexNormals()

      geometries.push(geometry)
      colors.push(new Color(color))
    },
    merge(height: number): BufferGeometry {
      let vertexCount = 0
      for (const geometry of geometries) {
        vertexCount += geometry.getAttribute('position').count
      }

      const positions = new Float32Array(vertexCount * 3)
      const normals = new Float32Array(vertexCount * 3)
      const vertexColors = new Float32Array(vertexCount * 3)

      let cursor = 0
      for (let g = 0; g < geometries.length; g++) {
        const geometry = geometries[g]
        const position = geometry.getAttribute('position') as BufferAttribute
        const normal = geometry.getAttribute('normal') as BufferAttribute
        positions.set(position.array as Float32Array, cursor * 3)
        normals.set(normal.array as Float32Array, cursor * 3)
        for (let i = 0; i < position.count; i++) {
          vertexColors[(cursor + i) * 3] = colors[g].r
          vertexColors[(cursor + i) * 3 + 1] = colors[g].g
          vertexColors[(cursor + i) * 3 + 2] = colors[g].b
        }
        cursor += position.count
        geometry.dispose()
      }

      const merged = new BufferGeometry()
      merged.setAttribute('position', new BufferAttribute(positions, 3))
      merged.setAttribute('normal', new BufferAttribute(normals, 3))
      merged.setAttribute('color', new BufferAttribute(vertexColors, 3))
      merged.boundingSphere = new Sphere(new Vector3(0, height / 2, 0), height)
      geometries.length = 0
      colors.length = 0
      return merged
    },
  }
}

type Variant = { geometry: BufferGeometry; height: number }

/**
 * Archetype 0 — the box man. Someone nailed a crate to a post, wrapped it in a
 * bedsheet and drew a face on it. Everything is a right angle except the bits
 * that have slipped.
 */
function buildBoxMan(seed: number): Variant {
  const rng = createRng(seed)
  const wobble = (a: number) => (rng() - 0.5) * 2 * a
  const builder = createCrudeBuilder()
  const height = 3.6

  // Stake and a cross-brace driven into the pavement.
  builder.add(new CylinderGeometry(0.05, 0.07, 1.5, 6), '#8f7140', {
    position: [0, 0.6, 0],
  })
  builder.add(new BoxGeometry(0.9, 0.06, 0.06), '#8f7140', {
    position: [0, 1.0, 0],
    rotation: [0, wobble(0.4), 0],
  })

  // Crate body.
  builder.add(new BoxGeometry(1.05, 1.5, 0.75), '#36406a', {
    position: [0, 1.95, 0],
    rotation: [wobble(0.05), wobble(0.25), wobble(0.07)],
    lump: 0.05,
  })
  // A shirt-front panel, painted on.
  builder.add(new BoxGeometry(0.38, 0.95, 0.12), '#ded6c0', {
    position: [0, 2.05, -0.4],
    rotation: [0, 0, wobble(0.1)],
  })
  builder.add(new BoxGeometry(0.16, 0.6, 0.1), '#8d2433', {
    position: [0.02, 1.9, -0.47],
    rotation: [0, 0, wobble(0.14)],
  })

  // Legs: two bits of timber in trousers.
  for (const side of [-1, 1]) {
    builder.add(new BoxGeometry(0.3, 1.25, 0.3), '#2c3350', {
      position: [side * 0.3, 0.75, 0],
      rotation: [0, 0, side * wobble(0.06)],
      lump: 0.04,
    })
    builder.add(new BoxGeometry(0.4, 0.26, 0.6), '#231f1d', {
      position: [side * 0.3, 0.2, -0.16],
      rotation: [0, wobble(0.2), 0],
    })
  }

  // Arms straight out, one higher than the other.
  const armHeights = [2.5 + wobble(0.1), 2.38 + wobble(0.1)]
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? 1 : -1
    builder.add(new BoxGeometry(1.3, 0.25, 0.25), '#36406a', {
      position: [side * 1.15, armHeights[i], 0],
      rotation: [0, 0, side * wobble(0.14)],
      lump: 0.04,
    })
    builder.add(new BoxGeometry(0.28, 0.28, 0.28), '#d9d2c2', {
      position: [side * 1.78, armHeights[i], 0],
    })
  }

  // Head — too small for the body, which is half of why these are funny.
  builder.add(new BoxGeometry(0.62, 0.66, 0.6), '#d9ad8d', {
    position: [wobble(0.06), 3.05, 0],
    rotation: [0, wobble(0.3), wobble(0.09)],
    lump: 0.04,
  })
  for (const side of [-1, 1]) {
    builder.add(new BoxGeometry(0.12, 0.12, 0.08), '#241f26', {
      position: [side * 0.16, 3.15, -0.31],
    })
  }
  // A single painted moustache stripe.
  builder.add(new BoxGeometry(0.46, 0.1, 0.07), '#eae7e0', {
    position: [0, 2.94, -0.32],
    rotation: [0, 0, wobble(0.12)],
  })
  // Cone hat, on crooked.
  builder.add(new ConeGeometry(0.46, 0.6, 8), '#1e1b19', {
    position: [wobble(0.08), 3.6, wobble(0.05)],
    rotation: [wobble(0.12), 0, wobble(0.15)],
    lump: 0.03,
  })

  return { geometry: builder.merge(height), height }
}

/**
 * Archetype 1 — the sack man. A stuffed sack on a tripod, with a football for
 * a head. Rounder, saggier and shorter than the box man.
 */
function buildSackMan(seed: number): Variant {
  const rng = createRng(seed)
  const wobble = (a: number) => (rng() - 0.5) * 2 * a
  const builder = createCrudeBuilder()
  const height = 3.0

  // Bamboo tripod.
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI * 2 + wobble(0.3)
    builder.add(new CylinderGeometry(0.045, 0.055, 1.6, 5), '#9c7d47', {
      position: [Math.cos(angle) * 0.3, 0.75, Math.sin(angle) * 0.3],
      rotation: [Math.sin(angle) * 0.33, 0, -Math.cos(angle) * 0.33],
    })
  }

  // The sack itself, bulging unevenly.
  builder.add(new SphereGeometry(0.72, 10, 8), '#5a4a6d', {
    position: [wobble(0.05), 1.75, 0],
    scale: [1, 1.25, 0.9],
    lump: 0.1,
  })
  builder.add(new CylinderGeometry(0.6, 0.42, 0.7, 9), '#5a4a6d', {
    position: [0, 1.1, 0],
    lump: 0.08,
  })

  // Droopy arms — these ones have given up.
  for (const side of [-1, 1]) {
    const droop = side > 0 ? 0.5 : 0.8
    builder.add(new CylinderGeometry(0.14, 0.11, 1.15, 7), '#5a4a6d', {
      position: [side * 0.82, 1.95, 0],
      rotation: [0, 0, side * (Math.PI / 2 + droop)],
      lump: 0.05,
    })
    builder.add(new SphereGeometry(0.17, 8, 6), '#ded6c0', {
      position: [side * 1.25, 1.95 - Math.sin(droop) * 0.55, 0],
      lump: 0.03,
    })
  }

  // Football head with a painted face.
  builder.add(new SphereGeometry(0.46, 11, 9), '#d9ad8d', {
    position: [wobble(0.05), 2.55, 0],
    rotation: [0, wobble(0.35), 0],
    lump: 0.05,
  })
  for (const side of [-1, 1]) {
    builder.add(new SphereGeometry(0.09, 7, 6), '#241f26', {
      position: [side * 0.16, 2.63, -0.4],
      scale: [1, 1, 0.55],
    })
  }
  builder.add(new SphereGeometry(0.2, 8, 6), '#eae7e0', {
    position: [0, 2.42, -0.38],
    scale: [1.5, 0.45, 0.6],
    lump: 0.03,
  })
  // Flat cap, slipping off.
  builder.add(new CylinderGeometry(0.52, 0.5, 0.12, 10), '#2a2622', {
    position: [wobble(0.1), 2.93, wobble(0.06)],
    rotation: [wobble(0.18), 0, wobble(0.2)],
  })
  builder.add(new CylinderGeometry(0.3, 0.34, 0.26, 10), '#2a2622', {
    position: [wobble(0.1), 3.0, wobble(0.06)],
    rotation: [wobble(0.18), 0, wobble(0.2)],
  })

  return { geometry: builder.merge(height), height }
}

/**
 * Archetype 2 — the stick man. Barely more than a scarecrow: a pole, a
 * cross-spar, some cloth and a tall paper hat. The cheapest kind, and the
 * commonest on a small street.
 */
function buildStickMan(seed: number): Variant {
  const rng = createRng(seed)
  const wobble = (a: number) => (rng() - 0.5) * 2 * a
  const builder = createCrudeBuilder()
  const height = 4.2

  // Central pole, full height, plainly visible.
  builder.add(new CylinderGeometry(0.06, 0.08, 3.5, 6), '#8f7140', {
    position: [0, 1.75, 0],
    rotation: [wobble(0.03), 0, wobble(0.035)],
  })

  // Cross-spar holding the arms, lashed on crooked.
  builder.add(new CylinderGeometry(0.05, 0.05, 2.5, 5), '#9c7d47', {
    position: [0, 2.75, 0],
    rotation: [0, wobble(0.2), Math.PI / 2 + wobble(0.11)],
  })
  for (const side of [-1, 1]) {
    builder.add(new BoxGeometry(0.22, 0.3, 0.22), '#ded6c0', {
      position: [side * 1.28, 2.75 + side * wobble(0.14), 0],
      rotation: [0, 0, wobble(0.3)],
      lump: 0.03,
    })
  }

  // Cloth hung off the spar as a body — a shirt on a washing line.
  builder.add(new CylinderGeometry(0.46, 0.62, 1.6, 9), '#4a4330', {
    position: [wobble(0.05), 2.0, 0],
    rotation: [wobble(0.04), 0, wobble(0.05)],
    lump: 0.08,
  })
  builder.add(new BoxGeometry(0.26, 0.7, 0.1), '#8d2433', {
    position: [0, 2.3, -0.5],
    rotation: [0, 0, wobble(0.2)],
  })

  // Sack head.
  builder.add(new SphereGeometry(0.4, 9, 7), '#c9a583', {
    position: [wobble(0.06), 3.25, 0],
    scale: [0.9, 1.15, 0.9],
    lump: 0.06,
  })
  for (const side of [-1, 1]) {
    builder.add(new BoxGeometry(0.1, 0.1, 0.06), '#241f26', {
      position: [side * 0.14, 3.33, -0.34],
    })
  }
  builder.add(new BoxGeometry(0.4, 0.09, 0.06), '#eae7e0', {
    position: [0, 3.12, -0.34],
    rotation: [0, 0, wobble(0.16)],
  })

  // A tall paper hat, far too big, which is always how it goes.
  builder.add(new ConeGeometry(0.44, 1.0, 7), '#23201c', {
    position: [wobble(0.1), 3.95, wobble(0.07)],
    rotation: [wobble(0.14), 0, wobble(0.18)],
    lump: 0.04,
  })

  return { geometry: builder.merge(height), height }
}

/* -------------------------------------------------------------------------- */
/* Char material, normalised up each figure                                    */
/* -------------------------------------------------------------------------- */

type ClubUniforms = {
  /** 0..1 up the figure's own height. Below this it is charred. */
  uBurnFrac: { value: number }
  /** The archetype's height in metres, to normalise local y. */
  uHeight: { value: number }
  uConsumed: { value: number }
  uGlow: { value: number }
  uTime: { value: number }
}

/**
 * The same bottom-up char as the big effigy, but in NORMALISED height.
 *
 * WHY different: these are instanced, and an instanced mesh's world position
 * comes from `instanceMatrix`, which three applies after the point where the
 * big effigy's shader reads `modelMatrix`. Rather than fight that, these work
 * in the archetype's own local y as a fraction of its height — which is the
 * better model anyway, because a 2.6 m effigy and a 4.2 m one should both char
 * from their own boots to their own hat over the same stretch of the burn.
 */
function createClubCharMaterial(height: number): {
  material: MeshStandardMaterial
  uniforms: ClubUniforms
} {
  const uniforms: ClubUniforms = {
    uBurnFrac: { value: -1 },
    uHeight: { value: height },
    uConsumed: { value: 0 },
    uGlow: { value: 0 },
    uTime: { value: 0 },
  }

  const material = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.95,
    metalness: 0,
    flatShading: true,
    side: DoubleSide,
  })

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uHeight;
        varying float vClubFrac;
        varying vec3 vClubPos;
        `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        vClubFrac = transformed.y / uHeight;
        vClubPos = transformed;
        `,
      )

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uBurnFrac;
        uniform float uConsumed;
        uniform float uGlow;
        uniform float uTime;
        varying float vClubFrac;
        varying vec3 vClubPos;

        float clubHash(vec3 p) {
          return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453123);
        }
        `,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>
        float clubChar = 1.0 - smoothstep(uBurnFrac - 0.12, uBurnFrac + 0.12, vClubFrac);
        float clubEaten = clubHash(floor(vClubPos * 9.0));
        if (clubEaten < clubChar * uConsumed - 0.12) discard;
        diffuseColor.rgb = mix(
          diffuseColor.rgb,
          vec3(0.055, 0.047, 0.043) * (0.7 + 0.6 * clubEaten),
          clubChar
        );
        `,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
        #include <emissivemap_fragment>
        // No particles and no lights out here — this band IS the fire, as far
        // as anybody looking down a street from 60 m away can tell.
        float clubBand = exp(-pow((vClubFrac - uBurnFrac) * 9.0, 2.0));
        float clubFlicker = 0.55 + 0.45 *
          sin(uTime * 7.5 + vClubPos.y * 5.0 + clubEaten * 6.28);
        totalEmissiveRadiance +=
          vec3(1.0, 0.34, 0.05) * clubBand * clubFlicker * uGlow * 3.4;
        totalEmissiveRadiance +=
          vec3(0.8, 0.15, 0.02) * clubChar * uGlow * 0.5 * clubFlicker;
        `,
      )
  }

  material.customProgramCacheKey = () => `pappanji-club-${height}`

  return { material, uniforms }
}

/* -------------------------------------------------------------------------- */
/* Placement                                                                   */
/* -------------------------------------------------------------------------- */

type ClubPlacement = { matrix: Matrix4; tint: Color }

/**
 * Lay the effigies out over the real corners, splitting them between the three
 * archetypes. Offsets put each one on the pavement at the corner rather than in
 * the middle of the junction, so they do not stand in the road the traffic
 * system is driving down.
 */
function placeEffigies(seed: number, variantCount: number): ClubPlacement[][] {
  const rng = createRng(seed)
  const buckets: ClubPlacement[][] = Array.from({ length: variantCount }, () => [])
  const dummy = new Object3D()

  // Cloth tints: a club uses whatever fabric it has. Kept close to white so the
  // tint shifts the archetype's palette rather than crushing it to black.
  const tints = ['#ffffff', '#ffd9b5', '#c8d8ff', '#ffc9c9', '#d6ffd8', '#f2e2ff', '#fff3bd']

  for (const [cornerX, cornerZ] of CLUB_SITES) {
    const count = rng() < SECOND_EFFIGY_CHANCE ? 2 : 1
    // The first effigy picks a corner; a second one goes on the far side of the
    // junction. Without this the two land on top of each other often enough to
    // look like a bug rather than like two clubs competing.
    const firstAngle = rng() * Math.PI * 2

    for (let i = 0; i < count; i++) {
      const variant = Math.floor(rng() * variantCount)
      // Pushed 5–9 m off the junction centre, onto the pavement.
      const angle =
        i === 0 ? firstAngle : firstAngle + Math.PI + (rng() - 0.5) * 1.2
      const radius = 5 + rng() * 4

      dummy.position.set(
        cornerX + Math.cos(angle) * radius,
        0,
        cornerZ + Math.sin(angle) * radius,
      )
      // Facing whichever way it was easiest to tie it to the post, leaning a
      // little, and not the same size as its neighbour.
      dummy.rotation.set((rng() - 0.5) * 0.09, rng() * Math.PI * 2, (rng() - 0.5) * 0.11)
      const scale = 0.78 + rng() * 0.5
      dummy.scale.set(scale * (0.92 + rng() * 0.16), scale, scale * (0.92 + rng() * 0.16))
      dummy.updateMatrix()

      buckets[variant].push({
        matrix: dummy.matrix.clone(),
        tint: new Color(tints[Math.floor(rng() * tints.length)]),
      })
    }
  }

  return buckets
}

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

type ClubEffigiesProps = {
  /** 0 = daylight, 1 = night. Only scales how hot the embers read. */
  night: number
  seed?: number
  /** Seconds since the moment, for a preview with no sequence driver mounted. */
  burnSeconds?: number
}

export default function ClubEffigies({
  night,
  seed = 20261231,
  burnSeconds = IDLE_T,
}: ClubEffigiesProps) {
  const variants = useMemo(() => {
    const built: Variant[] = [
      buildBoxMan(seed + 101),
      buildSackMan(seed + 202),
      buildStickMan(seed + 303),
    ]
    const placements = placeEffigies(seed + 404, built.length)
    return built.map((variant, index) => ({
      ...variant,
      ...createClubCharMaterial(variant.height),
      placements: placements[index],
    }))
  }, [seed])

  const meshRefs = useRef<(InstancedMesh | null)[]>([])

  // Static placement: written once, never touched again. Eighty effigies that
  // never move must not cost a matrix upload per frame.
  useEffect(() => {
    variants.forEach((variant, index) => {
      const mesh = meshRefs.current[index]
      if (!mesh) return
      variant.placements.forEach((placement, i) => {
        mesh.setMatrixAt(i, placement.matrix)
        mesh.setColorAt(i, placement.tint)
      })
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    })
  }, [variants])

  useEffect(() => {
    const built = variants
    return () => {
      for (const variant of built) {
        variant.geometry.dispose()
        variant.material.dispose()
      }
    }
  }, [variants])

  useFrame((state) => {
    // useFrame always invokes the latest closure, so these props are current.
    const live = liveSequenceSeconds()
    const t = live <= IDLE_T / 2 ? burnSeconds : live

    variants.forEach((variant, index) => {
      // Each club lights its own, late or early, and a small effigy goes up
      // much faster than the 16 m one.
      const lag = VARIANT_IGNITION_LAG[index % VARIANT_IGNITION_LAG.length]
      const burn = burnStateAt((t - lag) * CLUB_BURN_RATE)

      variant.uniforms.uBurnFrac.value = burn.burnFront / EFFIGY_HEIGHT
      variant.uniforms.uConsumed.value = burn.consumed
      // Dimmed in daylight so a noon preview is not blown out; never fully off,
      // because they are real fires.
      variant.uniforms.uGlow.value =
        Math.max(burn.fireIntensity, burn.emberGlow) * (0.4 + 0.6 * night)
      variant.uniforms.uTime.value = state.clock.elapsedTime
    })
  })

  return (
    <>
      {variants.map((variant, index) =>
        // An archetype can draw no placements at all from eight sites. An
        // InstancedMesh with count 0 allocates zero-length attribute buffers,
        // which some drivers refuse; skipping it costs nothing.
        variant.placements.length === 0 ? null : (
          <instancedMesh
            key={`club-variant-${index}`}
            ref={(mesh) => {
              meshRefs.current[index] = mesh
            }}
            args={[variant.geometry, variant.material, variant.placements.length]}
            castShadow
            receiveShadow
            // Ringed around the festival rather than clustered, so one bounding
            // sphere would cover the whole site and cull nothing.
            frustumCulled={false}
          />
        ),
      )}
    </>
  )
}
