import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  NormalBlending,
  PerspectiveCamera,
  Points,
  PointLight,
  ShaderMaterial,
  Sphere,
  Vector3,
} from 'three'
import { FireworksEngine } from './engine'
import { FIREWORK_BARGES, SHOW_FIRST_CUE, SHOW_LAST_CUE } from './show'
/*
 * The rain tree, imported rather than retyped: it is where Scene.tsx mounts
 * this component's group, and therefore the default local origin. If the mount
 * moves, pass `origin` — do not hard-code a second copy of this number.
 */
import { CHANNEL_NORTH_BANK_Z, CHANNEL_SOUTH_BANK_Z, TREE } from '../marine/composition'
/*
 * The water is 2.4 m BELOW the promenade, not level with it: the walkway's
 * walking surface is world y = 0 and the sea wall drops SEA_WALL_DROP to the
 * water. Imported rather than retyped, because this number moved once already
 * — it used to be +0.06, which had the promenade nominally under water — and
 * a second copy of it here would have put every reflection 2.46 m out.
 */
import { SEA_WALL_DROP } from '../marine/walkway'
/*
 * Imported from the module file, not from `../pappanji`'s barrel: the barrel
 * pulls in the whole effigy, its fire and the club effigies, none of which the
 * sky needs, and it would put a cycle one edit away.
 */
import { IDLE_T, liveSequenceSeconds, midnightBus } from '../pappanji/midnightSequence'
import { REHEARSAL } from '../pappanji/rehearsal'

/**
 * Fireworks over the Marine Drive backwaters.
 *
 * ## What this file is and is not
 *
 * It is the GPU half. The show — which shell goes up when, from which barge,
 * in what colour — is in `show.ts`, and the physics is in `engine.ts`, neither
 * of which imports three. This file builds two geometries, three materials and
 * one light, and copies the engine's buffers to the GPU once a frame.
 *
 * ## Draw calls: three, and here is each one
 *
 *   1. **sparks** — every shell, star, tail and mine in one additive Points.
 *      One draw call for the whole sky regardless of how much is in it.
 *   2. **reflection** — the SAME geometry a second time, mirrored in the water
 *      plane and masked to the water's footprint. A render-to-texture mirror
 *      would be geometrically perfect and cost a second scene pass; this costs
 *      one more draw of a buffer that is already uploaded.
 *   3. **smoke** — a separate Points with NORMAL blending, because additive
 *      smoke brightens the sky instead of greying it, which is the single most
 *      common way fireworks get drawn wrong.
 *
 * ## Lights: one, and here is why it earns its place
 *
 * A `pointLight` that tracks the brightest break of the frame. The whole point
 * of fireworks over water is the light they throw — on the crowd's faces, on
 * the promenade, on the effigy. Without this the sky flashes and the ground
 * stays dead, which reads as a video playing behind the world rather than
 * something happening in it. It is the only one: everything else here is
 * emissive geometry, and the water's own reflections are analytic.
 *
 * ## Shader notes
 *
 * Raw `ShaderMaterial`, so three injects nothing — in particular there is no
 * `#include` of any kind in here, and there must not be: a duplicate
 * `tonemapping_pars_fragment` once made the water shader fail to compile while
 * typecheck and build both stayed green.
 *
 * Every `smoothstep` below has edge0 < edge1. A reversed smoothstep is
 * undefined behaviour in the GLSL spec; desktop drivers do the sensible thing
 * and a mobile GPU is under no obligation to. That bug has shipped twice in
 * this codebase.
 */

/* --------------------------------------------------------------- shaders */

