import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import type { Points } from 'three'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  ShaderMaterial,
  Sphere,
  Vector3,
} from 'three'
import { createRng } from '../layout'
import { BODY, EFFIGY_HEIGHT, EFFIGY_SCALE, burnStateAt } from './burn'

/**
 * A UNIT-space metre as a GLSL literal in WORLD metres.
 *
 * The shader is a template string, so a bare number in it is a number in the
 * world and there is no type to catch one that is still in the figure's own
 * scale. Anything measured against the old 16.4 m figure goes through here.
 */
const up = (unitMetres: number) => (unitMetres * EFFIGY_SCALE).toFixed(2)
import { IDLE_T, liveSequenceSeconds } from './midnightSequence'

/*
 * Before the burn these points are fully transparent, yet drawing them still
 * costs a vertex shader per point every frame. They hide while there is
 * nothing to see -- but only after WARM_FRAMES real draws, so the shader is
 * compiled on load and not at the exact second of midnight.
 */
const WARM_FRAMES = 3

/**
 * Fire.tsx — the burn itself.
 *
 * ## One draw call, zero CPU
 *
 * Fireworks.tsx (owned elsewhere) simulates every particle on the CPU, which is
 * right for it: a shell has to decide when to burst, and bursting is an event.
 * Fire is different — it is a continuous process with no events in it at all,
 * so the whole thing is solved analytically in the vertex shader from a seed
 * and a clock. Each particle loops forever on its own cycle:
 *
 *     age = fract(time * speed + phase)
 *
 * which means the CPU's entire job each frame is five uniform writes. No
 * particle pool, no per-frame buffer upload, no 2,500-iteration JavaScript
 * loop competing with the crowd and the traffic for the main thread. On a
 * mid-range Android that difference is the whole frame budget.
 *
 * ## What is in the one draw call
 *
 * - **Flame tongues** that cling to the body's silhouette, lick upward, curl
 *   and taper to a point.
 * - **Sparks** that break away and ride the column far higher.
 * - **Heat haze** — big, nearly invisible sprites with a wobbling mask. Real
 *   refraction needs the scene rendered to a target and sampled back, which is
 *   a full extra pass; at 30 fps on a phone that is not affordable, and this
 *   reads as shimmer from any distance you would actually watch a burn from.
 *
 * The fire follows the burn front: particles whose spawn height falls outside
 * the current flame band are given zero alpha, so flames climb the figure with
 * the char line rather than appearing all at once.
 */

const PARTICLES = 2400

/** Particle roles, matched by number in the vertex shader. */
const KIND_FLAME = 0
const KIND_SPARK = 1
const KIND_HAZE = 2

