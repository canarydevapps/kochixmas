/**
 * THOPPUMPADY BRIDGE — the festive LED strips. The owner's words: "put lights
 * fully, stripes like LED, small, full on top and both sides of this bridge".
 *
 * Strings of small LED dots outlining the whole bridge:
 *
 *   rail      along the top of both parapets, foot to foot, ramps included
 *             (on a thin cap channel drawn in the structure)
 *   deckEdge  along both deck fascias, foot to foot, ramps included
 *   leg       up every lift-tower upright, on two opposite corners
 *   chord     along the top and bottom chords of the girders tying the towers
 *   girder    along those girders' diagonals
 *   across    under every across-road beam at the tower tops
 *   portal    under the portal beams and along the X braces of the towers'
 *             outer faces, overhead as you walk through
 *
 * ONE draw call: every dot is a vertex of one `Points` geometry, drawn as a
 * round sprite by the shader below. The look (warm white, a slow festive
 * colour chase climbing from both feet to the tower tops, a gentle twinkle,
 * the odd sparkle) is all uniforms (`uTime`, `uNight`) and two per-dot
 * attributes (`aRun`, `aSeed`), so nothing recompiles. No real lights.
 *
 * LOCAL FRAME, as `thoppumpadyGeometry.ts`: x = v (across, + east), y = world
 * y, z = LENGTH / 2 - u.
 */

import { BufferGeometry, Float32BufferAttribute } from 'three'
import {
  DECK_Y,
  LENGTH,
  OUTER_HALF_WIDTH,
  PARAPET_HEIGHT,
  RAIL_V,
  RAMP_RUN,
  STATIONS,
  TOWER,
  deckSurfaceAt,
} from './thoppumpadySite'

/** The strips' numbers. */
export const THOPPUMPADY_LED = {
  /** Dot pitch along every strip, metres. */
  spacing: 0.15,
  /** A dot's world diameter, metres (a bulb with its diffuser). */
  size: 0.055,
  /** Smallest dot on screen, pixels, so the far strips never break up. */
  minPixels: 1.6,
  /** Height of the parapet cap channel's top over the walking surface, metres. */
  capTop: PARAPET_HEIGHT + 0.02,
  /** Deck-edge strip, metres out from the fascia and down from the deck top. */
  edgeOut: 0.07,
  edgeDown: 0.07,
} as const

export type LedKind = 'rail' | 'deckEdge' | 'leg' | 'chord' | 'girder' | 'across' | 'portal'

type V3 = readonly [number, number, number]

/** One continuous strip: a polyline in the local frame. */
export type LedRun = {
  readonly kind: LedKind
  /** -1 west, 1 east, 0 across the road. */
  readonly side: -1 | 0 | 1
  readonly points: readonly V3[]
}

/** Local z of a station. */
const lz = (u: number) => LENGTH / 2 - u
/** The drawn deck top (2 cm over the walking surface, as the structure). */
const top = (u: number) => deckSurfaceAt(u) + 0.02

/** The profile's kinks, foot to foot: the deck is straight between them. */
const PROFILE_U = [0, RAMP_RUN, LENGTH - RAMP_RUN, LENGTH] as const