const sparkVertex = /* glsl */ `
  uniform float uPixelScale;
  uniform float uMaxSize;
  uniform float uMirror;
  uniform float uWaterLevel;
  uniform float uTime;

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;

  varying vec3 vColor;
  varying float vAlpha;
  /** World x and z of this point. Named for what it is: ground coordinates. */
  varying vec2 vGround;

  void main() {
    vColor = aColor;
    float alpha = aAlpha;
    float size = aSize;

    vec4 world = modelMatrix * vec4(position, 1.0);
    vec4 mvPosition;

    if (uMirror > 0.5) {
      /*
       * The SPECULAR POINT, not a mirrored copy.
       *
       * The obvious way to reflect something in water is to draw it again with
       * the model matrix flipped in y. That is geometrically right and
       * practically wrong: the copy is metres BELOW the surface, so the water
       * itself occludes all of it, and turning the depth test off to get it
       * back means the reflection is then drawn over anything standing between
       * the camera and the water — including a 16 m effigy on the bank.
       *
       * So this puts the reflection where you actually see it: ON the surface.
       * The light's mirror image is at (L, -hL) and the eye is at (C, hC), so
       * the point where a flat surface would put the reflection is where the
       * eye-to-image line crosses the water:
       *
       *     S = C + (L - C) * hC / (hC + hL)
       *
       * Same construction the water module uses for its shore lights (see
       * marine/water/reflections.ts), so the fireworks and the lamp posts
       * reflect by the same rule. And because S is on the surface, the depth
       * test can stay ON and everything occludes it correctly.
       */
      float hL = max(world.y - uWaterLevel, 0.05);
      float hC = max(cameraPosition.y - uWaterLevel, 0.05);
      /*
       * k = 0 puts the reflection at the eye, k = 1 directly under the light.
       *
       * The flat-surface answer alone is not enough here. Standing on the bank
       * with a shell 90 m up and 80 m out, hC/(hC+hL) is about 0.07 — the
       * mirror point is five metres in front of your feet, which is dry land,
       * and you would see no reflection at all. That is correct for glass and
       * wrong for water: ripples tilt the normal through tens of degrees, which
       * smears that point into a COLUMN running from near the eye all the way
       * out to under the source, and across a backwater it is the far end of
       * that column you actually see.
       *
       * So the floor is the model. A low light (a mine on a barge deck, hL ~ 1)
       * keeps its true specular point, because for a low light the true answer
       * is already near the source. A high shell is held near the far end of
       * its column, over the water it is actually above. The ripple below then
       * does what ripples do.
       */
      float k = max(hC / (hC + hL), 0.82);

      vec2 eye = cameraPosition.xz;
      vec2 ground = eye + (world.xz - eye) * k;

      // Ripples drag the column sideways and chop it up, so it snakes rather
      // than sitting there as a painted dot. Grows with height, the way the
      // real streak lengthens with distance.
      float smear = 0.7 + hL * 0.03;
      ground.x += sin(ground.y * 0.08 + uTime * 1.3) * smear;
      ground.y += cos(ground.x * 0.07 + uTime * 1.1) * smear;

      vec3 spec = vec3(ground.x, uWaterLevel + 0.05, ground.y);
      vGround = spec.xz;

      // A shell at 100 m barely marks the water; a mine on the barge deck
      // floods it.
      alpha *= 0.44 / (1.0 + hL * 0.011);
      // The column is longer than the source is wide. One round point cannot be
      // a column, but growing it with height is most of the read.
      size *= 1.0 + hL * 0.016;

      mvPosition = viewMatrix * vec4(spec, 1.0);
    } else {
      vGround = world.xz;
      mvPosition = modelViewMatrix * vec4(position, 1.0);
    }

    gl_Position = projectionMatrix * mvPosition;
    vAlpha = alpha;
    // Perspective point size. Clamped at the top so one close mine cannot
    // cover the screen in overdraw on a phone.
    gl_PointSize = clamp(size * uPixelScale / max(-mvPosition.z, 1.0), 1.0, uMaxSize);
  }
`

