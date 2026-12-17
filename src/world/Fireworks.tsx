import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Points,
  PointLight,
  ShaderMaterial,
  Sphere,
  Vector3,
} from 'three'
import { FESTIVE_COLORS, createRng } from './layout'

const MAX_PARTICLES = 3600
const GRAVITY = -9.5
const SPARK_DRAG = 0.985
const TRAIL_INTERVAL = 0.03

type Particle = {
  active: boolean
  /** Rockets climb then burst; sparks are the burst debris. */
  kind: 'rocket' | 'spark' | 'trail'
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  life: number
  maxLife: number
  r: number
  g: number
  b: number
  size: number
  /** Rocket-only: how its burst should look. */
  burstCount: number
  burstSpeed: number
  trailTimer: number
}

const vertexShader = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vColor = aColor;
    vAlpha = aAlpha;

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = aSize * (320.0 / max(-mvPosition.z, 0.001));
  }
`

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 offset = gl_PointCoord - vec2(0.5);
    float dist = length(offset);
    if (dist > 0.5) discard;

    // Soft round spark with a hot core.
    // NOT smoothstep(0.5, 0.0, dist): a reversed smoothstep, where edge0 is
    // greater than edge1, is undefined behaviour in the GLSL spec. Desktop
    // drivers happen to do the sensible thing; a mobile GPU is under no
    // obligation to. Same curve, defined everywhere.
    float falloff = 1.0 - smoothstep(0.0, 0.5, dist);
    float core = pow(falloff, 3.0);
    gl_FragColor = vec4(vColor * (falloff + core * 1.6), vAlpha * falloff);
  }
`

function makeParticle(): Particle {
  return {
    active: false,
    kind: 'spark',
    x: 0,
    y: -1000,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    life: 0,
    maxLife: 1,
    r: 1,
    g: 1,
    b: 1,
    size: 1,
    burstCount: 0,
    burstSpeed: 0,
    trailTimer: 0,
  }
}

type FireworksProps = {
  /** 1 = steady show, higher = denser. Drives spawn rate and burst size. */
  intensity?: number
}

