import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  DoubleSide,
  Euler,
  Matrix4,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type Group,
  type InstancedMesh,
  type Mesh,
  type ShaderMaterial,
} from 'three'
import { serverNow } from '../../../net/serverClock'
import { LIFT_HALF_LENGTH, bridgeGateClosedNow, bridgeLiftNow, setBridgeLiftClock } from './bridgeLift'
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
  DEFAULT_ARCH_RISE,
  DEFAULT_DECK_HEIGHT,
  DEFAULT_DECK_WIDTH,
  DEFAULT_SPAN,
  KIOSK_SIGN_TEXT,
  KIOSK_SIGN_U,
  LIGHT_COOL,
  LIGHT_WARM,
  REFERENCE_PAINT,
  SIGN_TEXT,
  bridgeReflectors,
  buildConcreteGeometry,
  buildGateArmGeometry,
  cableAnchor,
  cableHub,
  gatePlacements,
  buildGlowGeometry,
  buildLedGeometry,
  buildSignGeometry,
  buildSteelGeometry,
  navigationClearance,
  resolveDims,
  waterPoolSize,
} from './bridgeGeometry'

/**
 * The Rainbow Hanging Bridge, Marine Drive, Ernakulam: two leaning white
 * concrete arches joined by a ladder at the crown, a fan of cables to a wide
 * red-paved deck, 24 steps up at each end, and colour-chasing LEDs along the
 * arches at night. See `bridgeGeometry` for the measurements and sources.
 *
 * LOCAL COORDINATES: origin at the bridge centre ON THE WATER, deck along +x.
 * Mount the group at the waterline; the walkway is then world y = 0 and the
 * deck world y = 3.6.
 *
 * COST: ten draw calls by day -- the fixed concrete, steel, signs and glow
 * lenses; the LIFTING SPAN's own concrete, steel rails, signs and lenses; the
 * span's cables; the two gate booms (instanced) -- and thirteen at night
 * (+ fixed LED strips, the span's LED strips, the water pool). One point light
 * that is always mounted (adding a light at dusk would recompile every lit
 * material in the scene). The span moves by a group transform only: no
 * uniforms change, nothing recompiles.
 */

export type RainbowBridgeProps = {
  /** 0 in daylight, 1 at night. Never read from a clock. */
  night: number
  span?: number
  archRise?: number
  deckHeight?: number
  deckWidth?: number
}

/**
 * The LED strips. Each strip's colour runs through the spectrum along its
 * length and the whole pattern drifts, so the arch reads as a moving rainbow
 * — which is what the bridge is named for.
 */
const ledVertexShader = /* glsl */ `
  attribute float aRun;
  attribute float aStrip;
  varying float vRun;
  varying float vStrip;
  void main() {
    vRun = aRun;
    vStrip = aStrip;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const ledFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uNight;
  varying float vRun;
  varying float vStrip;

  vec3 hue(float h) {
    vec3 k = clamp(abs(fract(h + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
    return k * k * (3.0 - 2.0 * k);
  }

  void main() {
    // Arches (strips 0, 1) chase the spectrum along their length; the fascia
    // strips (2, 3) cycle slowly as a whole, in step with the arches' feet.
    float h = vStrip < 1.5
      ? vRun * 1.3 - uTime * 0.07 + vStrip * 0.5
      : -uTime * 0.07 + vRun * 0.35;
    vec3 c = hue(h);
    gl_FragColor = vec4(c * (0.35 + 2.1 * uNight), 1.0);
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

  vec3 hue(float h) {
    vec3 k = clamp(abs(fract(h + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
    return k;
  }

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float across = exp(-p.y * p.y * 4.0);
    float along = exp(-p.x * p.x * 1.4);
    float ripple = 0.84 + 0.16 * sin(p.y * 24.0 + uTime * 0.9) * sin(p.x * 6.0 - uTime * 0.55);
    // The deck's warm pool, edged with the arches' colour where they meet it.
    vec3 rainbow = hue(p.x * 0.6 - uTime * 0.07);
    vec3 c = mix(uCool, uWarm, along) * 0.7 + rainbow * 0.45 * (1.0 - along * 0.5);
    float glow = across * along * 0.8 * ripple * uNight;
    gl_FragColor = vec4(c * glow, glow);
  }
`

/**
 * The fascia lettering and the kiosk board, drawn once into one atlas. Top
 * half: red capitals on the fascia's white. Bottom half, left quarter: the
 * kiosk's red board.
 */
