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
  /**
   * WORLD y, not height above the water.
   *
   * It used to be height-above-water, and that only worked while the water sat
   * at y = 0. The scene mounts it at a `level`, the promenade is a couple of
   * metres above that, and every caller was quietly computing a height against
   * the wrong plane. The shader is given the level as a uniform and subtracts
   * it here, so a caller supplies the world position it already has.
   */
  y: number
  /** CSS colour string. */
  color: string
  /** Relative brightness; scales the streak and decides who survives the cap. */
  intensity: number
}

/**
 * Hard ceiling on reflectors. Each one costs roughly a dozen ALU ops per
 * fragment and the water covers a lot of the frame, so this stays small.
 * Past it, `pickReflectors` keeps the brightest and `selectReflectors` the
 * ones that actually matter from where the camera is standing.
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

/**
 * How a light's streak is scored when there are more lights than slots.
 *
 * Brightness alone is the wrong rule once the promenade is lit: seventy globes
 * all carry the same intensity, so a brightness sort keeps whichever seventy
 * came first and the visitor standing under lamp forty sees no reflection at
 * all from the lamp beside them. The streak the eye is actually looking for is
 * the one running from the NEAREST lights towards its own feet, so distance
 * from the camera dominates and intensity breaks the tie.
 *
 * The falloff is quadratic with a 70 m knee: at 70 m a light scores a quarter
 * of what it would underfoot, which is about where a 5 m lamp's column stops
 * being a column and starts being a dot.
 */
const SELECT_KNEE = 70

/** Scratch for `selectReflectors`, so picking allocates nothing per frame. */
const selectScores = new Float64Array(MAX_REFLECTORS)

/**
 * Fills `out[0..limit)` with the reflectors worth drawing from (camX, camZ),
 * best first, and returns how many were written. Slots past the return value
 * are left untouched -- the caller blacks them out.
 *
 * Linear in the pool with a `limit`-deep insertion, so a 150-light promenade
 * costs a few thousand comparisons a frame and no allocation at all.
 */
export function selectReflectors(
  pool: readonly Reflector[],
  camX: number,
  camZ: number,
  limit: number,
  out: (Reflector | null)[],
): number {
  const cap = Math.max(0, Math.min(limit, MAX_REFLECTORS))
  let filled = 0
  if (cap === 0) return 0

  for (const reflector of pool) {
    const intensity = reflector.intensity
    if (!(intensity > 0)) continue
    const dx = reflector.x - camX
    const dz = reflector.z - camZ
    const distSq = dx * dx + dz * dz
    if (!Number.isFinite(distSq)) continue
    const score = intensity / (1 + distSq / (SELECT_KNEE * SELECT_KNEE))

    // Where does it belong? Nothing to do if it cannot beat the weakest kept.
    if (filled === cap && score <= selectScores[cap - 1]) continue
    let at = filled < cap ? filled : cap - 1
    while (at > 0 && selectScores[at - 1] < score) {
      selectScores[at] = selectScores[at - 1]
      out[at] = out[at - 1]
      at--
    }
    selectScores[at] = score
    out[at] = reflector
    if (filled < cap) filled++
  }

  return filled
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
    /** World y of still water. Reflector and camera heights are measured off it. */
    uniform float uWaterLevel;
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
    float canaryRippleBreakup(vec2 p, float t, float near) {
      float a = sin(p.x * 0.63 + p.y * 0.29 + t * 1.45);
      float b = sin(p.y * 0.91 - p.x * 0.23 - t * 1.07);
      float c = sin((p.x + p.y) * 1.53 + t * 2.15);
      float f = clamp(0.5 + 0.30 * a + 0.22 * b + 0.15 * c, 0.0, 1.0);
      // Those three have 4-10 m wavelengths, which is the right rung pitch for
      // a column seen from the air and far too coarse for one seen from the
      // bank: from 1.7 m the water three metres out breaks up every 20-30 cm.
      // 'near' fades a finer octave in close, where the mesh and the eye can
      // both resolve it, and out again before it starts to alias.
      float g = sin(p.x * 5.3 - p.y * 3.1 + t * 3.4) * sin(p.y * 4.1 + p.x * 2.2 - t * 2.6);
      f = clamp(f + g * 0.26 * near, 0.0, 1.0);
      return 0.38 + 0.62 * f;
    }

    vec3 canaryReflections(vec3 worldPos, vec2 slope, vec3 camPos, float t) {
      vec2 P = worldPos.xz;
      vec2 C = camPos.xz;
      // Heights above the WATER, not above the world origin. At eye level the
      // difference is most of the number: standing on a promenade 2.4 m over
      // the backwaters, a camera at world y 1.7 is 4.1 m up, and treating it as
      // 1.7 put every specular point in the wrong place.
      float hC = max(camPos.y - uWaterLevel, 0.35);

      vec3 acc = vec3(0.0);

      for (int i = 0; i < CANARY_REFLECTORS; i++) {
        vec3 R = uReflectorPos[i];
        vec2 L = R.xz;
        float hL = max(R.y - uWaterLevel, 0.35);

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
        //
        // The distance term was 0.10 and the height term 0.45, which is right
        // for an aerial frame and much too short at eye level: standing on the
        // bank, a lamp 30 m away gave a 6 m stub sitting out in the middle of
        // the water instead of a column running in to the wall under your feet.
        // The glitter path stretches as the grazing angle closes, so both terms
        // are up and the length now reaches the viewer rather than stopping
        // short of them. uStreakMax still terminates it against the far bank.
        float len = min(uStreakLength * (0.95 * (hL + hC) + 0.34 * camDist), uStreakMax);
        float wid = uStreakWidth * (0.32 + 0.05 * sqrt(len) + 0.018 * abs(along));

        // Asymmetric: most of the column lies between the light and the eye.
        float a = along >= 0.0 ? along / len : along / (len * 0.30);
        float reach = exp(-a * a * 0.85);
        float band = exp(-(across * across) / (2.0 * wid * wid));

        // A far lamp throws a column you cannot resolve, and twenty of them
        // throw a wash. Roll the whole contribution off with range so distance
        // thins the water out instead of flattening it.
        float range = exp(-camDist * 0.0042);

        // A soft core right at the specular point, so the foot of the streak
        // reads as a glow and not only as the brightest part of a line. Kept
        // small: an earlier version grew it with camera distance and from an
        // aerial view it became an eight-metre blob per lamp, which washed the
        // whole surface out.
        float coreR = min(0.6 + 0.008 * camDist, 3.0);
        float core = exp(-dot(d, d) / (2.0 * coreR * coreR));

        // A second, much tighter band inside the first. One Gaussian gives a
        // soft smear; a photograph of a lamp on water has a hard bright spine
        // with a soft flare either side, and at 1.7 m that spine is the thing
        // the eye reads as "reflection" rather than "glow on the water".
        float spine = exp(-(across * across) / (2.0 * wid * wid * 0.09)) * reach;

        acc += uReflectorColor[i] * (band * reach + spine * 0.55 + core * 0.35) * range;
      }

      // How close this fragment is to the eye, 1 underfoot and 0 past 60 m.
      float nearness = 1.0 - smoothstep(6.0, 60.0, distance(P, C));
      acc *= canaryRippleBreakup(P, t, nearness) * uReflectionStrength;

      // Roll off rather than clip, so a cluster of lamps does not burn a white
      // hole in the water.
      return vec3(1.0) - exp(-acc);
    }
  `
}