const sparkFragment = /* glsl */ `
  uniform float uMirror;

  varying vec3 vColor;
  varying float vAlpha;
  varying vec2 vGround;

  /**
   * 1 inside [lo, hi], fading over 'soft' at each end. Both smoothsteps run
   * edge0 -> edge1 ascending; the far edge is inverted with 1.0 - rather than
   * by swapping the edges, which would be a reversed smoothstep.
   */
  float band(float v, float lo, float hi, float soft) {
    return smoothstep(lo, lo + soft, v) * (1.0 - smoothstep(hi - soft, hi, v));
  }

  void main() {
    if (vAlpha <= 0.002) discard;

    vec2 offset = gl_PointCoord - vec2(0.5);
    float dist = length(offset);
    if (dist > 0.5) discard;

    float falloff = 1.0 - smoothstep(0.0, 0.5, dist);
    float core = falloff * falloff * falloff;

    float mask = 1.0;
    if (uMirror > 0.5) {
      // The water's footprint, from marine/composition.ts: the channel under
      // the arch bridge, and the open backwaters east of the promenade. Two
      // rectangles deliberately INSIDE the real polygons — under-covering puts
      // no reflection where there is water, which nobody notices, while
      // over-covering puts a reflection on the grass, which everybody does.
      // The canal's banks are read from the composition: this band used to
      // be typed in at z -199..-173, the canal's seat before the bridge
      // moved, and mirrored the show onto Party Side's grass.
      float channel = band(vGround.x, -300.0, 210.0, 10.0)
                    * band(vGround.y, ${CHANNEL_NORTH_BANK_Z.toFixed(1)}, ${CHANNEL_SOUTH_BANK_Z.toFixed(1)}, 3.0);
      float open = band(vGround.x, 150.0, 560.0, 16.0)
                 * band(vGround.y, -430.0, 470.0, 16.0);
      mask = max(channel, open);
      if (mask <= 0.002) discard;
    }

    gl_FragColor = vec4(vColor * (falloff + core * 1.9), vAlpha * falloff * mask);
  }
`

const smokeVertex = /* glsl */ `
  uniform float uPixelScale;

  attribute float aSize;
  attribute float aAlpha;
  attribute float aSeed;

  varying float vAlpha;
  varying float vSeed;

  void main() {
    vAlpha = aAlpha;
    vSeed = aSeed;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = clamp(aSize * uPixelScale / max(-mvPosition.z, 1.0), 2.0, 190.0);
  }
`

const smokeFragment = /* glsl */ `
  uniform vec3 uTint;

  varying float vAlpha;
  varying float vSeed;

  void main() {
    if (vAlpha <= 0.002) discard;

    vec2 offset = gl_PointCoord - vec2(0.5);
    float dist = length(offset);
    if (dist > 0.5) discard;

    // Soft all the way to the middle: a hard-cored smoke puff reads as a ball.
    float soft = 1.0 - smoothstep(0.06, 0.5, dist);
    // Chop the disc up so a cluster is cloud rather than a stack of circles.
    float grain = fract(
      sin(gl_PointCoord.x * 37.1 + gl_PointCoord.y * 71.3 + vSeed * 13.7) * 43758.5453
    );
    soft *= 0.68 + grain * 0.32;

    gl_FragColor = vec4(uTint, vAlpha * soft);
  }
`

/* ------------------------------------------------------------ the budget */

/**
 * Particle budget for this device.
 *
 * A phone is fill-rate bound long before it is vertex bound, so the number
 * that matters is not really the count — it is count times point size. The
 * coarse-pointer branch cuts both.
 */
export function defaultParticleBudget(): { sparks: number; smoke: number } {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') {
    return { sparks: 9000, smoke: 260 }
  }
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false
  const cores = navigator.hardwareConcurrency ?? 4
  if (coarse || cores <= 4) return { sparks: 3000, smoke: 96 }
  if (cores <= 8) return { sparks: 6000, smoke: 180 }
  return { sparks: 9000, smoke: 260 }
}

/**
 * Playback rate of the sequence clock. 1 for every real visitor; a rehearsal
 * URL's `?rate=` otherwise. Read once at module load, like the rehearsal itself.
 */
const SEQUENCE_RATE = REHEARSAL?.rate ?? 1

/* --------------------------------------------------------------- component */

