import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  MeshStandardMaterial,
  Object3D,
  Sphere,
  SphereGeometry,
  Vector3,
  type ShaderMaterial,
} from 'three'
import { createRng } from '../layout'
import {
  GROUND_EDGE,
  GROUND_EDGES,
  isBlocked,
  isOnParadeGround,
  type Vec2,
} from '../stage/audienceZones'
import {
  BODY,
  createFigureParts,
  createPose,
  paletteFor,
  poseArms,
  poseStanding,
  writeFigure,
  type FigurePose,
  type FigureSink,
} from '../stage/humanRig'
import { mergeStruts, type Strut } from '../stage/meshKit'

/**
 * The stalls that ring the ground on New Year's Eve: chaya, snacks, ice cream
 * from a cart and from a van, balloons, light-up toys and Santa caps.
 *
 * These are the real thing rather than market-stall furniture: eucalyptus
 * poles, a blue or orange tarpaulin pitched over a ridge pole, a plywood
 * counter with the stock piled on it, bare bulbs on a sagging festoon, and a
 * vendor standing behind — the chaya seller pulling the tea between two
 * glasses, which is the one thing everybody recognises.
 *
 * DRAW CALLS: eight, regardless of how many stalls there are. The pole frame
 * is one merged geometry instanced per stall; every flat panel in the place
 * (tarpaulins, counters, shelves, goods, the van body, cart boxes, parasols)
 * shares a single instanced unit box with per-instance colour; wheels share
 * one instanced disc; balloons one instanced sphere; every bulb and toy light
 * in the scene is a single Points draw call; and all the vendors share the
 * three instanced meshes of `humanRig.ts`.
 *
 * NO STALL HAS A LIGHT OF ITS OWN. The bulbs are emissive geometry — sixty
 * point lights round a field is not something a phone will render.
 */

export type StallKind =
  | 'tea'
  | 'snacks'
  | 'icecream'
  | 'balloons'
  | 'toys'
  | 'santa-caps'
  | 'cottoncandy'
  | 'corn'

export type StallSite = {
  kind: StallKind
  position: Vec2
  /** Y rotation; the counter faces this way. */
  yaw: number
  /** Which ring this stall belongs to, for callers that want to filter. */
  ring: string
}

const STALL_WIDTH = 2.6
const STALL_DEPTH = 1.8
/** Pole height at the eaves. */
const STALL_HEIGHT = 2.5
/** Tarpaulin ridge. */
const TARP_APEX = 3.1

/**
 * The tallest thing this module places is the tarpaulin ridge at 3.1 m, with
 * the balloon bunches reaching about 3.4 m. Both clear comfortably under the
 * rain tree's crown, whose rim is 6.97 m up at its lowest point — there is no
 * mast or pole here that could reach it.
 */
export const STALL_MAX_HEIGHT = 3.45

const TARP_COLORS = ['#2f6fa8', '#d2691e', '#2f8a5a', '#c7c2b4', '#8d3a3a'] as const
const COUNTER_COLORS = ['#7a5a35', '#6b4a2a', '#8a6a44'] as const
const WARM_BULB = '#ffcf8a'
const COLOUR_BULBS = ['#ff5a3c', '#3cff9a', '#3c9aff', '#ff3cc8'] as const

/** Goods colours by trade — snack packets, cups, cones, caps, cobs. */
const GOODS_COLORS: Record<StallKind, readonly string[]> = {
  tea: ['#d9d2c4', '#8a6a44', '#b5342a'],
  snacks: ['#e8b23c', '#d2541f', '#f2e4c0', '#8c3b1f'],
  icecream: ['#f6f1e3', '#f4a6c0', '#8a5a3a'],
  balloons: ['#ff3d5f', '#ffd23c', '#2fa8d6', '#36c26b', '#b45bd6'],
  toys: ['#ff2f5f', '#2fd6ff', '#ffd23c', '#7a3dff'],
  'santa-caps': ['#c7211f', '#f4f1e6'],
  cottoncandy: ['#ff9ec4', '#f4f1e6'],
  corn: ['#e8c23c', '#5a7a35'],
}

const ALL_KINDS: readonly StallKind[] = [
  'tea',
  'snacks',
  'icecream',
  'balloons',
  'toys',
  'santa-caps',
  'cottoncandy',
  'corn',
]

/** Bulbs strung over each stall, plus the toy-stall glow. */
const BULBS_PER_STALL = 13