/** Every strip on the bridge. */
export function thoppumpadyLedRuns(): LedRun[] {
  const L = THOPPUMPADY_LED
  const T = TOWER
  const out: LedRun[] = []
  const halfLeg = T.leg / 2
  const { pierSouth, pierNorth } = STATIONS

  for (const side of [-1, 1] as const) {
    // Along the parapet top, riding the cap channel.
    out.push({
      kind: 'rail',
      side,
      points: PROFILE_U.map((u): V3 => [side * RAIL_V, top(u) + L.capTop + L.size / 2, lz(u)]),
    })
    // Along the deck fascia.
    out.push({
      kind: 'deckEdge',
      side,
      points: PROFILE_U.map((u): V3 => [side * (OUTER_HALF_WIDTH + L.edgeOut), top(u) - L.edgeDown, lz(u)]),
    })
  }

  // Up every upright, on its outermost corner and the opposite one facing the
  // road, so a leg is traced from every side.
  const off = halfLeg + 0.025
  for (const pier of [pierSouth, pierNorth]) {
    const zc = lz(pier)
    for (const side of [-1, 1] as const) {
      for (const z of [lz(pier - T.alongHalf), lz(pier + T.alongHalf)]) {
        const out_ = Math.sign(z - zc)
        for (const k of [1, -1] as const) {
          const x = side * T.v + k * side * off
          const zz = z + k * out_ * off
          out.push({ kind: 'leg', side, points: [[x, DECK_Y + 0.2, zz], [x, T.topY - 0.12, zz]] })
        }
      }
    }
  }

  // The lattice girders tying the towers together at the top, each side.
  const uA = pierSouth + T.alongHalf
  const uB = pierNorth - T.alongHalf
  const yTop = T.topY
  const yBot = T.topY - T.girderDepth
  const under = 0.1 + 0.03
  for (const side of [-1, 1] as const) {
    const x = side * T.v
    // Top chord runs on over both tower tops, end to end.
    const uOut0 = pierSouth - T.alongHalf - halfLeg
    const uOut1 = pierNorth + T.alongHalf + halfLeg
    out.push({ kind: 'chord', side, points: [[x, yTop - under, lz(uOut0)], [x, yTop - under, lz(uOut1)]] })
    out.push({ kind: 'chord', side, points: [[x, yBot - under, lz(uA)], [x, yBot - under, lz(uB)]] })
    // Diagonals, on their outer-lower edge.
    const panels = 8
    const dx = side * 0.07
    for (let i = 0; i < panels; i += 1) {
      const u0 = uA + ((uB - uA) * i) / panels
      const u1 = uA + ((uB - uA) * (i + 1)) / panels
      const up = i % 2 === 0
      const y0 = up ? yBot : yTop
      const y1 = up ? yTop : yBot
      // Trim the ends so the dots stop at the chords instead of inside them.
      const trim = 0.14 / Math.hypot(u1 - u0, y1 - y0)
      const a: V3 = [x + dx, y0 + (y1 - y0) * trim - 0.05, lz(u0 + (u1 - u0) * trim)]
      const b: V3 = [x + dx, y1 - (y1 - y0) * trim - 0.05, lz(u1 - (u1 - u0) * trim)]
      out.push({ kind: 'girder', side, points: [a, b] })
    }
  }

  // Under every across-road beam at the top: both faces of each tower and
  // the three ties between.
  const acrossZ = [
    lz(pierSouth - T.alongHalf),
    lz(pierNorth + T.alongHalf),
    ...[0, 1, 2, 3, 4].map((i) => lz(uA + ((uB - uA) * i) / 4)),
  ]
  for (const z of acrossZ) {
    out.push({ kind: 'across', side: 0, points: [[-T.v + off, yTop - under, z], [T.v - off, yTop - under, z]] })
  }

  // The portals: under the beam over the road on every face, and the X
  // braces on each tower's outer face (the ones you walk towards).
  for (const pier of [pierSouth, pierNorth]) {
    const outer = pier === pierSouth ? lz(pier - T.alongHalf) : lz(pier + T.alongHalf)
    for (const z of [lz(pier - T.alongHalf), lz(pier + T.alongHalf)]) {
      out.push({
        kind: 'portal',
        side: 0,
        points: [[-T.v + off, T.portalY - under, z], [T.v - off, T.portalY - under, z]],
      })
    }
    const ys = [T.portalY, (T.portalY + T.topY) / 2, T.topY]
    const zOut = outer + Math.sign(outer - lz(pier)) * 0.08
    for (let i = 0; i < 2; i += 1) {
      const ya = ys[i]
      const yb = ys[i + 1]
      for (const dir of [1, -1] as const) {
        const xa = -dir * (T.v - off)
        const xb = dir * (T.v - off)
        out.push({ kind: 'portal', side: 0, points: [[xa, ya + 0.12, zOut], [xb, yb - 0.12, zOut]] })
      }
    }
  }
  return out
}

/** One dot. */
export type LedDot = {
  readonly kind: LedKind
  readonly side: -1 | 0 | 1
  readonly x: number
  readonly y: number
  readonly z: number
  /** The chase coordinate: metres from the nearer foot, plus height over the deck. */
  readonly run: number
}

/** Station along the bridge of a local z. */
const uOf = (z: number) => LENGTH / 2 - z

/** Every dot, the runs sampled at an even pitch, both ends included. */
export function thoppumpadyLedDots(runs: readonly LedRun[] = thoppumpadyLedRuns()): LedDot[] {
  const pitch = THOPPUMPADY_LED.spacing
  const dots: LedDot[] = []
  const push = (run: LedRun, p: V3) => {
    const u = uOf(p[2])
    const chase = Math.min(u, LENGTH - u) + Math.max(0, p[1] - DECK_Y)
    dots.push({ kind: run.kind, side: run.side, x: p[0], y: p[1], z: p[2], run: chase })
  }
  for (const run of runs) {
    const pts = run.points
    let total = 0
    const seg: number[] = []
    for (let i = 0; i + 1 < pts.length; i += 1) {
      const d = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1], pts[i + 1][2] - pts[i][2])
      seg.push(d)
      total += d
    }
    const n = Math.max(1, Math.round(total / pitch))
    const step = total / n
    let i = 0
    let start = 0
    for (let k = 0; k <= n; k += 1) {
      const s = Math.min(total, k * step)
      while (i < seg.length - 1 && s > start + seg[i]) {
        start += seg[i]
        i += 1
      }
      const t = seg[i] > 0 ? (s - start) / seg[i] : 0
      const a = pts[i]
      const b = pts[i + 1]
      push(run, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t])
    }
  }
  return dots
}

