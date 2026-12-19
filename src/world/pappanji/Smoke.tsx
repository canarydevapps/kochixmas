import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import type { Points } from 'three'
import {
  BufferAttribute,
  BufferGeometry,
  NormalBlending,
  ShaderMaterial,
  Sphere,
  Vector3,
} from 'three'
import { createRng } from '../layout'
import { EFFIGY_HEIGHT, EFFIGY_SCALE, SMOKE_EMISSION_END, burnStateAt } from './burn'
import { IDLE_T, liveSequenceSeconds } from './midnightSequence'

/*
 * Before the burn these points are fully transparent, yet drawing them still
 * costs a vertex shader per point every frame. They hide while there is
 * nothing to see -- but only after WARM_FRAMES real draws, so the shader is
 * compiled on load and not at the exact second of midnight.
 */
const WARM_FRAMES = 3

/**
 * Smoke.tsx — what is left over Parade Ground for the rest of the night.
 *
 * The brief asks for smoke that hangs and drifts slowly inland for several
 * minutes after the burn, and that is genuinely the thing people describe about
 * the real night: the Pappanji is gone within the hour but the smell and the
 * haze sit over the whole peninsula.
 *
 * ## Why this is emitted once, not looped
 *
 * Fire.tsx loops every particle forever, because a fire is a steady state.
 * Smoke is not: it is produced hard during ignition, steadily while the figure
 * burns, in a great puff when the frame folds, and then not at all. So each
 * particle here gets ONE birth time, drawn on the CPU at build time by
 * rejection-sampling `burnStateAt().smokeRate` — the smoke schedule is
 * literally the burn model's own smoke curve, so the two can never drift apart.
 *
 * The shader then draws nothing before a particle's birth and nothing after its
 * death. An hourly replay rewinds the sequence clock, every age goes negative,
 * and the smoke simply starts again — no reset path to get wrong.
 *
 * One draw call. No CPU work per frame beyond four uniform writes.
 */

const PARTICLES = 900

/**
 * Wind, metres per second, in world space.
 *
 * Fort Kochi's sea and backwater are to the north and west (-z and -x in this
 * world; see layout.ts and the coastline in the master layout), so inland is
 * roughly +z with a bias to +x. The night breeze comes off the water and
 * carries the smoke over the town, which is the direction the brief asks for.
 */
