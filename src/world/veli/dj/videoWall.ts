import {
  CanvasTexture,
  Color,
  DataTexture,
  DoubleSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  PlaneGeometry,
  RGBAFormat,
  ShaderMaterial,
  Vector2,
  Vector3,
  type BufferGeometry,
  type Texture,
} from 'three'
import { fillTextWhole, fitFontWhole, strokeTextWhole } from '../../../lib/malayalamText'
import type { BeatState } from './beat'
import type { WallSpill } from './djLights'

/**
 * The big LED video wall behind the decks, and the two side screens.
 *
 * ONE plane, ONE shader, ONE draw call for the wall; the side screens are a
 * second material instance of the SAME program (one more draw call, no extra
 * compile). Everything that changes -- the song's picture, the title, the
 * beat -- is a uniform or a texture swap, never a recompile.
 *
 * WHAT IT SHOWS
 *   - Playlist empty (the default): an original festive show, all procedural:
 *     "പുതുവത്സരാശംസകൾ" (Happy New Year) and "KOCHI" in big lettering from one
 *     canvas texture drawn once, a kasavu gold-and-cream border top and bottom,
 *     a sunburst, rings that fire on every kick, falling confetti and an
 *     equaliser along the bottom.
 *   - A playlist track (public/media/dj/playlist.json): its still or muted
 *     video loop, letterboxed to the wall, with a title strip under it.
 *   - Side screens: always the beat-reactive show, never the picture.
 *
 * ANTI-ALIASING. The old wall drew an LED dot mask and panel seams with hard
 * steps on a 312 x 168 grid; from more than ~40 m every screen pixel covered
 * several LED cells and the mask aliased into black-and-white zebra moire. Now
 * every edge is `fwidth`-smoothed and every fine pattern (dots, seams,
 * confetti, bar gaps) fades to its own average once it gets smaller than a
 * pixel, and the lettering is a mipmapped, anisotropic texture.
 *
 * No real light comes out of it: the wall publishes `color` and `level` every
 * frame for djLights' additive wash and the rig's spill term.
 *
 * Geometry is authored in rig-local space (drawn at STAGE.scale): the plane
 * faces +x, towards the dance floor.
 */

/* ----------------------------------------------------------- physical --- */

/**
 * Metres, rig-local (the rig is drawn at STAGE.scale = 2): 22 x 11.5 is a
 * 44 x 23 m wall in the world (1.3x the old 34 x 17.8 m, same aspect,
 * 1.69x the area), 44 x 23 one-metre panels. It now spans the whole stage, so
 * the two side screens were retired: their space is part of the main picture.
 * 1.3x is as wide as the stage's published footprint (+-23 m) allows without
 * re-siting the whole stage.
 */
export const WALL_WIDTH = 22
export const WALL_HEIGHT = 11.5
/** Bottom hem above the grass, rig-local: 4.2 m in the world, 2.4 m over the deck. */
export const WALL_BOTTOM = 2.1
/** Rig-local x of the wall face. The towers hide behind it; see DjSetup. */
export const WALL_X = -1.58
/** Centre height, which is where the haloes and the spill term are anchored. */
export const WALL_CENTRE_Y = WALL_BOTTOM + WALL_HEIGHT / 2

/** Physical LED panels are 500 mm square. */
const PANELS_X = Math.round(WALL_WIDTH * 2)
const PANELS_Y = Math.round(WALL_HEIGHT * 2)
/** LED pixels drawn per panel. */
const PIXELS_PER_PANEL = 12

/* ----------------------------------------------------------- palette --- */

const FIELD_A_EARLY = '#101f63'
const FIELD_B_EARLY = '#2f58c4'
const FIELD_A_PEAK = '#1a35d8'
const FIELD_B_PEAK = '#e31f9c'
const HOT_EARLY = '#bcd8ff'
const HOT_PEAK = '#ffd4f2'

/* ----------------------------------------------------- overlay canvas --- */

