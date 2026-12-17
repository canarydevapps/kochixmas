import { Instance, Instances } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Object3D,
  Points,
  Shape,
  ShapeGeometry,
  Sphere,
  Vector3,
  type ShaderMaterial,
} from 'three'
import { createRng } from './layout'

/**
 * The rain tree at Veli Ground, Fort Kochi — a ~200-year-old Samanea saman
 * about 80 ft (24 m) tall, buried under lights every New Year.
 *
 * The shape here is measured off the reference photographs rather than
 * guessed. Silhouettes were traced from the five-year strip (2019 green,
 * 2022 white, 2023 red, 2024 blue, 2025 gold) and the 2023 red night shot:
 *
 *   year   lit width : full height
 *   2019      2.95
 *   2022      2.77
 *   2023      2.67
 *   2024      2.76
 *   2025      2.79          -> median 2.79
 *
 * So the crown is nearly three times as wide as the tree is tall: an
 * umbrella, not a half-ball. At 24 m tall that is ~66 m across, which is what
 * CANOPY_RADIUS plus the hanging fringe gives.
 *
 * Decoration follows this season's real plan: ~2,000 string-light sets
 * (the dense curtain field below), 170 stars, 150 clay bells and 100+ dancing
 * balls, with a big green tree-of-lights frame at the base.
 *
 * Every bulb, curtain strand and dancing ball is a single Points draw call —
 * this has to stay cheap enough for a mid-range Android phone at 30 fps.
 */

/** Height of the foliage apex. The real tree is about 80 ft. */
const TREE_HEIGHT = 24

/**
 * The lowest point of the crown. Traced from the photographs the drooping rim
 * sits at 0.35-0.38 of the tree's full height, so ~9 m.
 */
const CANOPY_RIM_Y = 9
const CROWN_RISE = TREE_HEIGHT - CANOPY_RIM_Y

/**
 * Half the crown spread. With the radial lumps and the fringe this works out
 * at a 34.6 m half-spread against a 25.0 m apex — 2.77 wide to tall, which
 * lands on the 2.79 median of the five traced years.
 */
const CANOPY_RADIUS = 31

/**
 * Everything on the crown is scaled about this point on the trunk axis, which
 * sits below the rim. Because the dome is star-shaped about it, scaling by
 * less than 1 gives a surface strictly inside the lit one — that is how the
 * dark shell is guaranteed never to swallow a bulb.
 */
const CANOPY_ANCHOR_Y = 5.5

/** The dark shell is this much of the lit surface, measured from the anchor. */
const SHELL_SCALE = 0.95

/** Stout low bole; rain trees fork early and spread from there. */
const TRUNK_HEIGHT = 7.2
const TRUNK_BASE_RADIUS = 2.5
const TRUNK_TOP_RADIUS = 1.5
const BRANCH_COUNT = 7
const BRANCH_LENGTH = 13
const BRANCH_BASE_RADIUS = 0.75
const BRANCH_TIP_RADIUS = 0.3
/**
 * Radians above horizontal. Steep enough that every limb tip finishes under
 * the dark shell, and that the limbs clear the green frame at the base.
 */
const BRANCH_TILT = 0.88

/**
 * In the photographs the lights are not a scatter — they are vertical curtain
 * strands pulled from the crown top down over the whole dome, so the dome is
 * covered in streaks running down it everywhere, not just a fringe at the rim.
 * Each curtain is a run of bulbs along one meridian plus a free-hanging tail.
 */
const CURTAINS = 260
const CURTAIN_SURFACE_BULBS = 30
const CURTAIN_TAIL_BULBS = 7
/** A loose scatter on top of the curtains so the streaks are not a grid. */
const CANOPY_FILL = 3200

const TRUNK_LIGHTS = 900
const STAR_COUNT = 170
const BELL_COUNT = 150
const BALL_COUNT = 110

/**
 * The green tree-of-lights frame at the base. Measured off the 2023 red photo:
 * it spans 0.185 of the tree's width and 0.36 of its height, so ~12 m across
 * and ~8.5 m tall, standing clear of the trunk. Three copies ringed around the
 * trunk so it reads as a lit tree shape from every angle in a 3D world.
 */
