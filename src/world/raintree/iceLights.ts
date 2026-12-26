/**
 * The 2026 look of the Veli rain tree: ICE BLUE.
 *
 * Fort Kochi's real rain tree went ice blue for Christmas 2026 — "Finally,
 * it's ice blue!" — and this module is that look and its light show:
 *
 *   0 s  - 30 s   ICE BLUE. The whole dome a dense mesh of cyan-white fairy
 *                 lights, the curtains hanging off the rim the same, the trunk
 *                 and the big limbs wrapped brighter, white balls glowing in
 *                 the crown. A slow shimmer; no colour change.
 *   30 s - 35 s   FLICKER. Every bulb steps through yellow, red, dark blue,
 *                 pink and green on its own phase, twinkles, and a chase runs
 *                 down the curtains. Per bulb, never the whole tree at once.
 *   35 s          back to ice blue, and round again.
 *
 * Both ends of the flicker cross-fade over 0.4 s.
 *
 * It replaces the old five-year theme rotation (2025 gold, 2023 red, 2024
 * blue, 2019 green, 2022 white; 16 s hold and 3.5 s fade each, on the local
 * render clock). That ran on every phone's own clock, so two people standing
 * together saw different colours. This runs on `serverNow()`: everyone under
 * the tree sees the flicker start in the same instant.
 *
 * EVERYTHING ANIMATED IS IN THE SHADER. The frame loop writes one shared time
 * uniform and the day/night level; the vertex shader works out where in the
 * cycle it is, which colour each bulb is, and the chase. No per-frame loop
 * over the bulbs, and no defines or program parameters ever change, so the
 * material compiles once, inside the shader warm-up, and never again.
 *
 * Pure module: no React, no GL. The tests drive it directly.
 */

import { AdditiveBlending, Color, ShaderMaterial } from 'three'
import { MAX_FLICKER_HZ } from '../flashSafety'

/* ------------------------------------------------------------------------- */
/* The cycle                                                                 */
/* ------------------------------------------------------------------------- */

/** Seconds of ice blue at the start of every cycle. */
export const ICE_HOLD_S = 30
/** Seconds of multicolour flicker after it. */
export const FLICKER_S = 5
/** One whole cycle. */
export const CYCLE_S = ICE_HOLD_S + FLICKER_S
/** Cross-fade at each end of the flicker. */
export const CROSSFADE_S = 0.4

/**
 * The shared shader time wraps here, in seconds. It has to wrap — a float
 * uniform holding seconds since 1970 has a resolution of minutes — and it is a
 * whole number of cycles, so the cycle itself runs straight through the wrap.
 * Only the slow ice shimmer can tick once, once an hour.
 */
export const SHARED_TIME_WRAP_S = CYCLE_S * 100

/* ------------------------------------------------------------------------- */
/* The palettes                                                              */
/* ------------------------------------------------------------------------- */

/**
 * Ice blue, read off the 2026 videos: a cyan-white, never a royal blue. The
 * canopy spreads between `deep` and `pale`; one bulb in fourteen is a whiter
 * sparkle; the trunk and limb wraps are the brighter, more saturated cyan the
 * branch structure glows in.
 */
export const ICE = {
  deep: '#7fdcff',
  mid: '#9fe6ff',
  pale: '#bff0ff',
  sparkle: '#eefbff',
  trunk: '#5fd0ff',
  /** The glowing white ball ornaments hanging in the crown. */
  ball: '#fff6e6',
} as const

/** The flicker, in the order every bulb steps through it. */
export const FLICKER_COLORS = ['#ffd23a', '#ff3040', '#1f4dff', '#ff5fc8', '#3dff6e'] as const

/**
 * What the leaves, the ground pool and the crown's shadow are washed with
 * while the bulbs flicker. Thousands of bulbs of five colours average out
 * near white, so the wash lifts toward this rather than following any one
 * colour — and a whole-tree colour swing is exactly the large-area flash the
 * flicker is designed not to make.
 */
export const FLICKER_WASH = '#e6e4ff'
/** How far toward the wash the canopy goes at full flicker. */
export const FLICKER_WASH_AMOUNT = 0.45

/**
 * Colour steps per second, per bulb. Under the three-flashes-a-second limit
 * (WCAG 2.3.1, `flashSafety.ts`) even for a single bulb, and the bulbs step
 * out of phase with each other, so the tree as a whole never flashes.
 */
export const FLICKER_COLOR_HZ = 2.5
/** Fastest twinkle a bulb gets during the flicker: a sine, so 2x reversals. */
export const FLICKER_TWINKLE_HZ = MAX_FLICKER_HZ
/** How often the chase passes a bulb on a curtain, per second. */
export const CHASE_HZ = 1.2
/** Peak-to-mean depth of the flicker twinkle. */
export const FLICKER_TWINKLE_DEPTH = 0.35

