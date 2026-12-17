/**
 * Light-streak reflections for the Marine Drive backwaters.
 *
 * At night the thing that makes water read as water is not the surface, it is
 * the column of light every shore lamp, bridge string and boat lantern throws
 * down it. A render-to-texture mirror pass would give geometrically correct
 * reflections and cost a second scene draw, which this scene cannot afford --
 * so the streaks are built analytically in the fragment shader from a small
 * set of reflector points instead.
 *
 * The model, per reflector, is the classic sun-glitter construction:
 *
 *   * the light sits at (L, hL); the eye at (C, hC). The light's mirror image
 *     is at (L, -hL), so the specular point S -- where a perfectly flat surface
 *     would put the reflection -- is where the eye-to-image line crosses y = 0,
 *     S = C + (L - C) * hC / (hC + hL).
 *   * ripples tilt the normal, which smears that point into a column running
 *     along the eye-light azimuth. So we build a local frame at S: `dir` points
 *     from the light towards the eye, `perp` across it, and fall off sharply
 *     across the column and slowly along it.
 *   * the column widens and lengthens with distance (far lights streak further,
 *     exactly as in the reference photographs).
 *   * the real surface slope shifts the column sideways, so it snakes; a shared
 *     high-frequency ripple field chops it into rungs so it shimmers rather
 *     than reading as a painted stripe.
 *
 * Known limits, stated plainly:
 *   * no occlusion. A streak passes under a boat hull or a bridge pier.
 *   * point sources only. A long lit facade has to be approximated with a few
 *     reflectors along it; it will not reflect as a continuous band.
 *   * it reflects the reflector list, nothing else. No geometry, no sky dome,
 *     no fireworks unless somebody feeds them in as reflectors.
 *   * monocular. The column is built towards the camera's ground position, so
 *     it is right for one eye; it is not stereo-correct.
 *   * the reflector count is baked into the shader as a #define, so changing
 *     how many reflectors there are recompiles the material. Moving them, or
 *     recolouring them, does not.
 */

import { Color, Vector3 } from 'three'

/** A shore light worth reflecting. */
export type Reflector = {
  x: number
  z: number
  /** Height above the water in metres. Clamped to a small minimum in-shader. */
  y: number
  /** CSS colour string. */
  color: string
  /** Relative brightness; scales the streak and decides who survives the cap. */
  intensity: number
}

/**
 * Hard ceiling on reflectors. Each one costs roughly a dozen ALU ops per
 * fragment and the water covers a lot of the frame, so this stays small.
 * Past it, `pickReflectors` keeps the brightest.
 */
export const MAX_REFLECTORS = 24

/** The brightest `limit` reflectors, in input order where brightness ties. */
export function pickReflectors(
  reflectors: readonly Reflector[],
  limit = MAX_REFLECTORS,
): Reflector[] {
  if (reflectors.length <= limit) return [...reflectors]
  return [...reflectors]
    .map((r, i) => ({ r, i }))
    .sort((a, b) => b.r.intensity - a.r.intensity || a.i - b.i)
    .slice(0, limit)
    .sort((a, b) => a.i - b.i)
    .map((entry) => entry.r)
}

export type PackedReflectors = {
  /** How many reflectors the shader was compiled for. */
  count: number
  /** vec3[count] of world position, y = height above water. */
  positions: Vector3[]
  /** vec3[count] of linear colour premultiplied by intensity. */
  colors: Vector3[]
}

/**
 * Lays reflectors out as the two vec3 arrays the shader wants.
 *
 * `new Color(css)` already lands in working (linear) space under r3f, which
 * turns ColorManagement on, so the premultiplied intensity here is a linear
 * radiance scale and adds correctly in the shader.
 */
export function packReflectors(reflectors: readonly Reflector[]): PackedReflectors {
  const scratch = new Color()
  return {
    count: reflectors.length,
    positions: reflectors.map((r) => new Vector3(r.x, r.y, r.z)),
    colors: reflectors.map((r) => {
      scratch.set(r.color)
      const k = Math.max(r.intensity, 0)
      return new Vector3(scratch.r * k, scratch.g * k, scratch.b * k)
    }),
  }
}