/** A stable hash in 0..1 for a dot's twinkle phase. */
function seed(i: number): number {
  const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453
  return s - Math.floor(s)
}

/** The strips as one `Points` geometry: position, `aRun`, `aSeed`. */
export function buildThoppumpadyLeds(): BufferGeometry {
  const dots = thoppumpadyLedDots()
  const position = new Float32Array(dots.length * 3)
  const run = new Float32Array(dots.length)
  const seeds = new Float32Array(dots.length)
  dots.forEach((d, i) => {
    position[i * 3] = d.x
    position[i * 3 + 1] = d.y
    position[i * 3 + 2] = d.z
    run[i] = d.run
    seeds[i] = seed(i)
  })
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3))
  geometry.setAttribute('aRun', new Float32BufferAttribute(run, 1))
  geometry.setAttribute('aSeed', new Float32BufferAttribute(seeds, 1))
  geometry.computeBoundingSphere()
  geometry.computeBoundingBox()
  return geometry
}

/* -------------------------------------------------------------- shader --- */

/**
 * Per-dot colour is worked out in the vertex shader (a dot is one colour), so
 * the fragment shader only cuts the round bulb and shades its diffuser.
 *
 *   warm white  the strings' base colour, always
 *   chase       a brightness wave running up from both feet to the tower tops
 *   colour band a slow festive sweep (gold, red, green, sapphire) that rolls
 *               along the strips and fades back to warm white
 *   twinkle     every dot breathing a little on its own phase
 *   sparkle     now and then a dot flashes white
 *
 * Day: lit dimly (as the festive trees' bulbs are), reading as small pale
 * fittings. Night: bright, into the bloom.
 */
export const ledVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uNight;
  uniform float uSize;
  uniform float uViewportH;
  uniform float uMinPixels;
  attribute float aRun;
  attribute float aSeed;
  varying vec3 vColor;
  #include <fog_pars_vertex>

  vec3 festive(float h) {
    h = fract(h) * 4.0;
    float f = smoothstep(0.0, 1.0, fract(h));
    vec3 gold = vec3(1.0, 0.55, 0.08);
    vec3 red = vec3(1.0, 0.07, 0.05);
    vec3 green = vec3(0.08, 1.0, 0.24);
    vec3 blue = vec3(0.14, 0.3, 1.0);
    if (h < 1.0) return mix(gold, red, f);
    if (h < 2.0) return mix(red, green, f);
    if (h < 3.0) return mix(green, blue, f);
    return mix(blue, gold, f);
  }

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    bool perspective = projectionMatrix[2][3] == -1.0;
    float px = uSize * projectionMatrix[1][1] * 0.5 * uViewportH;
    if (perspective) px /= max(-mvPosition.z, 0.05);
    gl_PointSize = clamp(px, uMinPixels, 28.0);
    // A dot smaller than its minimum sprite gives up light in proportion, so
    // a distant strip reads as a fine line, not a fat one.
    float fade = clamp(px / uMinPixels, 0.3, 1.0);

    vec3 warm = vec3(1.0, 0.80, 0.52);
    float chase = 0.5 + 0.5 * sin(aRun * 0.85 - uTime * 2.6);
    float band = smoothstep(0.25, 0.9, sin(aRun * 0.11 - uTime * 0.32));
    vec3 c = mix(warm, festive(aRun * 0.03 - uTime * 0.025), band * 0.9);
    float twinkle = 0.82 + 0.18 * sin(uTime * (1.4 + aSeed * 2.3) + aSeed * 40.0);
    float level = (0.5 + 0.5 * chase) * twinkle;
    float s = fract(aSeed * 173.31 + uTime * (0.06 + aSeed * 0.08));
    float sparkle = smoothstep(0.975, 1.0, s) * uNight;
    // Coloured dots are driven less hard than white ones at night, so the
    // grade keeps their colour instead of washing them out to white; both
    // are still well over the night bloom threshold.
    float gain = 0.42 + mix(2.6, 1.5, band) * uNight;
    vColor = (c * level * gain + vec3(1.0, 0.95, 0.85) * sparkle * 2.5) * fade;
    #include <fog_vertex>
  }
`

export const ledFragmentShader = /* glsl */ `
  varying vec3 vColor;
  #include <fog_pars_fragment>
  void main() {
    vec2 d = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(d, d);
    if (r2 > 1.0) discard;
    // Bright centre, softer diffuser rim.
    gl_FragColor = vec4(vColor * (0.55 + 0.75 * (1.0 - r2)), 1.0);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`
