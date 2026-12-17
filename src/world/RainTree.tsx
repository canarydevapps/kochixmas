import { Instance, Instances } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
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
 * about 80 ft (24 m) tall with a wide dome canopy, buried under lights every
 * New Year.
 *
 * Decoration follows this season's real plan: ~2,000 string-light sets
 * (represented here by a dense bulb cloud), 170 stars, 150 clay bells and
 * 100+ dancing balls, with the trunk and lower branches wrapped in green.
 * Colour themes cycle the way the tree has actually been dressed year to year.
 *
 * Every bulb, strand and dancing ball is a single Points draw call — this has
 * to stay cheap enough for a mid-range Android phone.
 */

const TRUNK_HEIGHT = 5.5
const CANOPY_Y = 9
const CANOPY_RADIUS = 20
const CANOPY_SQUASH = 0.72

/**
 * The dark canopy shell sits at this fraction of the canopy radius. Every bulb
 * must land outside it, or the shell hides it and the dome goes bald in patches.
 */
const CANOPY_SHELL = 0.78

const CANOPY_LIGHTS = 13000
const STRANDS = 180
const LIGHTS_PER_STRAND = 10
const TRUNK_LIGHTS = 1100
const STAR_COUNT = 170
const BELL_COUNT = 150
const BALL_COUNT = 110

/** Kinds, matched in the vertex shader. */
const KIND_CANOPY = 0
const KIND_TRUNK = 1
const KIND_STRAND = 2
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
      base = mix(themed, vec3(1.0, 0.82, 0.45), 0.55);      // hanging strands
    } else if (aKind > 0.5) {
      base = vec3(0.17, 0.88, 0.42) * aTint;                // trunk wrap, green
    } else {
      base = themed;                                        // canopy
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
    gl_PointSize = (aSize + aSparkle * 1.4) * (300.0 / max(-mvPosition.z, 0.001));
  }
