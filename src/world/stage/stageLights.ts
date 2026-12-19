/**
 * The lighting rig: moving-head beams, colour washes, blinders and strobes.
 *
 * LIGHT BUDGET — the whole rig uses exactly two real three.js lights:
 *   1. a SpotLight on the front truss keying the performers, and
 *   2. a PointLight over the downstage edge carrying the current wash colour
 *      onto the first few metres of crowd.
 * Everything else a viewer reads as "light" is emissive geometry: 18 beam
 * cones in one instanced additive draw call, 14 fixture bodies in another,
 * 6 blinder faces in a third. Adding a real light per fixture would cost 18
 * shadowless forward-render passes over every lit material in the scene, which
 * a mid-range Android phone cannot pay for.
 *
 * All geometry is built in the stage's local frame (origin at deck centre on
 * the ground, +Z toward the crowd, +X stage-right as the crowd sees it) and
 * the caller parents the returned group to the stage.
 */

import {
  AdditiveBlending,
  BoxGeometry,
  Color,
  CylinderGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PointLight,
  Quaternion,
  ShaderMaterial,
  SpotLight,
  Vector3,
} from 'three'
import type { BeatState } from './beatClock'
import { beatAccent, subdivisionIndex, subdivisionPhase } from './beatClock'
import type { LightingPreset } from './programme'
import { createRng } from '../layout'
import { safeFlashesPerBeat } from '../flashSafety'

/** Where a fixture is rigged and how it is used. */
type FixtureKind = 'back-truss' | 'front-truss' | 'floor'

type Fixture = {
  kind: FixtureKind
  position: Vector3
  /** Rest aim, as a unit vector in stage-local space. */
  rest: Vector3
  /** Index within its row, for chases. */
  slot: number
  /** How wide the cone opens, in metres of radius per metre of throw. */
  spread: number
  /** Nominal throw length in metres. */
  throw: number
  /** Per-fixture phase offset so a "sweep" is a wave, not a block. */
  phase: number
}

const BACK_TRUSS_COUNT = 8
const FRONT_TRUSS_COUNT = 6
const FLOOR_COUNT = 4
const FIXTURE_COUNT = BACK_TRUSS_COUNT + FRONT_TRUSS_COUNT + FLOOR_COUNT
const BLINDER_COUNT = 6

function buildFixtures(): Fixture[] {
  const rng = createRng(20271231)
  const fixtures: Fixture[] = []

  // Back truss: the beam wall behind the band, aimed up and out over the crowd.
  for (let i = 0; i < BACK_TRUSS_COUNT; i++) {
    const t = i / (BACK_TRUSS_COUNT - 1)
    fixtures.push({
      kind: 'back-truss',
      position: new Vector3(-5.25 + t * 10.5, 7.4, -2.5),
      rest: new Vector3(0, 0.42, 1).normalize(),
      slot: i,
      spread: 0.055,
      throw: 46,
      phase: rng(),
    })
  }

  // Front truss: hangs over the downstage edge, washes the deck and the pit.
  for (let i = 0; i < FRONT_TRUSS_COUNT; i++) {
    const t = i / (FRONT_TRUSS_COUNT - 1)
    fixtures.push({
      kind: 'front-truss',
      position: new Vector3(-4.5 + t * 9, 7.8, 2.1),
      rest: new Vector3(0, -0.55, 1).normalize(),
      slot: i,
      spread: 0.075,
      throw: 24,
      phase: rng(),
    })
  }

  // Floor pack upstage, firing up past the band — the cheap shot that makes a
  // small stage look like a big one in every real New Year photo.
  for (let i = 0; i < FLOOR_COUNT; i++) {
    const x = [-4.2, -1.5, 1.5, 4.2][i]
    fixtures.push({
      kind: 'floor',
      position: new Vector3(x, 0.35, -2.2),
      rest: new Vector3(Math.sign(x) * 0.22, 1, 0.25).normalize(),
      slot: i,
      spread: 0.04,
      throw: 34,
      phase: rng(),
    })
  }

  return fixtures
}

