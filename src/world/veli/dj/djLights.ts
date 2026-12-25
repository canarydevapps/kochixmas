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
 * Lighting for the Veli Ground DJ rig: a thirty-six fixture concert rig hung on
 * two ground towers, a cantilevered header truss and a pair of flown wing
 * ladders — twelve pars and six moving heads overhead, four blinders, six
 * strobes in vertical columns either side, four sky beams off the tower tops,
 * plus the spill of the LED video wall behind it all.
 *
 * WHY almost none of this is a real light: thirty-six three.js lights means
 * thirty-six extra shader permutations and a forward-render cost no phone will
 * hold 30 fps through. So the beams are additive cone shells, the lenses are
 * emissive discs, the floor pools are emissive quads and the wall's glow is
 * three more of those quads stood on end. Exactly ONE real light is budgeted —
 * a point light over the console — and its only job is to make the DJ figure
 * and the front rows genuinely change colour with the set and with the wall.
 *
 * Everything is authored in rig-local space: +x is forward (east, towards the
 * tree and the dance floor), y = 0 is the ground, +z is the DJ's right.
 */

/* ------------------------------------------------------------ fixtures --- */

export type FixtureKind = 'par' | 'moving' | 'blinder' | 'strobe' | 'sky'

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
  /** Index into `PAR_PALETTE`; blinders and strobes ignore it. */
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

/* ------------------------------------------------------ rig geometry --- */

/**
 * The steel, shared with `DjSetup` so the fixtures hang off real structure.
 *
 * THE ONE CONSTRAINT THAT MATTERS: nothing in this rig may touch the ground
 * outside `RIG_FOOTPRINT` in danceZone.ts — RIG-LOCAL forward -2.4..2.6,
 * lateral ±4.4 — because the navigation layer publishes that box as the crowd
 * keep-out and this module is not allowed to redefine it. Hence the shape of
 * the rig: two ground towers 8.2 m apart with their feet inside the box, a
 * header truss CANTILEVERED out to ±7.3 m, and the wide side structure FLOWN
 * from that cantilever rather than stood on the grass. The only published
 * number this rig does change is `RIG_MAX_HEIGHT`.
 *
 * THE WORLD COORDINATES THAT USED TO BE QUOTED HERE ARE GONE. They were
 * "world x 239.6..244.6, z 1572.6..1581.4", which was the box while the setup
 * stood west of the rain tree facing east. The setup is on Party Side now and
 * turned a quarter turn, so those four numbers name a patch of Tree Side grass
 * — and a comment that confidently names the wrong ground is worse than no
 * comment, because the next person measures against it. The rig-local figures
 * are the ones this module is actually built to and they did not change.
 *
 * Height is unconstrained here. It used to be checked against the rain tree's
 * crown, 34.6 m from the trunk with its rim 6.97 m up, because the rig stood
 * 52.9 m west of it. There is nothing overhead on Party Side at all.
 */
/** Rig-local x of the two ground towers' centre line. Feet span -2.2..-1.7. */
export const TOWER_X = -1.95
/**
 * Half the distance between the ground towers. With a 0.5 m section and a
 * 0.86 m base plate the feet reach ±4.38, inside the ±4.4 the keep-out allows.
 * Do not raise this without checking `RIG_FOOTPRINT` in danceZone.ts.
 */
export const TOWER_HALF_SPAN = 3.95
/** Top of the ground towers, metres above the grass. */
export const TOWER_HEIGHT = 14.1
/** The header truss runs at this height, as a box of two parallel chord runs. */
export const HEADER_Y = 13.85
export const HEADER_BACK_X = TOWER_X
export const HEADER_FRONT_X = -0.95
/** The header cantilevers this far either side of the towers. Flown, no feet. */
export const WING_HALF_SPAN = 11.3
/** The flown vertical truss ladders either side, hung off the cantilever. */
export const WING_DROP_Z = 11.25
export const WING_DROP_X = -1.45
export const WING_DROP_TOP = 13.55
export const WING_DROP_BOTTOM = 2.6

const PAR_COUNT = 12
const BLINDER_COUNT = 4
const MOVING_HEADER_COUNT = 6
const MOVING_WING_COUNT = 4
const MOVING_COUNT = MOVING_HEADER_COUNT + MOVING_WING_COUNT
const STROBE_COUNT = 6
const SKY_COUNT = 4