function makeSignAtlas(): CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 4096
  canvas.height = 288
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = REFERENCE_PAINT.concrete
  ctx.fillRect(0, 0, 4096, 144)
  ctx.fillStyle = '#c21d24'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = 'bold 104px "Arial Narrow", Arial, sans-serif'
  ctx.fillText(SIGN_TEXT, 2048, 76, 4000)
  const kw = Math.round(4096 * KIOSK_SIGN_U)
  ctx.fillStyle = REFERENCE_PAINT.kioskRed
  ctx.fillRect(0, 144, kw, 144)
  ctx.fillStyle = '#fff6e8'
  ctx.font = 'bold 70px Arial, sans-serif'
  ctx.fillText(KIOSK_SIGN_TEXT, kw / 2, 218, kw - 40)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/** The world clock, seconds: what the lifting span runs on. */
const worldClock = () => serverNow() / 1000
/** How many mounted bridges hold the lift clock installed. */
let installs = 0
const gateEuler = new Euler()
const gateQuat = new Quaternion()
const gateMatrix = new Matrix4()
const gateLocal = new Matrix4()
const gatePos = new Vector3()
const gateScale = new Vector3(1, 1, 1)

export default function RainbowBridge({
  night,
  span = DEFAULT_SPAN,
  archRise = DEFAULT_ARCH_RISE,
  deckHeight = DEFAULT_DECK_HEIGHT,
  deckWidth = DEFAULT_DECK_WIDTH,
}: RainbowBridgeProps) {
  const root = useRef<Group>(null)
  const pool = useRef<Mesh>(null)
  const ledMaterial = useRef<ShaderMaterial>(null)
  const poolMaterial = useRef<ShaderMaterial>(null)

  const built = useMemo(() => {
    const dims = resolveDims({ span, archRise, deckHeight, deckWidth })
    const cut = LIFT_HALF_LENGTH
    const gates = gatePlacements(dims, cut)
    return {
      dims,
      // What never moves.
      concrete: buildConcreteGeometry(dims, 'fixed', cut),
      steel: buildSteelGeometry(dims, 'fixed', cut),
      leds: buildLedGeometry(dims, 'fixed', cut),
      glow: buildGlowGeometry(dims, 'fixed', cut),
      signs: buildSignGeometry(dims, 'fixed', cut),
      // The lifting span, and the cables that hang it.
      liftConcrete: buildConcreteGeometry(dims, 'lift', cut),
      liftSteel: buildSteelGeometry(dims, 'lift', cut),
      liftLeds: buildLedGeometry(dims, 'lift', cut),
      liftGlow: buildGlowGeometry(dims, 'lift', cut),
      liftSigns: buildSignGeometry(dims, 'lift', cut),
      cables: buildSteelGeometry(dims, 'cables', cut),
      /** Both hubs hang at one height; every anchor post top at another. */
      hubY: cableHub(dims, 1).y,
      anchorY: cableAnchor(dims, 0, 1).y,
      gates,
      gateArm: buildGateArmGeometry(gates[0].length),
      pool: waterPoolSize(dims),
      ledUniforms: { uTime: { value: 0 }, uNight: { value: 0 } },
      poolUniforms: {
        uTime: { value: 0 },
        uNight: { value: 0 },
        uWarm: { value: new Color(LIGHT_WARM) },
        uCool: { value: new Color(LIGHT_COOL) },
      },
    }
  }, [span, archRise, deckHeight, deckWidth])

  const atlas = useMemo(() => makeSignAtlas(), [])

  useEffect(() => {
    const geometries = [
      built.concrete, built.steel, built.leds, built.glow, built.signs,
      built.liftConcrete, built.liftSteel, built.liftLeds, built.liftGlow, built.liftSigns,
      built.cables, built.gateArm,
    ]
    // A rebuilt bridge has fresh meshes: place its span and booms again.
    gateAngle.current = NaN
    shown.current = NaN
    return () => {
      for (const g of geometries) g.dispose()
    }
  }, [built])
  useEffect(() => () => atlas?.dispose(), [atlas])

  /** The lights this bridge offers the water, kept in WORLD metres. */
  const localReflectors = useMemo(() => bridgeReflectors(built.dims), [built])
  const reflectors = useMemo<Reflector[]>(
    () => localReflectors.map((r) => ({ ...r })),
    [localReflectors],
  )
  const placed = useRef({ x: NaN, y: NaN, z: NaN })
  const scratch = useMemo(() => new Vector3(), [])
  /** Which reflectors ride the lifting span: the deck fascia's lamps over the cut (not the arches'). */
  const onSpan = useMemo(() => {
    const deckLamp = navigationClearance(built.dims.deckHeight) + 1.5
    return localReflectors.map((r) => Math.abs(r.x) < LIFT_HALF_LENGTH && r.y < deckLamp)
  }, [localReflectors, built])
  /** Where the reflectors and the obstruction were last placed for: the span's lift, metres. */
  const placedLift = useRef(NaN)

  useEffect(() => {
    registerReflectors('bridge', reflectors)
    return () => releaseReflectors('bridge')
  }, [reflectors])

  useEffect(() => () => releaseObstruction('bridge'), [])

  // The lifting span runs on the world clock, so every client sees the same
  // lift. Reference-counted: the world and the aerial map may both mount one.
  useEffect(() => {
    installs += 1
    setBridgeLiftClock(worldClock)
    return () => {
      installs -= 1
      if (installs === 0) setBridgeLiftClock(null)
    }
  }, [])

  const liftGroup = useRef<Group>(null)
  const cableGroup = useRef<Group>(null)
  const gateMesh = useRef<InstancedMesh>(null)
  const gateAngle = useRef(NaN)
  const shown = useRef(NaN)

  useFrame((state, delta) => {
    const elapsed = state.clock.elapsedTime
    const group = root.current
    if (group) {
      group.updateWorldMatrix(true, false)
      const matrix = group.matrixWorld
      const lifted = bridgeLiftNow()
      const moved =
        matrix.elements[12] !== placed.current.x ||
        matrix.elements[13] !== placed.current.y ||
        matrix.elements[14] !== placed.current.z ||
        lifted !== placedLift.current
      if (moved) {
        placed.current = { x: matrix.elements[12], y: matrix.elements[13], z: matrix.elements[14] }
        placedLift.current = lifted
        for (let i = 0; i < reflectors.length; i++) {
          const local = localReflectors[i]
          // The fascia lamps on the lifting span go up with it, so their
          // reflections in the canal do too.
          scratch.set(local.x, local.y + (onSpan[i] ? lifted : 0), local.z).applyMatrix4(matrix)
          reflectors[i].x = scratch.x
          reflectors[i].y = scratch.y
          reflectors[i].z = scratch.z
        }
        // The lowest concrete over the channel, in world metres, so the boats
        // check their air draft against where the bridge really is: the
        // lifting span's soffit, as high as it is lifted right now.
        scratch.set(0, navigationClearance(built.dims.deckHeight) + lifted, 0).applyMatrix4(matrix)
        publishObstruction('bridge', {
          soffitY: scratch.y,
          x: scratch.x,
          z: scratch.z,
          label: 'the Rainbow Bridge fascia',
        })
      }
      const quad = pool.current
      if (quad) {
        quad.position.y = waterDatum().level + MAX_WAVE_HEIGHT + 0.08 - group.matrixWorld.elements[13]
      }
    }
    /* --- the lifting span, its cables and the gates ---------------------- */
    const lift = bridgeLiftNow()
    if (lift !== shown.current) {
      shown.current = lift
      if (liftGroup.current) liftGroup.current.position.y = lift
      const cables = cableGroup.current
      if (cables) {
        // Stretch about the hubs: tops stay on the crown, feet ride the span.
        const drop = built.hubY - built.anchorY
        const k = (drop - lift) / drop
        cables.scale.y = k
        cables.position.y = built.hubY * (1 - k)
      }
    }
    const target = bridgeGateClosedNow() ? 0 : Math.PI / 2
    const gate = gateMesh.current
    if (gate && gateAngle.current !== target) {
      const prev = gateAngle.current
      const step = Math.min(0.05, delta) * 1.4
      const next = Number.isNaN(prev)
        ? target
        : Math.abs(target - prev) <= step
          ? target
          : prev + Math.sign(target - prev) * step
      gateAngle.current = next
      built.gates.forEach((g, i) => {
        gateEuler.set(0, g.dir > 0 ? Math.PI : 0, 0)
        gateQuat.setFromEuler(gateEuler)
        gateMatrix.compose(gatePos.set(g.x, g.pivotY, g.z), gateQuat, gateScale)
        gateLocal.makeRotationX(next)
        gateMatrix.multiply(gateLocal)
        gate.setMatrixAt(i, gateMatrix)
      })
      gate.instanceMatrix.needsUpdate = true
    }

    if (ledMaterial.current) {
      ledMaterial.current.uniforms.uTime.value = elapsed
      ledMaterial.current.uniforms.uNight.value = night
    }
    if (poolMaterial.current) {
      poolMaterial.current.uniforms.uTime.value = elapsed
      poolMaterial.current.uniforms.uNight.value = night
    }
  })

  /** Lenses read as dull glass by day and burn at night. */
  const lensLevel = useMemo(() => new Color().setScalar(0.35 + 0.9 * night), [night])
  const lit = night > 0.02
  const { dims } = built

  return (
    <group ref={root}>
      {/* White concrete, granite steps, red paving, the kiosk. */}
      <mesh geometry={built.concrete} castShadow receiveShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.88}
          metalness={0}
          side={DoubleSide}
          /* Washed by its own floods after dark. */
          emissive="#b9b4d6"
          emissiveIntensity={0.16 * night}
        />
      </mesh>

      {/* Tube rails, cables, the brown crown grilles. */}
      <mesh geometry={built.steel} castShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.35}
          metalness={0.55}
          side={DoubleSide}
          emissive="#8f96a8"
          emissiveIntensity={0.22 * night}
        />
      </mesh>

      {/* GREATER COCHIN DEVELOPMENT AUTHORITY, and the kiosk board. */}
      {atlas && (
        <mesh geometry={built.signs}>
          <meshStandardMaterial
            map={atlas}
            roughness={0.8}
            polygonOffset
            polygonOffsetFactor={-2}
            emissive="#ffffff"
            emissiveMap={atlas}
            emissiveIntensity={0.25 * night}
          />
        </mesh>
      )}

      {/* Floodlights in the crown grilles, rail lamps, the kiosk window. */}
      <mesh geometry={built.glow}>
        <meshBasicMaterial vertexColors color={lensLevel} toneMapped={false} />
      </mesh>

      {/* THE LIFTING SPAN (`bridgeLift.ts`): the middle 20 m of deck, which
          rises straight up between the arches while a trip boat passes. Same
          materials as the fixed parts; it moves by its group's y alone. */}
      <group ref={liftGroup}>
        <mesh geometry={built.liftConcrete} castShadow receiveShadow>
          <meshStandardMaterial
            vertexColors
            roughness={0.88}
            metalness={0}
            side={DoubleSide}
            emissive="#b9b4d6"
            emissiveIntensity={0.16 * night}
          />
        </mesh>
        <mesh geometry={built.liftSteel} castShadow>
          <meshStandardMaterial
            vertexColors
            roughness={0.35}
            metalness={0.55}
            side={DoubleSide}
            emissive="#8f96a8"
            emissiveIntensity={0.22 * night}
          />
        </mesh>
        {atlas && (
          <mesh geometry={built.liftSigns}>
            <meshStandardMaterial
              map={atlas}
              roughness={0.8}
              polygonOffset
              polygonOffsetFactor={-2}
              emissive="#ffffff"
              emissiveMap={atlas}
              emissiveIntensity={0.25 * night}
            />
          </mesh>
        )}
        <mesh geometry={built.liftGlow}>
          <meshBasicMaterial vertexColors color={lensLevel} toneMapped={false} />
        </mesh>
        {lit && (
          <mesh geometry={built.liftLeds}>
            <shaderMaterial
              vertexShader={ledVertexShader}
              fragmentShader={ledFragmentShader}
              uniforms={built.ledUniforms}
              side={DoubleSide}
            />
          </mesh>
        )}
      </group>

      {/* The span's cables, stretched about the crown hubs as it rises. */}
      <group ref={cableGroup}>
        <mesh geometry={built.cables} castShadow>
          <meshStandardMaterial
            vertexColors
            roughness={0.35}
            metalness={0.55}
            side={DoubleSide}
            emissive="#8f96a8"
            emissiveIntensity={0.22 * night}
          />
        </mesh>
      </group>

      {/* The two gate booms, one at each end of the span: down while the
          span is closed to walkers, upright otherwise. One draw call. */}
      <instancedMesh ref={gateMesh} args={[built.gateArm, undefined, 2]} frustumCulled={false} castShadow>
        <meshStandardMaterial vertexColors roughness={0.6} metalness={0.1} />
      </instancedMesh>

      {lit && (
        <>
          <mesh geometry={built.leds}>
            <shaderMaterial
              ref={ledMaterial}
              vertexShader={ledVertexShader}
              fragmentShader={ledFragmentShader}
              uniforms={built.ledUniforms}
              side={DoubleSide}
            />
          </mesh>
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

      {/* The one real light: the crown floods throwing down onto the deck.
          Always mounted; intensity 0 by day. */}
      <pointLight
        position={[0, dims.deckHeight + 4.5, 0]}
        intensity={170 * night}
        distance={44}
        decay={1.6}
        color="#ffd9a8"
      />
    </group>
  )
}

export { RainbowBridge }
