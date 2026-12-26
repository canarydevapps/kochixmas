/**
 * The big LED wall upstage of the band.
 *
 * It is one plane, one shader, one draw call. Everything the wall ever shows —
 * the colour field, the beat-reactive bars, the panel seams and the text — is
 * composited in the fragment shader, so changing the message costs a canvas
 * redraw and nothing else.
 *
 * WHY an imperative builder instead of a component: the wall is driven every
 * frame from the same place as the lights and has no React state of its own.
 * Returning a plain `{ mesh, update, setMessage }` keeps it mountable with
 * `<primitive />` and callable from a single `useFrame` in Stage.tsx, instead
 * of adding another subscriber and another set of ref hops.
 */

import {
  CanvasTexture,
  Color,
  DoubleSide,
  LinearFilter,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  type Texture,
} from 'three'
import type { BeatState } from './beatClock'
import type { LightingPreset } from './programme'
import { MALAYALAM_FONTS } from '../../lib/malayalamText'

/** Physical LED panels are 500 mm square; a 7 × 4 m wall is 14 × 8 of them. */
const PANELS_X = 14
const PANELS_Y = 8
/** Pixels we actually draw per panel. Real P3 panels are 166²; 16 is plenty here. */
const PIXELS_PER_PANEL = 16

const TEXT_CANVAS_WIDTH = 1024
const TEXT_CANVAS_HEIGHT = 512

/**
 * Where the wall samples its text texture, as GLSL. Kept beside
 * `ledTextSampleUv` (its TypeScript twin) so a test can hold the two to the
 * same rule: the canvas's top-left corner shows at the wall's top-left as the
 * audience sees it (local +z side, u = 0 on their left), and from behind the
 * wall the text still reads left to right instead of mirrored.
 *
 * The CanvasTexture keeps three's default `flipY = true`, so texture v = 1 is
 * already the canvas's TOP row: sample at the wall's own v, never 1 - v.
 */
export const LED_TEXT_UV_GLSL = 'vec2(gl_FrontFacing ? uvCell.x : 1.0 - uvCell.x, uvCell.y)'

/**
 * The TypeScript twin of `LED_TEXT_UV_GLSL`: for a point on the wall (its
 * plane UV, u right / v up as seen from the front) returns the CANVAS point
 * drawn there, as fractions with x right and y DOWN (canvas convention).
 */
export function ledTextSampleUv(
  u: number,
  v: number,
  frontFacing: boolean,
  textureFlipY = true,
): { canvasX: number; canvasY: number } {
  const sampleU = frontFacing ? u : 1 - u
  const sampleV = v
  // With flipY, texture v = 1 is the canvas's first (top) row.
  return { canvasX: sampleU, canvasY: textureFlipY ? 1 - sampleV : sampleV }
}

const vertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uBeat;
  uniform float uBarPhase;
  uniform float uPulse;
  uniform float uBarPulse;
  uniform float uEnergy;
  uniform float uNight;
  uniform float uStrobe;
  uniform float uTextStrength;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uTextColor;
  uniform vec2 uPixels;
  uniform sampler2D uText;

  varying vec2 vUv;

  float hash11(float n) {
    return fract(sin(n * 127.1) * 43758.5453123);
  }

  float hash21(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  void main() {
    // Quantise to the LED pixel grid, then shade the dot inside each cell so
    // the wall reads as emitters with gaps rather than a flat video plane.
    vec2 grid = vUv * uPixels;
    vec2 cell = floor(grid);
    vec2 within = fract(grid) - 0.5;
    vec2 uvCell = (cell + 0.5) / uPixels;

    // --- colour field: two drifting diagonal waves, hue swapped on the bar ---
    float wave =
      sin(uvCell.x * 9.0 + uTime * 0.9) * 0.5 +
      sin((uvCell.x + uvCell.y) * 6.0 - uTime * 1.4) * 0.3 +
      sin(uvCell.y * 11.0 + uTime * 0.6) * 0.2;
    float field = 0.5 + 0.5 * wave;
    vec3 colour = mix(uColorA, uColorB, clamp(field, 0.0, 1.0));

    // --- beat bars rising from the bottom, one per 3 LED columns ---
    float barIndex = floor(uvCell.x * (uPixels.x / 3.0));
    float seed = hash11(barIndex + floor(uBeat) * 3.13);
    float barLevel =
      0.12 +
      0.70 * seed * mix(0.25, 1.0, uEnergy) * pow(uPulse, 0.55) +
      0.14 * sin(uTime * 3.0 + barIndex);
    float bar = step(uvCell.y, barLevel);
    colour = mix(colour, mix(vec3(1.0, 0.95, 0.72), colour * 2.0, 0.35), bar * 0.55);

    // --- a horizontal sweep line on every downbeat, like a video trigger ---
// REVERSED SMOOTHSTEP, FIXED. smoothstep(hi, lo, x) is UNDEFINED in GLSL --
    // the spec says results are undefined when edge0 >= edge1 -- and only works
    // because most drivers happen to compute the ratio anyway. The well-defined
    // spelling is 1.0 - smoothstep(lo, hi, x), which is ALGEBRAICALLY IDENTICAL:
    // with u = (x-lo)/(hi-lo) and t = 1-u, t*t*(3-2t) == 1 - u*u*(3-2u).
    // A portability fix with no visual change, not a retune.
    // NOTE: no backticks in here. This comment lives inside a GLSL template
    // literal, and a backtick ends the string and breaks the build.
    float sweep = 1.0 - smoothstep(0.0, 0.08, abs(uvCell.y - (1.0 - uBarPhase)));
    colour += sweep * uBarPulse * 0.6 * mix(0.3, 1.0, uEnergy);

    // --- random panel flicker, because real walls always have one bad tile ---
    float panelFlicker = hash21(floor(uvCell * vec2(14.0, 8.0)) + floor(uTime * 0.37));
    colour *= 0.9 + 0.1 * step(0.03, panelFlicker);

    // --- text, sampled at full resolution then snapped to the pixel grid ---
    // UPSIDE-DOWN TEXT, FIXED (2026-12-25, the owner from the band-stage
    // audience: "write this correctly, not rotated"). This used to sample at
    // (x, 1 - y), but a CanvasTexture already has flipY on, so v = 1 is the
    // canvas top: the extra flip stood every message on its head. See
    // ledTextSampleUv() in this file, which mirrors this line and is tested.
    // The back face swaps u, so the wall reads from behind too.
    float glyph = texture2D(uText, ${LED_TEXT_UV_GLSL}).a;
    glyph *= uTextStrength;
    colour = mix(colour * 0.35, uTextColor * 1.6, clamp(glyph, 0.0, 1.0));

    // --- LED dot mask and the dark seam between panels ---
    float dotMask = 1.0 - smoothstep(0.22, 0.48, length(within));
    float seamX = step(0.045, fract(vUv.x * ${PANELS_X}.0));
    float seamY = step(0.045, fract(vUv.y * ${PANELS_Y}.0));
    float mask = dotMask * seamX * seamY;

    // The wall is a light source: it stays bright at night and washes out by
    // day, and strobes with the rest of the rig on the big hits.
    float gain = (0.35 + 0.65 * uNight) * (1.0 + uStrobe * 1.6);
    vec3 lit = colour * mask * gain;

    // A dim black between the dots keeps the panel silhouette visible by day.
    lit += vec3(0.015, 0.016, 0.022) * (1.0 - uNight);

    gl_FragColor = vec4(lit, 1.0);
  }
`

/** Colour pairs per lighting preset, so the wall matches the rig. */
const PRESET_COLOURS: Record<LightingPreset, [string, string]> = {
  house: ['#2b3350', '#4a5578'],
  warm: ['#e8a33c', '#8f3b1c'],
  colourwash: ['#1f7bd6', '#c0369b'],
  rock: ['#d61f3a', '#2b1360'],
  festival: ['#ff3d7f', '#1fd6c8'],
  peak: ['#ffd23c', '#ff2f5f'],
  whiteout: ['#fff6dc', '#ffb03c'],
  afterglow: ['#3b2a63', '#1b2a45'],
}

export type LedWallOptions = {
  /** Metres. A 7 × 4 m wall is a realistic size behind a 12 m stage. */
  width?: number
  height?: number
  message?: string
}

export type LedWallFrame = {
  beat: BeatState
  /** 0 = day, 1 = night. */
  night: number
  /** Lighting preset currently running. */
  preset: LightingPreset
  /** Extra white flash, 0..1, shared with the strobes. */
  strobe: number
}

export type LedWall = {
  mesh: Mesh
  /** Replace the text. Cheap to call with the same string; only redraws on change. */
  setMessage: (message: string) => void
  update: (frame: LedWallFrame) => void
  dispose: () => void
}

function drawMessage(
  canvas: HTMLCanvasElement,
  texture: Texture,
  message: string,
): void {
  const context = canvas.getContext('2d')
  if (!context) return

  context.clearRect(0, 0, canvas.width, canvas.height)
  const lines = message.split('\n').filter((line) => line.length > 0)
  if (lines.length === 0) {
    texture.needsUpdate = true
    return
  }

  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillStyle = '#ffffff'

  const lineHeight = canvas.height / (lines.length + 0.5)
  // Fit the longest line to the wall width. A one-character line (the
  // countdown) therefore comes out enormous, which is exactly right.
  let fontSize = lineHeight * 0.92
  const measure = (size: number) => {
    // Malayalam first in the stack: Fort Kochi's real boards are bilingual and
    // this wall shows both, so the font must carry the script where the device
    // has it.
    context.font = `700 ${size}px ${MALAYALAM_FONTS}, Impact, "Arial Black", sans-serif`
    return Math.max(...lines.map((line) => context.measureText(line).width))
  }
  let width = measure(fontSize)
  const limit = canvas.width * 0.92
  if (width > limit) {
    fontSize *= limit / width
    width = measure(fontSize)
  }

  const top = (canvas.height - lines.length * lineHeight) / 2 + lineHeight / 2
  lines.forEach((line, index) => {
    context.fillText(line, canvas.width / 2, top + index * lineHeight)
  })

  texture.needsUpdate = true
}

export function createLedWall(options: LedWallOptions = {}): LedWall {
  const width = options.width ?? 7
  const height = options.height ?? 4

  const canvas = document.createElement('canvas')
  canvas.width = TEXT_CANVAS_WIDTH
  canvas.height = TEXT_CANVAS_HEIGHT
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  // Linear filtering only; the shader quantises to the LED grid afterwards, so
  // mipmaps would just blur the glyph edges before we sample them.
  texture.minFilter = LinearFilter
  texture.magFilter = LinearFilter
  texture.generateMipmaps = false
  // Pinned, not left to the default: LED_TEXT_UV_GLSL relies on it.
  texture.flipY = true

  let current = options.message ?? ''
  drawMessage(canvas, texture, current)

  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    side: DoubleSide,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uBeat: { value: 0 },
      uBarPhase: { value: 0 },
      uPulse: { value: 0 },
      uBarPulse: { value: 0 },
      uEnergy: { value: 0 },
      uNight: { value: 1 },
      uStrobe: { value: 0 },
      uTextStrength: { value: current.length > 0 ? 1 : 0 },
      uColorA: { value: new Color(PRESET_COLOURS.house[0]) },
      uColorB: { value: new Color(PRESET_COLOURS.house[1]) },
      uTextColor: { value: new Color('#fffbe8') },
      uPixels: {
        value: new Vector2(PANELS_X * PIXELS_PER_PANEL, PANELS_Y * PIXELS_PER_PANEL),
      },
      uText: { value: texture },
    },
  })

  const geometry = new PlaneGeometry(width, height)
  const mesh = new Mesh(geometry, material)
  mesh.name = 'led-wall'

  const colourA = new Color()
  const colourB = new Color()
  let preset: LightingPreset | null = null

  return {
    mesh,
    setMessage(message) {
      if (message === current) return
      current = message
      drawMessage(canvas, texture, message)
      material.uniforms.uTextStrength.value = message.length > 0 ? 1 : 0
    },
    update(frame) {
      const u = material.uniforms
      u.uTime.value = frame.beat.time
      u.uBeat.value = frame.beat.beat
      u.uBarPhase.value = frame.beat.barPhase
      u.uPulse.value = frame.beat.pulse
      u.uBarPulse.value = frame.beat.barPulse
      u.uEnergy.value = frame.beat.energy
      u.uNight.value = frame.night
      u.uStrobe.value = frame.strobe

      if (preset !== frame.preset) {
        preset = frame.preset
        const [a, b] = PRESET_COLOURS[frame.preset]
        colourA.set(a)
        colourB.set(b)
      }
      // Ease toward the preset's palette so a programme change is a cross-fade
      // on the wall rather than a cut.
      ;(u.uColorA.value as Color).lerp(colourA, 0.04)
      ;(u.uColorB.value as Color).lerp(colourB, 0.04)
    },
    dispose() {
      geometry.dispose()
      material.dispose()
      texture.dispose()
    },
  }
}