export const FIXTURE_COUNT =
  PAR_COUNT + BLINDER_COUNT + MOVING_COUNT + STROBE_COUNT + SKY_COUNT

/** Moving-head bodies that really swing, and so are instanced separately. */
export const MOVING_HEAD_COUNT = MOVING_COUNT

/**
 * Extra instances appended to the floor-pool mesh for the video wall's own
 * glow: one ground wash in front of the stage and two haloes stood on end over
 * the picture. They live in that mesh because it is already an additive,
 * soft-edged, instance-coloured quad — reusing it costs no draw call at all.
 */
export const WALL_GLOW_COUNT = 3
export const POOL_INSTANCE_COUNT = FIXTURE_COUNT + WALL_GLOW_COUNT

/**
 * Lay the fixtures out on the steel. Deterministic from `seed`, so the gels end
 * up in the same order on every reload.
 */
export function createFixtures(seed: number): Fixture[] {
  const rng = createRng(seed)
  const fixtures: Fixture[] = []

  // Twelve pars in a row under the front chord of the header, fanned outwards
  // so between them they cover the full width of the trapezoid floor 10 m
  // below and 4..26 m downstage.
  for (let i = 0; i < PAR_COUNT; i++) {
    const t = i / (PAR_COUNT - 1)
    fixtures.push({
      kind: 'par',
      position: new Vector3(HEADER_FRONT_X, HEADER_Y - 0.55, (t * 2 - 1) * 6.6),
      yaw: (t * 2 - 1) * 0.5,
      pitch: 0.74 + rng() * 0.12,
      spread: 0.15,
      reach: 26,
      colorIndex: i % PAR_PALETTE.length,
      offset: rng(),
    })
  }

  // Blinders on the wing ladders, raked in and down at the crowd's faces — the
  // thing that actually makes a drop land. Wide, short, warm white.
  for (let i = 0; i < BLINDER_COUNT; i++) {
    const sz = i % 2 === 0 ? -1 : 1
    const y = i < 2 ? 4.1 : 6.6
    const z = sz * WING_DROP_Z
    // Aim at the middle of the floor, 9 m downstage on the rig's own z line.
    const yaw = Math.atan2(-z, 9)
    fixtures.push({
      kind: 'blinder',
      position: new Vector3(WING_DROP_X + 0.22, y, z),
      yaw,
      pitch: Math.atan2(y, Math.hypot(9, z)),
      spread: 0.4,
      reach: 18,
      colorIndex: 3,
      offset: rng(),
    })
  }

  // Six moving heads under the header and two on each wing ladder: long, tight
  // beams. 42 m of reach takes them past the back of the floor (22 m out) and
  // in under the canopy rim, which begins 18 m east of here.
  for (let i = 0; i < MOVING_HEADER_COUNT; i++) {
    const t = i / (MOVING_HEADER_COUNT - 1)
    fixtures.push({
      kind: 'moving',
      position: new Vector3(HEADER_FRONT_X, HEADER_Y - 0.78, (t * 2 - 1) * 5.9),
      yaw: (t * 2 - 1) * 0.12,
      pitch: 0.2,
      spread: 0.035,
      reach: 42,
      colorIndex: i % PAR_PALETTE.length,
      offset: rng(),
    })
  }
  for (let i = 0; i < MOVING_WING_COUNT; i++) {
    const sz = i % 2 === 0 ? -1 : 1
    fixtures.push({
      kind: 'moving',
      position: new Vector3(WING_DROP_X, i < 2 ? 5.6 : 8.8, sz * WING_DROP_Z),
      yaw: -sz * 0.2,
      pitch: 0.18,
      spread: 0.035,
      reach: 42,
      colorIndex: i % 2 === 0 ? 1 : 5,
      offset: rng(),
    })
  }

  // Strobe columns up the inside face of each wing ladder — the vertical light
  // columns that frame the stage.
  for (let i = 0; i < STROBE_COUNT; i++) {
    const sz = i % 2 === 0 ? -1 : 1
    const y = 3.3 + Math.floor(i / 2) * 3.1
    fixtures.push({
      kind: 'strobe',
      position: new Vector3(WING_DROP_X + 0.16, y, sz * (WING_DROP_Z - 0.18)),
      yaw: -sz * 0.34,
      pitch: 0.26,
      spread: 0.52,
      reach: 11,
      colorIndex: 5,
      offset: rng(),
    })
  }

  // Sky beams: two on the tower tops, two on the cantilever tips, all pointed
  // very nearly straight up. These are the shafts you see from across the park.
  for (let i = 0; i < SKY_COUNT; i++) {
    const sz = i % 2 === 0 ? -1 : 1
    const onTower = i < 2
    fixtures.push({
      kind: 'sky',
      position: new Vector3(
        onTower ? TOWER_X : HEADER_BACK_X,
        onTower ? TOWER_HEIGHT + 0.35 : HEADER_Y + 0.35,
        sz * (onTower ? TOWER_HALF_SPAN : WING_HALF_SPAN),
      ),
      yaw: -sz * 0.08,
      pitch: -1.46,
      spread: 0.022,
      reach: 55,
      colorIndex: onTower ? 1 : 4,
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

/**
 * What the LED video wall is throwing this frame. `videoWall.ts` recomputes the
 * colour and level; the geometry is fixed and comes from the same module.
 */
export type WallSpill = {
  color: Color
  /** 0..1, already multiplied by `night`. */
  level: number
  /** Rig-local x of the picture's face. */
  x: number
  /** Centre height of the picture, metres above the grass. */
  centreY: number
  halfWidth: number
  halfHeight: number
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
  update(
    meshes: LightRigMeshes,
    beat: BeatState,
    night: number,
    phase: number,
    wall: WallSpill,
  ): void
  dispose(): void
}

/**
 * The ONE real light in this module, published so it can be measured.
 *
 * `distance` is a three.js point-light cutoff: past it the light contributes
 * exactly nothing, which is the whole reason this object is exported. The
 * setup now stands across the canal from the rain tree, and the client's
 * longest-running complaint about this project is night visibility — the tree
 * must stay the brightest warm thing in the world. Asserting that by comparing
 * two intensities would mean copying the tree's own figure into a test and
 * watching it go stale; asserting that THIS LIGHT CANNOT REACH TREE SIDE AT
 * ALL is stronger, needs no copy of anybody else's number, and is checked in
 * `tests/unit/partySide.test.ts`.
 *
 * The rest of the rig is additive emissive geometry — the beams, the lenses,
 * the pools, the LEDs and the video wall — which illuminates nothing. The
 * wall's spill reaches the rig's own steel through one injected shader term
 * that falls off inside fifteen rig-local metres, and nothing else.
 */
export const KEY_LIGHT = {
  /** Rig-local, over the console. */
  position: [1.2, 3.8, 0] as const,
  distance: 48,
  decay: 1.8,
  color: '#fff0dc',
} as const

const UP = new Vector3(0, 1, 0)
const FORWARD = new Vector3(1, 0, 0)

export function createDjLightRig(seed: number): DjLightRig {
  const fixtures = createFixtures(seed)
  const count = fixtures.length
  const palette = PAR_PALETTE.map((hex) => new Color(hex))
  const blinderColor = new Color('#ffd9a8')
  const strobeColor = new Color('#eaf2ff')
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
  // Laid flat once here rather than rotating three dozen instances every frame.
  poolGeometry.rotateX(-Math.PI / 2)
  const poolMaterial = new MeshBasicMaterial({
    map: glowTexture,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    toneMapped: false,
  })

  // Moving-head bodies, instanced so all ten cost one draw call. They swing
  // with their beam, which is most of what sells a moving head from the floor.
  const headGeometry = new CylinderGeometry(0.13, 0.17, 0.4, 8)
  headGeometry.rotateZ(-Math.PI / 2)
  const headMaterial = new MeshStandardMaterial({ color: '#16171c', roughness: 0.6 })

  // Scratch objects, allocated once: everything below runs 36 times a frame.
  const dummy = new Object3D()
  const zeroMatrix = new Matrix4().makeScale(0, 0, 0)
  const direction = new Vector3()
  const hit = new Vector3()
  const quaternion = new Quaternion()
  const uprightQuaternion = new Quaternion().setFromUnitVectors(UP, FORWARD)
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

    update(meshes, beat, night, phase, wall) {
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
        gelColor.copy(
          fixture.kind === 'blinder'
            ? blinderColor
            : fixture.kind === 'strobe'
              ? strobeColor
              : palette[fixture.colorIndex],
        )

        if (fixture.kind === 'par') {
          // Classic two-bank chase: odd and even cans swap on alternate beats,
          // so the row reads as one instrument rather than twelve lamps.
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
        } else if (fixture.kind === 'strobe') {
          // The vertical columns either side. They run on the off-beat against
          // the blinders so the two never flash as one block, and they idle at
          // a low glow all evening so the columns read as structure.
          const flash = beat.strobe ? 1 : Math.floor(beat.beats * 2) % 2 === 0 ? 0.2 : 0.04
          intensity = (0.06 + flash * 0.94) * lit
          if (!beat.drop && !beat.build) intensity *= 0.45
        } else if (fixture.kind === 'sky') {
          // Straight up and barely moving. These are on all evening — they are
          // the rig's signature from the far side of the park — and they go to
          // full through a drop.
          yaw = fixture.yaw + Math.sin(time * 0.21 + fixture.offset * 6.28) * 0.1
          pitch = fixture.pitch + Math.sin(time * 0.13 + fixture.offset * 3.7) * 0.05
          intensity = (0.5 + 0.3 * beat.punch) * lit
          if (beat.drop) intensity = Math.min(1, intensity * 1.6)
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
          if (beat.build) {
            // Through a build the heads pull together into a tight fan and
            // climb, which is what telegraphs the drop before it lands.
            yaw = sign * (0.1 + 0.3 * beat.phrasePhase)
            pitch = 0.3 - 0.5 * beat.phrasePhase
          }
          if (beat.drop) {
            // Locked up onto the tree for the whole drop, the beams crossing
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

        // Stop the cone at the grass. A 26 m par beam raked 42 degrees down from
        // an 11 m truss would otherwise run seven metres underground, and a 42 m
        // moving beam twenty — which on a flat park reads as a glowing crack in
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
          const lensRadius =
            fixture.kind === 'blinder' ? 0.2 : fixture.kind === 'strobe' ? 0.17 : 0.11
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

      /* ------------------------------------------------- the wall's glow --- */
      if (pools) {
        const base = count
        const level = wall.level

        // 0: the pool of colour the whole stage sits in. A flat ellipse on the
        // grass reaching from the deck out across the first half of the floor.
        dummy.position.set(wall.x + 7.5, 0.035, 0)
        dummy.quaternion.identity()
        dummy.scale.set(12.5, 1, wall.halfWidth * 1.35)
        dummy.updateMatrix()
        pools.setMatrixAt(base, dummy.matrix)
        emitColor.copy(wall.color).multiplyScalar(level * 0.5)
        pools.setColorAt(base, emitColor)

        // 1 and 2: haloes stood on end just in front of the picture — the bloom
        // a wall this bright has in humid December air. The upright quaternion
        // maps the flat disc's +y to +x, so its local x is world -y and its
        // local z is world z; hence the scale order below.
        for (let k = 0; k < 2; k++) {
          const tight = k === 1
          dummy.position.set(wall.x + (tight ? 1.1 : 0.45), wall.centreY, 0)
          dummy.quaternion.copy(uprightQuaternion)
          dummy.scale.set(
            wall.halfHeight * (tight ? 1.0 : 1.9),
            1,
            wall.halfWidth * (tight ? 0.8 : 1.5),
          )
          dummy.updateMatrix()
          pools.setMatrixAt(base + 1 + k, dummy.matrix)
          emitColor.copy(wall.color).multiplyScalar(level * (tight ? 0.85 : 0.4))
          pools.setColorAt(base + 1 + k, emitColor)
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

      // The one real light: the average gel in the air mixed with whatever the
      // wall is throwing, punched on the beat and pulled part way to warm white,
      // or the DJ's face turns pure magenta.
      if (keyWeight > 0.0001) {
        keyColor.copy(keyAccumulator.multiplyScalar(1 / keyWeight)).lerp(warmWhite, 0.45)
      } else {
        keyColor.copy(warmWhite)
      }
      // The wall is the biggest emitter on site, so it gets a real say in the
      // colour of the only light that touches the DJ and the front rows.
      keyColor.lerp(wall.color, 0.35 * Math.min(1, wall.level))
      rig.keyIntensity =
        night *
        (0.25 + 0.75 * phase) *
        (26 + beat.punch * 46 + (beat.strobe ? 90 : 0) + wall.level * 34)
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
