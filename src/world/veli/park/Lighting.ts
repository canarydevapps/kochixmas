/**
 * Festoon lights and park lamps for the play park.
 *
 * BUDGET: zero extra three.js lights. The scene already carries its sun,
 * hemisphere, ambient and the rain tree's point light, and a phone cannot
 * afford more shadow-casting or even unshadowed lights across 160 m of park.
 * Everything that glows here is emissive geometry: unlit (meshBasicMaterial)
 * bulbs and lenses whose brightness is multiplied down by `night`, plus one
 * additive Points cloud for the haze around each bulb.
 *
 * This module is pure data and geometry — ParkFurniture renders it.
 */

import { BoxGeometry, BufferGeometry, Color, Float32BufferAttribute } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { FESTIVE_COLORS, createRng } from '../../layout'
import { APPROACH_LAMPS, CANOPIES, LAMPS, placePoint, type Vec3 } from './site'

type Post = { x: number; z: number; height: number }

/**
 * Short posts that exist only to carry festoon strings, in the park's LAYOUT
 * frame. `FESTOON_POSTS` below is this list placed on Land 2 — see the two
 * frames described in `site.ts`.
 */
const FESTOON_POSTS_LAYOUT: readonly Post[] = [
  // Ring around the central court.
  { x: 350, z: 1562, height: 3.6 },
  { x: 345.5, z: 1571, height: 3.6 },
  { x: 335, z: 1571.5, height: 3.6 },
  { x: 331.5, z: 1562, height: 3.6 },
  { x: 335.5, z: 1553, height: 3.6 },
  { x: 345, z: 1552.5, height: 3.6 },
  /* The festoon arch over the main approach, facing the rain tree. It is the
   * only thing left standing on the park's west edge now that the compound
   * wall and its gate piers are gone, and it still marks the way in. */
  { x: 318.6, z: 1574, height: 4.4 },
  { x: 318.6, z: 1580, height: 4.4 },
  // South lawn.
  { x: 330, z: 1618, height: 3.4 },
  { x: 341, z: 1617, height: 3.4 },
  { x: 346, z: 1636, height: 3.4 },
  { x: 332, z: 1642, height: 3.4 },
]

/** The festoon posts, placed. */
export const FESTOON_POSTS: readonly Post[] = FESTOON_POSTS_LAYOUT.map((post) => {
  const [x, z] = placePoint(post.x, post.z)
  return { ...post, x, z }
})

/** Spans, as index pairs into FESTOON_POSTS. */
const POST_SPANS: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [4, 5],
  [5, 0],
  [6, 7],
  [8, 9],
  [9, 10],
  [10, 11],
  [11, 8],
]

/** Bulb pitch along a string, in metres. */
const BULB_PITCH = 0.95
/** Sag as a fraction of span length — festoons hang generously. */
const SAG = 0.085
/**
 * ...but never low enough to walk into. A long span gets tensioned harder in
 * real life for exactly this reason; without the clamp the 24 m span across
 * the south lawn drooped to 1.15 m, straight through head height.
 */
const MIN_FESTOON_CLEARANCE = 2.6
/** Most bulbs are warm white; the rest are the festival colours. */
const WARM_WHITE = '#ffd9a0'

export type FestoonBulb = {
  position: Vec3
  color: Color
  scale: number
}

export type LightingBuild = {
  /** Every festoon wire, merged into one dark geometry. One draw call. */
  wire: BufferGeometry
  /** Bulbs, for a single InstancedMesh with per-instance colour. */
  bulbs: readonly FestoonBulb[]
  /** Lamp lenses, for a second small InstancedMesh. */
  lenses: readonly FestoonBulb[]
  /** Additive haze around every bulb and lens — one Points draw call. */
  haze: BufferGeometry
}

type SpanEnd = { x: number; y: number; z: number }

/**
 * Parabolic sag. A real catenary needs cosh; at these spans the two curves
 * differ by millimetres, and a parabola is three multiplies.
 */
function sagAt(t: number, span: number, lowestEnd: number): number {
  const headroom = Math.max(0.15, lowestEnd - MIN_FESTOON_CLEARANCE)
  const depth = Math.min(SAG * span, headroom)
  return -depth * 4 * t * (1 - t)
}

function stringBulbs(
  from: SpanEnd,
  to: SpanEnd,
  rng: () => number,
  palette: readonly Color[],
  out: FestoonBulb[],
  wireParts: BufferGeometry[],
): void {
  const dx = to.x - from.x
  const dz = to.z - from.z
  const span = Math.hypot(dx, dz)
  const count = Math.max(4, Math.round(span / BULB_PITCH))
  const lowestEnd = Math.min(from.y, to.y)

  let previous: Vec3 | null = null
  for (let i = 0; i <= count; i++) {
    const t = i / count
    const point: Vec3 = [
      from.x + dx * t,
      from.y + (to.y - from.y) * t + sagAt(t, span, lowestEnd),
      from.z + dz * t,
    ]

    // Wire segment from the previous bulb to this one: a thin box, oriented by
    // placing it at the midpoint and rotating it onto the chord.
    if (previous) {
      const segX = point[0] - previous[0]
      const segY = point[1] - previous[1]
      const segZ = point[2] - previous[2]
      const length = Math.hypot(segX, segY, segZ)
      const segment = new BoxGeometry(length, 0.035, 0.035)
      // Rotate about Z to pitch it, then about Y to aim it in plan.
      const horizontal = Math.hypot(segX, segZ)
      segment.rotateZ(Math.atan2(segY, horizontal))
      segment.rotateY(-Math.atan2(segZ, segX))
      segment.translate(
        previous[0] + segX / 2,
        previous[1] + segY / 2,
        previous[2] + segZ / 2,
      )
      wireParts.push(segment)
    }

    // Skip the two end bulbs: the string is tied off bare at the post.
    if (i > 0 && i < count) {
      const colored = rng() > 0.62
      out.push({
        position: point,
        color: colored
          ? palette[Math.floor(rng() * palette.length)]
          : new Color(WARM_WHITE),
        scale: colored ? 0.9 + rng() * 0.3 : 1 + rng() * 0.25,
      })
    }
    previous = point
  }
}

