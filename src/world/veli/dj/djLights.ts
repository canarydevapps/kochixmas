import {
  AdditiveBlending,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  ShaderMaterial,
  SRGBColorSpace,
  Vector3,
  type BufferGeometry,
  type InstancedMesh,
  type Material,
} from 'three'
import { createRng } from '../../layout'
import type { BeatState } from './beat'

/**
 * Lighting for the Veli Ground DJ rig: eight par cans and two blinders bolted to
 * the goalpost truss, plus two moving heads on the tower tops that sweep the
 * floor and then lift up to rake in under the rain tree canopy.
 *
 * WHY almost none of this is a real light: a hired small-town rig carries a
 * dozen fixtures, and a dozen three.js lights means a dozen extra shader
 * permutations and a forward-render cost no phone will hold 30 fps through. So
 * the beams are additive cone shells, the lenses are emissive discs and the
 * floor pools are emissive quads. Exactly ONE real light is budgeted — a point
 * light over the console — and its only job is to make the DJ figure and the
 * front rows genuinely change colour with the set.
 *
 * Everything is authored in rig-local space: +x is forward (east, towards the
 * tree and the dance floor), y = 0 is the ground, +z is the DJ's right.
 */

/* ------------------------------------------------------------ fixtures --- */

export type FixtureKind = 'par' | 'moving' | 'blinder'

export type Fixture = {
  kind: FixtureKind
  /** Rig-local position of the lens. */
  position: Vector3
  /** Resting aim: yaw about +y (0 = straight forward), pitch down in radians. */
  yaw: number
  pitch: number
  /** Beam half-angle in radians. */
  spread: number
  /** Throw length in metres. */
  reach: number
  /** Index into `PAR_PALETTE`; blinders ignore it and run warm white. */
  colorIndex: number
  /** Stable per-fixture jitter, so chases are never in lockstep. */
  offset: number
}

/**
 * Gel colours — the cheap dichroic gels a hired rig actually carries: primary
 * red, congo blue, a hard green, amber, magenta and cyan. Not a tasteful
 * palette, because that is not what turns up on a lorry.
 */
export const PAR_PALETTE: readonly string[] = [
  '#ff2235',
  '#2250ff',
  '#22ff7a',
  '#ffb52a',
  '#ff2bd0',
  '#2be4ff',
]

/**
 * Truss geometry, shared with `DjSetup` so the fixtures hang off real steel.
 *
 * TRUSS_HEIGHT is the single number that sets how tall this setup is. The rain
 * tree canopy rim hangs 6.97 m up at its lowest and reaches 34.6 m from the
 * trunk; the rig stands 52.9 m away, so it is nowhere near it — but keep this
 * under 6 m anyway, because the rig has been moved before and may be again.
 */
export const TRUSS_HEIGHT = 4.55
export const TRUSS_HALF_SPAN = 3.45
export const TRUSS_X = -1.15

const PAR_COUNT = 8
const BLINDER_COUNT = 2
const MOVING_COUNT = 2
export const FIXTURE_COUNT = PAR_COUNT + BLINDER_COUNT + MOVING_COUNT

/**
 * Lay the fixtures out along the truss. Deterministic from `seed`, so the gels
 * end up in the same order on every reload.
 */