/**
 * Vendors are posed with full IK every frame, so only the ones you could
 * actually see get posed. 85 m covers the whole near side of a ground; it also
 * means the Veli vendors cost nothing while you are at the Parade Ground, and
 * the other way round, since the two are 1.6 km apart.
 */
const VENDOR_DRAW_DISTANCE = 85
const BALLOONS_PER_BUNCH = 14

/**
 * Stall frame: four leaning poles, head rails, a ridge pole and the counter
 * bracing. One merged geometry, instanced once per stall.
 */
function buildStallFrame(): BufferGeometry {
  const hw = STALL_WIDTH / 2
  const hd = STALL_DEPTH / 2
  const pole = 0.045
  const struts: Strut[] = []

  // Eucalyptus poles are never straight, so each corner leans a little.
  const corners: readonly (readonly [number, number, number])[] = [
    [-hw, -hd, 0.05],
    [hw, -hd, -0.04],
    [-hw, hd, -0.03],
    [hw, hd, 0.06],
  ]
  for (const [x, z, lean] of corners) {
    struts.push({ from: [x, 0, z], to: [x + lean, STALL_HEIGHT, z - lean * 0.5], radius: pole })
  }

  struts.push(
    { from: [-hw, STALL_HEIGHT, -hd], to: [hw, STALL_HEIGHT, -hd], radius: pole * 0.8 },
    { from: [-hw, STALL_HEIGHT, hd], to: [hw, STALL_HEIGHT, hd], radius: pole * 0.8 },
    { from: [-hw, STALL_HEIGHT, -hd], to: [-hw, STALL_HEIGHT, hd], radius: pole * 0.8 },
    { from: [hw, STALL_HEIGHT, -hd], to: [hw, STALL_HEIGHT, hd], radius: pole * 0.8 },
    { from: [-hw, TARP_APEX, 0], to: [hw, TARP_APEX, 0], radius: pole * 0.7 },
    { from: [-hw, STALL_HEIGHT, -hd], to: [-hw, TARP_APEX, 0], radius: pole * 0.6 },
    { from: [hw, STALL_HEIGHT, -hd], to: [hw, TARP_APEX, 0], radius: pole * 0.6 },
    { from: [-hw, 0.45, hd - 0.1], to: [hw, 0.45, hd - 0.1], radius: 0.035 },
    { from: [-hw, 1.42, -hd + 0.14], to: [hw, 1.42, -hd + 0.14], radius: 0.035 },
  )
  return mergeStruts(struts, 5)
}

/** Stalls along the real Parade Ground boundary, every edge but the stage end. */
function paradeGroundSites(rng: () => number): StallSite[] {
  const sites: StallSite[] = []
  const edges = [GROUND_EDGE.parade_road, GROUND_EDGE.napier_end, GROUND_EDGE.church_road]
  for (const index of edges) {
    const edge = GROUND_EDGES[index]
    const spacing = 6.2
    const stalls = Math.floor((edge.length - 14) / spacing)
    for (let i = 0; i < stalls; i++) {
      const along = 7 + i * spacing + (rng() - 0.5) * 0.9
      // Five metres inside the boundary: the stall backs onto the wall and the
      // counter faces into the ground, leaving room for a queue in front.
      const inset = 5 + rng() * 0.8
      const position: Vec2 = {
        x: edge.a.x + edge.tangent.x * along + edge.inward.x * inset,
        z: edge.a.z + edge.tangent.z * along + edge.inward.z * inset,
      }
      if (!isOnParadeGround(position) || isBlocked(position)) continue
      sites.push({
        // Cycled rather than sampled. A random pick off eight kinds clumps
        // badly over a ring this short — three tea stalls in a row and no ice
        // cream at all — and a real ring is deliberately mixed. Stride 3 is
        // coprime with 8, so the cycle visits every trade.
        kind: ALL_KINDS[(i * 3 + index) % ALL_KINDS.length],
        position,
        // Counter faces inward, off-square by a few degrees as real stalls are.
        yaw: Math.atan2(edge.inward.x, edge.inward.z) + (rng() - 0.5) * 0.18,
        ring: `parade-edge-${index}`,
      })
    }
  }
  return sites
}

/** The rain tree at Veli Ground, on the surveyed coordinates. */
export const VELI_TREE_CENTRE: Vec2 = { x: 294.9, z: 1576.8 }

