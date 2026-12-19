import {
  Color,
  DoubleSide,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  Vector3,
  type BufferGeometry,
} from 'three'
import type { BeatState } from './beat'
import type { WallSpill } from './djLights'

/**
 * The big LED video wall behind the Veli Ground decks.
 *
 * This is the brightest thing in this corner of the night and the reason the
 * whole rig reads as a concert rather than a PA on a trestle. It is ONE plane,
 * ONE shader and ONE draw call: the colour field, the IMAG shot of the
 * performer, the beat bars, the panel seams, the dead tile and the strobe
 * whiteout are all composited in the fragment shader.
 *
 * WHY a shader and not a video texture or a canvas: a canvas redraw per frame
 * at this size is a main-thread upload every frame, and a video element is a
 * network asset plus a decode. The content here is generated from the beat
 * clock, so it is free, it is deterministic, and it lands on exactly the same
 * grid as the lights.
 *
 * WHY no real light comes out of it: the scene's light budget is one point
 * light for this whole module. Instead the wall publishes `color` and `level`
 * every frame; `djLights` turns those into an additive ground wash and a pair
 * of haloes, `DjSetup` feeds them into the rig's own spill shader, and the one
 * point light takes its hue partly from here. The wall therefore tints the
 * truss, the deck and the front of the crowd without costing a light.
 *
 * Geometry is authored in rig-local space: the plane faces +x, which is east,
 * towards the tree and the dance floor.
 */

/* ----------------------------------------------------------- physical --- */

/** Metres. 13.2 x 7.2 m is 26 x 14 half-metre panels — a real festival wall. */
export const WALL_WIDTH = 13.2
export const WALL_HEIGHT = 7.2
/**
 * Height of the bottom hem above the grass. Clears the shrunk tarpaulin banner
 * below it (top hem at 3.4 m) and leaves the DJ silhouetted against the bottom
 * of the picture rather than lost in front of it.
 */
export const WALL_BOTTOM = 3.6
/** Rig-local x of the wall face. The towers hide behind it; see DjSetup. */
export const WALL_X = -1.58
/** Centre height, which is where the haloes and the spill term are anchored. */
export const WALL_CENTRE_Y = WALL_BOTTOM + WALL_HEIGHT / 2

/** Physical LED panels are 500 mm square. */
const PANELS_X = Math.round(WALL_WIDTH * 2)
const PANELS_Y = Math.round(WALL_HEIGHT * 2)
/** Pixels drawn per panel. Real P3 tiles are 166²; 12 is plenty at this range. */
const PIXELS_PER_PANEL = 12

/* ----------------------------------------------------------- palette --- */

/**
 * Early in the evening the wall runs a cool blue holding slide; by the peak it
 * is the blue-and-magenta the reference photograph is built around. Both pairs
 * are deliberately saturated — a tasteful wall is an unlit wall.
 */
const FIELD_A_EARLY = '#101f63'
const FIELD_B_EARLY = '#2f58c4'
const FIELD_A_PEAK = '#1a35d8'
const FIELD_B_PEAK = '#e31f9c'
/** Rim light on the performer and the colour of the beat bars. */
const HOT_EARLY = '#bcd8ff'
const HOT_PEAK = '#ffd4f2'

/* ----------------------------------------------------------- shaders --- */

const vertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

/**
 * The picture. Read it in four layers, bottom to top:
 *
 *  1. a colour field of three drifting sine waves,
 *  2. an IMAG shot of the performer, built as a 2D signed-distance figure and
 *     lit as a backlit silhouette with a hot rim — which is what a camera
 *     pointed at somebody standing in front of their own rig actually gets,
 *  3. broadcast furniture: a spectrum strip along the bottom hem and a trigger
 *     line that falls through the picture on the downbeat,
 *  4. the panel itself: the LED dot mask, the 500 mm seams, one dead tile and
 *     the strobe whiteout.
 *
 * The shot cuts every two bars — zoom, framing and mirror all come from a hash
 * of the shot index, so the cut is on the grid and the same on every reload.
 */
const fragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uBeats;
  uniform float uBarPhase;
  uniform float uPunch;
  uniform float uAccent;
  uniform float uEnergy;
  uniform float uNight;
  uniform float uStrobe;
  uniform float uAspect;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uHot;
  uniform vec2 uPixels;

  varying vec2 vUv;

  float hash11(float n) {
    return fract(sin(n * 127.1) * 43758.5453123);
  }

  float hash21(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  /** Distance to a capsule: the only primitive the figure is built from. */
  float sdSeg(vec2 p, vec2 a, vec2 b, float r) {
    vec2 pa = p - a;
    vec2 ba = b - a;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
    return length(pa - ba * h) - r;
  }

  void main() {
    // Quantise to the LED pixel grid first, so every layer below is drawn at
    // panel resolution rather than screen resolution.
    vec2 grid = vUv * uPixels;
    vec2 cell = floor(grid);
    vec2 within = fract(grid) - 0.5;
    vec2 p = (cell + 0.5) / uPixels;

    /* --- 1. colour field ------------------------------------------------ */
    float wave =
      sin(p.x * 7.0 + uTime * 0.8) * 0.5 +
      sin((p.x + p.y) * 5.0 - uTime * 1.3) * 0.3 +
      sin(p.y * 9.0 + uTime * 0.55) * 0.2;
    vec3 colour = mix(uColorA, uColorB, clamp(0.5 + 0.5 * wave, 0.0, 1.0));
    colour *= 0.55 + 0.45 * uEnergy + 0.25 * uPunch;

    /* --- 2. the performer ----------------------------------------------- */
    float shotId = floor(uBeats / 8.0);
    float zoom = mix(0.98, 2.70, hash11(shotId * 1.7 + 0.3));
    float mirror = hash11(shotId * 3.9 + 5.0) > 0.5 ? -1.0 : 1.0;
    // As the shot tightens the camera rides up the body to the head, which is
    // what an operator does; a zoom that stays on the hips reads as a bug.
    float tight = (zoom - 0.98) / 1.72;
    vec2 focus = vec2(0.02 * sin(uTime * 0.31), mix(0.50, 0.86, tight));

    vec2 fp = focus + vec2((p.x - 0.5) * uAspect * mirror, p.y - 0.5) / zoom;

    float pump = pow(clamp(uPunch, 0.0, 1.0), 0.7);
    float swing = sin(uTime * 2.1);

    vec2 hip = vec2(0.0, 0.470 + 0.012 * pump);
    vec2 chest = vec2(0.0, 0.700 + 0.012 * pump);
    vec2 neck = vec2(0.0, 0.800);
    vec2 head = vec2(0.0, 0.876 + 0.010 * pump);
    vec2 shoulderR = vec2(0.082, 0.775);
    vec2 shoulderL = vec2(-0.082, 0.775);
    // Right arm thrown overhead and pumping on the kick.
    vec2 elbowR = shoulderR + vec2(0.085 + 0.020 * swing, 0.115);
    vec2 handR = elbowR + vec2(0.030 + 0.030 * swing, 0.170 + 0.035 * pump);
    // Left hand holds the mic up at the mouth.
    vec2 elbowL = shoulderL + vec2(-0.062, -0.120);
    vec2 handL = vec2(-0.028, 0.845);
    vec2 kneeR = vec2(0.055, 0.250);
    vec2 kneeL = vec2(-0.055, 0.250);

    float d = 1e3;
    d = min(d, sdSeg(fp, hip, chest, 0.072));
    d = min(d, sdSeg(fp, chest, neck, 0.055));
    d = min(d, length(fp - head) - 0.062);
    d = min(d, sdSeg(fp, shoulderL, shoulderR, 0.040));
    d = min(d, sdSeg(fp, shoulderR, elbowR, 0.026));
    d = min(d, sdSeg(fp, elbowR, handR, 0.022));
    d = min(d, sdSeg(fp, shoulderL, elbowL, 0.026));
    d = min(d, sdSeg(fp, elbowL, handL, 0.022));
    d = min(d, sdSeg(fp, hip + vec2(0.045, 0.0), kneeR, 0.040));
    d = min(d, sdSeg(fp, kneeR, vec2(0.075, 0.015), 0.032));
    d = min(d, sdSeg(fp, hip + vec2(-0.045, 0.0), kneeL, 0.040));
    d = min(d, sdSeg(fp, kneeL, vec2(-0.085, 0.015), 0.032));
    d = min(d, sdSeg(fp, handL, handL + vec2(0.012, -0.034), 0.012));

    // Backlit: the body goes nearly black against the field and the edge burns.
// REVERSED SMOOTHSTEP, FIXED. smoothstep(hi, lo, x) is UNDEFINED in GLSL --
    // the spec says results are undefined when edge0 >= edge1 -- and only works
    // because most drivers happen to compute the ratio anyway. The well-defined
    // spelling is 1.0 - smoothstep(lo, hi, x), which is ALGEBRAICALLY IDENTICAL:
    // with u = (x-lo)/(hi-lo) and t = 1-u, t*t*(3-2t) == 1 - u*u*(3-2u).
    // A portability fix with no visual change, not a retune.
    // NOTE: no backticks in here. This comment lives inside a GLSL template
    // literal, and a backtick ends the string and breaks the build.
    float inside = 1.0 - smoothstep(-0.004, 0.004, d);
    float rim = 1.0 - smoothstep(0.0, 0.030, abs(d + 0.004));
    colour = mix(colour, vec3(0.020, 0.014, 0.045), inside);
    colour += uHot * rim * (0.75 + 0.70 * pump);

    /* --- 3. broadcast furniture ----------------------------------------- */
    float barIndex = floor(p.x * 48.0);
    float barSeed = hash11(barIndex + floor(uBeats) * 3.13);
    float barLevel =
      0.016 + 0.105 * barSeed * mix(0.30, 1.0, uEnergy) * pow(clamp(uPunch, 0.0, 1.0), 0.5);
    colour += uHot * step(p.y, barLevel) * 0.55;

    colour += (1.0 - smoothstep(0.0, 0.055, abs(p.y - (1.0 - uBarPhase)))) * uAccent * 0.45;

    /* --- 4. the panel ---------------------------------------------------- */
    float deadTile = hash21(floor(p * vec2(${PANELS_X}.0, ${PANELS_Y}.0)) + floor(uTime * 0.37));
    colour *= 0.92 + 0.08 * step(0.03, deadTile);
    colour = mix(colour, vec3(1.0, 0.96, 1.0), clamp(uStrobe, 0.0, 1.0) * 0.75);

    float dotMask = 1.0 - smoothstep(0.24, 0.50, length(within));
    float seamX = step(0.06, fract(vUv.x * ${PANELS_X}.0));
    float seamY = step(0.06, fract(vUv.y * ${PANELS_Y}.0));
    float mask = dotMask * seamX * seamY;

    // Deliberately over 1.0 at the peak: the material is not tone mapped, so
    // the hot parts of the picture clip to white the way a real wall does on
    // camera. This is what makes it the brightest thing in the frame.
    float gain = (0.30 + 0.70 * uNight) * (1.25 + 1.05 * uEnergy);
    vec3 lit = colour * mask * gain;

    // A little black between the dots so the wall still reads as a wall by day.
    lit += vec3(0.012, 0.013, 0.020) * (1.0 - uNight);

    gl_FragColor = vec4(lit, 1.0);
  }
`

/* -------------------------------------------------------------- rig --- */

export type VideoWallOptions = {
  width?: number
  height?: number
}

/**
 * The uniforms the rig's own standard material reads to pick up the wall's
 * spill. They live here, next to the thing that writes them, so that nothing in
 * the React tree has to reach in and mutate them every frame.
 */
export type RigSpillUniforms = {
  uWallColor: { value: Color }
  uWallLevel: { value: number }
  uWallCentre: { value: Vector3 }
}

export type VideoWall = {
  /** Mount with `<primitive object={wall.mesh} />`. One draw call. */
  mesh: Mesh
  /**
   * What the wall is throwing, for `djLights`. Colour and level are rewritten
   * in place by `update`; the geometry fields never change.
   */
  spill: WallSpill
  /** Hand these to the rig material's `onBeforeCompile`. See DjSetup. */
  rigSpillUniforms: RigSpillUniforms
  update(beat: BeatState, night: number, phase: number): void
  dispose(): void
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

export function createVideoWall(options: VideoWallOptions = {}): VideoWall {
  const width = options.width ?? WALL_WIDTH
  const height = options.height ?? WALL_HEIGHT

  const geometry: BufferGeometry = new PlaneGeometry(width, height)
  // Authored in XY facing +z; stand it up facing +x, at the dance floor.
  geometry.rotateY(Math.PI / 2)

  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    side: DoubleSide,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uBeats: { value: 0 },
      uBarPhase: { value: 0 },
      uPunch: { value: 0 },
      uAccent: { value: 0 },
      uEnergy: { value: 0 },
      uNight: { value: 1 },
      uStrobe: { value: 0 },
      uAspect: { value: width / height },
      uColorA: { value: new Color(FIELD_A_EARLY) },
      uColorB: { value: new Color(FIELD_B_EARLY) },
      uHot: { value: new Color(HOT_EARLY) },
      uPixels: { value: new Vector2(PANELS_X * PIXELS_PER_PANEL, PANELS_Y * PIXELS_PER_PANEL) },
    },
  })

  const mesh = new Mesh(geometry, material)
  mesh.name = 'veli-dj-video-wall'
  // A 13 m emissive plane has no business in the shadow map, and it is never
  // in shadow itself.
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.frustumCulled = false

  // Scratch colours, allocated once. `update` runs every frame.
  const earlyA = new Color(FIELD_A_EARLY)
  const peakA = new Color(FIELD_A_PEAK)
  const earlyB = new Color(FIELD_B_EARLY)
  const peakB = new Color(FIELD_B_PEAK)
  const earlyHot = new Color(HOT_EARLY)
  const peakHot = new Color(HOT_PEAK)
  const average = new Color()

  const spill: WallSpill = {
    color: average,
    level: 0,
    x: WALL_X,
    centreY: WALL_CENTRE_Y,
    halfWidth: width / 2,
    halfHeight: height / 2,
  }

  const rigSpillUniforms: RigSpillUniforms = {
    uWallColor: { value: new Color(FIELD_B_EARLY) },
    uWallLevel: { value: 0 },
    uWallCentre: { value: new Vector3(WALL_X, WALL_CENTRE_Y, 0) },
  }

  const wall: VideoWall = {
    mesh,
    spill,
    rigSpillUniforms,

    update(beat, night, phase) {
      const u = material.uniforms
      // Seconds recovered from the beat grid, not from the render clock, so the
      // picture stays locked to the music as the tempo climbs.
      u.uTime.value = (beat.beats * 60) / beat.bpm
      u.uBeats.value = beat.beats
      u.uBarPhase.value = beat.barPhase
      u.uPunch.value = beat.punch
      u.uAccent.value = beat.accent
      u.uEnergy.value = beat.energy
      u.uNight.value = night
      u.uStrobe.value = beat.strobe ? 1 : 0

      const t = clamp01(phase)
      ;(u.uColorA.value as Color).copy(earlyA).lerp(peakA, t)
      ;(u.uColorB.value as Color).copy(earlyB).lerp(peakB, t)
      ;(u.uHot.value as Color).copy(earlyHot).lerp(peakHot, t)

      // What the wall is throwing, for the spill shader, the haloes and the one
      // real light: the mean of the two field colours, pulled towards the rim
      // colour on a hit because that is when the picture is mostly white.
      average
        .copy(u.uColorA.value as Color)
        .lerp(u.uColorB.value as Color, 0.5)
        .lerp(u.uHot.value as Color, 0.25 + 0.45 * beat.punch)
      spill.level =
        night *
        (0.30 + 0.70 * beat.energy) *
        (0.55 + 0.45 * beat.punch + (beat.strobe ? 0.9 : 0))

      // Push the same two numbers into the rig material. Doing it here keeps
      // every per-frame write to a memoised object inside this module instead
      // of in a React frame callback.
      rigSpillUniforms.uWallColor.value.copy(average)
      rigSpillUniforms.uWallLevel.value = spill.level
    },

    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }

  return wall
}