/** Which part of the figure a particle clings to. */
const LANE_BODY = 0
const LANE_ARM_RIGHT = 1
const LANE_ARM_LEFT = 2

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uFireBase;
  uniform float uFireTop;
  uniform float uIntensity;
  uniform float uEmber;

  attribute float aSeed;
  attribute float aKind;
  attribute float aLane;
  attribute float aHeight;
  attribute float aAngle;
  attribute float aSpeed;
  attribute float aPhase;
  attribute float aSize;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vSeed;
  varying float vWobble;
  varying float vHaze;

  /**
   * Half-width of the stuffed body at height h. A crude match for the mesh in
   * Pappanji.tsx — boots, legs, belly, chest, neck, hat brim — so the flames
   * hug the actual figure instead of a cylinder. Kept in step with BODY there.
   *
   * EVERY number interpolated in here is in WORLD metres, which since the
   * effigy was rescaled means every one of them has to come from BODY or be
   * multiplied by EFFIGY_SCALE. The blend points between the bands used to be
   * bare literals -- 4.2, 6.0, 13.4, 14.5 -- sitting next to BODY values that
   * now read 7.2, 28.2, 36.0 and 45.0. smoothstep(7.2, 4.2, h) has its edges
   * the wrong way round, and GLSL does not complain: it silently returns the
   * complement, which would have put the widest part of the flame envelope
   * round the boots and a boot-width flame round the belly. Hence up().
   */
  float silhouette(float h) {
    float r = ${BODY.radius.boots.toFixed(2)};
    r = mix(r, ${BODY.radius.legs.toFixed(2)}, smoothstep(${BODY.bootTop.toFixed(1)}, ${up(4.2)}, h));
    r = mix(r, ${BODY.radius.belly.toFixed(2)}, smoothstep(${up(6.0)}, ${BODY.bellyY.toFixed(1)}, h));
    r = mix(r, ${BODY.radius.chest.toFixed(2)}, smoothstep(${BODY.bellyY.toFixed(1)}, ${BODY.shoulderY.toFixed(1)}, h));
    r = mix(r, ${BODY.radius.head.toFixed(2)}, smoothstep(${BODY.shoulderY.toFixed(1)}, ${BODY.neckTop.toFixed(1)}, h));
    r = mix(r, ${BODY.radius.hat.toFixed(2)}, smoothstep(${BODY.neckTop.toFixed(1)}, ${BODY.hatBrimY.toFixed(1)}, h));
    r = mix(r, ${up(0.6)}, smoothstep(${BODY.hatBrimY.toFixed(1)}, ${EFFIGY_HEIGHT.toFixed(1)}, h));
    return r;
  }

  void main() {
    // Every particle rides its own endless cycle. Nothing is spawned or killed.
    float age = fract(uTime * aSpeed + aPhase);

    bool isSpark = aKind > 0.5 && aKind < 1.5;
    bool isHaze = aKind > 1.5;

    // Where this particle is attached to the figure.
    vec3 anchor;
    vec3 local;
    float spawnHeight;

    if (aLane < 0.5) {
      // Up the body: spread across the live flame band.
      spawnHeight = mix(uFireBase, uFireTop, aHeight);
      float radius = silhouette(spawnHeight) * (0.8 + 0.34 * aSeed);
      anchor = vec3(0.0, spawnHeight, 0.0);
      local = vec3(cos(aAngle) * radius, 0.0, sin(aAngle) * radius);
    } else {
      // Out along an outstretched arm. Only alight once the fire has reached
      // the shoulders, which the band gate below takes care of.
      spawnHeight = ${(BODY.shoulderY - 0.35).toFixed(2)};
      float side = aLane < 1.5 ? 1.0 : -1.0;
      float along = ${up(1.4)} + aHeight * ${BODY.armSpan.toFixed(1)};
      anchor = vec3(side * along, spawnHeight, -0.1);
      local = vec3(cos(aAngle) * ${up(0.5)}, 0.0, sin(aAngle) * ${up(0.95)});
    }

    // How far this particle travels in its life.
    float rise = isSpark ? (${up(9.0)} + aSeed * ${up(19.0)}) : (isHaze ? ${up(7.5)} : (${up(1.9)} + aSeed * ${up(3.2)}));

    // Buoyant: fire accelerates as it goes, it does not coast.
    float climb = age * rise + age * age * rise * 0.42;

    // Licking. The wander grows with age so the base stays tight on the cloth
    // and the tips thrash about, which is what makes a flame read as a flame.
    float wanderAmount = (isSpark ? ${up(2.1)} : ${up(0.95)}) * age;
    vec3 wander = vec3(
      sin(uTime * 2.7 + aPhase * 41.0 + aSeed * 7.0),
      0.0,
      cos(uTime * 2.3 + aPhase * 33.0 + aSeed * 5.0)
    ) * wanderAmount;

    // Flames taper inward to a point; sparks and haze keep their spread.
    float taper = isSpark || isHaze ? 1.0 : (1.0 - age * 0.58);

    vec3 displaced = anchor + local * taper + wander;
    displaced.y += climb;

    // The band gate: no fire above the front, none below the base. Softened at
    // both ends so flames do not pop in and out at the edges.
    float inBand =
      smoothstep(uFireBase - 1.4, uFireBase + 0.4, spawnHeight) *
      (1.0 - smoothstep(uFireTop - 0.8, uFireTop + 0.6, spawnHeight));
    // A fire at the very bottom always has a base, even before the band opens.
    inBand = max(inBand, (1.0 - step(1.2, spawnHeight)) * step(0.02, uFireTop));

    // Colour: white-hot at the root, orange through the body, dull red at the
    // tip where it is turning into smoke.
    vec3 hot = vec3(1.0, 0.93, 0.68);
    vec3 mid = vec3(1.0, 0.47, 0.10);
    vec3 cool = vec3(0.48, 0.09, 0.015);

    if (isSpark) {
      vColor = mix(vec3(1.0, 0.88, 0.55), vec3(1.0, 0.30, 0.05), age);
    } else if (isHaze) {
      vColor = vec3(0.30, 0.14, 0.06);
    } else {
      vColor = mix(hot, mid, smoothstep(0.0, 0.40, age));
      vColor = mix(vColor, cool, smoothstep(0.40, 0.92, age));
      // Once it is only embers the whole fire sits at the red end.
      vColor = mix(vColor, vColor * vec3(1.0, 0.55, 0.3), uEmber);
    }

    float fade = smoothstep(0.0, 0.07, age) * (1.0 - smoothstep(0.5, 1.0, age));
    float kindAlpha = isSpark ? 0.95 : (isHaze ? 0.1 : 0.72);
    vAlpha = fade * kindAlpha * inBand * uIntensity;

    vSeed = aSeed;
    vWobble = isSpark ? 0.0 : 1.0;
    vHaze = isHaze ? 1.0 : 0.0;

    vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    // Flames swell as they rise and thin out at the tip; sparks only shrink.
    float sizeCurve = isSpark
      ? (1.0 - age * 0.55)
      : (isHaze ? (0.6 + age * 0.9) : (0.55 + age * 1.25) * (1.0 - age * 0.35));
    gl_PointSize = aSize * sizeCurve * (300.0 / max(-mvPosition.z, 0.001));
  }