export function createFixtures(seed: number): Fixture[] {
  const rng = createRng(seed)
  const fixtures: Fixture[] = []

  // Eight pars hung in a row under the horizontal truss, fanned outwards so
  // between them they cover the full width of the trapezoid floor.
  for (let i = 0; i < PAR_COUNT; i++) {
    const t = i / (PAR_COUNT - 1)
    const z = (t * 2 - 1) * (TRUSS_HALF_SPAN - 0.45)
    fixtures.push({
      kind: 'par',
      position: new Vector3(TRUSS_X + 0.1, TRUSS_HEIGHT - 0.42, z),
      yaw: (t * 2 - 1) * 0.56,
      pitch: 0.42 + rng() * 0.08,
      spread: 0.17,
      reach: 15,
      colorIndex: i % PAR_PALETTE.length,
      offset: rng(),
    })
  }

  // Two blinders aimed flat into the crowd's faces — the thing that actually
  // makes a drop land. Wide, short, warm white.
  for (let i = 0; i < BLINDER_COUNT; i++) {
    fixtures.push({
      kind: 'blinder',
      position: new Vector3(TRUSS_X + 0.1, TRUSS_HEIGHT - 0.2, (i * 2 - 1) * 1.7),
      yaw: (i * 2 - 1) * 0.16,
      pitch: 0.2,
      spread: 0.38,
      reach: 11,
      colorIndex: 3,
      offset: rng(),
    })
  }

  // Two moving heads on the tower tops: long, tight beams. 32 m of reach takes
  // them past the back of the floor (22 m out) and in under the canopy rim,
  // which begins 18 m from here — far enough to light it, short enough not to
  // shoot out the far side of the tree.
  for (let i = 0; i < MOVING_COUNT; i++) {
    fixtures.push({
      kind: 'moving',
      position: new Vector3(TRUSS_X, TRUSS_HEIGHT + 0.42, (i * 2 - 1) * TRUSS_HALF_SPAN),
      yaw: (i * 2 - 1) * 0.1,
      pitch: 0.2,
      spread: 0.04,
      reach: 32,
      colorIndex: i === 0 ? 1 : 5,
      offset: rng(),
    })
  }

  return fixtures
}

/* ------------------------------------------------------------- shaders --- */

/**
 * A beam is a cone shell with its apex at the lens. It brightens towards its own
 * silhouette (`vRim`) because that is where a real beam has the most lit air
 * between the eye and the far wall of the cone — the entire illusion rests on
 * that one term — and fades along its length as the light spreads out.
 */
const beamVertexShader = /* glsl */ `
  attribute vec3 aColor;
  attribute float aIntensity;

  varying vec3 vColor;
  varying float vIntensity;
  varying float vFade;
  varying float vRim;

  void main() {
    vColor = aColor;
    vIntensity = aIntensity;

    // uv.y runs 0 at the lens to 1 at the mouth of the cone.
    vFade = pow(1.0 - uv.y, 1.35);

    vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    vec3 n = normalize(normalMatrix * (mat3(instanceMatrix) * normal));
    vRim = 1.0 - abs(dot(n, normalize(-mv.xyz)));

    gl_Position = projectionMatrix * mv;
  }
`

const beamFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vIntensity;
  varying float vFade;
  varying float vRim;

  void main() {
    if (vIntensity < 0.004) discard;
    float edge = 0.16 + 1.2 * pow(clamp(vRim, 0.0, 1.0), 1.6);
    float a = vFade * vIntensity * edge;
    gl_FragColor = vec4(vColor * a * 1.7, a * 0.8);
  }