/**
 * 19 m from the trunk. Well inside the 34.6 m canopy half-spread, so the
 * stalls sit in the warm light under the crown — which is what the reference
 * photographs of the tree show — and the 3.1 m tarpaulin ridge has nearly 4 m
 * of headroom under the 6.97 m rim. It is also clear of the branch spread,
 * which only reaches about 9 m out from the trunk.
 */
const VELI_RING_RADIUS = 19

/**
 * The arc the band does NOT cover, measured from due east round to the south.
 * Two neighbours own ground inside the crown and this ring must not crowd
 * either of them:
 *
 *  - east: the play park's compound wall stands at x = 318, 23.1 m from the
 *    trunk, with its entrance walk inside the crown. Skipping ±38° keeps every
 *    stall at least 7 m west of that fence.
 *  - west: the Veli DJ rig's dance floor reaches back to x = 268. The nearest
 *    stall on this ring sits at x = 275.9, so the floor keeps its full depth.
 */
const VELI_ARC_START = (38 * Math.PI) / 180
const VELI_ARC_SWEEP = ((360 - 76) * Math.PI) / 180

function veliTreeSites(rng: () => number): StallSite[] {
  const sites: StallSite[] = []
  const kinds: readonly StallKind[] = ['tea', 'snacks', 'icecream', 'balloons', 'toys', 'corn']
  const stalls = 11
  for (let i = 0; i < stalls; i++) {
    // Angle 0 is due east; the band runs round the south, west and north.
    const angle = VELI_ARC_START + ((i + 0.5) / stalls) * VELI_ARC_SWEEP + rng() * 0.06
    const radius = VELI_RING_RADIUS + (rng() - 0.5) * 1.6
    sites.push({
      // Cycled, not sampled — see the note in `paradeGroundSites`. Stride 5 is
      // coprime with the six trades here.
      kind: kinds[(i * 5) % kinds.length],
      position: {
        x: VELI_TREE_CENTRE.x + Math.cos(angle) * radius,
        z: VELI_TREE_CENTRE.z + Math.sin(angle) * radius,
      },
      // Counters face the tree, because that is what the crowd is looking at.
      yaw: Math.atan2(-Math.cos(angle), -Math.sin(angle)),
      ring: 'veli-rain-tree',
    })
  }
  return sites
}

const bulbVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uNight;

  attribute float aSeed;
  attribute float aSize;
  attribute vec3 aTint;

  varying vec3 vColor;

  void main() {
    // The festoon sways in the sea breeze.
    vec3 displaced = position;
    displaced.y += sin(uTime * 1.3 + aSeed * 23.0) * 0.02;
    displaced.x += cos(uTime * 0.9 + aSeed * 31.0) * 0.015;

    // Mains here is not clean, and half the strings have a dud in them.
    float mains = 0.86 + 0.14 * sin(uTime * 2.1 + aSeed * 17.0);
    float dud = step(0.02, fract(aSeed * 97.0));
    vColor = aTint * mains * dud * uNight;

    vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = aSize * (1.0 + 0.25 * mains) * (300.0 / max(-mvPosition.z, 0.001));
  }
`

const bulbFragmentShader = /* glsl */ `
  varying vec3 vColor;

  void main() {
    vec2 offset = gl_PointCoord - vec2(0.5);
    float dist = length(offset);
    if (dist > 0.5) discard;
    float falloff = smoothstep(0.5, 0.0, dist);
    float core = pow(falloff, 4.0);
    gl_FragColor = vec4(vColor * (falloff + core * 2.2), falloff);
  }