/** The ice shimmer: slow, shallow. */
export const ICE_SHIMMER_RATE = 1.1
export const ICE_SHIMMER_DEPTH = 0.16

/**
 * The lights by day, as a share of night. They are real bulbs and they are on
 * all day at the real tree; in sunlight they just read much dimmer.
 */
export const LIGHTS_DAY_LEVEL = 0.3

/* ------------------------------------------------------------------------- */
/* Budget                                                                    */
/* ------------------------------------------------------------------------- */

/** Every bulb, curtain and ball on the tree is one Points draw. */
export const TREE_LIGHT_DRAW_CALLS = 1
/** Ceiling on bulbs in that draw. The rig is ~29.5k. */
export const TREE_LIGHT_POINT_BUDGET = 40_000

/* ------------------------------------------------------------------------- */
/* Cycle maths — mirrored exactly in the GLSL below                          */
/* ------------------------------------------------------------------------- */

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/** The shared shader time for a server clock reading, seconds in [0, wrap). */
export function sharedTime(nowMs: number): number {
  const wrapMs = SHARED_TIME_WRAP_S * 1000
  return (((nowMs % wrapMs) + wrapMs) % wrapMs) / 1000
}

/** Seconds into the current cycle, [0, CYCLE_S). */
export function cycleTime(nowMs: number): number {
  return sharedTime(nowMs) % CYCLE_S
}

/**
 * How much of the flicker is showing at `t` seconds into the cycle: 0 is pure
 * ice blue, 1 is full flicker. Cross-fades in from 30 s, out to 35 s, so it is
 * 0 again exactly where the next cycle starts.
 */
export function flickerWeight(t: number): number {
  const c = ((t % CYCLE_S) + CYCLE_S) % CYCLE_S
  const up = smoothstep(ICE_HOLD_S, ICE_HOLD_S + CROSSFADE_S, c)
  const down = 1 - smoothstep(CYCLE_S - CROSSFADE_S, CYCLE_S, c)
  return up * down
}

export type TreePhase = 'ice' | 'flicker'

/** Which half of the cycle `t` is in, by the clock rather than the fade. */
export function treePhase(t: number): TreePhase {
  const c = ((t % CYCLE_S) + CYCLE_S) % CYCLE_S
  return c < ICE_HOLD_S ? 'ice' : 'flicker'
}

/** Seconds until the next flicker starts, for anything that wants to cue it. */
export function secondsToFlicker(t: number): number {
  const c = ((t % CYCLE_S) + CYCLE_S) % CYCLE_S
  return c < ICE_HOLD_S ? ICE_HOLD_S - c : CYCLE_S - c + ICE_HOLD_S
}

/* ------------------------------------------------------------------------- */
/* Shader                                                                    */
/* ------------------------------------------------------------------------- */

const glslNum = (n: number) => (Number.isInteger(n) ? `${n}.0` : `${n}`)
const glslColor = (hex: string) => {
  const c = new Color(hex)
  return `vec3(${c.r.toFixed(5)}, ${c.g.toFixed(5)}, ${c.b.toFixed(5)})`
}

/**
 * The cycle and the palettes, as GLSL constants generated from the numbers
 * above, so the shader and `flickerWeight` cannot drift apart. Fixed at module
 * load: nothing here is a define and nothing ever changes it.
 */
export const ICE_CYCLE_GLSL = /* glsl */ `
  const float CYCLE = ${glslNum(CYCLE_S)};
  const float ICE_HOLD = ${glslNum(ICE_HOLD_S)};
  const float CROSSFADE = ${glslNum(CROSSFADE_S)};

  const vec3 ICE_DEEP = ${glslColor(ICE.deep)};
  const vec3 ICE_MID = ${glslColor(ICE.mid)};
  const vec3 ICE_PALE = ${glslColor(ICE.pale)};
  const vec3 ICE_SPARKLE = ${glslColor(ICE.sparkle)};
  const vec3 ICE_TRUNK = ${glslColor(ICE.trunk)};
  const vec3 ICE_BALL = ${glslColor(ICE.ball)};

  const vec3 FLICKER_0 = ${glslColor(FLICKER_COLORS[0])};
  const vec3 FLICKER_1 = ${glslColor(FLICKER_COLORS[1])};
  const vec3 FLICKER_2 = ${glslColor(FLICKER_COLORS[2])};
  const vec3 FLICKER_3 = ${glslColor(FLICKER_COLORS[3])};
  const vec3 FLICKER_4 = ${glslColor(FLICKER_COLORS[4])};

  // 0 = ice blue, 1 = full flicker. Mirrors flickerWeight() in iceLights.ts.
  float iceFlicker(float t) {
    float up = smoothstep(ICE_HOLD, ICE_HOLD + CROSSFADE, t);
    float down = 1.0 - smoothstep(CYCLE - CROSSFADE, CYCLE, t);
    return up * down;
  }

  vec3 flickerColor(float i) {
    if (i < 0.5) return FLICKER_0;
    if (i < 1.5) return FLICKER_1;
    if (i < 2.5) return FLICKER_2;
    if (i < 3.5) return FLICKER_3;
    return FLICKER_4;
  }
`