type PresetSpec = {
  /** Beam palette, cycled per fixture and per bar. */
  palette: readonly string[]
  /** How far the heads swing, in radians. */
  swing: number
  /** Sweep speed in bars per cycle. */
  barsPerSweep: number
  /** 'wave' = neighbours lag, 'fan' = mirror pairs, 'chase' = one at a time. */
  movement: 'still' | 'wave' | 'fan' | 'chase'
  /** 0..1 how much of the rig is lit. */
  coverage: number
  /** Strobe hits per beat; 0 = no strobe. */
  strobeDivision: number
  /** 0..1 blinder level on the downbeat. */
  blinder: number
  /** Wash colour for the two real lights. */
  wash: string
  /** Overall rig brightness. */
  level: number
}

const PRESETS: Record<LightingPreset, PresetSpec> = {
  // House lights: work light on the deck, nothing in the air.
  house: {
    palette: ['#ffeccc'],
    swing: 0.05,
    barsPerSweep: 16,
    movement: 'still',
    coverage: 0.3,
    strobeDivision: 0,
    blinder: 0,
    wash: '#ffe3b8',
    level: 0.35,
  },
  warm: {
    palette: ['#ffc477', '#ff9a4d', '#ffe2b0'],
    swing: 0.18,
    barsPerSweep: 8,
    movement: 'wave',
    coverage: 0.55,
    strobeDivision: 0,
    blinder: 0,
    wash: '#ffcf96',
    level: 0.6,
  },
  colourwash: {
    palette: ['#2f7dff', '#c33bd0', '#20d2b4', '#ffd23c'],
    swing: 0.34,
    barsPerSweep: 4,
    movement: 'wave',
    coverage: 0.8,
    strobeDivision: 0,
    blinder: 0.2,
    wash: '#8d6bff',
    level: 0.8,
  },
  rock: {
    palette: ['#ff2a3c', '#ffffff', '#2b2fff', '#ffb02e'],
    swing: 0.5,
    barsPerSweep: 2,
    movement: 'fan',
    coverage: 0.9,
    strobeDivision: 1,
    blinder: 0.6,
    wash: '#ff5a4a',
    level: 1,
  },
  festival: {
    palette: ['#ff3d7f', '#1fd6c8', '#ffd23c', '#7a3dff', '#36ff7a'],
    swing: 0.62,
    barsPerSweep: 2,
    movement: 'chase',
    coverage: 1,
    strobeDivision: 2,
    blinder: 0.75,
    wash: '#ff4fa0',
    level: 1.1,
  },
  peak: {
    palette: ['#ffffff', '#ffd23c', '#ff2f5f', '#36b6ff'],
    swing: 0.8,
    barsPerSweep: 1,
    movement: 'fan',
    coverage: 1,
    strobeDivision: 4,
    blinder: 1,
    wash: '#ffe08a',
    level: 1.3,
  },
  whiteout: {
    palette: ['#ffffff', '#fff3d0', '#ffd23c'],
    swing: 0.95,
    barsPerSweep: 1,
    movement: 'chase',
    coverage: 1,
    strobeDivision: 4,
    blinder: 1,
    wash: '#fff2d6',
    level: 1.45,
  },
  afterglow: {
    palette: ['#4b3bff', '#2a7bd6', '#8f3bff'],
    swing: 0.2,
    barsPerSweep: 8,
    movement: 'wave',
    coverage: 0.45,
    strobeDivision: 0,
    blinder: 0,
    wash: '#5b6bff',
    level: 0.45,
  },
}

const beamVertexShader = /* glsl */ `
  attribute vec3 aBeamColor;
  attribute float aBeamLevel;

  varying vec3 vColor;
  varying float vLevel;
  varying float vAlong;
  varying float vFacing;

  void main() {
    vColor = aBeamColor;
    vLevel = aBeamLevel;
    // uv.y runs 0 at the apex to 1 at the far end of the cone.
    vAlong = uv.y;

    vec4 worldPosition = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vec4 mvPosition = viewMatrix * worldPosition;

    // Normal in view space, compared against the view direction. A cone shell
    // shaded this way reads as a solid shaft of light for the cost of a
    // single-sided cone: brightest where we look straight through the middle.
    mat3 instanceNormal = mat3(modelMatrix * instanceMatrix);
    vec3 worldNormal = normalize(instanceNormal * normal);
    vec3 viewDir = normalize(cameraPosition - worldPosition.xyz);
    vFacing = abs(dot(worldNormal, viewDir));

    gl_Position = projectionMatrix * mvPosition;
  }
`

const beamFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uNight;

  varying vec3 vColor;
  varying float vLevel;
  varying float vAlong;
  varying float vFacing;

  void main() {
    if (vLevel < 0.004) discard;

    // Light falls off along the throw, and the apex flares at the lens.
    float along = mix(1.0, 0.06, pow(vAlong, 0.8));
// REVERSED SMOOTHSTEP, FIXED. smoothstep(hi, lo, x) is UNDEFINED in GLSL --
    // the spec says results are undefined when edge0 >= edge1 -- and only works
    // because most drivers happen to compute the ratio anyway. The well-defined
    // spelling is 1.0 - smoothstep(lo, hi, x), which is ALGEBRAICALLY IDENTICAL:
    // with u = (x-lo)/(hi-lo) and t = 1-u, t*t*(3-2t) == 1 - u*u*(3-2u).
    // A portability fix with no visual change, not a retune.
    // NOTE: no backticks in here. This comment lives inside a GLSL template
    // literal, and a backtick ends the string and breaks the build.
    float lens = (1.0 - smoothstep(0.0, 0.14, vAlong)) * 1.4;

    // Haze is never even — a slow scroll along the beam sells the air.
    float haze = 0.85 + 0.15 * sin(uTime * 2.3 + vAlong * 9.0);

    float core = pow(vFacing, 1.7);
    float alpha = (core * along + lens) * vLevel * haze * uNight;

    gl_FragColor = vec4(vColor * (0.6 + core * 1.4), alpha);
  }
