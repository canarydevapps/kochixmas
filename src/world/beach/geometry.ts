/**
 * THE BEACH'S MESHES, built once from `plan.ts`. Three geometries, three draw
 * calls for the whole beach:
 *
 *   sand       the sand strip on the land and the slope down under the water,
 *              vertex-coloured dry / wet / sea-floor. Lit, static.
 *   shallows   a translucent turquoise sheet just over the water inside the
 *              beach, its opacity read from the sand's depth under it, with a
 *              lapping foam line at the waterline. The water itself is opaque
 *              and belongs to `marine/water`, so the shallow look is drawn here.
 *   props      every prop merged into one vertex-coloured mesh: umbrellas,
 *              towels, loungers, beach balls, balloon bunches on posts, rubber
 *              ducks, the buoy rope, lifeguard flags and the kites with their
 *              strings. Each vertex carries `aAnim` (pivot xyz, mode) and
 *              `aParam` (phase, slot-or-weight) and the material's vertex shader
 *              moves it from `uTime` and a uniform array of sea heights --
 *              uniforms only, nothing re-uploaded, nothing recompiled.
 *
 * Plain three.js, no React: the component mounts these and the unit test
 * counts their triangles in node.
 */

import {
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Matrix3,
  Matrix4,
  MeshLambertMaterial,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  BoxGeometry,
  UniformsLib,
  UniformsUtils,
  Vector3,
  type Material,
} from 'three'

import { createRng } from '../layout'
import {
  BEACH_SEED,
  BEACH_WATER_Y,
  BEACH_Z0,
  BEACH_Z1,
  FLOAT_SLOTS,
  ROPE_LINE,
  SHALLOWS_LIFT,
  SHORE_X,
  SLOPE_END_D,
  WATERLINE_D,
  landStripWidth,
  loungerBeams,
  loungerToWorld,
  planBeach,
  profileY,
  sandY,
  squeeze,
  type BeachPlan,
} from './plan'

/* =============================================================== sand === */

/** Columns across the beach, in unsqueezed metres out from the land edge. Negative = on the land strip (fraction of its width). */
const SLOPE_COLUMNS = [
  0, 0.5, 1, 1.75, 2.5, 3.5, 5, 6.25, 7.5, 8.5, 9.5, 10.5, 11.5, 12.5, 14, 15, 16.5, 18, 19.5, 21, 23, 25, 27.5, 30, 34,
  38, 42, SLOPE_END_D,
]
const STRIP_COLUMNS = [-1, -0.55]
/** Row spacing along the shore, metres. */
const ROW_STEP = 1.5
/** Depth the end skirts reach, world y (under the water, out of sight). */
const SKIRT_Y = BEACH_WATER_Y - 0.4

const DRY_SAND = new Color('#e6d3a8')
const DAMP_SAND = new Color('#c9b088')
const WET_SAND = new Color('#a9916b')
const SEA_FLOOR = new Color('#9a8a66')

function rows(): number[] {
  const n = Math.max(2, Math.round((BEACH_Z1 - BEACH_Z0) / ROW_STEP))
  const out: number[] = []
  for (let i = 0; i <= n; i += 1) out.push(BEACH_Z0 + ((BEACH_Z1 - BEACH_Z0) * i) / n)
  return out
}

function sandColour(d: number, out: Color, noise: number): Color {
  if (d < 6.5) out.copy(DRY_SAND)
  else if (d < WATERLINE_D - 1) out.copy(DRY_SAND).lerp(DAMP_SAND, (d - 6.5) / (WATERLINE_D - 1 - 6.5))
  else if (d < WATERLINE_D + 0.5) out.copy(DAMP_SAND).lerp(WET_SAND, (d - (WATERLINE_D - 1)) / 1.5)
  else out.copy(WET_SAND).lerp(SEA_FLOOR, Math.min(1, (d - WATERLINE_D - 0.5) / 6))
  return out.multiplyScalar(1 + noise)
}