const TAU = Math.PI * 2

export const treeLightVertexShader = /* glsl */ `
  uniform float uTime;    // shared clock, seconds, wraps every SHARED_TIME_WRAP_S
  uniform float uPulse;   // day/night level times the slow breath
  uniform float uMotion;  // 1, or 0 under prefers-reduced-motion

  attribute float aSeed;
  attribute float aSize;
  attribute float aKind;
  attribute float aSparkle;
  attribute float aBob;
  attribute vec3 aTint;

  varying vec3 vColor;
  varying float vAlpha;

  ${ICE_CYCLE_GLSL}

  void main() {
    float cycle = mod(uTime, CYCLE);
    float flicker = iceFlicker(cycle);

    // Kinds, as in raintree/lights.ts.
    float isTrunk = step(3.5, aKind);
    float isBall = step(2.5, aKind) * (1.0 - isTrunk);
    float isTail = step(1.5, aKind) * (1.0 - step(2.5, aKind));
    float isFrame = step(0.5, aKind) * (1.0 - step(1.5, aKind));
    float isCurtain = 1.0 - step(0.5, aKind);
    float onString = isCurtain + isTail;

    // aTint is a grey brightness for every bulb but the balls, which carry
    // their own party colour for the flicker.
    float level = mix(aTint.g, 1.0, isBall);

    // --- ICE BLUE -----------------------------------------------------------
    float shade = fract(aSeed * 7.137);
    vec3 ice = shade < 0.5
      ? mix(ICE_DEEP, ICE_MID, shade * 2.0)
      : mix(ICE_MID, ICE_PALE, shade * 2.0 - 1.0);
    // The trunk and limb wraps: brighter, more saturated, so the branch
    // structure glows through the dome the way it does in the videos.
    ice = mix(ice, mix(ICE_TRUNK, ICE_SPARKLE, 0.2 * shade) * 1.45, isTrunk);
    // The tree-of-lights frame at the base goes pale ice-white.
    ice = mix(ice, mix(ICE_PALE, ICE_SPARKLE, 0.5) * 1.1, isFrame);
    // The white glowing balls.
    ice = mix(ice, ICE_BALL * 1.3, isBall);
    // A few whiter sparkle points scattered through the blue.
    ice = mix(ice, ICE_SPARKLE * 1.25, aSparkle * (1.0 - isBall) * 0.7);

    float shimmer = 1.0 - ${glslNum(ICE_SHIMMER_DEPTH)} * uMotion
      * (0.5 + 0.5 * sin(uTime * ${glslNum(ICE_SHIMMER_RATE)} + aSeed * 31.4));
    float glint = aSparkle * uMotion * (0.5 + 0.5 * sin(uTime * 2.4 + aSeed * 11.0));
    vec3 iceLit = ice * level * (shimmer + glint * 0.9);

    // --- FLICKER --------------------------------------------------------------
    // Each bulb steps through the five colours in order, starting from its own
    // colour, at its own moment. Under reduced motion it steps four times
    // slower and does not twinkle or chase.
    float rate = ${glslNum(FLICKER_COLOR_HZ)} * mix(0.25, 1.0, uMotion);
    float stepIndex = floor(uTime * rate + aSeed * 17.0);
    float index = mod(stepIndex + floor(aSeed * 5.0), 5.0);
    vec3 party = mix(flickerColor(index), aTint, isBall);
    // Dark blue sits far below yellow in luminance; lift it so the tree does
    // not dim when most bulbs land on it at once.
    party *= 1.0 + 0.6 * step(1.5, index) * (1.0 - step(2.5, index)) * (1.0 - isBall);

    float hz = ${glslNum(FLICKER_TWINKLE_HZ)} * (0.55 + 0.45 * fract(aSeed * 3.71));
    float twinkle = 1.0 - ${glslNum(FLICKER_TWINKLE_DEPTH)} * uMotion
      * (0.5 + 0.5 * sin(uTime * ${TAU.toFixed(5)} * hz + aSeed * 40.0));

    // The chase: a bright head running DOWN every curtain and drip. Bearing
    // offsets the strands from each other so the run sweeps round the dome.
    float bearing = atan(position.z, position.x);
    float run = fract(position.y * 0.11 + uTime * ${glslNum(CHASE_HZ)} + bearing * 0.477);
    float chase = smoothstep(0.72, 0.97, run) * onString * uMotion;

    vec3 partyLit = party * level * 1.15 * twinkle * (0.75 + 0.85 * chase);

    vec3 base = mix(iceLit, partyLit, flicker);
    vColor = base * uPulse;
    vAlpha = 0.85 + glint * 0.15 * (1.0 - flicker);

    // Only the dancing balls and the free-hanging drips move; every other
    // bulb is tied to something solid and carries aBob = 0. A ball bobs; a
    // drip only drifts sideways, by an amplitude ramped in along its strand.
    vec3 displaced = position;
    displaced.y += aBob * isBall * sin(uTime * 1.6 + aSeed * 19.0);
    displaced.x += aBob * mix(
      sin(uTime * 0.6 + aSeed * 7.0),
      0.5 * cos(uTime * 1.1 + aSeed * 13.0),
      isBall
    );
    displaced.z += aBob * (1.0 - isBall) * 0.6 * cos(uTime * 0.47 + aSeed * 5.0);

    vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    // Clamped: standing right under the crown a near bulb would otherwise
    // blow up into a full-screen additive quad and wreck mobile fill rate.
    gl_PointSize = clamp(
      (aSize + aSparkle * 1.4) * (300.0 / max(-mvPosition.z, 0.001)),
      0.0,
      17.0
    );
  }
`