export type FireworksProps = {
  /**
   * Density of the ORDINARY festival sky, roughly 0..3. Ignored once the
   * midnight sequence is running — that has its own running order, and a show
   * that could be made denser by a prop would not be the same show for
   * everybody.
   */
  intensity?: number
  /**
   * World position of the group this component is mounted in, in survey
   * metres. The barges are declared in world coordinates (they have to be —
   * they sit on surveyed water), so the component needs to know where its own
   * local origin is in order to place them. Defaults to the rain tree, which is
   * where Scene.tsx currently mounts it.
   */
  origin?: readonly [number, number]
  /**
   * Water surface height in this group's local space. Defaults to the real one
   * (`-SEA_WALL_DROP`); the mortar rafts float on it and the reflections are
   * drawn on it, so a wrong value shows up as fireworks launching out of the
   * air and reflecting onto nothing.
   */
  waterLevel?: number
  /** Show seed. Same seed, same show, on every device. */
  seed?: number
  /** Override the device budget. Mostly for the dev overlay and tests. */
  maxParticles?: number
  maxSmoke?: number
}

export default function Fireworks({
  intensity = 1,
  origin = TREE,
  waterLevel = -SEA_WALL_DROP,
  seed = 31122026,
  maxParticles,
  maxSmoke,
}: FireworksProps) {
  const sparksRef = useRef<Points>(null)
  const mirrorRef = useRef<Points>(null)
  const smokeRef = useRef<Points>(null)
  const lightRef = useRef<PointLight>(null)
  const size = useThree((state) => state.size)

  const kit = useMemo(() => {
    const budget = defaultParticleBudget()
    const sparks = maxParticles ?? budget.sparks
    const smokeCount = maxSmoke ?? budget.smoke

    // World barges -> this group's local space, once.
    const barges = FIREWORK_BARGES.map(
      ([x, z]) => [x - origin[0], z - origin[1]] as [number, number],
    )

    const engine = new FireworksEngine({
      maxParticles: sparks,
      maxSmoke: smokeCount,
      seed,
      barges,
      waterLevel,
      // The same `origin` the barges were just converted out of, handed back so
      // the engine can convert a break the other way for the audio layer. See
      // `FireworksEngineOptions.origin` — the bang is measured in world metres,
      // the particles are drawn in local ones, and only this component knows
      // both numbers.
      origin,
    })

    const sparkGeometry = new BufferGeometry()
    sparkGeometry.setAttribute('position', new BufferAttribute(engine.position, 3))
    sparkGeometry.setAttribute('aColor', new BufferAttribute(engine.color, 3))
    sparkGeometry.setAttribute('aSize', new BufferAttribute(engine.size, 1))
    sparkGeometry.setAttribute('aAlpha', new BufferAttribute(engine.alpha, 1))
    // Fixed bounds. Every particle moves every frame, so recomputing them would
    // be a full pass over the buffer for a number we already know: the sky over
    // the water, out to the furthest barge.
    sparkGeometry.boundingSphere = new Sphere(
      new Vector3(120 - origin[0], 60, -180 - origin[1]),
      420,
    )

    const smokeSeeds = new Float32Array(smokeCount)
    for (let i = 0; i < smokeCount; i++) smokeSeeds[i] = (i * 0.618033) % 1
    const smokeGeometry = new BufferGeometry()
    smokeGeometry.setAttribute('position', new BufferAttribute(engine.smokePosition, 3))
    smokeGeometry.setAttribute('aSize', new BufferAttribute(engine.smokeSize, 1))
    smokeGeometry.setAttribute('aAlpha', new BufferAttribute(engine.smokeAlpha, 1))
    smokeGeometry.setAttribute('aSeed', new BufferAttribute(smokeSeeds, 1))
    smokeGeometry.boundingSphere = sparkGeometry.boundingSphere.clone()

    const sparkMaterial = new ShaderMaterial({
      vertexShader: sparkVertex,
      fragmentShader: sparkFragment,
      uniforms: {
        uPixelScale: { value: 600 },
        uMaxSize: { value: 48 },
        uMirror: { value: 0 },
        uWaterLevel: { value: waterLevel },
        uTime: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })

    const mirrorMaterial = new ShaderMaterial({
      vertexShader: sparkVertex,
      fragmentShader: sparkFragment,
      uniforms: {
        uPixelScale: { value: 600 },
        uMaxSize: { value: 26 },
        uMirror: { value: 1 },
        uWaterLevel: { value: waterLevel },
        uTime: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      // Depth test ON. The reflection is drawn ON the water surface rather than
      // below it (see the shader), so the effigy, the boats and the bridge all
      // occlude it correctly and nothing has to be turned off to make it
      // visible. The one remaining limit is the water module's own: a streak
      // passes under a hull, because nothing here knows about occluders.
      depthTest: true,
      blending: AdditiveBlending,
    })

    const smokeMaterial = new ShaderMaterial({
      vertexShader: smokeVertex,
      fragmentShader: smokeFragment,
      uniforms: {
        uPixelScale: { value: 600 },
        uTint: { value: new Color(0.055, 0.05, 0.047) },
      },
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
    })

    return {
      engine,
      sparkGeometry,
      smokeGeometry,
      sparkMaterial,
      mirrorMaterial,
      smokeMaterial,
      smokeTint: new Color(),
    }
    // Rebuilding the pool is expensive and `origin`/`waterLevel` are constants
    // at every call site. Spread rather than compared so a literal array prop
    // does not rebuild 9000 particles every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed, maxParticles, maxSmoke, origin[0], origin[1], waterLevel])

  useEffect(() => {
    const { engine, sparkGeometry, smokeGeometry, sparkMaterial, mirrorMaterial, smokeMaterial } = kit
    void engine
    return () => {
      sparkGeometry.dispose()
      smokeGeometry.dispose()
      sparkMaterial.dispose()
      mirrorMaterial.dispose()
      smokeMaterial.dispose()
    }
  }, [kit])

  /*
   * An hourly replay rewinds the sequence clock. Without this the willows from
   * the last show would still be falling while the new countdown runs, and the
   * cue pointer would be eight minutes ahead of the clock.
   */
  useEffect(() => midnightBus.on('replay', () => kit.engine.reset()), [kit])

  /*
   * Pixel scale for the point-size attenuation: a one-metre point at one metre
   * should cover this many pixels. Derived from the real viewport and the real
   * vertical FOV, so fireworks are the same apparent size on a phone and on a
   * 4K monitor instead of being tuned for one and wrong on the other.
   */
  const camera = useThree((state) => state.camera)
  useEffect(() => {
    const fov = camera instanceof PerspectiveCamera ? camera.fov : 50
    const scale = size.height / (2 * Math.tan((fov * Math.PI) / 360))
    kit.sparkMaterial.uniforms.uPixelScale.value = scale
    kit.mirrorMaterial.uniforms.uPixelScale.value = scale
    kit.smokeMaterial.uniforms.uPixelScale.value = scale
  }, [camera, size.height, kit])

  useFrame((state, rawDelta) => {
    const { engine, sparkMaterial, mirrorMaterial, smokeMaterial, smokeTint } = kit

    /*
     * The one time source. `liveSequenceSeconds()` is the midnight sequence's
     * own anchor — the server reading plus the monotonic clock since it — so
     * the show is on the same instant for everybody in the world. Nothing here
     * calls Date.now(), and nothing should: see pappanji/midnightSequence.ts.
     */
    const t = liveSequenceSeconds()
    const scripted =
      t > IDLE_T / 2 && t >= SHOW_FIRST_CUE - 1 && t <= SHOW_LAST_CUE + 1

    /*
     * The physics runs on the SAME clock as the cues.
     *
     * A rehearsal at `?rate=6` moves the sequence clock six times as fast. If
     * the particles kept running at wall-clock speed, six times as many shells
     * would be in the air at once with the same lifetimes — the pool would
     * starve and the rehearsal would show a thin, broken version of a show that
     * is fine on the night. Scaling the step keeps a fast rehearsal an honest
     * fast-forward of the real thing.
     *
     * Sub-stepped because the engine clamps a single step at 50 ms to survive a
     * backgrounded tab; a 6x step would hit that clamp and quietly run the
     * physics slower than the cues.
     */
    const simDelta = Math.min(rawDelta * SEQUENCE_RATE, 0.4)
    const steps = Math.min(8, Math.max(1, Math.ceil(simDelta / 0.05)))
    let frame = engine.advance(simDelta / steps, scripted ? t : null, intensity)
    for (let i = 1; i < steps; i++) {
      frame = engine.advance(simDelta / steps, scripted ? t : null, intensity)
    }

    const elapsed = state.clock.elapsedTime
    sparkMaterial.uniforms.uTime.value = elapsed
    mirrorMaterial.uniforms.uTime.value = elapsed

    const sparkGeom = sparksRef.current?.geometry
    if (sparkGeom) {
      sparkGeom.getAttribute('position').needsUpdate = true
      sparkGeom.getAttribute('aColor').needsUpdate = true
      sparkGeom.getAttribute('aSize').needsUpdate = true
      sparkGeom.getAttribute('aAlpha').needsUpdate = true
    }
    const smokeGeom = smokeRef.current?.geometry
    if (smokeGeom) {
      smokeGeom.getAttribute('position').needsUpdate = true
      smokeGeom.getAttribute('aSize').needsUpdate = true
      smokeGeom.getAttribute('aAlpha').needsUpdate = true
    }

    /*
     * Smoke takes BRIGHTNESS off the sky but not hue. Lighting it with the
     * break's own RGB turned every puff the colour of the last shell — a green
     * peony left green smoke, which is not a thing smoke does. So the flash
     * contributes its luminance only, through a fixed warm tint: the smoke
     * brightens when a shell goes off inside it and stays smoke.
     */
    const flashLum =
      frame.flash * (frame.flashR * 0.3 + frame.flashG * 0.6 + frame.flashB * 0.1)
    smokeTint.setRGB(
      0.05 + flashLum * 0.1,
      0.046 + flashLum * 0.085,
      0.044 + flashLum * 0.07,
    )
    ;(smokeMaterial.uniforms.uTint.value as Color).copy(smokeTint)

    const light = lightRef.current
    if (light) {
      // Scaled by the squared distance convention three uses with decay 2, so
      // a break 200 m out still reaches the crowd. 1400 is enough to lift
      // faces without blowing the night grade's highlights to white.
      light.intensity = frame.flash * 1400
      light.position.set(frame.flashX, Math.max(frame.flashY, 4), frame.flashZ)
      light.color.setRGB(
        0.6 + frame.flashR * 0.4,
        0.52 + frame.flashG * 0.4,
        0.42 + frame.flashB * 0.4,
      )
    }

    void mirrorRef
  })

  return (
    <group>
      {/*
        The reflection. No transform of its own — the shader puts each point on
        the water where the eye would actually see it — and renderOrder -1 so it
        is the first transparent thing drawn, under the smoke and the sparks.
      */}
      <points
        ref={mirrorRef}
        geometry={kit.sparkGeometry}
        material={kit.mirrorMaterial}
        frustumCulled={false}
        renderOrder={-1}
      />
      <points
        ref={smokeRef}
        geometry={kit.smokeGeometry}
        material={kit.smokeMaterial}
        frustumCulled={false}
        renderOrder={0}
      />
      <points
        ref={sparksRef}
        geometry={kit.sparkGeometry}
        material={kit.sparkMaterial}
        frustumCulled={false}
        renderOrder={1}
      />
      {/*
        The one light. Position and colour follow the brightest break of the
        frame; intensity decays over about a third of a second, which is what a
        real shell does to a crowd's faces.
      */}
      <pointLight ref={lightRef} intensity={0} distance={380} decay={1.7} />
    </group>
  )
}
