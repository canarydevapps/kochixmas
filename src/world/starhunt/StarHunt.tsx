/**
 * The twelve golden stars, in the world.
 *
 * TWO DRAW CALLS, NO LIGHTS:
 *
 *   stars     one InstancedMesh of twelve small extruded five-point stars.
 *             Unlit (`MeshBasicMaterial`): the faceting is baked into vertex
 *             colours from a fixed key direction, so it reads as polished
 *             gold without adding a lit program to compile at night (see
 *             `grade/shaderWarmup` for why that matters here), and it can
 *             glow past the bloom threshold after dark.
 *   sparkle   one `THREE.Points`: a soft halo per star, six twinkling glints
 *             per star that show only within `SPARKLE_RADIUS`, and a pool of
 *             burst particles for the moment a star is found.
 *
 * Per frame: twelve matrix writes, one pass over ~130 points, and the pickup
 * test (twelve squared distances). Nothing is allocated after mount.
 *
 * The pickup itself lives here because this is the one place already ticking
 * every frame: a fast runner crosses a 1.6 m radius in a third of a second,
 * which a 10 Hz poll could miss.
 *
 * Mounted in WORLD metres, outside Scene's Veli offset group: the same frame
 * as `localPose` and `spots.ts`.
 */

import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import type { RootState } from '@react-three/fiber'
import * as THREE from 'three'

import { localPose } from '../../player/localPose'
import { createGroundSample, getPlayerNav } from '../navigation'
import { starCompass } from './compass'
import { nearestUnfound, roughBearing, starInReach } from './rules'
import { playStarChime, playStarFinderChime } from './sound'
import { GLOW_RADIUS, HOVER_HEIGHT, SPARKLE_RADIUS, STAR_SPOTS, STAR_TOTAL, starIndexById } from './spots'
import { collectStar, onStarFound, starFoundFlags, type StarEvent } from './store'

/* ------------------------------------------------------------ sizes --- */

const STAR_OUTER = 0.3
const STAR_INNER = 0.13
const STAR_DEPTH = 0.07
const SPIN = 1.1
const BOB = 0.07

const GLINTS_PER_STAR = 6
const BURST_POOL = 60
const BURST_PER_STAR = 26
const HALO_COUNT = STAR_TOTAL
const GLINT_START = HALO_COUNT
const BURST_START = GLINT_START + STAR_TOTAL * GLINTS_PER_STAR
const POINT_COUNT = BURST_START + BURST_POOL

const HALO_SIZE = 1.5
const GLINT_SIZE = 0.16
const BURST_SIZE = 0.2
const BURST_LIFE = 1.3

/** How long a found star takes to shrink away, seconds. */
const VANISH = 0.25
/** The compass re-reads this often, seconds. */
const COMPASS_EVERY = 0.2

const GOLD = new THREE.Color(1.0, 0.78, 0.26)

/* -------------------------------------------------------- geometry --- */

function starGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape()
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? STAR_OUTER : STAR_INNER
    const a = Math.PI / 2 + (i * Math.PI) / 5
    const x = Math.cos(a) * r
    const y = Math.sin(a) * r
    if (i === 0) shape.moveTo(x, y)
    else shape.lineTo(x, y)
  }
  shape.closePath()
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: STAR_DEPTH,
    bevelEnabled: true,
    bevelThickness: 0.035,
    bevelSize: 0.03,
    bevelSegments: 1,
    curveSegments: 1,
  })
  geometry.center()
  geometry.computeVertexNormals()

  // Bake the shading: a key from up-front-right, a little fill, so the faces
  // and bevels read as cut gold with no light in the scene doing the work.
  const normals = geometry.getAttribute('normal')
  const colors = new Float32Array(normals.count * 3)
  const key = new THREE.Vector3(0.45, 0.65, 0.6).normalize()
  const n = new THREE.Vector3()
  for (let i = 0; i < normals.count; i++) {
    n.fromBufferAttribute(normals, i)
    const lit = Math.max(0, n.dot(key))
    const shade = 0.5 + 0.5 * lit + 0.35 * Math.pow(lit, 8)
    colors[i * 3] = GOLD.r * shade
    colors[i * 3 + 1] = GOLD.g * shade
    colors[i * 3 + 2] = GOLD.b * shade
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

/* -------------------------------------------------------- material --- */

const SPARKLE_VERTEX = /* glsl */ `
  attribute vec4 aColor;
  attribute float aSize;
  uniform float uPixelsPerMetre;
  varying vec4 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float px = aSize * uPixelsPerMetre / max(-mv.z, 0.1);
    gl_PointSize = aColor.a > 0.0 ? clamp(px, 1.0, 256.0) : 0.0;
    vColor = aColor;
  }
`

const SPARKLE_FRAGMENT = /* glsl */ `
  varying vec4 vColor;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float d = dot(p, p);
    if (d > 1.0) discard;
    float soft = 1.0 - d;
    soft *= soft;
    // A faint four-point glint across the dot, so a sparkle twinkles rather
    // than just fades.
    float cross = max(0.0, 1.0 - abs(p.x) * 7.0) + max(0.0, 1.0 - abs(p.y) * 7.0);
    float a = soft + cross * soft * 0.6;
    gl_FragColor = vec4(vColor.rgb, vColor.a * a);
  }
`

/** Cheap deterministic hash, 0..1, for per-glint phases. */
function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return s - Math.floor(s)
}