`

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 offset = gl_PointCoord - vec2(0.5);
    float dist = length(offset);
    if (dist > 0.5) discard;

    float falloff = smoothstep(0.5, 0.0, dist);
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

/** Canopy surface point for a direction, with lumps so it isn't a plain sphere. */
function canopyPoint(theta: number, phi: number, jitter: number) {
  // Lumps kept shallow so no bulb can dip inside the dark shell.
  const lumps =
    1 +
    0.06 * Math.sin(theta * 3) +
    0.04 * Math.cos(theta * 5 + 1.3) +
    0.03 * Math.sin(phi * 4)
  const radius = CANOPY_RADIUS * lumps * jitter
  return new Vector3(
    radius * Math.sin(phi) * Math.cos(theta),
    CANOPY_Y + radius * Math.cos(phi) * CANOPY_SQUASH,
    radius * Math.sin(phi) * Math.sin(theta),
  )
}

type RainTreeProps = {
  /** 0 = daylight (lights off), 1 = night. */
  night: number
}

export default function RainTree({ night }: RainTreeProps) {
  const pointsRef = useRef<Points>(null)
  const materialRef = useRef<ShaderMaterial>(null)

  const { geometry, uniforms, starGeometry, apexGeometry, stars, bells } =
    useMemo(() => {
      const rng = createRng(1886)
      const total =
        CANOPY_LIGHTS + STRANDS * LIGHTS_PER_STRAND + TRUNK_LIGHTS + BALL_COUNT

      const positions = new Float32Array(total * 3)
      const tints = new Float32Array(total * 3)
      const seeds = new Float32Array(total)
      const sizes = new Float32Array(total)
      const kinds = new Float32Array(total)
      const sparkles = new Float32Array(total)
      const bobs = new Float32Array(total)

      let index = 0
      const write = (
        point: Vector3,
        kind: number,
        size: number,
        sparkle: number,
        tint: Color,
        bob = 0,
      ) => {
        positions[index * 3] = point.x
        positions[index * 3 + 1] = point.y
        positions[index * 3 + 2] = point.z
        tints[index * 3] = tint.r
        tints[index * 3 + 1] = tint.g
        tints[index * 3 + 2] = tint.b
        seeds[index] = rng()
        sizes[index] = size
        kinds[index] = kind
        sparkles[index] = sparkle
        bobs[index] = bob
        index++
      }

      const grey = (value: number) => new Color(value, value, value)

      // Canopy: dense shell of bulbs over the dome.
      for (let i = 0; i < CANOPY_LIGHTS; i++) {
        const theta = rng() * Math.PI * 2
        // Biased towards the rim, where the canopy surface area actually is.
        const phi = Math.acos(1 - rng() * 0.97) * 0.99
        // Always outside CANOPY_SHELL, so the shell never hides a bulb.
        const jitter = 0.94 + rng() * 0.12
        write(
          canopyPoint(theta, phi, jitter),
          KIND_CANOPY,
          1.5 + rng() * 0.7,
          rng() > 0.93 ? 1 : 0,
          grey(0.85 + rng() * 0.3),
        )
      }

      // Strands dripping off the canopy edge.
      for (let s = 0; s < STRANDS; s++) {
        const theta = rng() * Math.PI * 2
        const phi = Math.PI / 2 - rng() * 0.3
        const anchor = canopyPoint(theta, phi, 0.97 + rng() * 0.06)
        const drop = 2 + rng() * 5
        for (let i = 0; i < LIGHTS_PER_STRAND; i++) {
          const t = i / (LIGHTS_PER_STRAND - 1)
          const point = anchor
            .clone()
            .add(new Vector3((rng() - 0.5) * 0.3, -drop * t, (rng() - 0.5) * 0.3))
          write(
            point,
            KIND_STRAND,
            1.3 + rng() * 0.5,
            rng() > 0.9 ? 1 : 0,
            grey(0.9 + rng() * 0.2),
          )
        }
      }

      // Trunk and lower branches, wrapped in green.
      for (let i = 0; i < TRUNK_LIGHTS; i++) {
        const tint = grey(0.9 + rng() * 0.2)
        if (rng() < 0.55) {
          const h = rng() * TRUNK_HEIGHT
          const angle = h * 2.6 + rng() * 0.5
          // Trunk tapers 2.1 -> 1.25, so wrap just outside that profile.
          const radius = 2.25 - (h / TRUNK_HEIGHT) * 0.85
          write(
            new Vector3(Math.cos(angle) * radius, 0.4 + h, Math.sin(angle) * radius),
            KIND_TRUNK,
            1.5 + rng() * 0.6,
            rng() > 0.9 ? 1 : 0,
            tint,
          )
        } else {
          const branch = Math.floor(rng() * 6)
          const angle = (branch / 6) * Math.PI * 2 + (rng() - 0.5) * 0.35
          const reach = rng() * 9
          write(
            new Vector3(
              Math.cos(angle) * reach,
              // Sit on top of the branch rather than inside it.
              TRUNK_HEIGHT + reach * 0.42 + 0.95 + (rng() - 0.5) * 0.3,
              Math.sin(angle) * reach,
            ),
            KIND_TRUNK,
            1.4 + rng() * 0.5,
            rng() > 0.9 ? 1 : 0,
            tint,
          )
        }
      }

      // 100+ dancing balls — bigger, mixed colours, swaying under the canopy.
      const ballPalette = BALL_COLORS.map((hex) => new Color(hex))
      for (let i = 0; i < BALL_COUNT; i++) {
        const theta = rng() * Math.PI * 2
        const phi = Math.PI / 2 - rng() * 0.55
        const anchor = canopyPoint(theta, phi, 0.82 + rng() * 0.14)
        write(
          anchor.clone().add(new Vector3(0, -1.5 - rng() * 3.5, 0)),
          KIND_BALL,
          3.4 + rng() * 1.6,
          0,
          ballPalette[Math.floor(rng() * ballPalette.length)],
          0.35 + rng() * 0.5,
        )
      }

      const geom = new BufferGeometry()
      geom.setAttribute('position', new BufferAttribute(positions, 3))
      geom.setAttribute('aTint', new BufferAttribute(tints, 3))
      geom.setAttribute('aSeed', new BufferAttribute(seeds, 1))
      geom.setAttribute('aSize', new BufferAttribute(sizes, 1))
      geom.setAttribute('aKind', new BufferAttribute(kinds, 1))
      geom.setAttribute('aSparkle', new BufferAttribute(sparkles, 1))
      geom.setAttribute('aBob', new BufferAttribute(bobs, 1))
      geom.boundingSphere = new Sphere(new Vector3(0, CANOPY_Y, 0), CANOPY_RADIUS * 1.7)

      // 170 big white stars pinned across the canopy, facing outwards.
      const dummy = new Object3D()
      const starList = Array.from({ length: STAR_COUNT }, (_, i) => {
        const theta = rng() * Math.PI * 2
        const phi = Math.acos(1 - rng() * 0.92) * 0.96
        const point = canopyPoint(theta, phi, 1.03)
        dummy.position.copy(point)
        dummy.lookAt(point.clone().multiplyScalar(1.6))
        return {
          key: `star-${i}`,
          position: [point.x, point.y, point.z] as [number, number, number],
          rotation: [dummy.rotation.x, dummy.rotation.y, dummy.rotation.z] as [
            number,
            number,
            number,
          ],
          scale: 0.6 + rng() * 0.55,
        }
      })

      // 150 clay bells hanging under the canopy.
      const bellList = Array.from({ length: BELL_COUNT }, (_, i) => {
        const theta = rng() * Math.PI * 2
        const phi = Math.PI / 2 - rng() * 0.6
        const anchor = canopyPoint(theta, phi, 0.86 + rng() * 0.14)
        return {
          key: `bell-${i}`,
          position: [
            anchor.x,
            anchor.y - 1.2 - rng() * 2.6,
            anchor.z,
          ] as [number, number, number],
          scale: 0.8 + rng() * 0.5,
        }
      })

      return {
        geometry: geom,
        uniforms: {
          uTime: { value: 0 },
          uMix: { value: 0 },
          uColorA: { value: new Color(TREE_THEMES[0].color) },
          uColorB: { value: new Color(TREE_THEMES[1].color) },
          uPulse: { value: 1 },
        },
        starGeometry: makeStarGeometry(1.15, 0.46),
        apexGeometry: makeStarGeometry(2.4, 0.95),
        stars: starList,
        bells: bellList,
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
      <mesh position-y={CANOPY_Y} scale={[1, CANOPY_SQUASH, 1]}>
        <sphereGeometry
          args={[CANOPY_RADIUS * CANOPY_SHELL, 36, 18, 0, Math.PI * 2, 0, Math.PI / 2]}
        />
        <meshStandardMaterial color="#17301c" roughness={1} flatShading side={2} />
      </mesh>

      {/* Trunk */}
      <mesh position-y={TRUNK_HEIGHT / 2} castShadow receiveShadow>
        <cylinderGeometry args={[1.25, 2.1, TRUNK_HEIGHT, 14]} />
        <meshStandardMaterial color="#4a3b2c" roughness={1} />
      </mesh>

      {/* Main branches lifting into the canopy */}
      {Array.from({ length: 6 }, (_, i) => {
        const angle = (i / 6) * Math.PI * 2
        return (
          <mesh
            key={`branch-${i}`}
            position={[Math.cos(angle) * 4.2, TRUNK_HEIGHT + 2, Math.sin(angle) * 4.2]}
            rotation={[Math.sin(angle) * 0.75, 0, -Math.cos(angle) * 0.75]}
            castShadow
          >
            <cylinderGeometry args={[0.32, 0.8, 10, 8]} />
            <meshStandardMaterial color="#4a3b2c" roughness={1} />
          </mesh>
        )
      })}

      {/* Every bulb, strand and dancing ball, in one draw call */}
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
        <meshBasicMaterial toneMapped={false} color={starBrightness} side={2} />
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
        <meshStandardMaterial color="#b4542c" roughness={0.85} side={2} />
        {bells.map((bell) => (
          <Instance key={bell.key} position={bell.position} scale={bell.scale} />
        ))}
      </Instances>

      {/* Finial star at the crown */}
      <mesh
        geometry={apexGeometry}
        position={[0, CANOPY_Y + CANOPY_RADIUS * CANOPY_SQUASH + 1.6, 0]}
      >
        <meshBasicMaterial toneMapped={false} color={starBrightness} side={2} />
      </mesh>

      {/* The tree throws real light on the crowd underneath */}
      {night > 0.05 && (
        <pointLight
          position={[0, 12, 0]}
          intensity={420 * night}
          distance={95}
          decay={1.7}
          color="#ffb978"
        />
      )}
    </group>
  )
}