const MOTIF_FRAMES = 3
const MOTIF_RADIUS = 5
const MOTIF_HALF_WIDTH = 5.4
const MOTIF_HEIGHT = 8.6

/** Kinds, matched in the vertex shader. */
const KIND_CANOPY = 0
const KIND_GREEN = 1
const KIND_TAIL = 2
const KIND_BALL = 3

/** One theme per year, as the tree has actually been decorated. */
export const TREE_THEMES = [
  { year: 2023, color: '#ff2740' },
  { year: 2024, color: '#2f6dff' },
  { year: 2025, color: '#ffd23c' },
  { year: 2019, color: '#23d85d' },
  { year: 2022, color: '#e9f1ff' },
] as const

const THEME_HOLD = 16
const THEME_FADE = 3.5

/** The dancing balls are their own mixed colours, not the canopy theme. */
const BALL_COLORS = ['#ff4d6d', '#ffd23c', '#2fd3ff', '#8f5bff', '#38e08a', '#ff8a3c']

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uMix;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uPulse;

  attribute float aSeed;
  attribute float aSize;
  attribute float aKind;
  attribute float aSparkle;
  attribute float aBob;
  attribute vec3 aTint;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 themed = mix(uColorA, uColorB, uMix) * aTint;

    vec3 base;
    if (aKind > 2.5) {
      base = aTint * 1.25;                                  // dancing balls
    } else if (aKind > 1.5) {
      // Free-hanging tails below the rim: theme colour, a touch warmer, the
      // way the drips read slightly amber against the dome in the photos.
      base = mix(themed, vec3(1.0, 0.82, 0.45), 0.22);
    } else if (aKind > 0.5) {
      base = vec3(0.17, 0.88, 0.42) * aTint;                // green frame + trunk
    } else {
      base = themed;                                        // canopy curtains
    }

    float twinkle = 0.72 + 0.28 * sin(uTime * 1.7 + aSeed * 31.4);
    float sparkle = aSparkle * (0.5 + 0.5 * sin(uTime * 6.0 + aSeed * 11.0));

    vColor = base * (twinkle + sparkle * 1.8) * uPulse;
    vAlpha = 0.85 + sparkle * 0.15;

    // Dancing balls sway; everything else has aBob = 0.
    vec3 displaced = position;
    displaced.y += aBob * sin(uTime * 1.6 + aSeed * 19.0);
    displaced.x += aBob * 0.5 * cos(uTime * 1.1 + aSeed * 13.0);

    vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    // Clamped: standing right under the crown a near bulb would otherwise
    // blow up into a full-screen additive quad and wreck mobile fill rate.
    gl_PointSize = clamp(
      (aSize + aSparkle * 1.4) * (300.0 / max(-mvPosition.z, 0.001)),
      0.0,
      22.0
    );
  }
`

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 offset = gl_PointCoord - vec2(0.5);
    float dist = length(offset);
    if (dist > 0.5) discard;

    // NOT smoothstep(0.5, 0.0, dist): a reversed smoothstep, where edge0 is
    // greater than edge1, is undefined behaviour in the GLSL spec. Desktop
    // drivers happen to do the sensible thing; a mobile GPU is under no
    // obligation to. Same curve, defined everywhere.
    float falloff = 1.0 - smoothstep(0.0, 0.5, dist);
    float core = pow(falloff, 4.0);
    gl_FragColor = vec4(vColor * (falloff + core * 2.0), vAlpha * falloff);
  }
`

/** Flat five-pointed star, like the big white ones hung across the canopy. */
function makeStarGeometry(outer: number, inner: number) {
  const shape = new Shape()
  const points = 5
  for (let i = 0; i < points * 2; i++) {
    const radius = i % 2 === 0 ? outer : inner
    const angle = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2
    const x = Math.cos(angle) * radius
    const y = Math.sin(angle) * radius
    if (i === 0) shape.moveTo(x, y)
    else shape.lineTo(x, y)
  }
  shape.closePath()
  return new ShapeGeometry(shape)
}

