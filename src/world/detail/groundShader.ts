/**
 * The ground, up close.
 *
 * THE PROBLEM. Every surface in `city/Terrain` is one flat albedo over a
 * polygon that can be two hundred metres across. From an aerial camera that is
 * fine -- fog, buildings and the crowd break it up. Standing on it at 1.7 m it
 * is the single most obvious piece of computer graphics in the frame: a lawn
 * the colour of one pixel, stretching to the horizon, with a hard straight
 * line where it meets the promenade.
 *
 * THE ARITHMETIC. The obvious fix is to scatter meshes -- patches of dirt,
 * decals, a thousand little quads. Terrain's ground fill is TWO triangles for
 * a 460 m square, and its grass fill is seven vertices; covering that at the
 * metre scale with geometry means tens of thousands of triangles and, worse,
 * either a draw call per patch or a merged buffer that has to be rebuilt
 * whenever anything moves. Done in the fragment shader instead it is ZERO new
 * triangles and ZERO new draw calls: the same six meshes Terrain already draws,
 * with a patched program. The cost is per-pixel arithmetic, which is the
 * resource a flat-shaded ground scene has most of.
 *
 * So: macro structure comes from one 256x256 baked field (see groundField.ts,
 * one texture fetch), and everything finer is three octaves of hash noise, the
 * top one faded out past 44 m where it would alias anyway. Measured
 * instruction count is around 90 ALU plus one fetch for a near fragment and
 * about 70 for a far one.
 *
 * WHAT IT DRAWS
 *   - metre-scale mottling, so no two square metres of lawn are the same;
 *   - bare trodden earth along the lines people actually walk;
 *   - sand coming up through the grass as the ground nears the water;
 *   - damp patches, and in the wettest of them standing water that goes
 *     glossy and catches the festival lights.
 *
 * NIGHT, MEASURED. Terrain's comment claims its night albedos land at 39-43%
 * display luminance. Re-measured end to end for this work -- daylight.ts' 23:00
 * keyframe, three's own light model, the linear grade and ACES in world/grade,
 * sRGB out -- grass is 38.6%, pitch 41.0% and sand 54.7%, so that comment is
 * right about those three and was STALE about the ground fill: the olive it
 * had been repainted to landed at 24.0% lit and 18.6% in shadow, not 43%, and
 * met the grass fill along a surveyed polygon edge in a visible 14.6-point
 * step. Terrain's night ground albedo has been lifted to 34.3% / 27.4% as part
 * of this work; its comment carries the measurement.
 *
 * This module only ever multiplies those albedos. Stack every darkening term
 * in here at its worst simultaneously -- the noise at its trough, full damp,
 * and a puddle on top -- and the darkest LAND fragment in the world measures
 * 24.6% with the key light on it and 20.7% in full shadow. That combination is
 * close to unreachable anyway, because the same noise octave that deepens the
 * damp also brightens the grain. The project's established black threshold is
 * 4%, and the survey's own water fills, which never pool, bottom out at 18.1%.
 * The brightest ground fragment reaches 0.55 linear radiance, under the bloom
 * pass's 0.75 threshold, so the ground itself never glows.
 *
 * NO NEW LIGHTS. The puddle sheen is an emissive term scaled by `night`, like
 * every other glow in this world.
 */

import { Color, MeshStandardMaterial, type IUniform } from 'three'
import { FIELD_CENTRE, FIELD_HALF, groundField } from './groundField'

/** Which of Terrain's fills this material is for. */
export type GroundKind = 'ground' | 'grass' | 'sand' | 'pitch' | 'water'

type Tuning = {
  /** Worn-earth colour the surface goes towards where people walk. */
  dry: string
  /** Colour the surface goes towards at the waterline. */
  sand: string
  /**
   * Amplitude of the 12 m, 2.4 m and 0.43 m noise octaves. The finest one is
   * the largest on purpose: it is faded out past 44 m, so it only ever shows
   * where the eye is close enough to want texture, and it is what stops the
   * ground two metres from your feet from being one colour.
   */
  grain: [number, number, number]
  /** How far the worn colour is allowed to take over, 0..1. */
  wear: number
  /** How much sand shows through at the waterline, 0..1. */
  sandMix: number
  /** How much damp ground darkens, 0..1. */
  wet: number
  /** Emissive lamp wash, before `night` scales it. */
  wash: number
}