export default function Fireworks({ intensity = 1 }: FireworksProps) {
  const pointsRef = useRef<Points>(null)
  const flashRef = useRef<PointLight>(null)
  const spawnTimer = useRef(0.4)
  const cursor = useRef(0)
  const flash = useRef(0)

  const { geometry, material, state } = useMemo(() => {
    const positions = new Float32Array(MAX_PARTICLES * 3)
    const colors = new Float32Array(MAX_PARTICLES * 3)
    const sizes = new Float32Array(MAX_PARTICLES)
    const alphas = new Float32Array(MAX_PARTICLES)

    for (let i = 0; i < MAX_PARTICLES; i++) {
      positions[i * 3 + 1] = -1000
    }

    const geom = new BufferGeometry()
    geom.setAttribute('position', new BufferAttribute(positions, 3))
    geom.setAttribute('aColor', new BufferAttribute(colors, 3))
    geom.setAttribute('aSize', new BufferAttribute(sizes, 1))
    geom.setAttribute('aAlpha', new BufferAttribute(alphas, 1))
    // Fixed bounds: particles move every frame, so skip recomputing them.
    geom.boundingSphere = new Sphere(new Vector3(0, 60, -40), 400)

    const mat = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })

    const palette = FESTIVE_COLORS.map((hex) => new Color(hex))

    return {
      geometry: geom,
      material: mat,
      state: {
        particles: Array.from({ length: MAX_PARTICLES }, makeParticle),
        positions,
        colors,
        sizes,
        alphas,
        palette,
        rng: createRng(31122026),
      },
    }
  }, [])

  const claim = (): Particle | null => {
    const { particles } = state
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const index = (cursor.current + i) % MAX_PARTICLES
      const particle = particles[index]
      if (!particle.active) {
        cursor.current = (index + 1) % MAX_PARTICLES
        return particle
      }
    }
    return null
  }

  const launchRocket = () => {
    const { rng, palette } = state
    const particle = claim()
    if (!particle) return

    const color = palette[Math.floor(rng() * palette.length)]

    particle.active = true
    particle.kind = 'rocket'
    // Launched from barges out on the water, spread along the shore.
    particle.x = (rng() - 0.5) * 170
    particle.y = 1.5
    particle.z = -30 - rng() * 90
    particle.vx = (rng() - 0.5) * 4
    particle.vy = 30 + rng() * 14
    particle.vz = (rng() - 0.5) * 4
    particle.life = 0
    particle.maxLife = 1.5 + rng() * 0.8
    particle.r = color.r
    particle.g = color.g
    particle.b = color.b
    particle.size = 2.6
    particle.burstCount = Math.floor((70 + rng() * 90) * Math.min(intensity, 2.2))
    particle.burstSpeed = 10 + rng() * 9
    particle.trailTimer = 0
  }

  const burst = (rocket: Particle) => {
    const { rng, palette } = state
    const mixed = rng() > 0.65
    const alt = palette[Math.floor(rng() * palette.length)]

    for (let i = 0; i < rocket.burstCount; i++) {
      const particle = claim()
      if (!particle) return

      // Even-ish sphere of debris.
      const theta = rng() * Math.PI * 2
      const phi = Math.acos(2 * rng() - 1)
      const speed = rocket.burstSpeed * (0.45 + rng() * 0.75)

      const useAlt = mixed && i % 2 === 0

      particle.active = true
      particle.kind = 'spark'
      particle.x = rocket.x
      particle.y = rocket.y
      particle.z = rocket.z
      particle.vx = Math.sin(phi) * Math.cos(theta) * speed
      particle.vy = Math.cos(phi) * speed
      particle.vz = Math.sin(phi) * Math.sin(theta) * speed
      particle.life = 0
      particle.maxLife = 1.5 + rng() * 1.3
      particle.r = useAlt ? alt.r : rocket.r
      particle.g = useAlt ? alt.g : rocket.g
      particle.b = useAlt ? alt.b : rocket.b
      particle.size = 1.5 + rng() * 0.9
      particle.trailTimer = 0
    }

    flash.current = Math.min(flash.current + 1, 3)
  }

  const dropTrail = (rocket: Particle) => {
    const { rng } = state
    const particle = claim()
    if (!particle) return

    particle.active = true
    particle.kind = 'trail'
    particle.x = rocket.x
    particle.y = rocket.y
    particle.z = rocket.z
    particle.vx = (rng() - 0.5) * 1.2
    particle.vy = -1 - rng()
    particle.vz = (rng() - 0.5) * 1.2
    particle.life = 0
    particle.maxLife = 0.5 + rng() * 0.4
    particle.r = 1
    particle.g = 0.78
    particle.b = 0.42
    particle.size = 1.1
    particle.trailTimer = 0
  }

  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05)
    const { particles, positions, colors, sizes, alphas, rng } = state

    // Spawn new shells.
    spawnTimer.current -= delta
    if (spawnTimer.current <= 0) {
      const shells = 1 + Math.floor(rng() * Math.max(1, intensity))
      for (let i = 0; i < shells; i++) launchRocket()
      spawnTimer.current = (0.55 + rng() * 1.15) / Math.max(intensity, 0.2)
    }

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const particle = particles[i]
      const offset = i * 3

      if (!particle.active) {
        alphas[i] = 0
        continue
      }

      particle.life += delta

      if (particle.life >= particle.maxLife) {
        if (particle.kind === 'rocket') burst(particle)
        particle.active = false
        particle.y = -1000
        positions[offset + 1] = -1000
        alphas[i] = 0
        continue
      }

      // Rockets coast on their own momentum; sparks fall and slow down.
      if (particle.kind === 'rocket') {
        particle.vy += GRAVITY * 0.35 * delta
        particle.trailTimer += delta
        if (particle.trailTimer >= TRAIL_INTERVAL) {
          particle.trailTimer = 0
          dropTrail(particle)
        }
      } else {
        particle.vy += GRAVITY * delta
        particle.vx *= SPARK_DRAG
        particle.vy *= SPARK_DRAG
        particle.vz *= SPARK_DRAG
      }

      particle.x += particle.vx * delta
      particle.y += particle.vy * delta
      particle.z += particle.vz * delta

      const progress = particle.life / particle.maxLife
      let alpha = 1 - progress * progress
      if (particle.kind === 'spark') {
        // Crackle as the sparks die out.
        alpha *= 0.75 + Math.sin(particle.life * 42 + i) * 0.25
      }

      positions[offset] = particle.x
      positions[offset + 1] = particle.y
      positions[offset + 2] = particle.z
      colors[offset] = particle.r
      colors[offset + 1] = particle.g
      colors[offset + 2] = particle.b
      sizes[i] = particle.size * (particle.kind === 'spark' ? 1 - progress * 0.4 : 1)
      alphas[i] = Math.max(alpha, 0)
    }

    const geom = pointsRef.current?.geometry
    if (geom) {
      geom.getAttribute('position').needsUpdate = true
      geom.getAttribute('aColor').needsUpdate = true
      geom.getAttribute('aSize').needsUpdate = true
      geom.getAttribute('aAlpha').needsUpdate = true
    }

    // Sky flash from recent bursts, decaying fast.
    flash.current = Math.max(0, flash.current - delta * 3.2)
    if (flashRef.current) {
      flashRef.current.intensity = flash.current * 900
    }
  })

  return (
    <group>
      <points ref={pointsRef} geometry={geometry} material={material} frustumCulled={false} />
      <pointLight ref={flashRef} position={[0, 55, -60]} intensity={0} distance={320} color="#ffd9a0" />
    </group>
  )
}