/**
 * One canvas, drawn on the CPU only when the words change. Red channel is the
 * letter fill, green the outline; the shader colours them. Layout in canvas
 * pixels (2048 x 1024): the festive block is y 0..840, the title strip
 * y 896..1024. Texture v is flipped, so those are v 0.1797..1 and 0..0.125.
 */
const OVERLAY_W = 2048
const OVERLAY_H = 1024
const TITLE_Y0 = 896
export const GREETING_ML = 'പുതുവത്സരാശംസകൾ'
export const GREETING_EN = 'KOCHI · HAPPY NEW YEAR'
const DEFAULT_TITLE = 'KOCHI NEW YEAR · DJ NIGHT'

/**
 * Malayalam reaches the font's shaper only as a WHOLE run: every string here
 * is measured and drawn with one call (src/lib/malayalamText.ts), never split
 * per character, and with no letter spacing.
 */
function fitFont(ctx: CanvasRenderingContext2D, text: string, weight: number, size: number, maxWidth: number): void {
  fitFontWhole(ctx, text, weight, size, maxWidth, 12)
}

function drawOverlay(canvas: HTMLCanvasElement, title: string, sub = ''): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  paintOverlay(ctx, title, sub)
}

/** Paint the overlay (greeting + title strip) on a 2048 x 1024 context. */
export function paintOverlay(ctx: CanvasRenderingContext2D, title: string, sub = ''): void {
  ctx.globalCompositeOperation = 'source-over'
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, OVERLAY_W, OVERLAY_H)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'

  const lines: [string, number, number, number][] = [
    // text, weight, size, centre y
    [GREETING_ML, 700, 250, 300],
    [GREETING_EN, 800, 190, 640],
  ]
  // Outline (green) first, then the fill (red) added on top.
  for (const [text, weight, size, y] of lines) {
    fitFont(ctx, text, weight, size, OVERLAY_W - 160)
    ctx.strokeStyle = 'rgb(0,255,0)'
    ctx.lineWidth = 26
    strokeTextWhole(ctx, text, OVERLAY_W / 2, y)
  }
  const titleY = sub ? TITLE_Y0 + 46 : TITLE_Y0 + 64
  fitFont(ctx, title, 700, sub ? 72 : 96, OVERLAY_W - 120)
  ctx.strokeStyle = 'rgb(0,255,0)'
  ctx.lineWidth = 14
  strokeTextWhole(ctx, title, OVERLAY_W / 2, titleY)
  if (sub) {
    fitFont(ctx, sub, 600, 38, OVERLAY_W - 200)
    ctx.lineWidth = 8
    strokeTextWhole(ctx, sub, OVERLAY_W / 2, TITLE_Y0 + 102)
  }

  ctx.globalCompositeOperation = 'lighter'
  ctx.fillStyle = 'rgb(255,0,0)'
  for (const [text, weight, size, y] of lines) {
    fitFont(ctx, text, weight, size, OVERLAY_W - 160)
    fillTextWhole(ctx, text, OVERLAY_W / 2, y)
  }
  fitFont(ctx, title, 700, sub ? 72 : 96, OVERLAY_W - 120)
  fillTextWhole(ctx, title, OVERLAY_W / 2, titleY)
  if (sub) {
    fitFont(ctx, sub, 600, 38, OVERLAY_W - 200)
    fillTextWhole(ctx, sub, OVERLAY_W / 2, TITLE_Y0 + 102)
  }
  ctx.globalCompositeOperation = 'source-over'
}

function blankTexture(): DataTexture {
  const t = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, RGBAFormat)
  t.needsUpdate = true
  return t
}

/* ----------------------------------------------------------- shaders --- */

const vertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