/**
 * Per-surface tuning. The numbers that darken (`grain`, `wet`) are bounded
 * deliberately: see the luminance note at the top of the file.
 */
const TUNING: Record<GroundKind, Tuning> = {
  // Open ground between the festival and the water: the most walked-on
  // surface in the scene, so the most worn and the most varied.
  ground: {
    dry: '#9a8a68',
    sand: '#c4b38d',
    grain: [0.16, 0.12, 0.15],
    wear: 0.85,
    sandMix: 0.7,
    wet: 0.18,
    wash: 0.013,
  },
  grass: {
    dry: '#93855f',
    sand: '#bda986',
    grain: [0.2, 0.15, 0.17],
    wear: 0.9,
    sandMix: 0.45,
    wet: 0.22,
    wash: 0.013,
  },
  sand: {
    // Dry wind-blown sand above the tide line, damp grey-brown below it.
    dry: '#e2d2ae',
    sand: '#a8977a',
    grain: [0.12, 0.1, 0.13],
    wear: 0.5,
    sandMix: 0.85,
    wet: 0.24,
    wash: 0.012,
  },
  pitch: {
    dry: '#9c8f63',
    sand: '#bda986',
    grain: [0.12, 0.1, 0.12],
    wear: 0.8,
    sandMix: 0.25,
    wet: 0.18,
    wash: 0.012,
  },
  // The still water inside the survey polygons. Barely touched: marine/water
  // owns the festival channel and the open backwaters, and this only shows in
  // the small surveyed ponds, where all it needs is to stop being a flat tile.
  water: {
    dry: '#3f6f84',
    sand: '#4a7589',
    grain: [0.1, 0.07, 0.05],
    wear: 0,
    sandMix: 0,
    wet: 0,
    wash: 0.009,
  },
}

/** Sodium-lamp warmth, the same gel the walkway and the park use. */
const LAMP_WASH = '#ffb070'

const VERTEX_PARS = /* glsl */ `
varying vec3 vGroundW;
`

const FRAGMENT_PARS = /* glsl */ `
varying vec3 vGroundW;
uniform sampler2D uField;
uniform vec2 uFieldOrigin;
uniform float uFieldInv;
uniform float uNight;
uniform vec3 uDry;
uniform vec3 uSand;
uniform vec3 uWashColor;
uniform vec3 uGrain;
uniform float uWear;
uniform float uSandMix;
uniform float uWet;
uniform float uWash;

vec3 gGroundGlow = vec3(0.0);
float gGroundPool = 0.0;

// Hash and value noise. Deliberately arithmetic rather than a noise texture:
// a fetch costs bandwidth, which is the scarce thing on a mid-range phone,
// and this is already in the shader's registers.
float gHash(vec2 p) {
  vec3 p3 = fract(vec3(p.x, p.y, p.x) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float gNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(gHash(i), gHash(i + vec2(1.0, 0.0)), u.x),
    mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
`