/**
 * Builds every light in the park. Deterministic: same seed, same bulbs, so the
 * park looks identical on every reload.
 */
export function buildLighting(seed = 31207): LightingBuild {
  const rng = createRng(seed)
  const palette = FESTIVE_COLORS.map((hex) => new Color(hex))
  const bulbs: FestoonBulb[] = []
  const wireParts: BufferGeometry[] = []

  // Strings between the tall spine lamps — these line the main walk.
  const spine = LAMPS.filter((lamp) => lamp.height >= 5)
  for (let i = 0; i < spine.length - 1; i++) {
    const a = spine[i]
    const b = spine[i + 1]
    stringBulbs(
      { x: a.x, y: a.height - 0.45, z: a.z },
      { x: b.x, y: b.height - 0.45, z: b.z },
      rng,
      palette,
      bulbs,
      wireParts,
    )
  }

  // Strings between the short festoon posts.
  for (const [fromIndex, toIndex] of POST_SPANS) {
    const a = FESTOON_POSTS[fromIndex]
    const b = FESTOON_POSTS[toIndex]
    stringBulbs(
      { x: a.x, y: a.height - 0.2, z: a.z },
      { x: b.x, y: b.height - 0.2, z: b.z },
      rng,
      palette,
      bulbs,
      wireParts,
    )
  }

  /* A string of bulbs tucked up under the eaves of every shade canopy. These
   * cost nothing — they join the one instanced bulb batch and the one haze
   * cloud that already exist — and they are what turns six pale roofs into six
   * lanterns after dark, which is how the canopies read in the reference
   * photograph. Hung just inside the fascia so the roof hides the bulb itself
   * and you see the light, not the lamp. */
  for (const canopy of CANOPIES) {
    const count = Math.max(6, Math.round((canopy.radius * Math.PI * 2) / 0.8))
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2
      const colored = rng() > 0.72
      bulbs.push({
        position: [
          canopy.x + Math.cos(angle) * (canopy.radius - 0.22),
          canopy.eaves - 0.16,
          canopy.z + Math.sin(angle) * (canopy.radius - 0.22),
        ] as Vec3,
        color: colored
          ? palette[Math.floor(rng() * palette.length)]
          : new Color(WARM_WHITE),
        scale: colored ? 0.85 + rng() * 0.3 : 1.05 + rng() * 0.25,
      })
    }
  }

  /* Lamp lenses: one glowing disc under each shade — the park's own posts and
   * the approach walk's street lamps alike. The approach lamps are deliberately
   * NOT in `LAMPS` (they would join the festoon chain above and string bulbs out
   * over the open ground between the park and the canal), so they are added
   * here, where a lens is just a lens. */
  const lenses: FestoonBulb[] = [...LAMPS, ...APPROACH_LAMPS].map((lamp) => ({
    position: [lamp.x, lamp.height - 0.22, lamp.z] as Vec3,
    // Sodium-tinted, the way municipal lamps in Kochi still read at night.
    color: new Color('#ffcb78'),
    scale: 2.6,
  }))

  // One additive Points cloud for the haze around everything that glows.
  const glowing = [...bulbs, ...lenses]
  const positions = new Float32Array(glowing.length * 3)
  const colors = new Float32Array(glowing.length * 3)
  for (let i = 0; i < glowing.length; i++) {
    const item = glowing[i]
    positions[i * 3] = item.position[0]
    positions[i * 3 + 1] = item.position[1]
    positions[i * 3 + 2] = item.position[2]
    colors[i * 3] = item.color.r
    colors[i * 3 + 1] = item.color.g
    colors[i * 3 + 2] = item.color.b
  }
  const haze = new BufferGeometry()
  haze.setAttribute('position', new Float32BufferAttribute(positions, 3))
  haze.setAttribute('color', new Float32BufferAttribute(colors, 3))
  haze.computeBoundingSphere()

  const wire = wireParts.length
    ? (mergeGeometries(wireParts) ?? new BufferGeometry())
    : new BufferGeometry()
  for (const part of wireParts) part.dispose()
  wire.computeBoundingSphere()

  return { wire, bulbs, lenses, haze }
}

/**
 * Brightness multiplier for emissive park lighting. The festoons are switched
 * on at dusk, not by the clock in here — `night` comes from the scene.
 */
export function lampBrightness(night: number): number {
  // A little light leaks even at dusk, and nothing is fully black by day.
  return 0.05 + 0.95 * Math.min(1, Math.max(0, night))
}