export const INLAND_WIND: readonly [number, number, number] = [0.7, 0, 2.1]

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform vec3 uWind;
  uniform float uGlow;

  attribute float aSeed;
  attribute float aBirth;
  attribute float aLife;
  attribute float aRise;
  attribute float aSpread;
  attribute float aSize;

  varying float vAlpha;
  varying float vSeed;
  varying vec3 vColor;

  void main() {
    float age = uTime - aBirth;

    // Not born yet, or long gone. Every varying is still written: reading an
    // undefined varying is undefined behaviour even when the fragment is about
    // to be discarded, and some mobile drivers do take it badly.
    if (age < 0.0 || age > aLife) {
      vAlpha = 0.0;
      vSeed = aSeed;
      vColor = vec3(0.0);
      // Behind the far plane, so it is clipped rather than rasterised at all.
      gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }

    float t = age / aLife;

    // Smoke leaves the fire fast and then loses its buoyancy — it stops
    // climbing and starts simply hanging, which is the whole look.
    float lift = (1.0 - exp(-age * 0.22)) * aRise;

    // Wind displacement integrates over the particle's whole life, so old
    // smoke really is further inland than new smoke.
    vec3 drift = uWind * age;

    // Slow swirl, so the plume rolls instead of sliding as a sheet.
    float swirl = aSpread * (0.6 + t * 2.4);
    vec3 curl = vec3(
      sin(age * 0.17 + aSeed * 31.0) * swirl,
      sin(age * 0.11 + aSeed * 17.0) * swirl * 0.25,
      cos(age * 0.14 + aSeed * 23.0) * swirl
    );

    // Released from wherever the fire had reached when this wisp was born:
    // early smoke comes off the boots, later smoke off the whole figure. Tied
    // to the birth time rather than randomly, so the plume grows up the body.
    // 0.75 m/s of char front was right for a 16.4 m figure, which it cleared in
    // about 22 s. At triple height the SAME 0.75 would have the plume still
    // coming off the knees when the hat is alight -- the rate is scaled so the
    // smoke's reach keeps pace with the burn front it is supposed to follow.
    float reach = min(aBirth * ${(0.75 * EFFIGY_SCALE).toFixed(2)}, ${EFFIGY_HEIGHT.toFixed(2)});
    vec3 origin = vec3(
      (aSeed - 0.5) * ${(3.4 * EFFIGY_SCALE).toFixed(2)},
      ${EFFIGY_SCALE.toFixed(1)} + fract(aSeed * 7.3) * reach,
      (fract(aSeed * 13.1) - 0.5) * ${(3.4 * EFFIGY_SCALE).toFixed(2)}
    );

    vec3 displaced = origin + vec3(0.0, lift, 0.0) + drift + curl;

    // Fades up over a couple of seconds, holds, then thins out for the last
    // third of its life. Thin to start with: this is a haze, not a cloud bank.
    float fadeIn = smoothstep(0.0, 0.04, t);
    float fadeOut = 1.0 - smoothstep(0.62, 1.0, t);
    vAlpha = fadeIn * fadeOut * 0.3;

    // Fresh smoke close to the fire is lit orange from underneath; old smoke
    // high up is just grey against the sky.
    float litByFire = uGlow * (1.0 - smoothstep(0.0, 0.22, t));
    vColor = mix(vec3(0.17, 0.165, 0.17), vec3(0.85, 0.42, 0.14), litByFire);

    vSeed = aSeed;

    vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    // Expands as it cools and mixes with the air.
    gl_PointSize = aSize * (0.45 + t * 2.3) * (300.0 / max(-mvPosition.z, 0.001));
  }
`

const fragmentShader = /* glsl */ `
  varying float vAlpha;
  varying float vSeed;
  varying vec3 vColor;

  void main() {
    if (vAlpha <= 0.002) discard;

    vec2 uv = gl_PointCoord - vec2(0.5);
    float dist = length(uv);

    // A wobbly edge rather than a perfect disc — 900 perfect circles read as
    // bubbles, and this costs one atan.
    float edge = 0.5 - 0.055 * sin(atan(uv.y, uv.x) * 3.0 + vSeed * 24.0);
    if (dist > edge) discard;

    float falloff = 1.0 - smoothstep(0.0, edge, dist);
    // Squared: a soft centre with no visible rim.
    gl_FragColor = vec4(vColor, vAlpha * falloff * falloff);
  }