/** The sand strip and slope, with skirts closing the two ends. */
export function buildSandGeometry(): BufferGeometry {
  const zs = rows()
  const cols = [...STRIP_COLUMNS, ...SLOPE_COLUMNS]
  const rng = createRng(BEACH_SEED ^ 0x5a5d)
  const positions: number[] = []
  const colours: number[] = []
  const index: number[] = []
  const c = new Color()

  for (const z of zs) {
    const s = squeeze(z)
    const strip = Math.max(0.3, landStripWidth(z))
    for (const col of cols) {
      let x: number
      let y: number
      if (col < 0) {
        x = SHORE_X + col * strip
        y = sandY(SHORE_X - 0.01, z)
      } else {
        x = SHORE_X + col * s
        y = profileY(col)
      }
      positions.push(x, y, z)
      sandColour(Math.max(0, col), c, (rng() - 0.5) * 0.08)
      colours.push(c.r, c.g, c.b)
    }
  }
  const w = cols.length
  for (let j = 0; j + 1 < zs.length; j += 1) {
    for (let i = 0; i + 1 < w; i += 1) {
      const a = j * w + i
      const b = a + 1
      const d = a + w
      const e = d + 1
      // Wound so the face points up (+y) in a +x east, +z south frame.
      index.push(a, d, b, b, d, e)
    }
  }

  // End skirts: from each end row's profile straight down under the water.
  for (const [j, facing] of [
    [0, -1],
    [zs.length - 1, 1],
  ] as const) {
    const base = positions.length / 3
    const z = zs[j]
    for (let i = 0; i < w; i += 1) {
      const k = (j * w + i) * 3
      positions.push(positions[k], positions[k + 1], z)
      positions.push(positions[k], Math.min(positions[k + 1], SKIRT_Y), z)
      c.copy(WET_SAND)
      colours.push(c.r, c.g, c.b, c.r, c.g, c.b)
    }
    for (let i = 0; i + 1 < w; i += 1) {
      const top0 = base + i * 2
      const bot0 = top0 + 1
      const top1 = top0 + 2
      const bot1 = top0 + 3
      if (facing < 0) index.push(top0, top1, bot0, top1, bot1, bot0)
      else index.push(top0, bot0, top1, top1, bot0, bot1)
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colours, 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  return geometry
}

export function createSandMaterial(): MeshLambertMaterial {
  return new MeshLambertMaterial({
    vertexColors: true,
    // Lifted 2 cm over the land; the offset keeps it from shimmering into it.
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  })
}

/* ========================================================== shallows === */

/** How far over still water the shallows sheet floats, metres. Clears most of the near-shore swell. (plan.ts) */
export { SHALLOWS_LIFT }
const SHALLOW_COLUMNS = [8.5, 9.25, 10, 10.5, 11, 12, 13.5, 15, 17, 19, 21, 23, 25, 27.5, 30, 33, 36, 39, 42, SLOPE_END_D, 49]

export function buildShallowsGeometry(): BufferGeometry {
  const zs = rows()
  const positions: number[] = []
  const depth: number[] = []
  const edge: number[] = []
  const index: number[] = []
  const y = BEACH_WATER_Y + SHALLOWS_LIFT
  for (const z of zs) {
    const s = squeeze(z)
    const fadeEnds = Math.min(1, (z - BEACH_Z0) / 3, (BEACH_Z1 - z) / 3)
    for (let i = 0; i < SHALLOW_COLUMNS.length; i += 1) {
      const col = SHALLOW_COLUMNS[i]
      positions.push(SHORE_X + col * s, y, z)
      depth.push(BEACH_WATER_Y - profileY(col))
      // Fade the seaward edge and the two ends to nothing.
      const seaward = i === SHALLOW_COLUMNS.length - 1 ? 0 : 1
      edge.push(Math.max(0, fadeEnds) * seaward)
    }
  }
  const w = SHALLOW_COLUMNS.length
  for (let j = 0; j + 1 < zs.length; j += 1) {
    for (let i = 0; i + 1 < w; i += 1) {
      const a = j * w + i
      index.push(a, a + w, a + 1, a + 1, a + w, a + w + 1)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('aDepth', new Float32BufferAttribute(depth, 1))
  geometry.setAttribute('aEdge', new Float32BufferAttribute(edge, 1))
  geometry.setIndex(index)
  geometry.computeBoundingSphere()
  return geometry
}

export function createShallowsMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    name: 'beach-shallows',
    uniforms: UniformsUtils.merge([
      UniformsLib.fog,
      { uTime: { value: 0 }, uNight: { value: 0 } },
    ]),
    vertexShader: /* glsl */ `
      attribute float aDepth;
      attribute float aEdge;
      varying float vDepth;
      varying float vEdge;
      varying vec2 vXZ;
      #include <fog_pars_vertex>
      void main() {
        vDepth = aDepth;
        vEdge = aEdge;
        vec4 world = modelMatrix * vec4(position, 1.0);
        vXZ = world.xz;
        vec4 mvPosition = viewMatrix * world;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uNight;
      varying float vDepth;
      varying float vEdge;
      varying vec2 vXZ;
      #include <fog_pars_fragment>
      void main() {
        float d = vDepth;
        // Clear sandy shallows to turquoise at a metre.
        vec3 shallow = vec3(0.62, 0.86, 0.78);
        vec3 deep = vec3(0.16, 0.62, 0.66);
        // Wider and deeper since 2026-12-25: the tint carries on out to the
        // rope (~2.1 m), turning a deeper turquoise past chest depth.
        vec3 col = mix(shallow, deep, smoothstep(0.0, 2.0, d));
        // Soft moving light on the bottom.
        float ripple = sin(vXZ.x * 1.7 + uTime * 1.1) * sin(vXZ.y * 1.3 - uTime * 0.9)
                     + 0.5 * sin((vXZ.x + vXZ.y) * 2.9 - uTime * 1.6);
        col += 0.05 * ripple * (1.0 - smoothstep(0.2, 1.4, d));
        // The lapping line: a band that runs up and down the waterline.
        float lap = 0.06 * sin(uTime * 1.3 + vXZ.y * 0.45) + 0.04 * sin(uTime * 2.1 + vXZ.y * 1.1);
        float foam = 1.0 - smoothstep(0.0, 0.09, abs(d - 0.02 - lap));
        col = mix(col, vec3(0.97, 0.98, 0.96), foam * 0.85);
        float alpha = smoothstep(-0.2, 0.06, d) * (1.0 - smoothstep(2.0, 3.0, d)) * mix(0.62, 0.42, smoothstep(0.8, 2.0, d));
        alpha = max(alpha, foam * 0.8 * smoothstep(-0.2, 0.0, d));
        alpha *= vEdge;
        col *= mix(1.0, 0.32, uNight);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    fog: true,
  })
}

/* ============================================================= props === */

/** Animation modes, `aAnim.w`. */
export const ANIM = {
  static: 0,
  /** Rides the sea: uniform height per slot, plus a little rock. */
  float: 1,
  /** As float, and drifts and turns slowly. */
  duck: 2,
  /** Swings about its tie point. */
  balloon: 3,
  /** Sways about its ground stake; tails wiggle by weight. */
  kite: 4,
  /** Flaps, by weight (distance from the pole). */
  flag: 5,
} as const

type Anim = { mode: number; pivot: readonly [number, number, number]; phase: number; slot: number }

const STATIC: Anim = { mode: ANIM.static, pivot: [0, 0, 0], phase: 0, slot: 0 }

/** Accumulates non-indexed triangles with colour and animation attributes. */
class PropBuilder {
  readonly positions: number[] = []
  readonly normals: number[] = []
  readonly colours: number[] = []
  readonly anim: number[] = []
  readonly param: number[] = []
  private readonly v = new Vector3()
  private readonly n = new Vector3()
  private readonly nm = new Matrix3()

  /**
   * Append a three.js primitive transformed by `m`. `colourOf(face, centroid)`
   * picks each triangle's colour (faces are flat-coloured: the geometry is
   * expanded to non-indexed). `weightOf` gives per-vertex `aParam.y` for the
   * weighted modes; otherwise the anim's slot is used.
   */
  add(
    geometry: BufferGeometry,
    m: Matrix4,
    colourOf: (face: number, local: Vector3) => Color,
    anim: Anim = STATIC,
    weightOf?: (local: Vector3) => number,
  ): void {
    const g = geometry.index ? geometry.toNonIndexed() : geometry
    const pos = g.getAttribute('position')
    const nor = g.getAttribute('normal')
    this.nm.getNormalMatrix(m)
    const centroid = new Vector3()
    const local = new Vector3()
    for (let f = 0; f < pos.count / 3; f += 1) {
      centroid.set(0, 0, 0)
      for (let k = 0; k < 3; k += 1) centroid.add(local.fromBufferAttribute(pos, f * 3 + k))
      centroid.multiplyScalar(1 / 3)
      const colour = colourOf(f, centroid)
      for (let k = 0; k < 3; k += 1) {
        const i = f * 3 + k
        local.fromBufferAttribute(pos, i)
        this.v.copy(local).applyMatrix4(m)
        this.n.fromBufferAttribute(nor, i).applyMatrix3(this.nm).normalize()
        this.positions.push(this.v.x, this.v.y, this.v.z)
        this.normals.push(this.n.x, this.n.y, this.n.z)
        this.colours.push(colour.r, colour.g, colour.b)
        this.anim.push(anim.pivot[0], anim.pivot[1], anim.pivot[2], anim.mode)
        this.param.push(anim.phase, weightOf ? weightOf(local) : anim.slot)
      }
    }
    if (g !== geometry) g.dispose()
    geometry.dispose()
  }

  /** A flat triangle in world space, both sides lit by the material. */
  tri(a: Vector3, b: Vector3, c: Vector3, colour: Color, anim: Anim = STATIC, weights: readonly [number, number, number] = [anim.slot, anim.slot, anim.slot]): void {
    const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize()
    if (n.y < 0 && Math.abs(n.y) > 0.5) n.negate()
    const pts = [a, b, c]
    for (let k = 0; k < 3; k += 1) {
      this.positions.push(pts[k].x, pts[k].y, pts[k].z)
      this.normals.push(n.x, n.y, n.z)
      this.colours.push(colour.r, colour.g, colour.b)
      this.anim.push(anim.pivot[0], anim.pivot[1], anim.pivot[2], anim.mode)
      this.param.push(anim.phase, weights[k])
    }
  }

  quad(a: Vector3, b: Vector3, c: Vector3, d: Vector3, colour: Color, anim: Anim = STATIC, weights?: readonly [number, number, number, number]): void {
    const w = weights ?? [anim.slot, anim.slot, anim.slot, anim.slot]
    this.tri(a, b, c, colour, anim, [w[0], w[1], w[2]])
    this.tri(a, c, d, colour, anim, [w[0], w[2], w[3]])
  }

  /** A thin string from `a` to `b` as two crossed ribbons. */
  string(a: Vector3, b: Vector3, width: number, colour: Color, anim: Anim = STATIC, wa = anim.slot, wb = anim.slot): void {
    const dir = new Vector3().subVectors(b, a).normalize()
    const side1 = new Vector3(0, 1, 0).cross(dir)
    if (side1.lengthSq() < 1e-6) side1.set(1, 0, 0)
    side1.normalize().multiplyScalar(width / 2)
    const side2 = new Vector3().crossVectors(dir, side1).normalize().multiplyScalar(width / 2)
    for (const s of [side1, side2]) {
      this.quad(
        a.clone().sub(s),
        a.clone().add(s),
        b.clone().add(s),
        b.clone().sub(s),
        colour,
        anim,
        [wa, wa, wb, wb],
      )
    }
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('normal', new Float32BufferAttribute(this.normals, 3))
    geometry.setAttribute('color', new Float32BufferAttribute(this.colours, 3))
    geometry.setAttribute('aAnim', new Float32BufferAttribute(this.anim, 4))
    geometry.setAttribute('aParam', new Float32BufferAttribute(this.param, 2))
    geometry.computeBoundingSphere()
    return geometry
  }
}

const col = (hex: string) => new Color(hex)
const at = (x: number, y: number, z: number, yaw = 0, tiltX = 0, tiltZ = 0, sx = 1, sy = 1, sz = 1) =>
  new Matrix4().compose(
    new Vector3(x, y, z),
    new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw).multiply(
      new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), tiltX).multiply(
        new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), tiltZ),
      ),
    ),
    new Vector3(sx, sy, sz),
  )

const WOOD = col('#8a6440')
const POLE = col('#e8e4da')
const WHITE = col('#ffffff')
const DUCK_YELLOW = col('#ffd21a')
const DUCK_BEAK = col('#ff7a00')
const DUCK_EYE = col('#1c1c1c')
const ROPE = col('#f2efe2')
const STRING = col('#f6f6f0')
const BALL_PANELS = ['#e8322f', '#ffffff', '#2a72e0', '#ffd400', '#2bb35a', '#ffffff'].map(col)

/**
 * Every prop, merged. Returns the geometry and the floaters in SLOT ORDER:
 * `floaters[i]` is where the component samples the sea for `uFloat[i]`.
 */
export function buildPropsGeometry(plan: BeachPlan = planBeach()): {
  geometry: BufferGeometry
  floaters: (readonly [number, number])[]
} {
  const b = new PropBuilder()
  const floaters: (readonly [number, number])[] = []
  let slot = 0
  const float = (x: number, z: number) => {
    floaters.push([x, z])
    return slot++
  }

  /* --- umbrellas ------------------------------------------------------- */
  for (const u of plan.umbrellas) {
    const m = at(u.x, u.y, u.z, u.yaw, u.tilt)
    const pole = new CylinderGeometry(0.035, 0.035, 2.3, 5, 1, true)
    pole.translate(0, 1.15, 0)
    b.add(pole, m, () => POLE)
    const canopy = new ConeGeometry(1.35, 0.5, 12, 1, true)
    canopy.translate(0, 2.3, 0)
    const [c0, c1] = u.colours.map(col)
    b.add(canopy, m, (f) => (f % 2 === 0 ? c0 : c1))
  }

  /* --- towels: draped on the sand, three stripes ----------------------- */
  for (const t of plan.towels) {
    const L = 1.8
    const W = 0.85
    const ca = Math.cos(t.yaw)
    const sa = Math.sin(t.yaw)
    const p = (u: number, v: number) => {
      const x = t.x + u * ca - v * sa
      const z = t.z + u * sa + v * ca
      return new Vector3(x, sandY(x, z) + 0.025, z)
    }
    const main = col(t.colour)
    const stripe = col(t.stripe)
    const cuts = [-L / 2, -L / 2 + 0.3, L / 2 - 0.3, L / 2]
    for (let k = 0; k + 1 < cuts.length; k += 1) {
      b.quad(p(cuts[k], -W / 2), p(cuts[k], W / 2), p(cuts[k + 1], W / 2), p(cuts[k + 1], -W / 2), k === 1 ? main : stripe)
    }
  }

  /* --- loungers, on the sand strip, facing the sea (+x) ---------------- */
  // Every piece is a box between two points `plan.loungerBeams` gives, in the
  // lounger's own frame: the backrest STARTS where the seat's head end is, the
  // legs stop at the rails under the seat, the struts meet the backrest. No
  // piece is placed on its own, so none can come adrift of the others.
  const beams = loungerBeams()
  const xAxis = new Vector3()
  const yAxis = new Vector3()
  const zAxis = new Vector3()
  for (const l of plan.loungers) {
    const frame = col('#f5f1e6')
    const cushion = col(l.colour)
    zAxis.set(-Math.sin(l.yaw), 0, Math.cos(l.yaw))
    for (const beam of beams) {
      const a = new Vector3(...loungerToWorld(l, beam.a[0], beam.a[1], beam.a[2]))
      const c = new Vector3(...loungerToWorld(l, beam.b[0], beam.b[1], beam.b[2]))
      const len = a.distanceTo(c)
      if (len < 1e-4) continue
      xAxis.subVectors(c, a).divideScalar(len)
      yAxis.crossVectors(zAxis, xAxis).normalize()
      const m = new Matrix4().makeBasis(xAxis, yAxis, zAxis).setPosition(a.add(c).multiplyScalar(0.5))
      // Cushioned seat and back overhang their frame by a centimetre each end.
      const cushioned = beam.part === 'seat' || beam.part === 'back'
      const box = new BoxGeometry(len + (cushioned ? 0.02 : 0), beam.t, beam.w)
      b.add(box, m, () => (cushioned ? cushion : frame))
    }
  }

  /* --- beach balls: six coloured panels -------------------------------- */
  const ballColour = (_f: number, c: Vector3) => {
    const a = Math.atan2(c.z, c.x)
    const panel = Math.floor(((a + Math.PI) / (Math.PI * 2)) * 6) % 6
    return Math.abs(c.y) > 0.86 ? WHITE : BALL_PANELS[panel]
  }
  for (const ball of plan.balls) {
    const sphere = new SphereGeometry(1, 8, 6)
    if (ball.floating) {
      const y = BEACH_WATER_Y + ball.r * 0.55
      const anim: Anim = { mode: ANIM.float, pivot: [ball.x, y, ball.z], phase: ball.spin, slot: float(ball.x, ball.z) }
      b.add(sphere, at(ball.x, y, ball.z, ball.spin, 0.3, 0, ball.r, ball.r, ball.r), ballColour, anim)
    } else {
      const y = sandY(ball.x, ball.z) + ball.r * 0.92
      b.add(sphere, at(ball.x, y, ball.z, ball.spin, 0.5, 0.2, ball.r, ball.r, ball.r), ballColour)
    }
  }

  /* --- balloon bunches on posts ---------------------------------------- */
  for (const [i, post] of plan.balloonPosts.entries()) {
    const ground = sandY(post.x, post.z)
    const pole = new CylinderGeometry(0.05, 0.06, post.height, 6, 1, true)
    pole.translate(0, post.height / 2, 0)
    b.add(pole, at(post.x, ground, post.z), () => WOOD)
    const tie: [number, number, number] = [post.x, ground + post.height, post.z]
    const anim: Anim = { mode: ANIM.balloon, pivot: tie, phase: i * 1.7, slot: 0 }
    for (const [k, bl] of post.balloons.entries()) {
      const centre = new Vector3(tie[0] + bl.dx, tie[1] + bl.dy, tie[2] + bl.dz)
      const balloonAnim: Anim = { ...anim, phase: anim.phase + k * 0.9 }
      const c = col(bl.colour)
      b.add(new SphereGeometry(1, 7, 5), at(centre.x, centre.y, centre.z, 0, 0, 0, bl.r, bl.r * 1.18, bl.r), () => c, balloonAnim)
      b.string(new Vector3(...tie), centre.clone().setY(centre.y - bl.r * 1.15), 0.015, STRING, balloonAnim)
    }
  }

  /* --- rubber ducks ----------------------------------------------------- */
  for (const duck of plan.ducks) {
    const s = duck.scale
    const y = BEACH_WATER_Y + 0.06 * s
    const anim: Anim = { mode: ANIM.duck, pivot: [duck.x, y, duck.z], phase: duck.yaw * 3.1, slot: float(duck.x, duck.z) }
    const m = at(duck.x, y, duck.z, duck.yaw, 0, 0, s, s, s)
    const body = new SphereGeometry(1, 8, 6)
    b.add(body, m.clone().multiply(at(0, 0.1, 0, 0, 0, 0, 0.42, 0.26, 0.3)), () => DUCK_YELLOW, anim)
    const tail = new ConeGeometry(0.12, 0.22, 5)
    b.add(tail, m.clone().multiply(at(-0.38, 0.24, 0, 0, 0, 0.9)), () => DUCK_YELLOW, anim)
    b.add(new SphereGeometry(1, 7, 5), m.clone().multiply(at(0.22, 0.42, 0, 0, 0, 0, 0.19, 0.19, 0.19)), () => DUCK_YELLOW, anim)
    const beak = new ConeGeometry(0.08, 0.18, 5)
    b.add(beak, m.clone().multiply(at(0.45, 0.39, 0, 0, 0, -Math.PI / 2, 1, 1, 0.6)), () => DUCK_BEAK, anim)
    for (const side of [-1, 1]) {
      b.add(new SphereGeometry(0.03, 4, 3), m.clone().multiply(at(0.36, 0.48, side * 0.11)), () => DUCK_EYE, anim)
    }
  }

  /* --- the buoy rope ---------------------------------------------------- */
  const stakeN = ROPE_LINE[0]
  const stakeS = ROPE_LINE[ROPE_LINE.length - 1]
  const stakeTop = (p: readonly [number, number]) => new Vector3(p[0], sandY(p[0], p[1]) + 0.55, p[1])
  for (const p of [stakeN, stakeS]) {
    const stake = new CylinderGeometry(0.045, 0.05, 0.7, 5, 1, true)
    stake.translate(0, 0.3, 0)
    b.add(stake, at(p[0], sandY(p[0], p[1]), p[1]), () => WOOD)
  }
  const buoyY = BEACH_WATER_Y + 0.06
  const buoySlots: number[] = []
  for (const buoy of plan.buoys) {
    const s = float(buoy.x, buoy.z)
    buoySlots.push(s)
    const anim: Anim = { mode: ANIM.float, pivot: [buoy.x, buoyY, buoy.z], phase: buoy.x * 0.7 + buoy.z * 0.3, slot: s }
    const c = col(buoy.colour)
    b.add(new SphereGeometry(1, 6, 4), at(buoy.x, buoyY, buoy.z, 0, 0, 0, 0.2, 0.15, 0.2), () => c, anim)
  }
  // Rope segments between neighbours; each end rides its own buoy's slot.
  // A rope vertex is moved by its OWN slot's height (aParam.y) with no rock,
  // which the float mode does for any vertex whose pivot y is the rope's.
  const ropeAnim = (s: number): Anim => ({ mode: ANIM.float, pivot: [0, -1000, 0], phase: 0, slot: s })
  for (let i = 0; i + 1 < plan.buoys.length; i += 1) {
    const a = plan.buoys[i]
    const c = plan.buoys[i + 1]
    b.string(new Vector3(a.x, buoyY + 0.06, a.z), new Vector3(c.x, buoyY + 0.06, c.z), 0.035, ROPE, ropeAnim(buoySlots[i]), buoySlots[i], buoySlots[i + 1])
  }
  if (plan.buoys.length > 0) {
    const first = plan.buoys[0]
    const last = plan.buoys[plan.buoys.length - 1]
    b.string(stakeTop(stakeN), new Vector3(first.x, buoyY + 0.06, first.z), 0.035, ROPE)
    b.string(new Vector3(last.x, buoyY + 0.06, last.z), stakeTop(stakeS), 0.035, ROPE)
  }

  /* --- lifeguard flags: red over yellow -------------------------------- */
  for (const [i, f] of plan.flags.entries()) {
    const ground = sandY(f.x, f.z)
    const pole = new CylinderGeometry(0.03, 0.035, 3, 5, 1, true)
    pole.translate(0, 1.5, 0)
    b.add(pole, at(f.x, ground, f.z), () => POLE)
    const top = ground + 2.95
    const anim: Anim = { mode: ANIM.flag, pivot: [f.x, top, f.z], phase: i * 2.1, slot: 0 }
    const L = 0.95
    const H = 0.62
    const p = (u: number, v: number) => new Vector3(f.x - u, top - v, f.z)
    b.quad(p(0, 0), p(L, 0), p(L, H / 2), p(0, H / 2), col('#e8322f'), anim, [0, 1, 1, 0])
    b.quad(p(0, H / 2), p(L, H / 2), p(L, H), p(0, H), col('#ffd400'), anim, [0, 1, 1, 0])
  }

  /* --- kites ------------------------------------------------------------ */
  for (const k of plan.kites) {
    const stakeY = sandY(k.ax, k.az)
    const anim: Anim = { mode: ANIM.kite, pivot: [k.ax, stakeY, k.az], phase: k.phase, slot: 0 }
    const stakeGeo = new CylinderGeometry(0.03, 0.03, 0.5, 4, 1, true)
    stakeGeo.translate(0, 0.25, 0)
    b.add(stakeGeo, at(k.ax, stakeY, k.az), () => WOOD)
    // The sail faces the wind and the flyer (east, +x), its top leaning back
    // down-wind 35 degrees.
    const lean = 0.6
    const up = new Vector3(-Math.sin(lean), Math.cos(lean), 0)
    const across = new Vector3(0, 0, 1)
    const c = new Vector3(k.kx, k.ky, k.kz)
    const top = c.clone().addScaledVector(up, k.size * 0.62)
    const bottom = c.clone().addScaledVector(up, -k.size * 0.62)
    const left = c.clone().addScaledVector(up, k.size * 0.18).addScaledVector(across, -k.size * 0.42)
    const right = c.clone().addScaledVector(up, k.size * 0.18).addScaledVector(across, k.size * 0.42)
    const mid = c.clone().addScaledVector(up, k.size * 0.18)
    const [c0, c1] = k.colours.map(col)
    b.tri(top, left, mid, c0, anim, [0, 0, 0])
    b.tri(top, mid, right, c1, anim, [0, 0, 0])
    b.tri(left, bottom, mid, c1, anim, [0, 0, 0])
    b.tri(mid, bottom, right, c0, anim, [0, 0, 0])
    // The tail: bows hanging off the bottom corner, wiggling more further down.
    const bows = 6
    for (let i = 1; i <= bows; i += 1) {
      const w = i / bows
      const p = bottom.clone().add(new Vector3(-0.35 * i, -0.55 * i, 0))
      const bowColour = i % 2 === 0 ? c0 : c1
      b.tri(p.clone().add(new Vector3(0, 0.07, -0.16)), p.clone().add(new Vector3(0, -0.07, -0.16)), p, bowColour, anim, [w, w, w])
      b.tri(p, p.clone().add(new Vector3(0, -0.07, 0.16)), p.clone().add(new Vector3(0, 0.07, 0.16)), bowColour, anim, [w, w, w])
    }
    // The string: stake to the bridle point, sagging a little, in five runs.
    const stake = new Vector3(k.ax, stakeY + 0.45, k.az)
    const bridle = c.clone().addScaledVector(new Vector3(1, 0, 0), 0.4)
    const sag = 0.06 * stake.distanceTo(bridle)
    let prev = stake
    for (let i = 1; i <= 5; i += 1) {
      const t = i / 5
      const p = stake.clone().lerp(bridle, t)
      p.y -= sag * Math.sin(Math.PI * t)
      b.string(prev, p, 0.03, STRING, anim, 0, 0)
      prev = p
    }
  }

  if (slot > FLOAT_SLOTS) throw new Error(`beach: ${slot} floaters, only ${FLOAT_SLOTS} slots`)
  return { geometry: b.build(), floaters }
}

/** The props' shared uniforms. Mutate `.value`s; never replace the objects. */
export type PropUniforms = {
  uTime: { value: number }
  uGlow: { value: number }
  uFloat: { value: Float32Array }
}

export function createPropUniforms(): PropUniforms {
  return { uTime: { value: 0 }, uGlow: { value: 0 }, uFloat: { value: new Float32Array(FLOAT_SLOTS) } }
}

/** The vertex animation, as GLSL. See `ANIM`. */
export const PROP_ANIM_GLSL = /* glsl */ `
  attribute vec4 aAnim;
  attribute vec2 aParam;
  uniform float uTime;
  uniform float uFloat[${FLOAT_SLOTS}];
  mat3 beachRotXZ(float ax, float az) {
    float cx = cos(ax); float sx = sin(ax);
    float cz = cos(az); float sz = sin(az);
    mat3 rx = mat3(1.0, 0.0, 0.0, 0.0, cx, sx, 0.0, -sx, cx);
    mat3 rz = mat3(cz, sz, 0.0, -sz, cz, 0.0, 0.0, 0.0, 1.0);
    return rz * rx;
  }
  mat3 beachRotY(float a) {
    float c = cos(a); float s = sin(a);
    return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
  }
  void beachAnim(out mat3 R, out vec3 S) {
    R = mat3(1.0);
    S = vec3(0.0);
    float mode = aAnim.w;
    float t = uTime;
    float ph = aParam.x;
    if (mode < 0.5) return;
    if (mode < 2.5) {
      int slot = int(aParam.y + 0.5);
      S.y = uFloat[slot];
      // The rope rides its slot and nothing else (its pivot is parked far below).
      if (aAnim.y < -100.0) return;
      S.y += sin(t * 1.7 + ph) * 0.025;
      R = beachRotXZ(sin(t * 1.3 + ph) * 0.07, cos(t * 1.1 + ph * 1.3) * 0.07);
      if (mode > 1.5) {
        R = R * beachRotY(sin(t * 0.23 + ph) * 0.5);
        S.x += sin(t * 0.07 + ph) * 0.9;
        S.z += cos(t * 0.05 + ph * 1.7) * 0.9;
      }
    } else if (mode < 3.5) {
      R = beachRotXZ(sin(t * 0.8 + ph) * 0.1, sin(t * 0.6 + ph * 1.3) * 0.1);
      S.y = sin(t * 1.1 + ph) * 0.04;
    } else if (mode < 4.5) {
      R = beachRotXZ(sin(t * 0.21 + ph) * 0.045, sin(t * 0.17 + ph * 0.7) * 0.06);
      float w = aParam.y;
      S.z = sin(t * 2.6 + ph + w * 6.0) * 0.45 * w;
      S.y = cos(t * 2.1 + ph + w * 5.0) * 0.12 * w;
    } else {
      float w = aParam.y;
      S.z = sin(t * 5.0 + ph + w * 4.0) * 0.11 * w;
    }
  }
`

/** The props' lit, vertex-coloured material with the animation patched in. */
export function createPropsMaterial(uniforms: PropUniforms): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide })
  material.name = 'beach-props'
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime
    shader.uniforms.uGlow = uniforms.uGlow
    shader.uniforms.uFloat = uniforms.uFloat
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PROP_ANIM_GLSL}`)
      .replace(
        '#include <beginnormal_vertex>',
        'mat3 bR; vec3 bS; beachAnim(bR, bS);\n#include <beginnormal_vertex>\nobjectNormal = bR * objectNormal;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\ntransformed = bR * (transformed - aAnim.xyz) + aAnim.xyz + bS;',
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uGlow;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * uGlow;',
      )
  }
  material.customProgramCacheKey = () => 'beach-props-v1'
  return material
}

/** Dispose helper for the component. */
export function disposeAll(items: readonly (BufferGeometry | Material)[]): void {
  for (const item of items) item.dispose()
}