/**
 * Height of the crown at radius `u` (0 at the trunk, 1 at the rim), as a
 * fraction of CROWN_RISE.
 *
 * This is fitted to the traced silhouettes, not to a sphere. Normalised crown
 * height averaged over the five years came out:
 *
 *   u    0.0   0.2   0.3   0.4   0.5   0.6   0.7   0.9
 *   h    1.00  0.97  0.93  0.85  0.73  0.60  0.50  0.36
 *
 * A hemisphere would read 1.00 / 0.98 / 0.95 / 0.92 / 0.87 / 0.80 / 0.71 /
 * 0.44 — far too tall and round through the middle. The real crown is a
 * rounded cap out to ~0.6 of the spread and then a long, almost flat skirt
 * that only falls away at the very edge: the mushroom profile the client
 * asked for.
 */
function domeProfile(u: number) {
  if (u <= 0.6) {
    // Rounded cap: 1.00 at the trunk down to 0.60 at the shoulder.
    const t = u / 0.6
    return 1 - 0.4 * t * t
  }
  if (u <= 0.9) {
    // The skirt. Straight line through the measured 0.50 at u=0.7 and
    // 0.44 at u=0.8 — this near-horizontal run is what makes it an umbrella.
    return 0.6 - 0.8 * (u - 0.6)
  }
  // The last tenth of the spread drops away quickly: the drooping rim.
  const t = (u - 0.9) / 0.1
  return 0.36 * Math.sqrt(Math.max(0, 1 - t * t))
}

/**
 * The lit crown surface for a radius/angle, before scaling.
 *
 * The lumps are deliberately big and multi-frequency, and they get stronger
 * towards the rim: in the photographs the edge is ragged, dipping and rising
 * by metres, and nowhere near a clean circle. The vertical wobble fades to
 * nothing at u = 0 so the apex stays a single clean point.
 */
function rawSurface(u: number, theta: number, target: Vector3) {
  const ramp = 0.35 + 0.65 * u

  const radialLump =
    1 +
    ramp *
      (0.055 * Math.sin(theta * 3 + 0.9) +
        0.04 * Math.sin(theta * 5 + 2.4) +
        0.026 * Math.sin(theta * 8 + 4.1) +
        0.03 * Math.sin(theta * 6 + u * 5))

  // Up to ~2.1 m of dip and rise in the silhouette.
  const wobble =
    Math.min(1, u / 0.12) *
    ramp *
    (0.95 * Math.sin(theta * 3 + 2.2) +
      0.7 * Math.sin(theta * 5 + 0.6) +
      0.45 * Math.sin(theta * 8 + 3.9))

  const radius = CANOPY_RADIUS * u * radialLump
  return target.set(
    radius * Math.cos(theta),
    CANOPY_RIM_Y + CROWN_RISE * domeProfile(u) + wobble,
    radius * Math.sin(theta),
  )
}

/**
 * A crown point scaled about the anchor on the trunk axis. `scale` of 1 is the
 * lit surface, SHELL_SCALE is the dark shell. Anything >= 1 is outside the
 * shell and therefore can never be hidden by it.
 */
function canopyPoint(u: number, theta: number, scale: number, target = new Vector3()) {
  rawSurface(u, theta, target)
  target.x *= scale
  target.z *= scale
  target.y = CANOPY_ANCHOR_Y + (target.y - CANOPY_ANCHOR_Y) * scale
  return target
}

/** Outward direction at a crown point, used to face the stars out of the dome. */
function outwardFrom(point: Vector3, target: Vector3) {
  return target
    .set(point.x, point.y - CANOPY_ANCHOR_Y, point.z)
    .normalize()
    .add(point)
}

/**
 * The dark canopy mass. Built from the same surface function as the bulbs so
 * the lumps line up exactly, then pulled in to SHELL_SCALE about the anchor.
 */