`

type SmokeProps = {
  /** Wind in m/s. Defaults to the inland night breeze. */
  wind?: readonly [number, number, number]
  /** Seconds since ignition, for a preview with no sequence driver mounted. */
  burnSeconds?: number
}

/**
 * Renders in the effigy's own space — mount it as a child of the group that
 * places the Pappanji, so y = 0 is the figure's feet.
 */
export default function Smoke({ wind = INLAND_WIND, burnSeconds = IDLE_T }: SmokeProps) {
  const { geometry, material, uniforms } = useMemo(() => {
    const rng = createRng(1012027)

    const positions = new Float32Array(PARTICLES * 3)
    const seeds = new Float32Array(PARTICLES)
    const births = new Float32Array(PARTICLES)
    const lives = new Float32Array(PARTICLES)
    const rises = new Float32Array(PARTICLES)
    const spreads = new Float32Array(PARTICLES)
    const sizes = new Float32Array(PARTICLES)

    // Peak of the burn's own smoke curve, for rejection sampling below.
    // Sampled only over the window that actually produces smoke — the frame
    // smoulders for half an hour afterwards but stops making any.
    let peakRate = 0
    for (let t = 0; t <= SMOKE_EMISSION_END; t += 1) {
      peakRate = Math.max(peakRate, burnStateAt(t).smokeRate)
    }

    for (let i = 0; i < PARTICLES; i++) {
      // Rejection-sample a birth time against the burn's smoke rate, so the
      // plume thickens and thins exactly when the fire says it should.
      let birth = 0
      for (let attempt = 0; attempt < 24; attempt++) {
        const candidate = rng() * SMOKE_EMISSION_END
        if (rng() * peakRate <= burnStateAt(candidate).smokeRate) {
          birth = candidate
          break
        }
        // Giving up after 24 tries just means an evenly-placed particle, which
        // is a harmless outcome for one wisp out of nine hundred.
        birth = candidate
      }

      seeds[i] = rng()
      births[i] = birth
      // Minutes, not seconds. This is the "hangs around for a long time" part.
      lives[i] = 70 + rng() * 170
      // A column three times as tall lifts its smoke three times as far.
      rises[i] = (14 + rng() * 26) * EFFIGY_SCALE
      spreads[i] = 1.5 + rng() * 4.5
      // ~0.29 m of world width per unit, expanding up to 2.75x over its life:
      // a wisp that starts 4 m across and ends as a 25 m smudge.
      sizes[i] = (13 + rng() * 15) * EFFIGY_SCALE
      positions[i * 3 + 1] = 10
    }

    const geom = new BufferGeometry()
    geom.setAttribute('position', new BufferAttribute(positions, 3))
    geom.setAttribute('aSeed', new BufferAttribute(seeds, 1))
    geom.setAttribute('aBirth', new BufferAttribute(births, 1))
    geom.setAttribute('aLife', new BufferAttribute(lives, 1))
    geom.setAttribute('aRise', new BufferAttribute(rises, 1))
    geom.setAttribute('aSpread', new BufferAttribute(spreads, 1))
    geom.setAttribute('aSize', new BufferAttribute(sizes, 1))
    // The plume ends up a long way downwind, so the bounds have to cover the
    // whole drift. Positions in the buffer are meaningless to the shader.
    // Scaled with the plume. Positions in the buffer are meaningless to the
    // shader, so this is the only statement of where the smoke actually is.
    geom.boundingSphere = new Sphere(
      new Vector3(60, 40 * EFFIGY_SCALE, 180),
      420 * EFFIGY_SCALE,
    )

    // Wind starts at zero and is written from the prop every frame below, so
    // changing the breeze never rebuilds nine hundred particles.
    const shaderUniforms = {
      uTime: { value: IDLE_T },
      uWind: { value: new Vector3() },
      uGlow: { value: 0 },
    }

    const mat = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: shaderUniforms,
      transparent: true,
      depthWrite: false,
      // Alpha, not additive: smoke has to sit in FRONT of the fireworks and
      // dim them, the way a real plume does. Additive smoke glows, which is
      // exactly wrong.
      blending: NormalBlending,
    })

    return { geometry: geom, material: mat, uniforms: shaderUniforms }
  }, [])

  const points = useRef<Points>(null)
  const drawn = useRef(0)

  useFrame(() => {
    // useFrame always invokes the latest closure, so the props read here are
    // the current ones.
    const live = liveSequenceSeconds()
    const t = live <= IDLE_T / 2 ? burnSeconds : live

    // Smoke is first emitted at ignition (t = 0); before that there is none.
    if (points.current) {
      drawn.current = Math.min(drawn.current + 1, WARM_FRAMES)
      points.current.visible = drawn.current < WARM_FRAMES || t >= 0
    }
    uniforms.uTime.value = t
    uniforms.uWind.value.set(wind[0], wind[1], wind[2])

    const burn = burnStateAt(t)
    uniforms.uGlow.value = Math.max(burn.fireIntensity, burn.emberGlow * 0.6)
  })

  return <points ref={points} geometry={geometry} material={material} frustumCulled={false} />
}