`

/** Cone with its apex at the origin and its mouth at y = +1, radius 1. */
function createBeamGeometry(): BufferGeometry {
  const geometry = new CylinderGeometry(1, 0, 1, 14, 1, true)
  // The default puts the mouth at +0.5 and the apex at -0.5; slide the apex to 0
  // so a per-instance scale of (radius, length, radius) aims it straight.
  geometry.translate(0, 0.5, 0)
  return geometry
}

/** Soft radial blob for the pools of light the beams lay on the grass. */
function createGlowTexture(): CanvasTexture {
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(0.45, 'rgba(255,255,255,0.42)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, size, size)
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

/* ----------------------------------------------------------------- rig --- */

export type LightRigMeshes = {
  beams: InstancedMesh | null
  lenses: InstancedMesh | null
  pools: InstancedMesh | null
  heads: InstancedMesh | null
}

export type DjLightRig = {
  fixtures: readonly Fixture[]
  count: number
  beamGeometry: BufferGeometry
  beamMaterial: ShaderMaterial
  lensGeometry: BufferGeometry
  lensMaterial: Material
  poolGeometry: BufferGeometry
  poolMaterial: Material
  headGeometry: BufferGeometry
  headMaterial: Material
  /** Colour of the one real light, recomputed in place each frame. */
  keyColor: Color
  /** Intensity of the one real light, in three.js point-light units. */
  keyIntensity: number
  update(meshes: LightRigMeshes, beat: BeatState, night: number, phase: number): void
  dispose(): void
}

const UP = new Vector3(0, 1, 0)
const FORWARD = new Vector3(1, 0, 0)

export function createDjLightRig(seed: number): DjLightRig {
  const fixtures = createFixtures(seed)
  const count = fixtures.length
  const palette = PAR_PALETTE.map((hex) => new Color(hex))
  const blinderColor = new Color('#ffd9a8')
  const warmWhite = new Color(1, 0.94, 0.86)

  const beamGeometry = createBeamGeometry()
  const beamColors = new InstancedBufferAttribute(new Float32Array(count * 3), 3)
  const beamIntensities = new InstancedBufferAttribute(new Float32Array(count), 1)
  beamColors.setUsage(DynamicDrawUsage)
  beamIntensities.setUsage(DynamicDrawUsage)
  beamGeometry.setAttribute('aColor', beamColors)
  beamGeometry.setAttribute('aIntensity', beamIntensities)

  const beamMaterial = new ShaderMaterial({
    vertexShader: beamVertexShader,
    fragmentShader: beamFragmentShader,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    toneMapped: false,
  })

  const lensGeometry = new CircleGeometry(1, 10)
  const lensMaterial = new MeshBasicMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
    side: DoubleSide,
  })

  const glowTexture = createGlowTexture()
  const poolGeometry = new CircleGeometry(1, 18)
  // Laid flat once here rather than rotating twelve instances every frame.
  poolGeometry.rotateX(-Math.PI / 2)
  const poolMaterial = new MeshBasicMaterial({
    map: glowTexture,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  })

  // Moving-head bodies, instanced so the pair costs one draw call. They swing
  // with their beam, which is most of what sells a moving head from the floor.
  const headGeometry = new CylinderGeometry(0.11, 0.14, 0.32, 8)
  headGeometry.rotateZ(-Math.PI / 2)
  const headMaterial = new MeshStandardMaterial({ color: '#16171c', roughness: 0.6 })

  // Scratch objects, allocated once: everything below runs twelve times a frame.
  const dummy = new Object3D()
  const zeroMatrix = new Matrix4().makeScale(0, 0, 0)
  const direction = new Vector3()
  const hit = new Vector3()
  const quaternion = new Quaternion()
  const gelColor = new Color()
  const emitColor = new Color()
  const keyColor = new Color(1, 0.94, 0.86)
  const keyAccumulator = new Color()

  const rig: DjLightRig = {
    fixtures,
    count,
    beamGeometry,
    beamMaterial,
    lensGeometry,
    lensMaterial,
    poolGeometry,
    poolMaterial,
    headGeometry,
    headMaterial,
    keyColor,
    keyIntensity: 0,

    update(meshes, beat, night, phase) {
      const { beams, lenses, pools, heads } = meshes
      // `night` is the only clock this module reads: lights off in daylight.
      const lit = night * (0.12 + 0.88 * beat.energy)
      // Seconds, recovered from the beat grid so the sweeps stay beat-locked
      // even as the tempo climbs through the evening.
      const time = (beat.beats * 60) / beat.bpm

      keyAccumulator.setRGB(0, 0, 0)
      let keyWeight = 0
      let headIndex = 0

      for (let i = 0; i < count; i++) {
        const fixture = fixtures[i]
        let yaw = fixture.yaw
        let pitch = fixture.pitch
        let intensity = 0
        gelColor.copy(fixture.kind === 'blinder' ? blinderColor : palette[fixture.colorIndex])

        if (fixture.kind === 'par') {
          // Classic two-bank chase: odd and even cans swap on alternate beats,
          // so the row reads as one instrument rather than eight lamps.
          const onThisBeat = beat.beatInBar % 2 === i % 2
          // A slow fan, so the row is never perfectly static between flashes.
          yaw += Math.sin(time * 0.35 + fixture.offset * 6.28) * 0.12
          pitch += Math.sin(time * 0.27 + fixture.offset * 4.1) * 0.05
          intensity = (0.1 + (onThisBeat ? beat.punch : beat.punch * 0.12) * 0.9) * lit
          if (beat.drop) intensity = Math.min(1, intensity * 1.5 + 0.12 * lit)
          if (beat.build) {
            // Through a build the chase tightens to sixteenths running along
            // the row — the visual equivalent of the snare roll.
            intensity = (Math.floor(beat.beats * 4) % PAR_COUNT === i ? 1 : 0.08) * lit
          }
          // The gel steps one place along each bar: an operator hitting a colour
          // button, not a rainbow cycling continuously.
          const shifted =
            (fixture.colorIndex + beat.phraseIndex + Math.floor(beat.beats / 4)) % palette.length
          gelColor.copy(palette[shifted])
        } else if (fixture.kind === 'blinder') {
          // Only ever on for a strobe flash, plus a hint on the downbeat so you
          // can tell they are there while the set is still warming up.
          intensity = (beat.strobe ? 1 : beat.accent * 0.18) * lit
          if (!beat.drop && !beat.build) intensity *= 0.35
        } else {
          // Moving heads: a long sweep across the floor, with the pitch lifting
          // every few bars so the beam leaves the ground and runs up under the
          // canopy that starts 18 m east of the towers.
          const sign = fixture.position.z > 0 ? 1 : -1
          const sweep = Math.sin(time * 0.52 + fixture.offset * 6.28)
          const lift = Math.sin(time * 0.17 + fixture.offset * 3.1)
          yaw = sweep * 0.72 * sign
          // +0.56 rad is down on the floor, -0.2 rad is up into the canopy.
          pitch = 0.18 - lift * 0.38
          if (beat.drop) {
            // Locked up onto the tree for the whole drop, the two beams crossing
            // under the crown — the one move everybody points a phone at.
            pitch = -0.2 + Math.sin(time * 1.1) * 0.03
            yaw = sweep * 0.2 * sign
          }
          intensity = (0.45 + beat.punch * 0.55) * lit
          if (beat.build) intensity = lit

          // Swing the physical head to match its beam.
          if (heads && headIndex < heads.count) {
            dummy.position.copy(fixture.position)
            dummy.rotation.set(0, -yaw, -pitch)
            dummy.scale.setScalar(1)
            dummy.updateMatrix()
            heads.setMatrixAt(headIndex, dummy.matrix)
            headIndex++
          }
        }

        if (intensity > 0.0001) {
          // Bias the one real light towards whatever is brightest right now.
          // `Color` has no addScaledVector, and a temporary per fixture per
          // frame is exactly the allocation this module exists to avoid.
          keyAccumulator.r += gelColor.r * intensity
          keyAccumulator.g += gelColor.g * intensity
          keyAccumulator.b += gelColor.b * intensity
          keyWeight += intensity
        }

        // Aim vector for this frame. Yaw turns about +y, pitch tips downwards.
        const cosPitch = Math.cos(pitch)
        direction.set(cosPitch * Math.cos(yaw), -Math.sin(pitch), cosPitch * Math.sin(yaw))

        // Stop the cone at the grass. A 15 m par beam raked 25 degrees down from
        // a 4 m truss would otherwise run three metres underground, and a 32 m
        // moving beam twelve — which on a flat park reads as a glowing crack in
        // the ground. Overshoot by 0.4 m so the open mouth of the cone is buried
        // rather than hanging above the grass as a visible rim.
        const groundTravel =
          direction.y < -0.02
            ? Math.min(fixture.reach, fixture.position.y / -direction.y + 0.4)
            : fixture.reach

        if (beams) {
          quaternion.setFromUnitVectors(UP, direction)
          const radius = Math.tan(fixture.spread) * groundTravel
          dummy.position.copy(fixture.position)
          dummy.quaternion.copy(quaternion)
          dummy.scale.set(radius, groundTravel, radius)
          dummy.updateMatrix()
          beams.setMatrixAt(i, dummy.matrix)
          beamColors.setXYZ(i, gelColor.r, gelColor.g, gelColor.b)
          beamIntensities.setX(i, intensity)
        }

        if (lenses) {
          // A disc facing down the beam, parked just off the lens glass.
          quaternion.setFromUnitVectors(FORWARD, direction)
          dummy.position.copy(fixture.position).addScaledVector(direction, 0.06)
          dummy.quaternion.copy(quaternion)
          const lensRadius = fixture.kind === 'blinder' ? 0.16 : 0.1
          dummy.scale.setScalar(lensRadius * (0.75 + intensity * 0.6))
          dummy.updateMatrix()
          lenses.setMatrixAt(i, dummy.matrix)
          emitColor.copy(gelColor).multiplyScalar(0.25 + intensity * 1.6)
          lenses.setColorAt(i, emitColor)
        }

        if (pools) {
          // Where the axis meets the grass. A beam pointed up has no pool.
          const fall = direction.y
          if (fall < -0.05 && intensity > 0.01 && groundTravel < fixture.reach) {
            const travel = fixture.position.y / -fall
            hit.copy(fixture.position).addScaledVector(direction, travel)
            const radius = Math.tan(fixture.spread) * travel + 0.25
            dummy.position.set(hit.x, 0.04, hit.z)
            dummy.rotation.set(0, -yaw, 0)
            dummy.quaternion.setFromEuler(dummy.rotation)
            // Stretched along the beam, to fake the ellipse a raking beam makes.
            dummy.scale.set(radius / Math.max(-fall, 0.22), 1, radius)
            dummy.updateMatrix()
            pools.setMatrixAt(i, dummy.matrix)
            emitColor.copy(gelColor).multiplyScalar(intensity * 0.9)
            pools.setColorAt(i, emitColor)
          } else {
            pools.setMatrixAt(i, zeroMatrix)
          }
        }
      }

      if (beams) {
        beams.instanceMatrix.needsUpdate = true
        beamColors.needsUpdate = true
        beamIntensities.needsUpdate = true
      }
      if (lenses) {
        lenses.instanceMatrix.needsUpdate = true
        if (lenses.instanceColor) lenses.instanceColor.needsUpdate = true
      }
      if (pools) {
        pools.instanceMatrix.needsUpdate = true
        if (pools.instanceColor) pools.instanceColor.needsUpdate = true
      }
      if (heads) heads.instanceMatrix.needsUpdate = true

      // The one real light: the average gel in the air, punched on the beat and
      // pulled part way to warm white, or the DJ's face turns pure magenta.
      if (keyWeight > 0.0001) {
        keyColor.copy(keyAccumulator.multiplyScalar(1 / keyWeight)).lerp(warmWhite, 0.45)
      } else {
        keyColor.copy(warmWhite)
      }
      rig.keyIntensity =
        night * (0.25 + 0.75 * phase) * (26 + beat.punch * 46 + (beat.strobe ? 90 : 0))
    },

    dispose() {
      beamGeometry.dispose()
      beamMaterial.dispose()
      lensGeometry.dispose()
      lensMaterial.dispose()
      poolGeometry.dispose()
      poolMaterial.dispose()
      headGeometry.dispose()
      headMaterial.dispose()
      glowTexture.dispose()
    },
  }

  return rig
}