const COLOR_GLSL = /* glsl */ `
#include <color_fragment>
{
  vec2 gp = vGroundW.xz;
  vec4 fld = texture2D(uField, clamp((gp - uFieldOrigin) * uFieldInv, 0.0, 1.0));

  // The finest octave is the one that aliases, and it is also the only one
  // that matters within a few metres of the eye. Past 44 m it is switched off
  // entirely, which is a branch every fragment of a distant triangle takes
  // the same way.
  float near = 1.0 - smoothstep(14.0, 44.0, distance(cameraPosition.xz, gp));
  float n0 = gNoise(gp * 0.085);
  float n1 = gNoise(gp * 0.42);
  float n2 = 0.5;
  if (near > 0.01) n2 = gNoise(gp * 2.3);

  float grain = (n0 - 0.5) * uGrain.x + (n1 - 0.5) * uGrain.y
    + (n2 - 0.5) * uGrain.z * near;
  vec3 albedo = diffuseColor.rgb * (1.0 + grain);

  // Trodden earth. The field is a smooth distance ramp; the noise added to it
  // before the smoothstep is what gives the worn strip a ragged edge instead
  // of an airbrushed one.
  float wear = clamp(fld.r * 1.15 + (n1 - 0.5) * 0.5 + (n0 - 0.5) * 0.34, 0.0, 1.0);
  wear = smoothstep(0.26, 0.74, wear) * uWear;
  albedo = mix(albedo, uDry * (1.0 + grain * 0.55), wear);

  // Sand coming up through the surface as the ground nears the water.
  float sand = smoothstep(0.12, 0.8, clamp(fld.g + (n1 - 0.5) * 0.3, 0.0, 1.0));
  albedo = mix(albedo, uSand * (1.0 + grain * 0.5), sand * uSandMix);

  // Damp ground, and standing water in the worst of it.
  float damp = clamp(fld.b + (n0 - 0.5) * 0.5 + (n1 - 0.5) * 0.22, 0.0, 1.0);
  // Only a surface that can hold water pools: uWet is zero for the survey's
  // own water fills, and standing water on water is nonsense.
  gGroundPool = smoothstep(0.80, 0.97, damp) * step(0.01, uWet);
  albedo *= 1.0 - uWet * smoothstep(0.52, 0.88, damp);
  albedo = mix(albedo, albedo * 0.72, gGroundPool);

  diffuseColor.rgb = albedo;

  // Lamp wash. An emissive floor, not a light: this world's rule is that
  // nothing after dusk may resolve to black, and a puddle is the one surface
  // that should visibly carry the festival's lights back to the eye.
  gGroundGlow = uWashColor * (uNight * uWash * (1.0 + 2.2 * gGroundPool));
}
`

export type GroundMaterial = {
  material: MeshStandardMaterial
  /** A uniform write, so the program is never recompiled. */
  setNight: (night: number) => void
}

/**
 * A MeshStandardMaterial that draws ground rather than paint.
 *
 * Patched rather than written from scratch, for the same reason city/facade.ts
 * gives: a bare ShaderMaterial would have to reimplement shadows, fog and the
 * ACES chain the project's luminance numbers are measured through, and get all
 * three exactly right.
 *
 * DO NOT add `#include <tonemapping_pars_fragment>` to anything in here. three
 * injects it into the fragment prefix of every non-raw material when tone
 * mapping is on; including it again redefines the tone-map functions, the
 * program silently fails to link, and the surface renders as nothing while
 * typecheck and build both stay green. That has cost this project a day once.
 */
export function createGroundMaterial(kind: GroundKind, color: Color): GroundMaterial {
  const tuning = TUNING[kind]
  const { texture } = groundField()

  const uniforms: Record<string, IUniform> = {
    uField: { value: texture },
    uFieldOrigin: {
      value: [FIELD_CENTRE[0] - FIELD_HALF, FIELD_CENTRE[1] - FIELD_HALF],
    },
    uFieldInv: { value: 1 / (FIELD_HALF * 2) },
    uNight: { value: 0 },
    uDry: { value: new Color(tuning.dry) },
    uSand: { value: new Color(tuning.sand) },
    uWashColor: { value: new Color(LAMP_WASH) },
    uGrain: { value: tuning.grain },
    uWear: { value: tuning.wear },
    uSandMix: { value: tuning.sandMix },
    uWet: { value: tuning.wet },
    uWash: { value: tuning.wash },
  }

  const material = new MeshStandardMaterial({
    color,
    roughness: kind === 'water' ? 0.4 : 1,
    metalness: kind === 'water' ? 0.12 : 0,
  })

  material.onBeforeCompile = (shader) => {
    for (const [name, uniform] of Object.entries(uniforms)) shader.uniforms[name] = uniform

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n  vGroundW = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      )

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <color_fragment>', COLOR_GLSL)
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\n  roughnessFactor = mix(roughnessFactor, 0.09, gGroundPool);',
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n  totalEmissiveRadiance += gGroundGlow;',
      )
  }

  // Without this the patched program shares a cache entry with every other
  // plain MeshStandardMaterial in the scene and the ground renders untouched.
  // One key for all five surfaces: they differ only in uniform values, so they
  // share a single compiled program.
  material.customProgramCacheKey = () => 'canary-ground-1'

  return {
    material,
    setNight: (night: number) => {
      uniforms.uNight.value = night
    },
  }
}
