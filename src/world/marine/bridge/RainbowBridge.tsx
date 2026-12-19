import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { AdditiveBlending, Color, Vector3, type Group, type Mesh, type ShaderMaterial } from 'three'
import { MAX_WAVE_HEIGHT } from '../water'
import {
  publishObstruction,
  registerReflectors,
  releaseObstruction,
  releaseReflectors,
  waterDatum,
} from '../water/datum'
import type { Reflector } from '../water/reflections'
import {
  DECK_THICKNESS,
  DEFAULT_ARCH_RISE,
  DEFAULT_DECK_HEIGHT,
  DEFAULT_DECK_WIDTH,
  DEFAULT_SEED,
  DEFAULT_SPAN,
  LIGHT_COOL,
  LIGHT_WARM,
  SOFFIT_MARGIN,
  bridgeReflectors,
  buildDeckGeometry,
  buildGlowGeometry,
  buildLightPoints,
  buildSteelGeometry,
  resolveDims,
  waterPoolSize,
} from './bridgeGeometry'

/**
 * The Rainbow Bridge at Marine Drive, Ernakulam — a crossed-arch cable-stayed
 * footbridge over the channel, lit along the arches at night.
 *
 * Two leaning tubular arches that cross above the deck and splay their tips
 * past the crossing, with a fan of fine stays down to the deck edges. See
 * `bridgeGeometry` for the reference sheet the proportions come from.
 *
 * LOCAL COORDINATES. The origin is the centre of the bridge ON THE WATER
 * SURFACE (y = 0), the deck runs along +x and the arch rises in +y. Mount the
 * group at the waterline and the walking surface comes out at world y = 0,
 * flush with the Marine Drive walkway. Rotate it by RAINBOW_BRIDGE.yaw.
 *
 * Nothing in here reads a clock. `night` comes from the scene.
 *
 * COST: five draw calls at night, three by day, plus one real light.
 *
 *   1  steel      the two arches, their shoes, the stays, outriggers, rails
 *   2  concrete   deck slab, kerbs, bank seats
 *   3  glow       lamp lenses, soffit strips, crown beacon (night only)
 *   4  bulbs      every light on the bridge, one Points cloud (night only)
 *   5  pool       the glow it throws on the water (night only)
 *
 * Everything rigid is vertex-coloured and merged, which is what buys that.
 */

export type RainbowBridgeProps = {
  /** 0 in daylight, 1 at night. Required, and never read from a clock. */
  night: number
  /** Metres between abutments. Defaults to the canal's own width. */
  span?: number
  /** Metres from the deck to the splayed arch tips. */
  archRise?: number
  /** Metres from the water to the walking surface. */
  deckHeight?: number
  /** Out-to-out deck width in metres. */
  deckWidth?: number
  seed?: number
}

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uNight;

  attribute float aSeed;
  attribute float aSize;
  attribute float aKind;
  attribute float aRun;
  attribute vec3 aTint;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    // A slow brightness wave running up one haunch, over the crown and down
    // the other — the arch is chased, not static, the way it is in the
    // photographs. Only the arch bulbs carry it.
    float chase = aKind < 0.5
      ? 0.78 + 0.34 * sin(aRun * 9.4248 - uTime * 0.55)
      : 1.0;

    // Mains shimmer, not a Christmas twinkle: these are architectural
    // floodlights, so they wobble by a few percent and no more.
    float shimmer = 0.94 + 0.06 * sin(uTime * 1.9 + aSeed * 7.3);

    // The crown beacon pulses on its own, slower and deeper.
    float beacon = aKind > 2.5 ? 0.7 + 0.3 * sin(uTime * 1.25) : 1.0;

    vColor = aTint * chase * shimmer * beacon * uNight;
    vAlpha = 0.9;

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    // Clamped hard: standing on the deck a handrail bulb is half a metre from
    // the camera, and an unclamped additive quad there fills the screen and
    // wrecks fill rate on a mid-range phone.
    gl_PointSize = clamp(aSize * (260.0 / max(-mvPosition.z, 0.001)), 0.0, 16.0);
  }
`

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 offset = gl_PointCoord - vec2(0.5);
    float dist = length(offset);
    if (dist > 0.5) discard;

    // NOT a reversed smoothstep: smoothstep(0.5, 0.0, x), where edge0 > edge1,
    // is undefined in the GLSL spec. Desktop drivers do the sensible thing and
    // a mobile GPU is under no obligation to. Same curve, defined everywhere.
    float falloff = 1.0 - smoothstep(0.0, 0.5, dist);
    float core = pow(falloff, 4.0);
    gl_FragColor = vec4(vColor * (falloff + core * 2.2), vAlpha * falloff);
  }
`

const poolVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const poolFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uNight;
  uniform vec3 uWarm;
  uniform vec3 uCool;

  varying vec2 vUv;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;          // x along the deck, y across the channel

    // A soft pool under the whole crossing, brightest mid-span where the arch
    // carries most of its lights.
    float across = exp(-p.y * p.y * 5.0);
    float along = exp(-p.x * p.x * 1.2);

    // Two brighter lobes where the lit ribs meet the water. This is the arch's
    // reflection as a smear rather than a mirror: a true mirror image needs
    // geometry under the surface, and nothing in this module is allowed below
    // y = 0 where the water plane would hide it anyway.
    float ribs = exp(-pow(abs(p.y) - 0.2, 2.0) * 110.0) * (0.3 + 0.7 * along);

    float ripple =
      0.84 + 0.16 * sin(p.y * 24.0 + uTime * 0.9) * sin(p.x * 6.0 - uTime * 0.55);

    float glow = (across * along * 0.9 + ribs * 0.55) * ripple * uNight;
    gl_FragColor = vec4(mix(uCool, uWarm, along) * glow, glow);
  }
`

export default function RainbowBridge({
  night,
  span = DEFAULT_SPAN,
  archRise = DEFAULT_ARCH_RISE,
  deckHeight = DEFAULT_DECK_HEIGHT,
  deckWidth = DEFAULT_DECK_WIDTH,
  seed = DEFAULT_SEED,
}: RainbowBridgeProps) {
  const root = useRef<Group>(null)
  const pool = useRef<Mesh>(null)
  const bulbMaterial = useRef<ShaderMaterial>(null)
  const poolMaterial = useRef<ShaderMaterial>(null)

  const built = useMemo(() => {
    const dims = resolveDims({ span, archRise, deckHeight, deckWidth })
    return {
      dims,
      steel: buildSteelGeometry(dims),
      deck: buildDeckGeometry(dims),
      glow: buildGlowGeometry(dims),
      bulbs: buildLightPoints(dims, seed),
      pool: waterPoolSize(dims),
      bulbUniforms: {
        uTime: { value: 0 },
        uNight: { value: 0 },
      },
      poolUniforms: {
        uTime: { value: 0 },
        uNight: { value: 0 },
        uWarm: { value: new Color(LIGHT_WARM) },
        uCool: { value: new Color(LIGHT_COOL) },
      },
    }
  }, [span, archRise, deckHeight, deckWidth, seed])

  // Four merged geometries are a few hundred kilobytes of GPU buffer. They are
  // rebuilt whenever the dimensions change, so the old ones have to go.
  useEffect(() => {
    const { steel, deck, glow, bulbs } = built
    return () => {
      steel.dispose()
      deck.dispose()
      glow.dispose()
      bulbs.dispose()
    }
  }, [built])

  /**
   * The lights this bridge offers the water, kept in WORLD metres.
   *
   * Built in local coordinates and transformed by the group's own
   * `matrixWorld`, so a bridge that is moved, turned or re-levelled hands the
   * water the truth rather than the number it was authored with. Rebuilt only
   * when the group has actually moved — see the frame callback.
   */
  const reflectors = useMemo<Reflector[]>(
    () =>
      bridgeReflectors(built.dims).map((r) => ({
        x: r.x,
        y: r.y,
        z: r.z,
        color: r.color,
        intensity: r.intensity,
      })),
    [built],
  )
  const localReflectors = useMemo(() => bridgeReflectors(built.dims), [built])
  const placed = useRef({ x: NaN, y: NaN, z: NaN })
  const scratch = useMemo(() => new Vector3(), [])

  useEffect(() => {
    registerReflectors('bridge', reflectors)
    return () => releaseReflectors('bridge')
  }, [reflectors])

  useEffect(() => () => releaseObstruction('bridge'), [])

  useFrame((state) => {
    const elapsed = state.clock.elapsedTime

    /*
     * WHERE THIS BRIDGE ACTUALLY IS, republished whenever it moves.
     *
     * This module is authored at the waterline: local y = 0 is the water and
     * the deck comes out at local `deckHeight`. Whether that is TRUE in the
     * world depends entirely on where the scene mounted the group, and on this
     * project it was mounted at y = 0 while the water sat at 0.06 — so the
     * clearance figure the boats were checking was 6 cm optimistic and nothing
     * could tell. Publishing the soffit's world height makes the check immune
     * to the mount, and lets a mis-mounted bridge fail the same assertion as an
     * over-tall boat.
     */
    const group = root.current
    if (group) {
      group.updateWorldMatrix(true, false)
      const matrix = group.matrixWorld
      const moved =
        matrix.elements[12] !== placed.current.x ||
        matrix.elements[13] !== placed.current.y ||
        matrix.elements[14] !== placed.current.z
      if (moved) {
        placed.current = {
          x: matrix.elements[12],
          y: matrix.elements[13],
          z: matrix.elements[14],
        }
        for (let i = 0; i < reflectors.length; i++) {
          const local = localReflectors[i]
          scratch.set(local.x, local.y, local.z).applyMatrix4(matrix)
          reflectors[i].x = scratch.x
          reflectors[i].y = scratch.y
          reflectors[i].z = scratch.z
        }
        scratch
          .set(0, built.dims.deckHeight - DECK_THICKNESS - SOFFIT_MARGIN, 0)
          .applyMatrix4(matrix)
        publishObstruction('bridge', {
          soffitY: scratch.y,
          x: scratch.x,
          z: scratch.z,
          label: 'the Rainbow Bridge soffit',
        })
      }

      /*
       * The glow pool is a flat quad standing in for the arch's reflection, and
       * it has to sit CLEAR of the water or it z-fights with it. It used to sit
       * at local y 0.06 — which, with the scene mounting this group at 0 and the
       * water at exactly 0.06, put it dead coplanar with the still surface and
       * left it flickering in and out as the swell crossed it. So it is levelled
       * off the water's own published datum, a full wave crest clear, rather
       * than off a constant. Every frame, because the water may be re-levelled
       * without this group moving at all.
       */
      const quad = pool.current
      if (quad) {
        quad.position.y =
          waterDatum().level + MAX_WAVE_HEIGHT + 0.08 - group.matrixWorld.elements[13]
      }
    }

    if (bulbMaterial.current) {
      bulbMaterial.current.uniforms.uTime.value = elapsed
      bulbMaterial.current.uniforms.uNight.value = night
    }
    if (poolMaterial.current) {
      poolMaterial.current.uniforms.uTime.value = elapsed
      poolMaterial.current.uniforms.uNight.value = night
    }
  })

  /**
   * Lamp lenses read as dull glass by day and burn at night. They never go to
   * zero: an unlit lens is still a pale object in daylight, and the one thing
   * this scene must not do is get darker.
   */
  const lensLevel = useMemo(() => new Color().setScalar(0.3 + 0.7 * night), [night])

  const lit = night > 0.02
  const { dims } = built

  return (
    <group ref={root}>
      {/* White painted steel: ribs, bracing, hangers, outriggers, handrails. */}
      <mesh geometry={built.steel} castShadow receiveShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.42}
          metalness={0.25}
          /* A night lift, not a night dimming. The arch is washed by its own
             floodlights, so after dark it is BRIGHTER than it is at noon, and
             standard lighting alone cannot say that. */
          emissive="#93a9c6"
          emissiveIntensity={0.26 * night}
        />
      </mesh>

      {/* Deck slab, kerbs and bank seats. */}
      <mesh geometry={built.deck} receiveShadow castShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.95}
          metalness={0}
          emissive="#8b8f9c"
          emissiveIntensity={0.18 * night}
        />
      </mesh>

      {/* Lamp lenses, soffit strips and the crown beacon, drawn unlit. */}
      <mesh geometry={built.glow}>
        <meshBasicMaterial vertexColors color={lensLevel} toneMapped={false} />
      </mesh>

      {lit && (
        <>
          {/* Every bulb on the bridge, in one draw call. */}
          <points geometry={built.bulbs}>
            <shaderMaterial
              ref={bulbMaterial}
              vertexShader={vertexShader}
              fragmentShader={fragmentShader}
              uniforms={built.bulbUniforms}
              transparent
              depthWrite={false}
              blending={AdditiveBlending}
            />
          </points>

          {/* What the bridge throws down onto the channel. Levelled off the
              water's own datum every frame, a full wave crest clear, with depth
              writes off -- see the frame callback. */}
          <mesh ref={pool} position={[0, 0.3, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[built.pool.length, built.pool.width]} />
            <shaderMaterial
              ref={poolMaterial}
              vertexShader={poolVertexShader}
              fragmentShader={poolFragmentShader}
              uniforms={built.poolUniforms}
              transparent
              depthWrite={false}
              blending={AdditiveBlending}
            />
          </mesh>
        </>
      )}

      {/* The ONE real light this module is allowed, so the deck and the
          people on it are genuinely lit rather than merely self-coloured.
          Everything else above is emissive geometry or additive points.

          Mounted at every hour (intensity 0 by day), NOT inside `lit`: adding
          or removing a light changes three's light hash, which recompiles every
          lit material in the scene -- a multi-second freeze at dusk on an
          integrated GPU. Measured: 77 -> 112 programs on one light toggle. */}
      <pointLight
        position={[0, dims.deckHeight + 4, 0]}
        intensity={150 * night}
        distance={62}
        decay={1.6}
        color="#ffd9a8"
      />
    </group>
  )
}

export { RainbowBridge }