`

const fragmentShader = /* glsl */ `
  uniform float uTime;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vSeed;
  varying float vWobble;
  varying float vHaze;

  void main() {
    if (vAlpha <= 0.002) discard;

    vec2 uv = gl_PointCoord - vec2(0.5);

    // Wobble the sprite's own lookup. On a flame this makes the tongue writhe;
    // on a haze sprite it is the heat shimmer — a cheap stand-in for real
    // refraction, which would cost an extra full-scene pass.
    float wobble = sin(uv.y * 13.0 + uTime * 9.5 + vSeed * 37.0) * 0.05 * vWobble;
    uv.x += wobble * (1.0 + vHaze * 2.2);

    // Taller than wide, so sprites read as tongues rather than dots.
    float dist = length(uv * vec2(1.3, 0.86));
    if (dist > 0.5) discard;

    float falloff = 1.0 - smoothstep(0.0, 0.5, dist);

    if (vHaze > 0.5) {
      // A soft ring: bright in the middle of a haze sprite would just look like
      // more fire. A ring reads as air moving.
      float ring = falloff * (1.0 - falloff) * 4.0;
      gl_FragColor = vec4(vColor * ring, vAlpha * ring);
      return;
    }

    float core = pow(falloff, 3.0);
    gl_FragColor = vec4(vColor * (falloff + core * 2.2), vAlpha * falloff);
  }