export const treeLightFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 offset = gl_PointCoord - vec2(0.5);
    float dist = length(offset);
    if (dist > 0.5) discard;

    // NOT smoothstep(0.5, 0.0, dist): a reversed smoothstep is undefined
    // behaviour in GLSL. Same curve, defined everywhere.
    float falloff = 1.0 - smoothstep(0.0, 0.5, dist);
    // The core runs to 3x the colour, well past the night grade's bloom
    // threshold, so every bulb blooms; the skirt stays under it.
    float core = pow(falloff, 4.0);
    gl_FragColor = vec4(vColor * (falloff + core * 2.0), vAlpha * falloff);
  }
`

export type TreeLightUniforms = {
  uTime: { value: number }
  uPulse: { value: number }
  uMotion: { value: number }
}

/** The one material every bulb on the tree is drawn with. */
export function createTreeLightMaterial(): ShaderMaterial & { uniforms: TreeLightUniforms } {
  const uniforms: TreeLightUniforms = {
    uTime: { value: 0 },
    uPulse: { value: 1 },
    uMotion: { value: 1 },
  }
  const material = new ShaderMaterial({
    name: 'raintree-ice-lights',
    vertexShader: treeLightVertexShader,
    fragmentShader: treeLightFragmentShader,
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
  return material as ShaderMaterial & { uniforms: TreeLightUniforms }
}

/** What the rest of the tree needs to know about this frame of the show. */
export type TreeLightFrame = {
  /** Seconds into the cycle. */
  cycle: number
  /** 0 ice blue .. 1 full flicker. */
  flicker: number
  phase: TreePhase
  /** The slow shared breath the bulbs ride on, ~0.86..1. */
  breathe: number
}

const ICE_CANOPY = new Color(ICE.mid)
const WASH = new Color(FLICKER_WASH)

/**
 * Advance the show to `nowMs` (server time). Writes uniforms only: no
 * allocation, nothing that touches the compiled program.
 *
 * `canopyTint`, if given, is set to the colour the canopy is washing the
 * leaves, the ground and the crown's shadow with this frame.
 */
export function updateTreeLights(
  uniforms: TreeLightUniforms,
  nowMs: number,
  night: number,
  motion: boolean,
  canopyTint?: Color,
): TreeLightFrame {
  const time = sharedTime(nowMs)
  const cycle = time % CYCLE_S
  const flicker = flickerWeight(cycle)
  const breathe = 0.93 + 0.07 * Math.sin(time * 0.9)
  uniforms.uTime.value = time
  uniforms.uMotion.value = motion ? 1 : 0
  uniforms.uPulse.value = breathe * (LIGHTS_DAY_LEVEL + (1 - LIGHTS_DAY_LEVEL) * night)
  if (canopyTint) canopyTint.copy(ICE_CANOPY).lerp(WASH, flicker * FLICKER_WASH_AMOUNT)
  return { cycle, flicker, phase: treePhase(cycle), breathe }
}