`

export type StageLightFrame = {
  beat: BeatState
  /** 0 = day, 1 = night. */
  night: number
  preset: LightingPreset
}

export type StageLightOutput = {
  /** 0..1 white flash shared with the LED wall and the fireworks. */
  strobe: number
  /** Current wash colour, for anything else that wants to match the rig. */
  wash: Color
  /** 0..1 overall rig output, for the crowd's rim lighting. */
  level: number
}

export type StageLightRig = {
  group: Group
  update: (frame: StageLightFrame) => StageLightOutput
  dispose: () => void
}

export function createStageLightRig(): StageLightRig {
  const fixtures = buildFixtures()
  const group = new Group()
  group.name = 'stage-lights'

  // --- beams: one instanced additive cone per fixture -----------------------
  // Narrow at the apex (y = 0, at the lens) widening to y = 1, so a per-instance
  // scale of (spread * throw, throw, spread * throw) gives the real cone.
  const beamGeometry = new CylinderGeometry(1, 0.035, 1, 14, 1, true)
  // Narrow end to the origin: uv.y is then 0 at the lens and 1 at the far end,
  // which is what the fragment shader's falloff assumes.
  beamGeometry.translate(0, 0.5, 0)

  const beamMaterial = new ShaderMaterial({
    vertexShader: beamVertexShader,
    fragmentShader: beamFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uNight: { value: 1 },
    },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  })

  const beamColors = new Float32Array(FIXTURE_COUNT * 3)
  const beamLevels = new Float32Array(FIXTURE_COUNT)
  const beamColorAttribute = new InstancedBufferAttribute(beamColors, 3)
  const beamLevelAttribute = new InstancedBufferAttribute(beamLevels, 1)
  beamGeometry.setAttribute('aBeamColor', beamColorAttribute)
  beamGeometry.setAttribute('aBeamLevel', beamLevelAttribute)

  const beams = new InstancedMesh(beamGeometry, beamMaterial, FIXTURE_COUNT)
  beams.frustumCulled = false
  beams.renderOrder = 3
  group.add(beams)

  // --- fixture bodies: the yokes you can see hanging on the truss -----------
  const bodyGeometry = new BoxGeometry(0.3, 0.42, 0.3)
  const bodyMaterial = new MeshStandardMaterial({ color: '#15161c', roughness: 0.6 })
  const bodies = new InstancedMesh(bodyGeometry, bodyMaterial, FIXTURE_COUNT)
  group.add(bodies)

  // --- blinders: two-cell audience blinders on the front truss -------------
  const blinderGeometry = new BoxGeometry(0.62, 0.42, 0.16)
  const blinderMaterial = new MeshBasicMaterial({ toneMapped: false })
  const blinders = new InstancedMesh(blinderGeometry, blinderMaterial, BLINDER_COUNT)
  blinders.instanceColor = new InstancedBufferAttribute(
    new Float32Array(BLINDER_COUNT * 3),
    3,
  )
  group.add(blinders)

  const dummy = new Object3D()
  for (let i = 0; i < BLINDER_COUNT; i++) {
    const t = i / (BLINDER_COUNT - 1)
    dummy.position.set(-4.8 + t * 9.6, 6.5, 2.3)
    dummy.rotation.set(0.5, 0, 0)
    dummy.updateMatrix()
    blinders.setMatrixAt(i, dummy.matrix)
  }
  blinders.instanceMatrix.needsUpdate = true

  // --- the two real lights -------------------------------------------------
  const key = new SpotLight('#fff0d4', 0, 34, 0.62, 0.45, 1.4)
  key.position.set(0, 7.6, 5.4)
  key.target.position.set(0, 1.9, -1.2)
  group.add(key)
  group.add(key.target)

  const wash = new PointLight('#ff4fa0', 0, 42, 1.7)
  wash.position.set(0, 4.2, 4.5)
  group.add(wash)

  // --- scratch state, reused every frame -----------------------------------
  const quaternion = new Quaternion()
  const scale = new Vector3()
  const matrix = new Matrix4()
  const up = new Vector3(0, 1, 0)
  const aim = new Vector3()
  const tiltAxis = new Vector3()
  const paletteColor = new Color()
  const washColor = new Color('#ff4fa0')
  const washTarget = new Color('#ff4fa0')
  const blinderColor = new Color()
  const output: StageLightOutput = { strobe: 0, wash: washColor, level: 0 }

  // Fixture bodies never move (only the heads aim), so write them once.
  for (let i = 0; i < FIXTURE_COUNT; i++) {
    const fixture = fixtures[i]
    dummy.position.copy(fixture.position)
    dummy.rotation.set(0, 0, 0)
    dummy.updateMatrix()
    bodies.setMatrixAt(i, dummy.matrix)
  }
  bodies.instanceMatrix.needsUpdate = true

  return {
    group,
    update({ beat, night, preset }) {
      const spec = PRESETS[preset]
      beamMaterial.uniforms.uTime.value = beat.time
      beamMaterial.uniforms.uNight.value = Math.max(night, 0.18)

      // Strobe: white hits on the chosen subdivision, only once the music has
      // energy behind it, with a very short on-time so it genuinely flickers.
      let strobe = 0
      // Capped at three flashes a second for the tempo playing (WCAG 2.3.1)
      // and off with reduced motion: see flashSafety.
      const division = safeFlashesPerBeat(spec.strobeDivision, beat.bpm)
      if (division > 0 && beat.energy > 0.45) {
        const phase = subdivisionPhase(beat.beat, division)
        const index = subdivisionIndex(beat.beat, division)
        const accent = beatAccent(beat.beatInBar)
        // Skip some hits so it is a pattern, not a metronome.
        const fires = division <= 1 || index % 2 === 0 || beat.energy > 0.9
        if (fires && phase < 0.16) {
          strobe = (1 - phase / 0.16) * accent * Math.min((beat.energy - 0.45) / 0.3, 1)
        }
      }

      const sweep = (beat.bar + beat.barPhase) / spec.barsPerSweep

      for (let i = 0; i < FIXTURE_COUNT; i++) {
        const fixture = fixtures[i]

        // --- aim -------------------------------------------------------
        let pan = 0
        let tilt = 0
        switch (spec.movement) {
          case 'wave': {
            const p = (sweep + fixture.slot * 0.17) * Math.PI * 2
            pan = Math.sin(p) * spec.swing
            tilt = Math.sin(p * 0.5 + 1.1) * spec.swing * 0.45
            break
          }
          case 'fan': {
            // Mirror pairs opening and closing — the classic rock look.
            const side = fixture.slot % 2 === 0 ? 1 : -1
            const open = (Math.sin(sweep * Math.PI * 2) * 0.5 + 0.5) * spec.swing
            pan = side * open
            tilt = Math.sin(sweep * Math.PI * 4 + fixture.phase) * spec.swing * 0.3
            break
          }
          case 'chase': {
            const p = (sweep + fixture.slot * 0.31) * Math.PI * 2
            pan = Math.sin(p) * spec.swing
            tilt = Math.cos(p * 1.5) * spec.swing * 0.6
            break
          }
          default:
            pan = Math.sin(sweep * Math.PI * 2 + fixture.phase * 6) * spec.swing
            tilt = 0
        }

        aim.copy(fixture.rest)
        aim.applyAxisAngle(up, pan)
        // Tilt about the axis perpendicular to the aim, reusing a scratch
        // vector: this runs 18 times a frame and must not allocate.
        tiltAxis.set(aim.z, 0, -aim.x)
        if (tiltAxis.lengthSq() > 1e-6) {
          aim.applyAxisAngle(tiltAxis.normalize(), tilt)
        }
        aim.normalize()

        const length = fixture.throw * (0.85 + 0.15 * Math.sin(sweep * 3 + fixture.slot))
        quaternion.setFromUnitVectors(up, aim)
        const radius = fixture.spread * length
        scale.set(radius, length, radius)
        matrix.compose(fixture.position, quaternion, scale)
        beams.setMatrixAt(i, matrix)

        // --- colour and level ------------------------------------------
        const paletteIndex =
          (fixture.slot + (spec.movement === 'chase' ? beat.bar : 0)) % spec.palette.length
        paletteColor.set(spec.palette[paletteIndex])

        // Which fixtures are in use at this coverage, and how hard they pump.
        const active = (fixture.slot + 1) / 8 <= spec.coverage + 0.12 ? 1 : 0
        const chase =
          spec.movement === 'chase'
            ? (subdivisionIndex(beat.beat, 2) + fixture.slot) % 4 === 0
              ? 1
              : 0.25
            : 1
        const pump = 0.55 + 0.45 * Math.pow(beat.pulse, 0.7) * beatAccent(beat.beatInBar)
        const level =
          active *
          chase *
          pump *
          spec.level *
          (0.35 + 0.65 * beat.energy) *
          Math.max(night, 0.12) *
          (1 + strobe * 0.8)

        beamColors[i * 3] = paletteColor.r
        beamColors[i * 3 + 1] = paletteColor.g
        beamColors[i * 3 + 2] = paletteColor.b
        beamLevels[i] = Math.min(level, 2)
      }

      beams.instanceMatrix.needsUpdate = true
      beamColorAttribute.needsUpdate = true
      beamLevelAttribute.needsUpdate = true

      // --- blinders -----------------------------------------------------
      const blinderLevel = Math.min(
        spec.blinder * (beat.barPulse * beat.barPulse) * (0.4 + 0.6 * beat.energy) +
          strobe,
        1.6,
      )
      if (blinders.instanceColor) {
        blinderColor.setRGB(
          blinderLevel * 1.6,
          blinderLevel * 1.35,
          blinderLevel * 0.95,
        )
        for (let i = 0; i < BLINDER_COUNT; i++) {
          blinders.setColorAt(i, blinderColor)
        }
        blinders.instanceColor.needsUpdate = true
      }

      // --- the two real lights -------------------------------------------
      washTarget.set(spec.wash)
      washColor.lerp(washTarget, 0.05)
      wash.color.copy(washColor)
      wash.intensity =
        (26 + 120 * beat.energy) * spec.level * Math.max(night, 0.2) * (1 + strobe * 2)
      key.intensity = (40 + 30 * beat.energy) * (0.3 + 0.7 * Math.max(night, 0.25))
      key.color.setRGB(
        1,
        0.94 - 0.1 * (1 - beat.energy),
        0.84 - 0.18 * (1 - beat.energy),
      )

      output.strobe = strobe
      output.level = spec.level * (0.3 + 0.7 * beat.energy) * Math.max(night, 0.12)
      return output
    },
    dispose() {
      beamGeometry.dispose()
      beamMaterial.dispose()
      bodyGeometry.dispose()
      bodyMaterial.dispose()
      blinderGeometry.dispose()
      blinderMaterial.dispose()
    },
  }
}