/**
 * The GLSL half. `count` is baked in as an array size so the loop unrolls to
 * exactly the reflectors that exist -- no dynamic loop bound, which GLSL ES
 * 1.00 does not reliably allow anyway.
 */
export function reflectionsGlsl(count: number): string {
  const n = Math.max(0, Math.min(count, MAX_REFLECTORS))
  if (n === 0) {
    return /* glsl */ `
      vec3 canaryReflections(vec3 worldPos, vec2 slope, vec3 camPos, float t) {
        return vec3(0.0);
      }
    `
  }
  return /* glsl */ `
    #define CANARY_REFLECTORS ${n}

    uniform vec3 uReflectorPos[CANARY_REFLECTORS];
    uniform vec3 uReflectorColor[CANARY_REFLECTORS];
    uniform float uReflectionStrength;
    uniform float uStreakLength;
    uniform float uStreakWidth;
    /**
     * Hard ceiling on streak length in metres. The basin here is only a couple
     * of hundred metres across, so a column has to die out well before it would
     * leave the water -- otherwise it reads as running to infinity rather than
     * terminating against the far bank.
     */
    uniform float uStreakMax;

    /**
     * Shared chop field. Every streak breaks on the same ripples, which is what
     * you actually see -- the rungs line up across the whole water surface.
     * Returns roughly [0.38, 1.0]: never fully dark, so columns stay continuous.
     */
    float canaryRippleBreakup(vec2 p, float t) {
      float a = sin(p.x * 0.63 + p.y * 0.29 + t * 1.45);
      float b = sin(p.y * 0.91 - p.x * 0.23 - t * 1.07);
      float c = sin((p.x + p.y) * 1.53 + t * 2.15);
      float f = clamp(0.5 + 0.30 * a + 0.22 * b + 0.15 * c, 0.0, 1.0);
      return 0.38 + 0.62 * f;
    }

    vec3 canaryReflections(vec3 worldPos, vec2 slope, vec3 camPos, float t) {
      vec2 P = worldPos.xz;
      vec2 C = camPos.xz;
      float hC = max(camPos.y, 1.5);

      vec3 acc = vec3(0.0);

      for (int i = 0; i < CANARY_REFLECTORS; i++) {
        vec3 R = uReflectorPos[i];
        vec2 L = R.xz;
        float hL = max(R.y, 0.6);

        vec2 toCam = C - L;
        float camDist = max(length(toCam), 0.001);
        vec2 dir = toCam / camDist;
        vec2 perp = vec2(-dir.y, dir.x);

        // Where a mirror-flat surface would put the reflection.
        vec2 S = C + (L - C) * (hC / (hC + hL));
        vec2 d = P - S;

        float along = dot(d, dir);
        float across = dot(d, perp);

        // Ripple slope shifts the apparent reflection sideways, so the column
        // snakes instead of running dead straight.
        across += dot(slope, perp) * (hL + hC) * 1.7;

        // Longer the further the light is -- the "streaks stretch with
        // distance" behaviour in the reference. Width is tied to the length
        // rather than to camera distance, so a far light gives a long thin
        // column instead of a broad smear: the aspect is what reads as a
        // reflection at all.
        float len = min(uStreakLength * (0.45 * (hL + hC) + 0.10 * camDist), uStreakMax);
        float wid = uStreakWidth * (0.35 + 0.05 * sqrt(len) + 0.020 * abs(along));

        // Asymmetric: most of the column lies between the light and the eye.
        float a = along >= 0.0 ? along / len : along / (len * 0.42);
        float reach = exp(-a * a * 0.85);
        float band = exp(-(across * across) / (2.0 * wid * wid));

        // A soft core right at the specular point, so the foot of the streak
        // reads as a glow and not only as the brightest part of a line. Kept
        // small: an earlier version grew it with camera distance and from an
        // aerial view it became an eight-metre blob per lamp, which washed the
        // whole surface out.
        float coreR = min(0.6 + 0.008 * camDist, 3.0);
        float core = exp(-dot(d, d) / (2.0 * coreR * coreR));

        acc += uReflectorColor[i] * (band * reach + core * 0.35);
      }

      acc *= canaryRippleBreakup(P, t) * uReflectionStrength;

      // Roll off rather than clip, so a cluster of lamps does not burn a white
      // hole in the water.
      return vec3(1.0) - exp(-acc);
    }
  `
}