`

type FireProps = {
  /**
   * Seconds since ignition, for a preview with no sequence driver mounted.
   * Normally left alone: the fire samples the live sequence itself.
   */
  burnSeconds?: number
}

/**
 * Renders in the effigy's own space — mount it as a child of the group that
 * places the Pappanji, so y = 0 is the figure's feet.
 */
export default function Fire({ burnSeconds = IDLE_T }: FireProps) {
  const { geometry, material, uniforms } = useMemo(() => {
    const rng = createRng(31122026)

    const positions = new Float32Array(PARTICLES * 3)
    const seeds = new Float32Array(PARTICLES)
    const kinds = new Float32Array(PARTICLES)
    const lanes = new Float32Array(PARTICLES)
    const heights = new Float32Array(PARTICLES)
    const angles = new Float32Array(PARTICLES)
    const speeds = new Float32Array(PARTICLES)
    const phases = new Float32Array(PARTICLES)
    const sizes = new Float32Array(PARTICLES)

    for (let i = 0; i < PARTICLES; i++) {
      const roll = rng()
      // Mostly flame. Enough sparks to read as a column of them, and a thin
      // scatter of haze — any more and the shimmer turns into fog.
      const kind = roll < 0.68 ? KIND_FLAME : roll < 0.93 ? KIND_SPARK : KIND_HAZE

      // A fifth of the particles go on the arms, which is where the eye goes
      // once the jacket is alight.
      const laneRoll = rng()
      const lane =
        laneRoll < 0.8 ? LANE_BODY : laneRoll < 0.9 ? LANE_ARM_RIGHT : LANE_ARM_LEFT

      seeds[i] = rng()
      kinds[i] = kind
      lanes[i] = lane
      // Biased low: a fire is always densest at its base.
      heights[i] = Math.pow(rng(), 1.7)
      angles[i] = rng() * Math.PI * 2
      // Lifetime: flames turn over fast, sparks and haze last much longer.
      speeds[i] =
        kind === KIND_SPARK ? 0.28 + rng() * 0.22 : kind === KIND_HAZE ? 0.18 + rng() * 0.1 : 0.62 + rng() * 0.75
      phases[i] = rng()
      /*
       * Sizes are in this project's point convention (`size * 300 / distance`),
       * which works out at roughly 0.29 m of world width per unit — so a flame
       * of 5–11 was a tongue one to three metres across on the old 16.4 m
       * figure.
       *
       * SCALED WITH THE FIGURE, like every other length in this file. A 33 m
       * effigy wrapped in one-metre flames does not read as a bigger fire, it
       * reads as a photograph of a small fire stretched over something huge —
       * the sprites are the grain of the flame and the grain has to grow too.
       * The point-size cap mobile GPUs enforce is not at risk from this: the
       * `300 / distance` divide means a sprite three times as wide in WORLD
       * metres is only three times as many pixels when you are standing in it,
       * and a 33 m effigy is watched from across a canal.
       */
      sizes[i] =
        kind === KIND_SPARK
          ? (0.8 + rng() * 1.2) * EFFIGY_SCALE
          : kind === KIND_HAZE
            ? (20 + rng() * 18) * EFFIGY_SCALE
            : (5 + rng() * 6) * EFFIGY_SCALE

      // `position` is never read by the shader — everything is derived from the
      // attributes — but three needs it to know how many vertices there are.
      positions[i * 3 + 1] = 6
    }

    const geom = new BufferGeometry()
    geom.setAttribute('position', new BufferAttribute(positions, 3))
    geom.setAttribute('aSeed', new BufferAttribute(seeds, 1))
    geom.setAttribute('aKind', new BufferAttribute(kinds, 1))
    geom.setAttribute('aLane', new BufferAttribute(lanes, 1))
    geom.setAttribute('aHeight', new BufferAttribute(heights, 1))
    geom.setAttribute('aAngle', new BufferAttribute(angles, 1))
    geom.setAttribute('aSpeed', new BufferAttribute(speeds, 1))
    geom.setAttribute('aPhase', new BufferAttribute(phases, 1))
    geom.setAttribute('aSize', new BufferAttribute(sizes, 1))
    // Fixed bounds covering the whole flame column, sparks included: the
    // positions in the buffer are meaningless, so three must not be allowed to
    // compute bounds from them.
    // Derived from the figure. A fixed 34 m sphere at y = 18 was sized round
    // the old 16.4 m effigy and does not contain a 33 m one's spark column at
    // all. `frustumCulled` is false on the points below, so this is not what
    // keeps the fire on screen — but a bounding sphere that lies is a trap for
    // whoever turns culling back on, and three raycasts against it.
    geom.boundingSphere = new Sphere(
      new Vector3(0, EFFIGY_HEIGHT * 1.1, 0),
      EFFIGY_HEIGHT * 2.1,
    )

    const shaderUniforms = {
      uTime: { value: 0 },
      uFireBase: { value: 0 },
      uFireTop: { value: 0 },
      uIntensity: { value: 0 },
      uEmber: { value: 0 },
    }

    const mat = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: shaderUniforms,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })

    return { geometry: geom, material: mat, uniforms: shaderUniforms }
  }, [])

  const points = useRef<Points>(null)
  const drawn = useRef(0)

  useFrame((state) => {
    // useFrame always invokes the latest closure, so `burnSeconds` here is the
    // current prop — no ref needed to smuggle it into the loop.
    const live = liveSequenceSeconds()
    const burn = burnStateAt(live <= IDLE_T / 2 ? burnSeconds : live)

    // Alpha is multiplied by uIntensity in the shader, so 0 is exactly invisible.
    if (points.current) {
      drawn.current = Math.min(drawn.current + 1, WARM_FRAMES)
      points.current.visible = drawn.current < WARM_FRAMES || burn.fireIntensity > 0
    }

    // The particle cycle runs on the render clock, not the sequence clock: an
    // hourly replay rewinds the sequence, and rewinding the cycle would snap
    // every flame back to its root in one frame.
    uniforms.uTime.value = state.clock.elapsedTime
    uniforms.uFireBase.value = burn.fireBase
    uniforms.uFireTop.value = burn.fireTop
    uniforms.uIntensity.value = burn.fireIntensity
    uniforms.uEmber.value =
      burn.fireIntensity < 0.3 ? 1 - burn.fireIntensity / 0.3 : 0
  })

  return <points ref={points} geometry={geometry} material={material} frustumCulled={false} />
}