function buildShellGeometry() {
  const rings = 18
  const segments = 56
  const positions = new Float32Array((rings + 1) * (segments + 1) * 3)
  const indices: number[] = []
  const point = new Vector3()

  let v = 0
  for (let i = 0; i <= rings; i++) {
    const u = i / rings
    for (let j = 0; j <= segments; j++) {
      const theta = (j / segments) * Math.PI * 2
      canopyPoint(u, theta, SHELL_SCALE, point)
      positions[v * 3] = point.x
      positions[v * 3 + 1] = point.y
      positions[v * 3 + 2] = point.z
      v++
    }
  }

  const stride = segments + 1
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * stride + j
      const b = a + stride
      // Ring 0 collapses to the apex, so it only needs one triangle.
      if (i > 0) indices.push(a, b, a + 1)
      indices.push(b, b + 1, a + 1)
    }
  }

  const geom = new BufferGeometry()
  geom.setAttribute('position', new BufferAttribute(positions, 3))
  geom.setIndex(indices)
  geom.computeVertexNormals()
  return geom
}

type RainTreeProps = {
  /** 0 = daylight (lights off), 1 = night. */
  night: number
}

type BranchPlacement = {
  key: string
  position: [number, number, number]
  rotation: [number, number, number]
}

export default function RainTree({ night }: RainTreeProps) {
  const pointsRef = useRef<Points>(null)
  const materialRef = useRef<ShaderMaterial>(null)

  const {
    geometry,
    shellGeometry,
    uniforms,
    starGeometry,
    apexGeometry,
    stars,
    bells,
    branches,
  } = useMemo(() => {
    const rng = createRng(1886)

    // Push-based so the shapes can be authored freely without hand-counting.
    const positions: number[] = []
    const tints: number[] = []
    const seeds: number[] = []
    const sizes: number[] = []
    const kinds: number[] = []
    const sparkles: number[] = []
    const bobs: number[] = []

    const write = (
      point: Vector3,
      kind: number,
      size: number,
      sparkle: number,
      tint: Color,
      bob = 0,
    ) => {
      positions.push(point.x, point.y, point.z)
      tints.push(tint.r, tint.g, tint.b)
      seeds.push(rng())
      sizes.push(size)
      kinds.push(kind)
      sparkles.push(sparkle)
      bobs.push(bob)
    }

    const grey = (value: number) => new Color(value, value, value)
    const scratch = new Vector3()

    // --- Curtain strands over the whole dome -------------------------------
    // The streaks in the photographs run from near the crown top straight down
    // the outside of the dome and past the rim. Each curtain follows one
    // meridian, so the dome ends up covered in vertical lines everywhere.
    for (let s = 0; s < CURTAINS; s++) {
      const theta0 = rng() * Math.PI * 2
      // A slight twist, because the real strings are never pulled dead
      // straight down a meridian.
      const drift = (rng() - 0.5) * 0.25
      // Biased towards the top: that is where the strands visibly converge.
      const uStart = 0.03 + 0.5 * Math.pow(rng(), 1.6)
      const uEnd = Math.min(1, 0.86 + rng() * 0.17)
      // Sitting just proud of the lit surface keeps the line clear of the shell.
      const lift = 1.004 + rng() * 0.02

      let tail = new Vector3()
      for (let i = 0; i < CURTAIN_SURFACE_BULBS; i++) {
        const t = i / (CURTAIN_SURFACE_BULBS - 1)
        // t^0.85 puts a few more bulbs out at the rim, where the surface area is.
        const u = uStart + (uEnd - uStart) * Math.pow(t, 0.85)
        const theta = theta0 + drift * (u - uStart)
        const point = canopyPoint(u, theta, lift, new Vector3())
        // Tiny per-bulb jitter so the lines are strings, not laser beams.
        point.x += (rng() - 0.5) * 0.25
        point.z += (rng() - 0.5) * 0.25
        write(
          point,
          KIND_CANOPY,
          1.45 + rng() * 0.65,
          rng() > 0.93 ? 1 : 0,
          grey(0.85 + rng() * 0.3),
        )
        if (i === CURTAIN_SURFACE_BULBS - 1) tail = point.clone()
      }

      // Free-hanging tail below the rim. Clamped so a dip in the lumpy rim
      // can never push a strand through the ground.
      const drop = Math.min(1.5 + rng() * 6.5, Math.max(0, tail.y - 2.2))
      if (drop > 0.8) {
        for (let i = 1; i <= CURTAIN_TAIL_BULBS; i++) {
          const t = i / CURTAIN_TAIL_BULBS
          scratch.set(
            tail.x + (rng() - 0.5) * 0.3,
            tail.y - drop * t,
            tail.z + (rng() - 0.5) * 0.3,
          )
          write(
            scratch,
            KIND_TAIL,
            1.3 + rng() * 0.5,
            rng() > 0.9 ? 1 : 0,
            grey(0.9 + rng() * 0.2),
          )
        }
      }
    }

    // --- Loose fill, so the curtains do not read as a wireframe -------------
    for (let i = 0; i < CANOPY_FILL; i++) {
      const theta = rng() * Math.PI * 2
      // sqrt keeps the scatter even per unit of surface rather than per unit
      // of radius, which would crowd the trunk.
      const u = Math.sqrt(rng()) * 0.99
      canopyPoint(u, theta, 1.004 + rng() * 0.03, scratch)
      write(
        scratch,
        KIND_CANOPY,
        1.4 + rng() * 0.7,
        rng() > 0.93 ? 1 : 0,
        grey(0.85 + rng() * 0.3),
      )
    }

    // --- Trunk and limbs, wrapped green ------------------------------------
    for (let i = 0; i < TRUNK_LIGHTS; i++) {
      const tint = grey(0.9 + rng() * 0.2)
      if (rng() < 0.5) {
        const h = rng() * TRUNK_HEIGHT
        const angle = h * 2.4 + rng() * 0.5
        // The bole tapers 2.5 -> 1.5, so wrap a hand's width outside it.
        const radius =
          TRUNK_BASE_RADIUS +
          0.12 -
          (h / TRUNK_HEIGHT) * (TRUNK_BASE_RADIUS - TRUNK_TOP_RADIUS)
        scratch.set(Math.cos(angle) * radius, 0.4 + h, Math.sin(angle) * radius)
      } else {
        const branch = Math.floor(rng() * BRANCH_COUNT)
        const angle = (branch / BRANCH_COUNT) * Math.PI * 2
        const reach = rng() * BRANCH_LENGTH
        const spin = rng() * Math.PI * 2
        // Wrapped around the limb on its own surface, not buried inside the
        // cylinder — a bulb inside the limb is as invisible as one inside the
        // canopy shell. e1/e2 are the two unit normals of the limb axis.
        const limbRadius =
          BRANCH_BASE_RADIUS -
          (reach / BRANCH_LENGTH) * (BRANCH_BASE_RADIUS - BRANCH_TIP_RADIUS)
        const offset = limbRadius + 0.18
        const cosA = Math.cos(angle)
        const sinA = Math.sin(angle)
        const cosT = Math.cos(BRANCH_TILT)
        const sinT = Math.sin(BRANCH_TILT)
        const e1x = -sinA
        const e1z = cosA
        const e2x = -cosA * sinT
        const e2y = cosT
        const e2z = -sinA * sinT
        const cs = Math.cos(spin) * offset
        const sn = Math.sin(spin) * offset
        scratch.set(
          cosA * (2 + reach * cosT) + e1x * cs + e2x * sn,
          TRUNK_HEIGHT - 0.2 + reach * sinT + e2y * sn,
          sinA * (2 + reach * cosT) + e1z * cs + e2z * sn,
        )
      }
      write(scratch, KIND_GREEN, 1.5 + rng() * 0.6, rng() > 0.9 ? 1 : 0, tint)
    }

    // --- The green tree-of-lights frame at the base ------------------------
    // Three flat frames ringed around the trunk at MOTIF_RADIUS. They stand
    // clear of the bole (radius <= 2.5) and finish below the limbs, so nothing
    // can occlude them. Brighter tints than the trunk wrap because in the
    // photos this structure is the one thing that outshines the dome.
    const motifTint = () => grey(1.25 + rng() * 0.25)
    for (let f = 0; f < MOTIF_FRAMES; f++) {
      const azimuth = (f / MOTIF_FRAMES) * Math.PI * 2 + 0.4
      const cx = Math.cos(azimuth) * MOTIF_RADIUS
      const cz = Math.sin(azimuth) * MOTIF_RADIUS
      // Tangential axis of this frame, so it faces outwards.
      const tx = -Math.sin(azimuth)
      const tz = Math.cos(azimuth)
      const place = (sideways: number, height: number) =>
        scratch.set(cx + tx * sideways, height, cz + tz * sideways)

      // Stout stylised trunk: two uprights with rungs between them.
      const trunkTop = MOTIF_HEIGHT * 0.42
      for (let i = 0; i < 26; i++) {
        const h = 0.35 + (i / 25) * trunkTop
        for (const side of [-1, 1]) {
          write(place(side * 0.45, h), KIND_GREEN, 2.6 + rng() * 0.8, 0, motifTint())
        }
      }
      for (let i = 0; i < 7; i++) {
        const h = 0.8 + (i / 6) * (trunkTop - 0.8)
        for (let k = 0; k < 3; k++) {
          write(
            place(-0.45 + (k / 2) * 0.9, h),
            KIND_GREEN,
            2.3 + rng() * 0.6,
            0,
            motifTint(),
          )
        }
      }

      // Branch pairs arcing up and out. The reach follows a sine of height so
      // the tips trace the rounded crown the frame has in the photographs.
      const branchLevels = 6
      for (let b = 0; b < branchLevels; b++) {
        const hb = trunkTop * 0.55 + (b / (branchLevels - 1)) * (MOTIF_HEIGHT * 0.52)
        const shape = Math.sin(Math.PI * ((hb - 1.2) / (MOTIF_HEIGHT - 0.6)))
        const reach = MOTIF_HALF_WIDTH * Math.pow(Math.max(0.15, shape), 0.7)
        const rise = reach * 0.45
        for (const side of [-1, 1]) {
          for (let i = 0; i < 14; i++) {
            const t = (i + 1) / 14
            const bend = Math.sin((t * Math.PI) / 2)
            write(
              place(side * (0.45 + reach * bend), hb + rise * (1 - Math.cos(bend))),
              KIND_GREEN,
              2.4 + rng() * 0.7,
              rng() > 0.85 ? 1 : 0,
              motifTint(),
            )
          }
          // A little curl at each tip, the way the real frame is scrolled.
          const tipS = side * (0.45 + reach)
          const tipH = hb + rise
          for (let i = 0; i < 5; i++) {
            const a = (i / 5) * Math.PI * 1.4
            write(
              place(tipS - side * 0.5 * (1 - Math.cos(a)), tipH + 0.5 * Math.sin(a)),
              KIND_GREEN,
              2.4 + rng() * 0.7,
              0,
              motifTint(),
            )
          }
        }
      }

      // Crown spray over the frame's top.
      for (let k = 0; k < 3; k++) {
        const lean = (k - 1) * 0.9
        for (let i = 0; i < 9; i++) {
          const t = i / 8
          write(
            place(lean * t, MOTIF_HEIGHT * 0.78 + t * (MOTIF_HEIGHT * 0.22)),
            KIND_GREEN,
            2.4 + rng() * 0.8,
            rng() > 0.8 ? 1 : 0,
            motifTint(),
          )
        }
      }
    }

    // --- 100+ dancing balls under the crown --------------------------------
    const ballPalette = BALL_COLORS.map((hex) => new Color(hex))
    for (let i = 0; i < BALL_COUNT; i++) {
      const theta = rng() * Math.PI * 2
      const u = 0.2 + rng() * 0.75
      const anchor = canopyPoint(u, theta, 1.0, new Vector3())
      const drop = Math.min(1.5 + rng() * 3.5, Math.max(0, anchor.y - 3))
      scratch.set(anchor.x, anchor.y - drop, anchor.z)
      write(
        scratch,
        KIND_BALL,
        3.4 + rng() * 1.6,
        0,
        ballPalette[Math.floor(rng() * ballPalette.length)],
        0.35 + rng() * 0.5,
      )
    }

    const geom = new BufferGeometry()
    geom.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3))
    geom.setAttribute('aTint', new BufferAttribute(Float32Array.from(tints), 3))
    geom.setAttribute('aSeed', new BufferAttribute(Float32Array.from(seeds), 1))
    geom.setAttribute('aSize', new BufferAttribute(Float32Array.from(sizes), 1))
    geom.setAttribute('aKind', new BufferAttribute(Float32Array.from(kinds), 1))
    geom.setAttribute('aSparkle', new BufferAttribute(Float32Array.from(sparkles), 1))
    geom.setAttribute('aBob', new BufferAttribute(Float32Array.from(bobs), 1))
    geom.boundingSphere = new Sphere(
      new Vector3(0, TREE_HEIGHT * 0.5, 0),
      CANOPY_RADIUS * 1.25,
    )

    // --- 170 stars pinned across the whole crown ---------------------------
    // Area-weighted (sqrt) so they cover the dome evenly from apex to rim,
    // which is how they are strung in the photographs — not just near the top.
    const dummy = new Object3D()
    const facing = new Vector3()
    const starList = Array.from({ length: STAR_COUNT }, (_, i) => {
      const theta = rng() * Math.PI * 2
      const u = Math.sqrt(rng()) * 0.97
      const point = canopyPoint(u, theta, 1.05, new Vector3())
      dummy.position.copy(point)
      dummy.lookAt(outwardFrom(point, facing))
      return {
        key: `star-${i}`,
        position: [point.x, point.y, point.z] as [number, number, number],
        rotation: [dummy.rotation.x, dummy.rotation.y, dummy.rotation.z] as [
          number,
          number,
          number,
        ],
        scale: 0.75 + rng() * 0.7,
      }
    })

    // --- 150 clay bells hanging under the crown ----------------------------
    const bellList = Array.from({ length: BELL_COUNT }, (_, i) => {
      const theta = rng() * Math.PI * 2
      const u = 0.3 + rng() * 0.68
      const anchor = canopyPoint(u, theta, 1.0, new Vector3())
      const drop = Math.min(1.2 + rng() * 2.6, Math.max(0, anchor.y - 3))
      return {
        key: `bell-${i}`,
        position: [anchor.x, anchor.y - drop, anchor.z] as [number, number, number],
        scale: 0.9 + rng() * 0.6,
      }
    })

    // --- Main limbs --------------------------------------------------------
    const up = new Vector3(0, 1, 0)
    const dir = new Vector3()
    const branchList: BranchPlacement[] = Array.from(
      { length: BRANCH_COUNT },
      (_, i) => {
        const angle = (i / BRANCH_COUNT) * Math.PI * 2
        dir
          .set(
            Math.cos(angle) * Math.cos(BRANCH_TILT),
            Math.sin(BRANCH_TILT),
            Math.sin(angle) * Math.cos(BRANCH_TILT),
          )
          .normalize()
        dummy.quaternion.setFromUnitVectors(up, dir)
        const mid = new Vector3(Math.cos(angle) * 2, TRUNK_HEIGHT - 0.2, Math.sin(angle) * 2)
          .addScaledVector(dir, BRANCH_LENGTH / 2)
        return {
          key: `branch-${i}`,
          position: [mid.x, mid.y, mid.z] as [number, number, number],
          rotation: [dummy.rotation.x, dummy.rotation.y, dummy.rotation.z] as [
            number,
            number,
            number,
          ],
        }
      },
    )

    return {
      geometry: geom,
      shellGeometry: buildShellGeometry(),
      uniforms: {
        uTime: { value: 0 },
        uMix: { value: 0 },
        uColorA: { value: new Color(TREE_THEMES[0].color) },
        uColorB: { value: new Color(TREE_THEMES[1].color) },
        uPulse: { value: 1 },
      },
      starGeometry: makeStarGeometry(1.25, 0.5),
      apexGeometry: makeStarGeometry(2.6, 1.05),
      stars: starList,
      bells: bellList,
      branches: branchList,
    }
  }, [])

  const themeIndex = useRef(0)
  const themeClock = useRef(0)

  useFrame((state, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05)
    const material = materialRef.current
    if (!material) return

    material.uniforms.uTime.value = state.clock.elapsedTime

    // Hold a theme, then cross-fade into the next one.
    themeClock.current += delta
    if (themeClock.current > THEME_HOLD + THEME_FADE) {
      themeClock.current = 0
      themeIndex.current = (themeIndex.current + 1) % TREE_THEMES.length
      material.uniforms.uColorA.value.set(TREE_THEMES[themeIndex.current].color)
      material.uniforms.uColorB.value.set(
        TREE_THEMES[(themeIndex.current + 1) % TREE_THEMES.length].color,
      )
    }
    material.uniforms.uMix.value =
      themeClock.current <= THEME_HOLD
        ? 0
        : (themeClock.current - THEME_HOLD) / THEME_FADE

    // Slow breathing pulse; lights fade out in daylight.
    const breathe = 0.9 + Math.sin(state.clock.elapsedTime * 0.9) * 0.1
    material.uniforms.uPulse.value = breathe * night
  })

  const starBrightness = useMemo(
    () => new Color().setScalar(0.18 + 0.82 * night),
    [night],
  )

  return (
    <group>
      {/* Dark canopy mass, so you can't see through to lights on the far side. */}
      <mesh geometry={shellGeometry}>
        <meshStandardMaterial color="#17301c" roughness={1} flatShading side={DoubleSide} />
      </mesh>

      {/* Stout low bole */}
      <mesh position-y={TRUNK_HEIGHT / 2} castShadow receiveShadow>
        <cylinderGeometry
          args={[TRUNK_TOP_RADIUS, TRUNK_BASE_RADIUS, TRUNK_HEIGHT, 14]}
        />
        <meshStandardMaterial color="#4a3b2c" roughness={1} />
      </mesh>

      {/* Main limbs lifting into the crown, all finishing under the shell */}
      {branches.map((branch) => (
        <mesh
          key={branch.key}
          position={branch.position}
          rotation={branch.rotation}
          castShadow
        >
          <cylinderGeometry
            args={[BRANCH_TIP_RADIUS, BRANCH_BASE_RADIUS, BRANCH_LENGTH, 8]}
          />
          <meshStandardMaterial color="#4a3b2c" roughness={1} />
        </mesh>
      ))}

      {/* Every bulb, curtain strand and dancing ball, in one draw call */}
      <points ref={pointsRef} geometry={geometry} frustumCulled={false}>
        <shaderMaterial
          ref={materialRef}
          vertexShader={vertexShader}
          fragmentShader={fragmentShader}
          uniforms={uniforms}
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
        />
      </points>

      {/* 170 stars across the canopy */}
      <Instances limit={STAR_COUNT} geometry={starGeometry} frustumCulled={false}>
        <meshBasicMaterial toneMapped={false} color={starBrightness} side={DoubleSide} />
        {stars.map((star) => (
          <Instance
            key={star.key}
            position={star.position}
            rotation={star.rotation}
            scale={star.scale}
          />
        ))}
      </Instances>

      {/* 150 clay bells */}
      <Instances limit={BELL_COUNT} frustumCulled={false}>
        <cylinderGeometry args={[0.09, 0.2, 0.32, 8, 1, true]} />
        <meshStandardMaterial color="#b4542c" roughness={0.85} side={DoubleSide} />
        {bells.map((bell) => (
          <Instance key={bell.key} position={bell.position} scale={bell.scale} />
        ))}
      </Instances>

      {/* Finial star at the crown, as in the 2023/2024/2025 photographs */}
      <mesh geometry={apexGeometry} position={[0, TREE_HEIGHT + 1.8, 0]}>
        <meshBasicMaterial toneMapped={false} color={starBrightness} side={DoubleSide} />
      </mesh>

      {/* The tree throws real light on the crowd underneath */}
      {night > 0.05 && (
        <pointLight
          position={[0, 12, 0]}
          intensity={520 * night}
          distance={120}
          decay={1.7}
          color="#ffb978"
        />
      )}
    </group>
  )
}