/*
 * NOTE: no backticks anywhere in this GLSL -- it lives in a template literal.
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
  uniform vec2 uPanels;
  uniform float uSide;
  uniform float uMediaOn;
  uniform float uMediaAspect;
  uniform sampler2D uMedia;
  uniform sampler2D uOverlay;
  uniform float uOverlayOn;
  uniform float uDrop;
  uniform float uBuild;

  varying vec2 vUv;

  const vec3 GOLD = vec3(1.0, 0.74, 0.26);
  const vec3 CREAM = vec3(1.0, 0.95, 0.84);
  const vec3 MAROON = vec3(0.30, 0.02, 0.07);

  float hash11(float n) { return fract(sin(n * 127.1) * 43758.5453123); }
  float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }

  /* Edge at 'edge', smoothed over about one screen pixel of 'x'. */
  float aastep(float edge, float x) {
    float w = max(fwidth(x), 1e-5) * 0.7;
    return smoothstep(edge - w, edge + w, x);
  }
  /* 1 inside [a, b]. */
  float aaband(float a, float b, float x) {
    float w = max(fwidth(x), 1e-5) * 0.7;
    return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x));
  }
  /* 1 while a pattern with this many cells per pixel is still resolvable. */
  float detail(float cellsPerPixel) {
    return 1.0 - smoothstep(0.25, 0.6, cellsPerPixel);
  }

  /* The kasavu border: cream ground, a gold zari band with a diamond chain. */
  vec3 kasavu(vec3 colour, float y, float x, float scale) {
    float cream = 1.0 - aastep(0.085 * scale, y);
    float gold = aaband(0.018 * scale, 0.066 * scale, y);
    float line = aaband(0.072 * scale, 0.078 * scale, y);
    // Diamonds along the gold band.
    float k = x * 1.0 / (0.05 * scale);
    float local = abs(fract(k) - 0.5) * 2.0;
    float v = abs((y - 0.042 * scale) / (0.018 * scale));
    float dSd = local + v - 0.8;
    float dw = max(fwidth(dSd), 1e-5);
    float diamond = mix(0.18, 1.0 - smoothstep(-dw, dw, dSd), detail(fwidth(k)));
    vec3 c = mix(colour, CREAM * 0.55, cream);
    c = mix(c, GOLD * (0.85 + 0.3 * uPunch), gold);
    c = mix(c, CREAM * 0.9, gold * diamond * 0.8);
    c = mix(c, MAROON, line);
    return c;
  }

  /* Beat-reactive show: field, sunburst, rings, confetti, equaliser. */
  vec3 show(vec2 uv, vec2 q, float side) {
    float wave =
      sin(uv.x * 4.0 + uTime * 0.6) * 0.5 +
      sin((uv.x + uv.y) * 3.0 - uTime * 0.9) * 0.3 +
      sin(uv.y * 5.0 + uTime * 0.4) * 0.2;
    vec3 colour = mix(uColorA, uColorB, clamp(0.5 + 0.5 * wave, 0.0, 1.0));
    colour *= 0.42 + 0.30 * uEnergy + 0.18 * uPunch;

    // Sunburst from the centre, turning slowly.
    float r = length(q);
    float a = atan(q.y, q.x);
    float rays = sin(a * 14.0 + uTime * 0.35);
    float ray = aastep(0.35, rays) * smoothstep(0.05, 0.5, r);
    colour += GOLD * ray * (0.07 + 0.10 * uAccent);

    // Two rings expand from the centre on every beat.
    float bp = fract(uBeats);
    for (int i = 0; i < 2; i++) {
      float ph = fract(bp + float(i) * 0.5);
      float radius = ph * (0.55 + 0.4 * uAspect);
      float d = abs(r - radius);
      float w = 0.012 + fwidth(r);
      float ring = 1.0 - smoothstep(0.0, w, d);
      colour += mix(uHot, GOLD, float(i)) * ring * (1.0 - ph) * (0.35 + 0.5 * uEnergy);
    }

    // Confetti, falling in columns. Fades to nothing once a piece is sub-pixel.
    float cell = 0.075;
    vec2 g = q / cell;
    float col = floor(g.x);
    float speed = 0.35 + 0.65 * hash11(col + 3.1);
    g.y += uTime * speed * 2.2 + hash11(col) * 10.0;
    vec2 id = floor(g);
    vec2 f = fract(g) - 0.5;
    float h = hash21(id + vec2(col * 0.13, 7.0));
    float ang = h * 6.2832 + uTime * (1.0 + 2.0 * h);
    mat2 rot = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
    vec2 pr = rot * (f - (vec2(hash11(h * 91.0), hash11(h * 37.0)) - 0.5) * 0.4);
    vec2 bx = abs(pr) - vec2(0.17, 0.075);
    float sd = length(max(bx, 0.0)) + min(max(bx.x, bx.y), 0.0);
    float sw = max(fwidth(sd), 1e-5);
    float piece = (1.0 - smoothstep(-sw, sw, sd)) * step(h, 0.28 + 0.25 * uEnergy + 0.35 * uDrop);
    piece *= detail(fwidth(g.x));
    float pick = fract(h * 13.7);
    vec3 pc = pick < 0.25 ? GOLD : pick < 0.5 ? vec3(1.0, 0.25, 0.6) : pick < 0.75 ? vec3(0.25, 0.85, 1.0) : CREAM;
    colour = mix(colour, pc * (0.9 + 0.4 * uPunch), piece * 0.9);

    // Equaliser along the bottom, above the border.
    float bars = side > 0.5 ? 12.0 : 40.0;
    float bx2 = uv.x * bars;
    float bi = floor(bx2);
    float lvl = 0.02 + (side > 0.5 ? 0.28 : 0.13) * hash11(bi + floor(uBeats * 2.0) * 3.13)
      * mix(0.35, 1.0, uEnergy) * (0.45 + 0.55 * pow(clamp(uPunch, 0.0, 1.0), 0.5));
    float base = 0.095;
    float gap = mix(0.78, aaband(0.12, 0.88, fract(bx2)), detail(fwidth(bx2)));
    float bar = gap * aaband(base, base + lvl, uv.y);
    vec3 bc = mix(GOLD, vec3(1.0, 0.2, 0.55), clamp((uv.y - base) / 0.3, 0.0, 1.0));
    colour = mix(colour, bc * 1.1, bar);

    return colour;
  }

  void main() {
    vec2 uv = vUv;

    /* --- the BACK of the wall: dark panel backs on a steel frame --------- */
    if (!gl_FrontFacing) {
      vec2 bp = vec2(1.0 - uv.x, uv.y) * uPanels;
      vec2 bfw = fwidth(bp);
      vec2 bf = fract(bp);
      float frameX = 1.0 - aaband(0.05, 0.95, bf.x);
      float frameY = 1.0 - aaband(0.05, 0.95, bf.y);
      float frame = max(frameX, frameY) * detail(max(bfw.x, bfw.y));
      float day = 1.0 - uNight;
      vec3 back = mix(vec3(0.018, 0.019, 0.024), vec3(0.07, 0.072, 0.08), day);
      vec3 steel = mix(vec3(0.05, 0.052, 0.06), vec3(0.2, 0.205, 0.215), day);
      // A faint status LED per panel, so it reads as a working wall's back.
      vec2 cell = floor(bp);
      float led = (1.0 - smoothstep(0.02, 0.05, length(bf - vec2(0.85, 0.15))))
        * step(0.5, hash21(cell)) * detail(max(bfw.x, bfw.y) * 8.0);
      vec3 c = mix(back, steel, frame * 0.8) + vec3(0.1, 0.6, 0.2) * led * 0.5;
      gl_FragColor = vec4(c, 1.0);
      return;
    }

    vec2 q = vec2((uv.x - 0.5) * uAspect, uv.y - 0.5);
    float side = uSide;

    vec3 colour = show(uv, q, side);

    /* --- the drop: a gold sunburst flash from the centre ------------------ */
    float dr = length(q);
    float burstRays = aastep(0.2, sin(atan(q.y, q.x) * 22.0 - uTime * 2.0));
    colour += GOLD * uDrop * (0.55 * burstRays * (1.0 - smoothstep(0.0, 0.9, dr)) + 0.6 * (1.0 - smoothstep(0.0, 0.35, dr)));
    /* --- the build: a hot line climbing the wall as the drop gets close --- */
    float climb = aaband(uBuild - 0.012, uBuild + 0.012, uv.y) * step(0.001, uBuild);
    colour = mix(colour, uHot * 1.4, climb * 0.85);
    colour *= 1.0 + 0.5 * uBuild * uBuild;

    /* --- the festive lettering (fallback, main wall only) ---------------- */
    vec2 tb = vec2((uv.x - 0.05) / 0.90, (uv.y - 0.22) / 0.70);
    float tin = step(0.0, tb.x) * step(tb.x, 1.0) * step(0.0, tb.y) * step(tb.y, 1.0);
    float zoom = 1.0 + 0.012 * uPunch;
    tb = (tb - 0.5) / zoom + 0.5;
    vec4 txt = texture2D(uOverlay, vec2(tb.x, 0.1797 + clamp(tb.y, 0.0, 1.0) * 0.8203));
    float festive = tin * uOverlayOn * (1.0 - side) * (1.0 - uMediaOn);
    float sweep = 0.5 + 0.5 * sin(uv.x * 5.0 - uTime * 1.6);
    vec3 fill = mix(GOLD, CREAM, sweep) * (1.05 + 0.35 * uPunch);
    float outline = clamp(txt.g - txt.r, 0.0, 1.0);
    colour = mix(colour, MAROON * 0.6, outline * 0.92 * festive);
    colour = mix(colour, fill, txt.r * festive);

    /* --- the playlist picture (main wall only) --------------------------- */
    float mOn = uMediaOn * (1.0 - side);
    vec2 st = vec2(uv.x, (uv.y - 0.14) / 0.86);
    float areaAspect = uAspect / 0.86;
    float ar = uMediaAspect / areaAspect;
    vec2 m = st - 0.5;
    if (ar > 1.0) m.y *= ar; else m.x /= ar;
    m += 0.5;
    float inPic = aaband(0.0, 1.0, m.x) * aaband(0.0, 1.0, m.y);
    // Beat-reactive: a breath of zoom on the kick, a light sweep across the
    // picture every bar and a glow on its edges.
    vec2 mz = (m - 0.5) / (1.0 + 0.025 * uPunch) + 0.5;
    vec3 pic = texture2D(uMedia, clamp(mz, 0.0, 1.0)).rgb * (0.92 + 0.14 * uPunch);
    float sweepBar = 1.0 - smoothstep(0.0, 0.06, abs(m.x - fract(uBarPhase) * 1.3 + 0.15));
    pic += uHot * sweepBar * 0.18 * (0.4 + 0.6 * uEnergy);
    float edge = 1.0 - aaband(0.012, 0.988, m.x) * aaband(0.02, 0.98, m.y);
    colour = mix(colour, colour * 0.35, mOn);
    colour = mix(colour, pic, inPic * mOn);
    colour += GOLD * edge * inPic * mOn * (0.3 + 0.7 * uPunch) * 0.8;
    // Title strip under the picture.
    float strip = aaband(0.018, 0.13, uv.y) * mOn;
    colour = mix(colour, vec3(0.02, 0.015, 0.03), strip * 0.85);
    vec2 tt = vec2((uv.x - 0.05) / 0.90, (uv.y - 0.022) / 0.104);
    float tIn = step(0.0, tt.x) * step(tt.x, 1.0) * step(0.0, tt.y) * step(tt.y, 1.0);
    vec4 ttx = texture2D(uOverlay, vec2(tt.x, clamp(tt.y, 0.0, 1.0) * 0.125));
    colour = mix(colour, CREAM, ttx.r * tIn * mOn * uOverlayOn);
    colour = mix(colour, GOLD, aaband(0.132, 0.14, uv.y) * mOn);

    /* --- kasavu border, top and bottom ----------------------------------- */
    float bscale = side > 0.5 ? 0.55 : (1.0 - 0.6 * mOn);
    colour = kasavu(colour, uv.y, uv.x * uAspect, bscale);
    colour = kasavu(colour, 1.0 - uv.y, uv.x * uAspect, bscale);

    /* --- the panel ------------------------------------------------------- */
    vec2 panel = floor(uv * uPanels);
    float deadTile = hash21(panel + floor(uTime * 0.37));
    colour *= 0.94 + 0.06 * step(0.03, deadTile);
    colour = mix(colour, vec3(1.0, 0.96, 1.0), clamp(uStrobe, 0.0, 1.0) * 0.28);

    // LED dots: full mask up close, their average once they shrink below a
    // pixel -- this is the moire fix.
    vec2 grid = uv * uPixels;
    vec2 fwg = fwidth(grid);
    float dotDetail = detail(max(fwg.x, fwg.y));
    float dotMask = 1.0 - smoothstep(0.24, 0.50, length(fract(grid) - 0.5));
    dotMask = mix(0.48, dotMask, dotDetail) * 1.3;
    vec2 pg = uv * uPanels;
    vec2 fwp = fwidth(pg);
    float seamX = mix(0.94, smoothstep(0.06 - fwp.x, 0.06 + fwp.x, fract(pg.x)), detail(fwp.x));
    float seamY = mix(0.94, smoothstep(0.06 - fwp.y, 0.06 + fwp.y, fract(pg.y)), detail(fwp.y));
    float mask = dotMask * seamX * seamY;

    // Not tone mapped: hot parts clip to white the way a real wall does.
    // A real LED wall is bright in daylight too: it has to beat the sun.
    float gain = (0.85 + 0.15 * uNight) * (1.25 + 0.85 * uEnergy);
    vec3 lit = colour * mask * gain;
    lit += vec3(0.012, 0.013, 0.020) * (1.0 - uNight);

    gl_FragColor = vec4(lit, 1.0);
  }