function smooth(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/* ---------------------------------------------------------- runtime --- */

/**
 * Everything the stars need between frames, made once per mount. Kept out of
 * the component so the per-frame writes are plain object writes, not writes
 * to values React handed back from a hook.
 */
type Runtime = ReturnType<typeof createRuntime>

function createRuntime() {
  const geometry = starGeometry()
  const starMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false })

  // Ground height under each star, from the collision world (the jetty deck is not at 0 everywhere).
  const nav = getPlayerNav()
  const sample = createGroundSample()
  const baseY = new Float32Array(STAR_TOTAL)
  for (let i = 0; i < STAR_TOTAL; i++) {
    nav.groundAt(STAR_SPOTS[i].x, STAR_SPOTS[i].z, sample)
    baseY[i] = sample.y + HOVER_HEIGHT
  }

  const positions = new Float32Array(POINT_COUNT * 3)
  const colors = new Float32Array(POINT_COUNT * 4)
  const sizes = new Float32Array(POINT_COUNT)
  const sparkleGeometry = new THREE.BufferGeometry()
  const position = new THREE.BufferAttribute(positions, 3)
  const color = new THREE.BufferAttribute(colors, 4)
  const size = new THREE.BufferAttribute(sizes, 1)
  position.setUsage(THREE.DynamicDrawUsage)
  color.setUsage(THREE.DynamicDrawUsage)
  size.setUsage(THREE.DynamicDrawUsage)
  sparkleGeometry.setAttribute('position', position)
  sparkleGeometry.setAttribute('aColor', color)
  sparkleGeometry.setAttribute('aSize', size)
  // The points cover the whole site and move every frame: never cull them.
  sparkleGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5)
  const sparkleMaterial = new THREE.ShaderMaterial({
    vertexShader: SPARKLE_VERTEX,
    fragmentShader: SPARKLE_FRAGMENT,
    uniforms: { uPixelsPerMetre: { value: 800 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    fog: false,
  })

  return {
    geometry,
    starMaterial,
    baseY,
    sparkleGeometry,
    sparkleMaterial,
    positions,
    colors,
    sizes,
    position,
    color,
    size,
    // Burst pool: where each particle is, how fast, and when it was born.
    burstPos: new Float32Array(BURST_POOL * 3),
    burstVel: new Float32Array(BURST_POOL * 3),
    burstBorn: new Float32Array(BURST_POOL).fill(-1e9),
    burstNext: 0,
    /** When each star was found this session (clock seconds), for the shrink-away. */
    goneAt: new Float32Array(STAR_TOTAL).fill(-1e9),
    now: 0,
    compassClock: 0,
    matrix: new THREE.Matrix4(),
    at: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    scale: new THREE.Vector3(),
    axis: new THREE.Vector3(0, 1, 0),
    forward: new THREE.Vector3(),
  }
}

function disposeRuntime(rt: Runtime): void {
  rt.geometry.dispose()
  rt.starMaterial.dispose()
  rt.sparkleGeometry.dispose()
  rt.sparkleMaterial.dispose()
}

/** A star was found: burst, chime, and start its shrink. */
function starFound(rt: Runtime, event: StarEvent): void {
  const index = starIndexById(event.id)
  if (index < 0) return
  const t = rt.now
  rt.goneAt[index] = t
  const spot = STAR_SPOTS[index]
  const count = event.finder ? BURST_POOL : BURST_PER_STAR
  for (let k = 0; k < count; k++) {
    const p = rt.burstNext
    rt.burstNext = (rt.burstNext + 1) % BURST_POOL
    // Spread round the star and upward, with a little jitter.
    const u = (k + Math.random() * 0.6) / count
    const theta = u * Math.PI * 2 * 3.1
    const lift = 0.25 + Math.random() * 0.9
    const speed = (event.finder ? 3.4 : 2.4) * (0.6 + Math.random() * 0.5)
    rt.burstPos[p * 3] = spot.x
    rt.burstPos[p * 3 + 1] = rt.baseY[index]
    rt.burstPos[p * 3 + 2] = spot.z
    rt.burstVel[p * 3] = Math.cos(theta) * speed
    rt.burstVel[p * 3 + 1] = lift * speed
    rt.burstVel[p * 3 + 2] = Math.sin(theta) * speed
    rt.burstBorn[p] = t
  }
  if (event.finder) playStarFinderChime()
  else playStarChime()
}

/** One frame: pickup, star matrices, halos, glints, bursts, compass. No allocation. */
function stepRuntime(
  rt: Runtime,
  mesh: THREE.InstancedMesh,
  state: RootState,
  delta: number,
  active: boolean,
  night: number,
): void {
  const dt = Math.min(delta, 0.1)
  const t = state.clock.elapsedTime
  rt.now = t
  const flags = starFoundFlags()
  const px = localPose.x
  const pz = localPose.z

  /* --- the pickup ---------------------------------------------------- */
  if (active) {
    const hit = starInReach(px, pz, flags)
    if (hit >= 0) collectStar(STAR_SPOTS[hit].id)
  }

  /* --- the stars ----------------------------------------------------- */
  for (let i = 0; i < STAR_TOTAL; i++) {
    let s = active ? 1 : 0
    if (flags[i]) {
      const since = t - rt.goneAt[i]
      s = active && since < VANISH ? (1 - since / VANISH) * (1 + 0.6 * (since / VANISH)) : 0
    }
    const spot = STAR_SPOTS[i]
    rt.at.set(spot.x, rt.baseY[i] + Math.sin(t * 1.6 + i * 1.7) * BOB, spot.z)
    rt.quaternion.setFromAxisAngle(rt.axis, t * SPIN + i * 0.9)
    rt.scale.setScalar(s)
    rt.matrix.compose(rt.at, rt.quaternion, rt.scale)
    mesh.setMatrixAt(i, rt.matrix)
  }
  mesh.instanceMatrix.needsUpdate = true
  // Brighter after dark, past the bloom threshold; plain gold by day.
  const glow = 1 + 1.3 * night
  rt.starMaterial.color.setRGB(glow, glow, glow)

  /* --- halos and glints --------------------------------------------- */
  const { positions, colors, sizes } = rt
  const haloAlpha = 0.22 + 0.4 * night
  for (let i = 0; i < STAR_TOTAL; i++) {
    const spot = STAR_SPOTS[i]
    const dx = spot.x - px
    const dz = spot.z - pz
    const d = Math.sqrt(dx * dx + dz * dz)
    const visible = active && !flags[i]
    const y = rt.baseY[i]

    positions[i * 3] = spot.x
    positions[i * 3 + 1] = y
    positions[i * 3 + 2] = spot.z
    const haloFade = visible ? 1 - smooth(GLOW_RADIUS * 0.6, GLOW_RADIUS, d) : 0
    const pulse = 0.85 + 0.15 * Math.sin(t * 2.2 + i)
    colors[i * 4] = 1.0
    colors[i * 4 + 1] = 0.78
    colors[i * 4 + 2] = 0.38
    colors[i * 4 + 3] = haloAlpha * haloFade * pulse
    sizes[i] = HALO_SIZE

    // Glints, only near.
    const near = visible ? 1 - smooth(SPARKLE_RADIUS * 0.66, SPARKLE_RADIUS, d) : 0
    for (let k = 0; k < GLINTS_PER_STAR; k++) {
      const g = GLINT_START + i * GLINTS_PER_STAR + k
      const seed = i * 17 + k
      const phase = hash(seed) * Math.PI * 2
      const rate = 0.9 + hash(seed + 0.5) * 1.3
      const radius = 0.4 + hash(seed + 0.25) * 0.45
      const a = phase + t * 0.6 * (k % 2 === 0 ? 1 : -1)
      positions[g * 3] = spot.x + Math.cos(a) * radius
      positions[g * 3 + 1] = y + (hash(seed + 0.75) - 0.4) * 0.7 + Math.sin(t * rate + phase) * 0.08
      positions[g * 3 + 2] = spot.z + Math.sin(a) * radius
      const tw = Math.max(0, Math.sin(t * rate * 2.4 + phase))
      colors[g * 4] = 1.0
      colors[g * 4 + 1] = 0.93
      colors[g * 4 + 2] = 0.7
      colors[g * 4 + 3] = near * tw * tw * tw * (0.75 + 0.25 * night)
      sizes[g] = GLINT_SIZE
    }
  }

  /* --- bursts ------------------------------------------------------- */
  const { burstPos, burstVel, burstBorn } = rt
  for (let p = 0; p < BURST_POOL; p++) {
    const b = BURST_START + p
    const age = t - burstBorn[p]
    if (age < 0 || age > BURST_LIFE) {
      colors[b * 4 + 3] = 0
      continue
    }
    burstVel[p * 3] *= 1 - 1.6 * dt
    burstVel[p * 3 + 2] *= 1 - 1.6 * dt
    burstVel[p * 3 + 1] -= 3.2 * dt
    burstPos[p * 3] += burstVel[p * 3] * dt
    burstPos[p * 3 + 1] += burstVel[p * 3 + 1] * dt
    burstPos[p * 3 + 2] += burstVel[p * 3 + 2] * dt
    positions[b * 3] = burstPos[p * 3]
    positions[b * 3 + 1] = burstPos[p * 3 + 1]
    positions[b * 3 + 2] = burstPos[p * 3 + 2]
    const life = 1 - age / BURST_LIFE
    const white = p % 3 === 0
    colors[b * 4] = 1.0
    colors[b * 4 + 1] = white ? 0.97 : 0.8
    colors[b * 4 + 2] = white ? 0.88 : 0.35
    colors[b * 4 + 3] = life * life
    sizes[b] = BURST_SIZE * (0.6 + 0.4 * life)
  }
  rt.position.needsUpdate = true
  rt.color.needsUpdate = true
  rt.size.needsUpdate = true

  // gl_PointSize is in drawing-buffer pixels.
  const camera = state.camera as THREE.PerspectiveCamera
  const fov = camera.isPerspectiveCamera ? camera.fov : 50
  rt.sparkleMaterial.uniforms.uPixelsPerMetre.value =
    (state.size.height * state.gl.getPixelRatio()) / (2 * Math.tan((fov * Math.PI) / 360))

  /* --- the hint compass --------------------------------------------- */
  if (active && starCompass.wanted) {
    rt.compassClock -= dt
    if (rt.compassClock <= 0) {
      rt.compassClock = COMPASS_EVERY
      const target = nearestUnfound(px, pz, flags)
      starCompass.target = target
      if (target >= 0) {
        const spot = STAR_SPOTS[target]
        state.camera.getWorldDirection(rt.forward)
        const dx = spot.x - px
        const dz = spot.z - pz
        starCompass.bearing = roughBearing(rt.forward.x, rt.forward.z, dx, dz)
        starCompass.distance = Math.sqrt(dx * dx + dz * dz)
      }
    }
  } else {
    rt.compassClock = 0
  }
}

/* -------------------------------------------------------- component --- */

export default function StarHunt({ active, night }: { active: boolean; night: number }) {
  const meshRef = useRef<THREE.InstancedMesh>(null)
  const rt = useMemo(() => createRuntime(), [])

  useEffect(() => () => disposeRuntime(rt), [rt])
  useEffect(() => onStarFound((event) => starFound(rt, event)), [rt])

  // Leaving the world clears the compass, so a stale arrow never shows.
  useEffect(() => {
    if (!active) starCompass.target = -1
  }, [active])

  useFrame((state, delta) => {
    const mesh = meshRef.current
    if (mesh) stepRuntime(rt, mesh, state, delta, active, night)
  })

  return (
    <group>
      <instancedMesh ref={meshRef} args={[rt.geometry, rt.starMaterial, STAR_TOTAL]} frustumCulled={false} />
      <points geometry={rt.sparkleGeometry} material={rt.sparkleMaterial} frustumCulled={false} />
    </group>
  )
}