`

type Vendor = {
  site: StallSite
  pose: FigurePose
  palette: ReturnType<typeof paletteFor>
  phase: number
  /** Chaya sellers pour; everyone else works the counter. */
  pours: boolean
}

type BalloonInstance = {
  anchor: Vector3
  radius: number
  offset: Vector3
  phase: number
}

export type StallsProps = {
  /** 0 = day, 1 = night. Bulbs follow it; nothing else is lit by the stalls. */
  night: number
  /**
   * Which rings to build. 'parade' follows the real Parade Ground outline;
   * 'veli' is the lit band under the rain tree at Veli Ground, 1.6 km north.
   */
  rings?: readonly ('parade' | 'veli')[]
  seed?: number
}

export default function Stalls({ night, rings = ['parade', 'veli'], seed = 3112 }: StallsProps) {
  const build = useMemo(() => {
    const rng = createRng(seed)
    const sites: StallSite[] = []
    if (rings.includes('parade')) sites.push(...paradeGroundSites(rng))
    if (rings.includes('veli')) sites.push(...veliTreeSites(rng))

    const count = Math.max(sites.length, 1)
    const hw = STALL_WIDTH / 2
    const hd = STALL_DEPTH / 2

    // --- meshes -----------------------------------------------------------
    const frameGeometry = buildStallFrame()
    const frames = new InstancedMesh(
      frameGeometry,
      // White base: the per-instance colour IS the pole colour, so weathered
      // poles can vary stall to stall without a second material.
      new MeshStandardMaterial({ roughness: 0.95 }),
      count,
    )

    // One unit box carries every flat part in the scene.
    const boxGeometry = new BoxGeometry(1, 1, 1)
    const panels = new InstancedMesh(
      boxGeometry,
      new MeshStandardMaterial({ roughness: 0.9, side: 2 }),
      count * 14 + 40,
    )

    // One flat disc carries every wheel.
    const wheelGeometry = new CylinderGeometry(1, 1, 1, 10)
    wheelGeometry.rotateZ(Math.PI / 2)
    const wheels = new InstancedMesh(
      wheelGeometry,
      new MeshStandardMaterial({ color: '#1a1a1d', roughness: 0.95 }),
      24,
    )

    const balloonGeometry = new SphereGeometry(1, 8, 6)
    const balloons = new InstancedMesh(
      balloonGeometry,
      new MeshStandardMaterial({ roughness: 0.3, metalness: 0.05 }),
      count * 2,
    )

    for (const mesh of [frames, panels, wheels, balloons]) {
      mesh.instanceColor = new InstancedBufferAttribute(
        new Float32Array(mesh.count * 3).fill(1),
        3,
      )
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.frustumCulled = false
    }

    // --- scratch ------------------------------------------------------------
    const dummy = new Object3D()
    const colour = new Color()
    const forward = new Vector3()
    const right = new Vector3()

    let panelCursor = 0
    let wheelCursor = 0

    /** Place a box in a stall's local frame: along the counter, up, out front. */
    const panel = (
      site: StallSite,
      along: number,
      up: number,
      out: number,
      size: readonly [number, number, number],
      pitch: number,
      tint: Color,
    ) => {
      if (panelCursor >= panels.count) return
      dummy.position.set(
        site.position.x + right.x * along + forward.x * out,
        up,
        site.position.z + right.z * along + forward.z * out,
      )
      dummy.rotation.set(0, site.yaw, 0)
      if (pitch !== 0) dummy.rotateX(pitch)
      dummy.scale.set(size[0], size[1], size[2])
      dummy.updateMatrix()
      panels.setMatrixAt(panelCursor, dummy.matrix)
      panels.setColorAt(panelCursor, tint)
      panelCursor++
    }

    /**
     * A wheel. The disc's axis is the object's local X, so `axleAlongFacing`
     * just turns it a quarter turn: a push cart's axle runs across the cart
     * (along the counter), a van's runs across its length (along its facing).
     */
    const wheel = (
      site: StallSite,
      along: number,
      up: number,
      out: number,
      radius: number,
      axleAlongFacing = false,
    ) => {
      if (wheelCursor >= wheels.count) return
      dummy.position.set(
        site.position.x + right.x * along + forward.x * out,
        up,
        site.position.z + right.z * along + forward.z * out,
      )
      dummy.rotation.set(0, site.yaw + (axleAlongFacing ? Math.PI / 2 : 0), 0)
      dummy.scale.set(0.07, radius, radius)
      dummy.updateMatrix()
      wheels.setMatrixAt(wheelCursor, dummy.matrix)
      wheelCursor++
    }

    // --- bulbs --------------------------------------------------------------
    const bulbCapacity = sites.length * BULBS_PER_STALL
    const bulbPositions = new Float32Array(bulbCapacity * 3)
    const bulbSeeds = new Float32Array(bulbCapacity)
    const bulbSizes = new Float32Array(bulbCapacity)
    const bulbTints = new Float32Array(bulbCapacity * 3)
    let bulbCursor = 0

    const addBulb = (x: number, y: number, z: number, size: number, hex: string) => {
      if (bulbCursor >= bulbCapacity) return
      bulbPositions[bulbCursor * 3] = x
      bulbPositions[bulbCursor * 3 + 1] = y
      bulbPositions[bulbCursor * 3 + 2] = z
      bulbSeeds[bulbCursor] = rng()
      bulbSizes[bulbCursor] = size
      colour.set(hex)
      bulbTints[bulbCursor * 3] = colour.r
      bulbTints[bulbCursor * 3 + 1] = colour.g
      bulbTints[bulbCursor * 3 + 2] = colour.b
      bulbCursor++
    }

    const balloonInstances: BalloonInstance[] = []
    const slope = Math.atan2(TARP_APEX - STALL_HEIGHT, hd)
    // Two of the ice cream pitches get a van instead of a stall.
    const vanSites = sites.filter((s) => s.kind === 'icecream').slice(0, 2)

    sites.forEach((site, i) => {
      forward.set(Math.sin(site.yaw), 0, Math.cos(site.yaw))
      right.set(forward.z, 0, -forward.x)
      const isVan = vanSites.includes(site)

      if (isVan) {
        // --- ice cream van ---------------------------------------------
        // Hide the frame by collapsing its instance rather than branching the
        // instance count, which would break the per-stall index.
        dummy.position.set(site.position.x, -50, site.position.z)
        dummy.rotation.set(0, 0, 0)
        dummy.scale.set(0.001, 0.001, 0.001)
        dummy.updateMatrix()
        frames.setMatrixAt(i, dummy.matrix)
        frames.setColorAt(i, colour.setScalar(0))

        colour.set('#f2ece0')
        panel(site, 0.4, 1.25, -0.2, [3.4, 1.7, 2.0], 0, colour) // box body
        panel(site, -1.9, 1.0, -0.2, [1.2, 1.2, 1.9], 0, colour) // cab
        colour.set('#15181c')
        panel(site, -1.9, 1.45, 0.78, [1.1, 0.55, 0.08], 0, colour) // windscreen
        colour.set('#c7211f')
        panel(site, 0.4, 0.8, 0.82, [3.3, 0.22, 0.06], 0, colour) // stripe
        colour.set('#2f6fa8')
        panel(site, 0.6, 2.1, 1.1, [2.6, 0.05, 1.1], 0.3, colour) // serving awning
        colour.set('#15181c')
        panel(site, 0.6, 1.5, 1.0, [2.0, 0.85, 0.06], 0, colour) // hatch
        colour.set('#f4a6c0')
        panel(site, 1.7, 2.6, -0.2, [0.3, 0.9, 0.3], 0, colour) // cone on the roof
        wheel(site, -1.7, 0.42, 0.78, 0.42, true)
        wheel(site, -1.7, 0.42, -1.1, 0.42, true)
        wheel(site, 1.5, 0.42, 0.78, 0.42, true)
        wheel(site, 1.5, 0.42, -1.1, 0.42, true)
        for (let b = 0; b < 7; b++) {
          addBulb(
            site.position.x + right.x * (-1 + b * 0.42) + forward.x * 1.3,
            2.0,
            site.position.z + right.z * (-1 + b * 0.42) + forward.z * 1.3,
            1.0,
            b % 3 === 0 ? COLOUR_BULBS[b % COLOUR_BULBS.length] : WARM_BULB,
          )
        }
        return
      }

      // --- pole frame ---------------------------------------------------
      dummy.position.set(site.position.x, 0, site.position.z)
      dummy.rotation.set(0, site.yaw, 0)
      dummy.scale.set(1, 1, 1)
      dummy.updateMatrix()
      frames.setMatrixAt(i, dummy.matrix)
      frames.setColorAt(i, colour.setHSL(0.1, 0.22, 0.42 + rng() * 0.12))

      // --- tarpaulin: two sheets meeting at the ridge --------------------
      colour.set(TARP_COLORS[Math.floor(rng() * TARP_COLORS.length)])
      const sheet: readonly [number, number, number] = [
        STALL_WIDTH + 0.5,
        0.045,
        hd / Math.cos(slope) + 0.3,
      ]
      panel(site, 0, (TARP_APEX + STALL_HEIGHT) / 2, hd / 2, sheet, slope, colour)
      panel(site, 0, (TARP_APEX + STALL_HEIGHT) / 2, -hd / 2, sheet, -slope, colour)

      // --- counter front, worktop, back shelf ----------------------------
      colour.set(COUNTER_COLORS[Math.floor(rng() * COUNTER_COLORS.length)])
      panel(site, 0, 0.47, hd - 0.08, [STALL_WIDTH, 0.9, 0.05], 0, colour)
      panel(site, 0, 0.93, hd - 0.4, [STALL_WIDTH, 0.06, 0.66], 0, colour)
      panel(site, 0, 1.44, -hd + 0.14, [STALL_WIDTH, 0.05, 0.4], 0, colour)

      // --- stock on the counter and the shelf ----------------------------
      const palette = GOODS_COLORS[site.kind]
      const items = 4 + Math.floor(rng() * 4)
      for (let g = 0; g < items; g++) {
        colour.set(palette[Math.floor(rng() * palette.length)])
        const onShelf = rng() > 0.55
        const size = 0.12 + rng() * 0.16
        panel(
          site,
          (rng() - 0.5) * (STALL_WIDTH - 0.4),
          (onShelf ? 1.49 : 1.0) + size / 2,
          onShelf ? -hd + 0.16 : hd - 0.45 + (rng() - 0.5) * 0.3,
          [
            size * (1.1 + rng() * 0.6),
            size * (site.kind === 'santa-caps' ? 0.7 : 1.3),
            size,
          ],
          0,
          colour,
        )
      }

      // --- the push cart in front of the ice cream and candy pitches ------
      if (site.kind === 'icecream' || site.kind === 'cottoncandy') {
        colour.set(site.kind === 'icecream' ? '#e8e2d4' : '#f0a8c4')
        panel(site, 1.9, 0.72, 0.9, [1.2, 0.62, 0.75], 0, colour)
        colour.set('#8a5a3a')
        panel(site, 1.9, 1.06, 0.9, [1.26, 0.06, 0.8], 0, colour)
        colour.set('#c7211f')
        panel(site, 1.9, 1.95, 0.9, [1.5, 0.05, 1.5], 0, colour) // parasol
        wheel(site, 1.45, 0.3, 0.9, 0.3)
        wheel(site, 2.35, 0.3, 0.9, 0.3)
      }

      // --- balloons, tied to the corner pole ------------------------------
      if (site.kind === 'balloons') {
        const anchor = new Vector3(
          site.position.x + right.x * (hw - 0.1) + forward.x * (hd - 0.1),
          STALL_HEIGHT,
          site.position.z + right.z * (hw - 0.1) + forward.z * (hd - 0.1),
        )
        for (let b = 0; b < BALLOONS_PER_BUNCH; b++) {
          const a = rng() * Math.PI * 2
          const r = 0.12 + rng() * 0.4
          balloonInstances.push({
            anchor,
            radius: 0.15 + rng() * 0.06,
            offset: new Vector3(Math.cos(a) * r, 0.55 + rng() * 0.45, Math.sin(a) * r),
            phase: rng() * Math.PI * 2,
          })
        }
      }

      // --- festoon of bare bulbs over the stall ---------------------------
      const strung = site.kind === 'toys' ? BULBS_PER_STALL - 4 : BULBS_PER_STALL
      for (let b = 0; b < strung; b++) {
        const t = b / (strung - 1)
        const along = (t - 0.5) * (STALL_WIDTH + 0.4)
        // The flex sags between the poles.
        const sag = Math.sin(t * Math.PI) * 0.16
        const front = b % 2 === 0
        const out = front ? hd - 0.05 : -0.1
        addBulb(
          site.position.x + right.x * along + forward.x * out,
          (front ? STALL_HEIGHT : TARP_APEX) - 0.1 - sag,
          site.position.z + right.z * along + forward.z * out,
          front ? 1.2 : 0.95,
          rng() > 0.82 ? COLOUR_BULBS[b % COLOUR_BULBS.length] : WARM_BULB,
        )
      }
      // Light-up toys: a rack of small coloured LEDs on the counter edge, the
      // part of a toy stall you actually see from across the ground.
      if (site.kind === 'toys') {
        for (let b = 0; b < 4; b++) {
          addBulb(
            site.position.x + right.x * (-0.9 + b * 0.6) + forward.x * (hd - 0.2),
            1.12,
            site.position.z + right.z * (-0.9 + b * 0.6) + forward.z * (hd - 0.2),
            1.5,
            COLOUR_BULBS[b % COLOUR_BULBS.length],
          )
        }
      }
    })

    frames.count = sites.length
    panels.count = panelCursor
    wheels.count = wheelCursor
    balloons.count = balloonInstances.length
    for (const mesh of [frames, panels, wheels]) {
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
    // Balloon colours never change; only their matrices are animated.
    balloonInstances.forEach((_unused, i) => {
      colour.set(GOODS_COLORS.balloons[i % GOODS_COLORS.balloons.length])
      balloons.setColorAt(i, colour)
    })
    if (balloons.instanceColor) balloons.instanceColor.needsUpdate = true

    const bulbGeometry = new BufferGeometry()
    bulbGeometry.setAttribute(
      'position',
      new BufferAttribute(bulbPositions.subarray(0, bulbCursor * 3), 3),
    )
    bulbGeometry.setAttribute('aSeed', new BufferAttribute(bulbSeeds.subarray(0, bulbCursor), 1))
    bulbGeometry.setAttribute('aSize', new BufferAttribute(bulbSizes.subarray(0, bulbCursor), 1))
    bulbGeometry.setAttribute(
      'aTint',
      new BufferAttribute(bulbTints.subarray(0, bulbCursor * 3), 3),
    )
    // Hand-made bounds: the sites straddle two grounds 1.6 km apart, and
    // three.js would otherwise recompute them from scratch.
    bulbGeometry.boundingSphere = new Sphere(new Vector3(150, 0, 740), 1100)

    // --- vendors -------------------------------------------------------
    const standing = sites.filter((s) => !vanSites.includes(s))
    const vendorParts = createFigureParts(standing.length, { cylinders: standing.length * 3 })
    const vendors: Vendor[] = standing.map((site) => ({
      site,
      pose: createPose(),
      palette: paletteFor(rng),
      phase: rng() * Math.PI * 2,
      pours: site.kind === 'tea',
    }))

    return {
      sites,
      frameGeometry,
      boxGeometry,
      wheelGeometry,
      balloonGeometry,
      frames,
      panels,
      wheels,
      balloons,
      balloonInstances,
      bulbGeometry,
      vendorParts,
      vendors,
    }
  }, [rings, seed])

  useEffect(() => {
    const current = build
    return () => {
      current.frameGeometry.dispose()
      current.boxGeometry.dispose()
      current.wheelGeometry.dispose()
      current.balloonGeometry.dispose()
      current.frames.material.dispose()
      current.panels.material.dispose()
      current.wheels.material.dispose()
      current.balloons.material.dispose()
      current.bulbGeometry.dispose()
      current.vendorParts.dispose()
    }
  }, [build])

  const bulbUniforms = useMemo(() => ({ uTime: { value: 0 }, uNight: { value: 1 } }), [])
  const bulbMaterial = useRef<ShaderMaterial>(null)
  const dummy = useMemo(() => new Object3D(), [])

  useFrame((state) => {
    const time = state.clock.elapsedTime
    const lit = 0.08 + 0.92 * night
    // Written through the material ref rather than the memoised uniforms
    // object: it is the same object either way, and going via the ref keeps
    // render-phase values out of the frame loop.
    if (bulbMaterial.current) {
      bulbMaterial.current.uniforms.uTime.value = time
      bulbMaterial.current.uniforms.uNight.value = lit
    }

    // Balloons tug at their strings.
    const { balloons, balloonInstances } = build
    balloonInstances.forEach((balloon, i) => {
      const bobX = Math.sin(time * 0.9 + balloon.phase) * 0.07
      const bobZ = Math.cos(time * 0.73 + balloon.phase * 1.7) * 0.06
      dummy.position.set(
        balloon.anchor.x + balloon.offset.x + bobX,
        balloon.anchor.y + balloon.offset.y + Math.sin(time * 1.4 + balloon.phase) * 0.03,
        balloon.anchor.z + balloon.offset.z + bobZ,
      )
      dummy.rotation.set(bobZ * 0.5, 0, -bobX * 0.5)
      dummy.scale.set(balloon.radius, balloon.radius * 1.22, balloon.radius)
      dummy.updateMatrix()
      balloons.setMatrixAt(i, dummy.matrix)
    })
    if (balloonInstances.length > 0) balloons.instanceMatrix.needsUpdate = true

    // Vendors, nearest ones only.
    const sink = build.vendorParts.sink
    const camera = state.camera.position
    const cutoff = VENDOR_DRAW_DISTANCE * VENDOR_DRAW_DISTANCE
    build.vendorParts.begin()
    for (const vendor of build.vendors) {
      const { x, z } = vendor.site.position
      const dx = x - camera.x
      const dz = z - camera.z
      if (dx * dx + dz * dz > cutoff) continue
      // Just behind the worktop, which sits 0.5 m out from the stall centre:
      // close enough that the hands actually reach it, since an arm is only
      // 0.57 m long.
      const stand = 0.15
      sink.setPlacement(
        x + Math.sin(vendor.site.yaw) * stand,
        0,
        z + Math.cos(vendor.site.yaw) * stand,
        vendor.site.yaw,
      )
      poseVendor(vendor.pose, time, vendor.phase, vendor.pours)
      writeFigure(sink, vendor.pose, vendor.palette)
      if (vendor.pours) drawTeaGlasses(sink, vendor.pose)
    }
    build.vendorParts.end()
  })

  return (
    <group>
      <primitive object={build.frames} />
      <primitive object={build.panels} />
      <primitive object={build.wheels} />
      <primitive object={build.balloons} />
      <primitive object={build.vendorParts.group} />
      <points geometry={build.bulbGeometry} frustumCulled={false}>
        <shaderMaterial
          ref={bulbMaterial}
          vertexShader={bulbVertexShader}
          fragmentShader={bulbFragmentShader}
          uniforms={bulbUniforms}
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
        />
      </points>
    </group>
  )
}

const vendorStanceLeft = new Vector3(0.14, 0, 0.02)
const vendorStanceRight = new Vector3(-0.14, 0, -0.02)
const glassHigh = new Vector3()
const glassLow = new Vector3()
const GLASS = new Color('#d8d2c2')
const CHAI = new Color('#b07a3c')

/**
 * A vendor working: weight shifting from foot to foot, leaning on the counter,
 * and for a chaya seller, pulling the tea between two glasses.
 */
function poseVendor(pose: FigurePose, time: number, phase: number, pours: boolean): void {
  const sway = Math.sin(time * 0.7 + phase) * 0.06
  pose.footLeft.copy(vendorStanceLeft)
  pose.footRight.copy(vendorStanceRight)

  poseStanding(pose, {
    pelvisY: BODY.hipY - 0.01 + Math.sin(time * 1.1 + phase) * 0.012,
    footLeft: pose.footLeft,
    footRight: pose.footRight,
    lean: pours ? 0.1 : 0.2,
    twist: sway * 1.6,
    sway,
  })

  if (pours) {
    // One glass high, one low, swapping over every couple of seconds.
    const cycle = (time * 0.55 + phase) % 2
    const stretch = Math.sin(Math.min(cycle, 1) * Math.PI)
    const highY = 1.46 + stretch * 0.2
    const lowY = 1.0
    if (cycle <= 1) {
      pose.handLeft.set(0.3, highY, 0.24)
      pose.handRight.set(-0.18, lowY, 0.34)
    } else {
      pose.handLeft.set(0.24, lowY, 0.3)
      pose.handRight.set(-0.24, highY, 0.22)
    }
  } else {
    // Resting on the counter, with one hand reaching back for the stock.
    const reach = Math.sin(time * 0.5 + phase * 1.7)
    pose.handLeft.set(0.3, 1.0, 0.36)
    pose.handRight.set(
      -0.2 + reach * 0.15,
      1.0 + Math.max(reach, 0) * 0.42,
      0.34 - Math.max(reach, 0) * 0.6,
    )
  }

  poseArms(pose, 0.8, 0.4)
  pose.headYaw = Math.sin(time * 0.4 + phase) * 0.35
  pose.headPitch = 0.1
}

function drawTeaGlasses(sink: FigureSink, pose: FigurePose): void {
  for (const hand of [pose.handLeft, pose.handRight]) {
    glassLow.set(hand.x, hand.y - 0.05, hand.z)
    glassHigh.set(hand.x, hand.y + 0.07, hand.z)
    sink.bone(glassLow, glassHigh, 0.035, GLASS)
  }
  // The stream of tea between the two glasses.
  const high = pose.handLeft.y > pose.handRight.y ? pose.handLeft : pose.handRight
  const low = pose.handLeft.y > pose.handRight.y ? pose.handRight : pose.handLeft
  glassHigh.set(high.x, high.y + 0.02, high.z)
  glassLow.set(low.x, low.y + 0.08, low.z)
  sink.bone(glassHigh, glassLow, 0.006, CHAI)
}

/** Where every stall stands, for the crowd simulation to queue against. */
export function stallSites(
  rings: readonly ('parade' | 'veli')[] = ['parade', 'veli'],
  seed = 3112,
): StallSite[] {
  const rng = createRng(seed)
  const sites: StallSite[] = []
  if (rings.includes('parade')) sites.push(...paradeGroundSites(rng))
  if (rings.includes('veli')) sites.push(...veliTreeSites(rng))
  return sites
}