`

/* -------------------------------------------------------------- rig --- */

export type VideoWallOptions = {
  width?: number
  height?: number
}

export type RigSpillUniforms = {
  uWallColor: { value: Color }
  uWallLevel: { value: number }
  uWallCentre: { value: Vector3 }
}

export type VideoWall = {
  /** Mount with `<primitive object={wall.mesh} />`. One draw call. */
  mesh: Mesh
  /** The side screens' material: same program, beat show only. */
  sideMaterial: ShaderMaterial
  spill: WallSpill
  rigSpillUniforms: RigSpillUniforms
  update(beat: BeatState, night: number, phase: number): void
  /**
   * Show a playlist picture (letterboxed) or `null` for the festive show. A
   * texture swap and two uniforms; never a recompile.
   */
  setMedia(texture: Texture | null, aspect: number): void
  /**
   * The "Now playing" lower third under the picture: a title line and a
   * smaller line (artist). Redraws the overlay only on change.
   */
  setTitle(title: string | null, sub?: string | null): void
  dispose(): void
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

export function createVideoWall(options: VideoWallOptions = {}): VideoWall {
  const width = options.width ?? WALL_WIDTH
  const height = options.height ?? WALL_HEIGHT

  const geometry: BufferGeometry = new PlaneGeometry(width, height)
  geometry.rotateY(Math.PI / 2)

  const blank = blankTexture()
  let overlayCanvas: HTMLCanvasElement | null = null
  let overlay: Texture = blank
  let title = DEFAULT_TITLE
  if (typeof document !== 'undefined') {
    overlayCanvas = document.createElement('canvas')
    overlayCanvas.width = OVERLAY_W
    overlayCanvas.height = OVERLAY_H
    drawOverlay(overlayCanvas, title)
    const tex = new CanvasTexture(overlayCanvas)
    tex.generateMipmaps = true
    tex.minFilter = LinearMipmapLinearFilter
    tex.magFilter = LinearFilter
    tex.anisotropy = 8
    overlay = tex
  }

  const uniforms = {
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
    uPanels: { value: new Vector2(PANELS_X, PANELS_Y) },
    uSide: { value: 0 },
    uMediaOn: { value: 0 },
    uMediaAspect: { value: 16 / 9 },
    uMedia: { value: blank as Texture },
    uOverlay: { value: overlay },
    uOverlayOn: { value: overlay === blank ? 0 : 1 },
    uDrop: { value: 0 },
    uBuild: { value: 0 },
  }

  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    side: DoubleSide,
    toneMapped: false,
    uniforms,
  })

  /*
   * The side screens share every animated uniform OBJECT with the wall (so one
   * update drives both) and differ only in uSide, their aspect and panel grid.
   * Same shader source, same parameters: three.js reuses the compiled program.
   */
  const sideAspect = 5.5 / 10.1
  const sideMaterial = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    side: DoubleSide,
    toneMapped: false,
    uniforms: {
      ...uniforms,
      uSide: { value: 1 },
      uAspect: { value: sideAspect },
      uPixels: { value: new Vector2(11 * PIXELS_PER_PANEL, 20 * PIXELS_PER_PANEL) },
      uPanels: { value: new Vector2(11, 20) },
      uMediaOn: { value: 0 },
    },
  })

  const mesh = new Mesh(geometry, material)
  mesh.name = 'veli-dj-video-wall'
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.frustumCulled = false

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

  let mediaTarget = 0

  const wall: VideoWall = {
    mesh,
    sideMaterial,
    spill,
    rigSpillUniforms,

    update(beat, night, phase) {
      const u = uniforms
      u.uTime.value = (beat.beats * 60) / beat.bpm
      u.uBeats.value = beat.beats
      u.uBarPhase.value = beat.barPhase
      u.uPunch.value = beat.punch
      u.uAccent.value = beat.accent
      u.uEnergy.value = beat.energy
      u.uNight.value = night
      u.uStrobe.value = beat.strobe ? 1 : 0
      u.uDrop.value = beat.dropImpact
      u.uBuild.value = beat.build ? 0.12 + 0.8 * clamp01(beat.phrasePhase) : 0
      // Crossfade between the festive show and the picture over ~0.4 s.
      u.uMediaOn.value += (mediaTarget - u.uMediaOn.value) * 0.08

      const t = clamp01(phase)
      u.uColorA.value.copy(earlyA).lerp(peakA, t)
      u.uColorB.value.copy(earlyB).lerp(peakB, t)
      u.uHot.value.copy(earlyHot).lerp(peakHot, t)

      average
        .copy(u.uColorA.value)
        .lerp(u.uColorB.value, 0.5)
        .lerp(u.uHot.value, 0.25 + 0.45 * beat.punch)
      spill.level =
        night *
        (0.30 + 0.70 * beat.energy) *
        (0.55 + 0.45 * beat.punch + (beat.strobe ? 0.9 : 0))

      rigSpillUniforms.uWallColor.value.copy(average)
      rigSpillUniforms.uWallLevel.value = spill.level
    },

    setMedia(texture, aspect) {
      if (texture) {
        uniforms.uMedia.value = texture
        uniforms.uMediaAspect.value = aspect > 0.1 && aspect < 10 ? aspect : 16 / 9
        mediaTarget = 1
      } else {
        mediaTarget = 0
        if (uniforms.uMediaOn.value < 0.02) uniforms.uMedia.value = blank
      }
    },

    setTitle(next, sub) {
      const text = next && next.trim() ? `♪  ${next.trim()}` : DEFAULT_TITLE
      const small = sub && sub.trim() ? `NOW PLAYING  ·  ${sub.trim()}` : ''
      const key = `${text}\n${small}`
      if (key === title || !overlayCanvas) return
      title = key
      drawOverlay(overlayCanvas, text, small)
      overlay.needsUpdate = true
    },

    dispose() {
      geometry.dispose()
      material.dispose()
      sideMaterial.dispose()
      if (overlay !== blank) overlay.dispose()
      blank.dispose()
    },
  }

  return wall
}
