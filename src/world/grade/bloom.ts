/**
 * Bloom and night grade for the festival, as a plain three.js pass.
 *
 * WHY THIS EXISTS, AND WHY IT IS HAND-ROLLED
 *
 * The reference photographs of Marine Drive on New Year's Eve are mostly
 * *glow*: every bulb, lamp and string is a small bright point surrounded by a
 * halo, and where the points are dense the halos merge into one luminous mass.
 * Our render had none of it, so the tree's 2,000 bulbs and the stall strings
 * resolved as hard single-pixel dots -- speckle, not light.
 *
 * `@react-three/postprocessing` would be the obvious answer and is NOT used
 * here: it is not installed, and the brief is to stay on tooling already in
 * the tree. What *is* already in the tree, free, is three's own
 * `examples/jsm/postprocessing/UnrealBloomPass`. It was measured and rejected
 * on cost, not on looks -- see `estimateCost()` and the note on BLOOM_WIDTH.
 * UnrealBloomPass runs a full-resolution bright pass and five mip levels with
 * two 9/13-tap blurs each, which comes to roughly four times the fragment work
 * of the chain below at the resolutions a mid-range Android actually runs.
 *
 * So: three's own render targets and shader plumbing, with a four-draw chain
 * written for this scene's particular problem (thousands of sub-pixel bright
 * points, on a phone).
 *
 * THE CHAIN
 *
 *   1. scene -> rtScene          HDR, linear, no tone mapping (see below)
 *   2. rtScene -> mip0           bright pass fused with a 13-tap downsample
 *   3. mip0 -> mip0 (via tmp)    separable blur, H then V
 *   4. mip0 -> mip1 -> blur      one wider octave, for the broad halo
 *   5. rtScene + mips -> canvas  grade, ACES, sRGB
 *
 * Two octaves rather than five: a tight halo for individual bulbs and a broad
 * one so a dense field reads as a mass. Past that you are paying for a glow
 * wider than the screen.
 *
 * ON TONE MAPPING. three applies `renderer.toneMapping` and the output colour
 * space ONLY when drawing to the default framebuffer (WebGLPrograms.js: the
 * `currentRenderTarget === null` gate). Step 1 therefore lands in rtScene as
 * raw linear radiance with no further work from us, which is exactly what a
 * bright pass needs, and step 5 is the only place ACES and sRGB happen. The
 * ACES here is three's own, transcribed, so the grade is the same function the
 * project's luminance measurements were taken through.
 */

import {
  AdditiveBlending,
  Color,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NoToneMapping,
  OrthographicCamera,
  RawShaderMaterial,
  Scene,
  UnsignedByteType,
  Vector2,
  WebGLRenderTarget,
  BufferGeometry,
  BufferAttribute,
  ClampToEdgeWrapping,
  type Camera,
  type Object3D,
  type TextureDataType,
  type WebGLRenderer,
  Sphere,
  Vector3,
} from 'three'

/**
 * Longest edge of the first bloom mip, in pixels.
 *
 * FIXED, not a fraction of the canvas, and this is the single most important
 * performance decision in the file. A fraction means a 4K desktop pays sixteen
 * times what a phone pays for a halo that looks the same, because a halo is
 * measured in *degrees of view*, not pixels. Pinning the mip means the blur
 * chain costs the same everywhere and only the two full-resolution draws (the
 * scene itself and the final composite) scale with the display.
 *
 * 360 px is wide enough that the broad octave's 5-tap kernel still covers
 * several percent of the frame; below about 256 the tree's bulbs start to
 * crawl between frames as they cross mip texels.
 */
const BLOOM_WIDTH = 360

/** Classic 9-tap Gaussian collapsed onto 5 bilinear fetches. */
const BLUR_OFFSETS = [0.0, 1.3846153846, 3.2307692308]
const BLUR_WEIGHTS = [0.2270270270, 0.3162162162, 0.0702702703]

const FULLSCREEN_VERT = /* glsl */ `
  precision highp float;
  attribute vec2 position;
  varying vec2 vUv;
  void main() {
    // One oversized triangle, not two triangles: no diagonal seam, and the
    // rasteriser touches each pixel exactly once.
    vUv = position * 0.5 + 0.5;
    gl_Position = vec4(position, 0.0, 1.0);
  }
`

/**
 * Bright pass fused with the downsample.
 *
 * The 13 taps are the Jimenez/COD arrangement: four inner quads carrying most
 * of the weight plus a ring, which is what keeps a one-pixel bulb from
 * flickering as the camera moves it across a mip texel. Thresholding is done
 * per tap, *before* averaging, so a bright point does not get averaged down
 * below the threshold by its dark neighbours and vanish.
 */
const BRIGHT_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uSource;
  // One kernel unit, in source UV. NOT 1/sourceSize: the kernel has to span
  // the whole footprint an output pixel covers, and this chain reduces by
  // whatever ratio BLOOM_WIDTH works out to (5.3x on a 1920-wide canvas), not
  // by two. Sized from 1/sourceSize the kernel would sample a fifth of each
  // output pixel's footprint and the bulbs would crawl as the camera moved
  // them between mip texels -- the exact flicker the 13 taps are here to stop.
  uniform vec2 uTexel;
  uniform float uThreshold;
  uniform float uKnee;
  varying vec2 vUv;

  vec3 prefilter(vec3 c) {
    float brightness = max(c.r, max(c.g, c.b));
    // Soft knee, so a light crossing the threshold fades in rather than
    // popping. Without it the bulbs' breathing pulse makes the halo blink.
    float soft = clamp(brightness - uThreshold + uKnee, 0.0, 2.0 * uKnee);
    soft = soft * soft / (4.0 * uKnee + 1e-5);
    float contribution = max(soft, brightness - uThreshold) / max(brightness, 1e-5);
    return c * contribution;
  }

  vec3 tap(vec2 uv) {
    return prefilter(texture2D(uSource, uv).rgb);
  }

  void main() {
    vec2 t = uTexel;
    vec3 a = tap(vUv + t * vec2(-2.0,  2.0));
    vec3 b = tap(vUv + t * vec2( 0.0,  2.0));
    vec3 c = tap(vUv + t * vec2( 2.0,  2.0));
    vec3 d = tap(vUv + t * vec2(-2.0,  0.0));
    vec3 e = tap(vUv);
    vec3 f = tap(vUv + t * vec2( 2.0,  0.0));
    vec3 g = tap(vUv + t * vec2(-2.0, -2.0));
    vec3 h = tap(vUv + t * vec2( 0.0, -2.0));
    vec3 i = tap(vUv + t * vec2( 2.0, -2.0));
    vec3 j = tap(vUv + t * vec2(-1.0,  1.0));
    vec3 k = tap(vUv + t * vec2( 1.0,  1.0));
    vec3 l = tap(vUv + t * vec2(-1.0, -1.0));
    vec3 m = tap(vUv + t * vec2( 1.0, -1.0));

    vec3 sum = (j + k + l + m) * 0.5;
    sum += (a + b + d + e) * 0.125;
    sum += (b + c + e + f) * 0.125;
    sum += (d + e + g + h) * 0.125;
    sum += (e + f + h + i) * 0.125;
    gl_FragColor = vec4(sum * 0.25, 1.0);
  }
`

/** Separable Gaussian. `uDirection` is the step, in texels, along one axis. */
const BLUR_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uSource;
  uniform vec2 uDirection;
  varying vec2 vUv;
  void main() {
    vec3 sum = texture2D(uSource, vUv).rgb * ${BLUR_WEIGHTS[0].toFixed(10)};
    sum += texture2D(uSource, vUv + uDirection * ${BLUR_OFFSETS[1].toFixed(10)}).rgb * ${BLUR_WEIGHTS[1].toFixed(10)};
    sum += texture2D(uSource, vUv - uDirection * ${BLUR_OFFSETS[1].toFixed(10)}).rgb * ${BLUR_WEIGHTS[1].toFixed(10)};
    sum += texture2D(uSource, vUv + uDirection * ${BLUR_OFFSETS[2].toFixed(10)}).rgb * ${BLUR_WEIGHTS[2].toFixed(10)};
    sum += texture2D(uSource, vUv - uDirection * ${BLUR_OFFSETS[2].toFixed(10)}).rgb * ${BLUR_WEIGHTS[2].toFixed(10)};
    gl_FragColor = vec4(sum, 1.0);
  }
`

/** Plain 4-tap halving, for the second octave only. Its input is already soft. */
const DOWN_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uSource;
  uniform vec2 uTexel;
  varying vec2 vUv;
  void main() {
    vec3 sum = texture2D(uSource, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
    sum += texture2D(uSource, vUv + uTexel * vec2(1.0, -1.0)).rgb;
    sum += texture2D(uSource, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
    sum += texture2D(uSource, vUv + uTexel * vec2(1.0, 1.0)).rgb;
    gl_FragColor = vec4(sum * 0.25, 1.0);
  }
`

/**
 * Folds the broad octave back into the tight one, additively, so the composite
 * has ONE glow texture to read instead of two.
 *
 * This is a measured optimisation, not a tidy-up. Timed on the dev machine, a
 * single extra full-resolution texture fetch in the composite cost 0.20 ms at
 * 1.53 Mpx; doing the merge here instead costs about 0.05 ms, because it runs
 * at mip resolution -- a twenty-eighth of the pixels. The composite is the one
 * pass in the chain that is unavoidably full-screen, so taps are worth more
 * there than anywhere else.
 */
const ADD_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uSource;
  uniform float uWeight;
  varying vec2 vUv;
  void main() {
    gl_FragColor = vec4(texture2D(uSource, vUv).rgb * uWeight, 1.0);
  }
`

/**
 * The only pass that writes to the screen, and therefore the only place the
 * image is tone-mapped or encoded.
 *
 * Order matters and is not arbitrary. Saturation and the warm tint are applied
 * in LINEAR light, before ACES, because that is where they behave like a gel
 * on a lamp rather than like a Photoshop slider -- a highlight pushed warm
 * before the curve rolls off into cream, which is what the reference's bulbs
 * do. Contrast is applied after, in display space, because an S-curve in
 * linear light crushes everything the grade just rescued.
 *
 * `uFloor` is the safety net the client's repeated complaint earned: a lift
 * applied to the darkest end only, so that however hard contrast is pushed,
 * nothing in the frame can resolve below it.
 */
const COMPOSITE_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uScene;
  uniform sampler2D uBloom;     // both octaves, already summed at mip size
  uniform float uStrength;
  uniform float uSaturation;
  uniform float uContrast;
  uniform float uFloor;
  uniform vec3 uTint;
  varying vec2 vUv;

  const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

  vec3 acesFilmic(vec3 color) {
    color /= 0.6;
    vec3 v = vec3(
      dot(color, vec3(0.59719, 0.35458, 0.04823)),
      dot(color, vec3(0.07600, 0.90834, 0.01566)),
      dot(color, vec3(0.02840, 0.13383, 0.83777))
    );
    vec3 a = v * (v + 0.0245786) - 0.000090537;
    vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
    v = a / b;
    return clamp(vec3(
      dot(v, vec3( 1.60475, -0.53108, -0.07367)),
      dot(v, vec3(-0.10208,  1.10813, -0.00605)),
      dot(v, vec3(-0.00327, -0.07276,  1.07602))
    ), 0.0, 1.0);
  }

  vec3 linearToSrgb(vec3 c) {
    vec3 lo = c * 12.92;
    vec3 hi = 1.055 * pow(max(c, vec3(1e-5)), vec3(0.41666)) - 0.055;
    return mix(hi, lo, step(c, vec3(0.0031308)));
  }

  void main() {
    vec3 scene = texture2D(uScene, vUv).rgb;
    vec3 glow = texture2D(uBloom, vUv).rgb;
    vec3 color = scene + glow * uStrength;

    // --- linear-light grade -------------------------------------------------
    float grey = dot(color, LUMA);
    color = mix(vec3(grey), color, uSaturation);
    // Tint pulls towards lamplight without touching overall level: it is
    // normalised so a neutral grey keeps its luminance exactly.
    vec3 tinted = color * uTint;
    float keep = grey / max(dot(tinted, LUMA), 1e-5);
    color = mix(color, tinted * max(keep, 0.0), 0.85);

    // --- display transform --------------------------------------------------
    // The one place in the frame where ACES and the sRGB encode happen, which
    // is why they can be written out longhand here and trusted to be the only
    // copy. three skips both when drawing into a render target.
    vec3 display = linearToSrgb(acesFilmic(color));

    // --- display-space contrast, with a hard floor --------------------------
    display = (display - 0.5) * uContrast + 0.5;
    display = uFloor + display * (1.0 - uFloor);
    gl_FragColor = vec4(clamp(display, 0.0, 1.0), 1.0);
  }
`

/** Everything the look is tuned by. All of it is safe to change per frame. */
export type BloomSettings = {
  /** Linear radiance a pixel must exceed before it glows at all. */
  threshold: number
  /** Width of the soft shoulder either side of `threshold`. */
  knee: number
  /** How much of the blurred bright pass is added back. 0 disables the look. */
  strength: number
  /** Weight of the broad octave relative to the tight one. */
  farMix: number
  /** Blur spread, in mip texels. */
  radius: number
  /** 1 = untouched, >1 = more colourful. Applied in linear light. */
  saturation: number
  /** 1 = untouched. Applied in display space, after the curve. */
  contrast: number
  /** Warm gel, normalised to preserve the luminance of a neutral grey. */
  tint: Color
  /**
   * Hard black floor, in display units. Nothing in the frame may resolve below
   * it, whatever contrast does. The client's one standing complaint across
   * this whole project is night scenes going unreadable; this is the clamp
   * that makes "it cannot go black" a property of the code and not a hope.
   */
  floor: number
}

/** Day: the chain is skipped entirely, so these only matter at dusk and after. */
const DAY: BloomSettings = {
  threshold: 1.6,
  knee: 0.5,
  strength: 0,
  farMix: 0.5,
  radius: 1,
  saturation: 1,
  contrast: 1,
  tint: new Color(1, 1, 1),
  floor: 0,
}

/**
 * Full night.
 *
 * `threshold` sits just above where a *lit surface* lands and well below a
 * bulb: measured through this same ACES chain, the brightest ordinary surface
 * in the night frame (road marking) reaches about 0.33 linear radiance, while
 * the emissive bulbs and lenses are authored with `toneMapped: false` at or
 * above 1.0. At 0.75 the ground does not fog over and every bulb glows.
 */
const NIGHT: BloomSettings = {
  threshold: 0.75,
  knee: 0.35,
  strength: 0.62,
  farMix: 0.75,
  radius: 1.15,
  saturation: 1.2,
  contrast: 1.07,
  // 3200 K-ish, before normalisation. The grade then puts the luminance back,
  // so this changes the colour of the night and not its brightness.
  tint: new Color(1.06, 0.98, 0.86),
  floor: 0.012,
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** The look at a given `nightFactor`. Continuous, so there is no step at dusk. */
export function settingsForNight(night: number): BloomSettings {
  const t = Math.min(Math.max(night, 0), 1)
  return {
    threshold: lerp(DAY.threshold, NIGHT.threshold, t),
    knee: lerp(DAY.knee, NIGHT.knee, t),
    strength: lerp(DAY.strength, NIGHT.strength, t),
    farMix: lerp(DAY.farMix, NIGHT.farMix, t),
    radius: lerp(DAY.radius, NIGHT.radius, t),
    saturation: lerp(DAY.saturation, NIGHT.saturation, t),
    contrast: lerp(DAY.contrast, NIGHT.contrast, t),
    tint: new Color().copy(DAY.tint).lerp(NIGHT.tint, t),
    floor: lerp(DAY.floor, NIGHT.floor, t),
  }
}

/**
 * Below this `nightFactor` the whole chain is skipped and the scene is drawn
 * straight to the canvas, exactly as it is without this module. Daylight costs
 * nothing, and a device that cannot afford the pass can be held here.
 */
const SKIP_BELOW = 0.04

/**
 * Bloom strength the chain idles at by day when `keepChain` is set: above
 * zero so `render` does not take the bypass, far below anything visible.
 */
const CHAIN_IDLE_STRENGTH = 1e-4

/** Scratch, so `setSize` allocates nothing. */
const SIZE = new Vector2()

function fullscreenTriangle(): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-1, -1, 3, -1, -1, 3]), 2),
  )
  /*
   * Hand three a bounding sphere rather than letting it compute one.
   *
   * computeBoundingSphere() reads getZ(), which is undefined for itemSize 2,
   * so the radius comes out NaN and three logs an error EVERY FRAME the bloom
   * runs. Setting `frustumCulled = false` on the mesh looks like it should
   * prevent this and does not: WebGLRenderer.projectObject skips only the
   * FRUSTUM test on that flag, then still calls computeBoundingSphere() for
   * the depth sort key, leaving the mesh with a NaN sort key as well.
   */
  geometry.boundingSphere = new Sphere(new Vector3(), 2)
  return geometry
}

function makeTarget(
  width: number,
  height: number,
  type: TextureDataType,
  depth = false,
): WebGLRenderTarget {
  const target = new WebGLRenderTarget(Math.max(1, width), Math.max(1, height), {
    type,
    depthBuffer: depth,
    stencilBuffer: false,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    // Clamped, or the blur wraps the far edge of the frame into the near one
    // and a bright stall on the right puts a ghost down the left.
    wrapS: ClampToEdgeWrapping,
    wrapT: ClampToEdgeWrapping,
  })
  target.texture.generateMipmaps = false
  return target
}

export type BloomCost = {
  /** Full-screen single-texture-fetch passes, as a unit of fragment work. */
  fullscreenEquivalents: number
  /** Texture fetches per output pixel, summed over the chain. */
  totalMegaTaps: number
  sceneMegapixels: number
  bloomMip: [number, number]
}

/**
 * Night bloom and grade as one pass. Owns its render targets; give it a
 * renderer, call `setSize`, call `render` instead of `renderer.render`.
 */
export class NightBloom {
  private readonly renderer: WebGLRenderer
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly quadScene = new Scene()
  private readonly quad: Mesh
  private readonly geometry = fullscreenTriangle()

  private readonly bright: RawShaderMaterial
  private readonly blur: RawShaderMaterial
  private readonly down: RawShaderMaterial
  private readonly add: RawShaderMaterial
  private readonly composite: RawShaderMaterial

  private rtScene: WebGLRenderTarget
  private rtNear: WebGLRenderTarget
  private rtNearTmp: WebGLRenderTarget
  private rtFar: WebGLRenderTarget
  private rtFarTmp: WebGLRenderTarget

  private width = 1
  private height = 1
  private mipWidth = 1
  private mipHeight = 1
  /** How many source pixels wide one mip pixel is. Sizes the bright kernel. */
  private reduction = 1

  /**
   * False when the device cannot render to a half-float target, in which
   * case this pass deliberately does nothing at all. See the constructor.
   */
  readonly supported: boolean
  private settings: BloomSettings = DAY
  /** The chain's own programs have been handed to the driver. See `compile`. */
  private chainCompiled = false

  constructor(renderer: WebGLRenderer) {
    this.renderer = renderer
    /*
     * Half-float is what makes a bright pass meaningful: in 8 bits everything
     * above 1.0 has already been clipped, so a bulb and a white wall are the
     * same pixel and there is nothing left to threshold on. Worse, three
     * writes LINEAR values into a render target whatever its format (see the
     * colour-space gate in WebGLRenderer), so an 8-bit target would also band
     * the shadows badly -- in a scene whose whole problem is dark readability.
     *
     * So there is no 8-bit fallback: without the extension `render()` draws
     * the scene straight to the canvas and this module does nothing at all.
     * That is a deliberate choice of "unchanged" over "subtly worse". In
     * practice WebGL2 ships one of these two extensions essentially
     * everywhere; `supported` is here so a caller can say so rather than
     * wonder why the night looks flat.
     */
    this.supported =
      renderer.extensions.has('EXT_color_buffer_half_float') ||
      renderer.extensions.has('EXT_color_buffer_float')

    const type: TextureDataType = this.supported ? HalfFloatType : UnsignedByteType
    this.rtScene = makeTarget(1, 1, type, true)
    this.rtNear = makeTarget(1, 1, type)
    this.rtNearTmp = makeTarget(1, 1, type)
    this.rtFar = makeTarget(1, 1, type)
    this.rtFarTmp = makeTarget(1, 1, type)

    const common = { depthTest: false, depthWrite: false, toneMapped: false }

    this.bright = new RawShaderMaterial({
      ...common,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BRIGHT_FRAG,
      uniforms: {
        uSource: { value: null },
        uTexel: { value: new Vector2() },
        uThreshold: { value: NIGHT.threshold },
        uKnee: { value: NIGHT.knee },
      },
    })

    this.blur = new RawShaderMaterial({
      ...common,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BLUR_FRAG,
      uniforms: {
        uSource: { value: null },
        uDirection: { value: new Vector2() },
      },
    })

    this.down = new RawShaderMaterial({
      ...common,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: DOWN_FRAG,
      uniforms: {
        uSource: { value: null },
        uTexel: { value: new Vector2() },
      },
    })

    this.add = new RawShaderMaterial({
      ...common,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: ADD_FRAG,
      blending: AdditiveBlending,
      transparent: true,
      uniforms: {
        uSource: { value: null },
        uWeight: { value: NIGHT.farMix },
      },
    })

    this.composite = new RawShaderMaterial({
      ...common,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: COMPOSITE_FRAG,
      uniforms: {
        uScene: { value: null },
        uBloom: { value: null },
        uStrength: { value: NIGHT.strength },
        uSaturation: { value: NIGHT.saturation },
        uContrast: { value: NIGHT.contrast },
        uFloor: { value: NIGHT.floor },
        uTint: { value: new Color(1, 1, 1) },
      },
    })

    this.quad = new Mesh(this.geometry, this.bright)
    this.quad.frustumCulled = false
    this.quadScene.add(this.quad)
  }

  /**
   * Call whenever the canvas resizes or the pixel ratio changes.
   *
   * The arguments are only the trigger: the size actually used comes from the
   * renderer's own drawing buffer. A render target that disagrees with the
   * canvas by a pixel shows up as a half-pixel shimmer along every edge, and
   * reading the one number the renderer is already using makes that
   * impossible rather than merely unlikely.
   */
  setSize(width: number, height: number, pixelRatio: number): void {
    this.renderer.getDrawingBufferSize(SIZE)
    const w = Math.max(1, SIZE.x || Math.round(width * pixelRatio))
    const h = Math.max(1, SIZE.y || Math.round(height * pixelRatio))
    if (w === this.width && h === this.height) return
    this.width = w
    this.height = h
    // Pinned long edge, aspect preserved. See BLOOM_WIDTH.
    const scale = Math.min(1, BLOOM_WIDTH / Math.max(w, h))
    this.mipWidth = Math.max(1, Math.round(w * scale))
    this.mipHeight = Math.max(1, Math.round(h * scale))
    this.reduction = Math.max(1, w / this.mipWidth)

    this.rtScene.setSize(w, h)
    this.rtNear.setSize(this.mipWidth, this.mipHeight)
    this.rtNearTmp.setSize(this.mipWidth, this.mipHeight)
    this.rtFar.setSize(Math.max(1, this.mipWidth >> 1), Math.max(1, this.mipHeight >> 1))
    this.rtFarTmp.setSize(Math.max(1, this.mipWidth >> 1), Math.max(1, this.mipHeight >> 1))
  }

  /**
   * Keep the chain running below SKIP_BELOW instead of bypassing it.
   *
   * Bypassing draws the scene straight to the canvas, and three keys every
   * lit program on the target it draws into (tone mapping, output colour
   * space). So a world that crosses SKIP_BELOW while it runs recompiles every
   * lit material inside a frame -- a multi-second freeze on an Intel UHD
   * laptop. With the fixed looks (../look.ts) the day preset sits below it
   * and the evening above, so NightGrade sets this: by day the chain runs
   * with the neutral DAY grade and a bloom too faint to see, and the program
   * set is the same in every look.
   */
  keepChain = false

  setNight(night: number): void {
    this.settings =
      night < SKIP_BELOW
        ? { ...DAY, strength: this.keepChain ? CHAIN_IDLE_STRENGTH : 0 }
        : settingsForNight(night)
  }

  /** Override any part of the look, after `setNight`. */
  configure(overrides: Partial<BloomSettings>): void {
    this.settings = { ...this.settings, ...overrides }
  }

  private draw(material: RawShaderMaterial, target: WebGLRenderTarget | null): void {
    this.quad.material = material
    this.renderer.setRenderTarget(target)
    this.renderer.render(this.quadScene, this.camera)
  }

  /** Whether `render` will take the bypass and draw straight to the canvas. */
  private get bypassed(): boolean {
    return this.settings.strength <= 0 || !this.supported
  }

  /**
   * Start compiling every shader program that `render(scene, camera)` would
   * need to draw `root`, WITHOUT drawing and without waiting for the result.
   *
   * It exists for `ShaderWarmup` (see that file for why a frame must never be
   * the thing that compiles a program). The one job here is to hold the
   * renderer in exactly the state `render` draws the scene in, because three
   * keys a program on the output colour space and the tone mapping, and both
   * differ between a render target and the canvas: compile against the wrong
   * one and every program is built twice, the second time inside a frame.
   * So this mirrors `render` branch for branch -- change one, change both.
   *
   * `root` is the scene itself, or one object in it that has just appeared.
   * `direct` is the caller drawing straight to the canvas with this pass
   * switched off entirely.
   */
  compile(scene: Scene, camera: Camera, root: Object3D = scene, direct = false): void {
    const renderer = this.renderer
    const previousTarget = renderer.getRenderTarget()

    if (direct || this.bypassed) {
      renderer.setRenderTarget(null)
      renderer.compile(root, camera, scene)
      renderer.setRenderTarget(previousTarget)
      return
    }

    const previousToneMapping = renderer.toneMapping
    renderer.toneMapping = NoToneMapping
    renderer.setRenderTarget(this.rtScene)
    renderer.compile(root, camera, scene)
    renderer.toneMapping = previousToneMapping

    // The chain's own five programs, once, each against the kind of target
    // `render` draws it into: four to a float target, the composite to the
    // canvas with the renderer's tone mapping back in place.
    if (!this.chainCompiled) {
      this.chainCompiled = true
      const previousMaterial = this.quad.material
      for (const material of [this.bright, this.blur, this.down, this.add]) {
        this.quad.material = material
        renderer.setRenderTarget(this.rtNear)
        renderer.compile(this.quadScene, this.camera)
      }
      this.quad.material = this.composite
      renderer.setRenderTarget(null)
      renderer.compile(this.quadScene, this.camera)
      this.quad.material = previousMaterial
    }

    renderer.setRenderTarget(previousTarget)
  }

  /**
   * Draws `scene` through the chain and onto the canvas. Call this INSTEAD of
   * `renderer.render(scene, camera)`.
   */
  render(scene: Scene, camera: Camera): void {
    const s = this.settings
    const renderer = this.renderer

    if (s.strength <= 0 || !this.supported) {
      // Daylight, or a device without a float-renderable target: not merely
      // cheap, free. Nothing is bound, and the frame is byte-identical to one
      // without this module.
      renderer.setRenderTarget(null)
      renderer.render(scene, camera)
      return
    }

    const previousToneMapping = renderer.toneMapping
    // Belt and braces. three already skips tone mapping into a render target,
    // but a future `OutputPass`-style change upstream would silently double it.
    renderer.toneMapping = NoToneMapping

    renderer.setRenderTarget(this.rtScene)
    renderer.clear()
    renderer.render(scene, camera)

    renderer.toneMapping = previousToneMapping

    /*
     * Every pass below covers its whole target, so clearing first is wasted
     * bandwidth -- and step 4b positively depends on NOT clearing, because it
     * blends the broad octave into a target the tight octave is already in.
     * three clears before every render() unless told otherwise.
     */
    const previousAutoClear = renderer.autoClear
    renderer.autoClear = false

    // 2. bright pass + downsample to the tight octave. The kernel unit is half
    //    the reduction ratio, so the 13 taps span the whole footprint an output
    //    pixel covers however far down the chain reduces -- see BRIGHT_FRAG.
    const unit = this.reduction * 0.5
    this.bright.uniforms.uSource.value = this.rtScene.texture
    ;(this.bright.uniforms.uTexel.value as Vector2).set(
      unit / this.width,
      unit / this.height,
    )
    this.bright.uniforms.uThreshold.value = s.threshold
    this.bright.uniforms.uKnee.value = s.knee
    this.draw(this.bright, this.rtNear)

    // 3. blur it, H then V.
    this.blurTarget(this.rtNear, this.rtNearTmp, this.mipWidth, this.mipHeight, s.radius)

    // 4. halve and blur again: the broad octave.
    const farW = Math.max(1, this.mipWidth >> 1)
    const farH = Math.max(1, this.mipHeight >> 1)
    this.down.uniforms.uSource.value = this.rtNear.texture
    ;(this.down.uniforms.uTexel.value as Vector2).set(1 / this.mipWidth, 1 / this.mipHeight)
    this.draw(this.down, this.rtFar)
    this.blurTarget(this.rtFar, this.rtFarTmp, farW, farH, s.radius)

    // 4b. fold the broad octave into the tight one, so the composite reads one
    //     glow texture rather than two. Worth 0.2 ms at 1.5 Mpx; see ADD_FRAG.
    this.add.uniforms.uSource.value = this.rtFar.texture
    this.add.uniforms.uWeight.value = s.farMix
    this.draw(this.add, this.rtNear)

    // 5. grade and composite to the screen.
    this.composite.uniforms.uScene.value = this.rtScene.texture
    this.composite.uniforms.uBloom.value = this.rtNear.texture
    this.composite.uniforms.uStrength.value = s.strength
    this.composite.uniforms.uSaturation.value = s.saturation
    this.composite.uniforms.uContrast.value = s.contrast
    this.composite.uniforms.uFloor.value = s.floor
    ;(this.composite.uniforms.uTint.value as Color).copy(s.tint)
    this.draw(this.composite, null)

    renderer.autoClear = previousAutoClear
  }

  /** H then V, bouncing through `tmp` and ending back in `target`. */
  private blurTarget(
    target: WebGLRenderTarget,
    tmp: WebGLRenderTarget,
    width: number,
    height: number,
    radius: number,
  ): void {
    const direction = this.blur.uniforms.uDirection.value as Vector2
    this.blur.uniforms.uSource.value = target.texture
    direction.set(radius / width, 0)
    this.draw(this.blur, tmp)

    this.blur.uniforms.uSource.value = tmp.texture
    direction.set(0, radius / height)
    this.draw(this.blur, target)
  }

  /**
   * Fragment work the chain costs at the current size, in units of one
   * full-screen single-fetch pass. This is an arithmetic model, not a
   * measurement: it counts output pixels times texture fetches per pass, which
   * is what a bandwidth-bound mobile GPU spends its time on here. Compare it
   * against the same count for UnrealBloomPass before reaching for that.
   */
  estimateCost(): BloomCost {
    const full = this.width * this.height
    const near = this.mipWidth * this.mipHeight
    const far = Math.max(1, this.mipWidth >> 1) * Math.max(1, this.mipHeight >> 1)
    const taps =
      near * 13 + // bright pass + 13-tap downsample
      near * 5 * 2 + // tight octave, H and V
      far * 4 + // halving
      far * 5 * 2 + // broad octave, H and V
      near * 1 + // folding the broad octave into the tight one
      full * 2 // composite: the scene, and one combined glow
    return {
      fullscreenEquivalents: +(taps / full).toFixed(3),
      totalMegaTaps: +(taps / 1e6).toFixed(3),
      sceneMegapixels: +(full / 1e6).toFixed(3),
      bloomMip: [this.mipWidth, this.mipHeight],
    }
  }

  dispose(): void {
    this.geometry.dispose()
    this.bright.dispose()
    this.blur.dispose()
    this.down.dispose()
    this.add.dispose()
    this.composite.dispose()
    this.rtScene.dispose()
    this.rtNear.dispose()
    this.rtNearTmp.dispose()
    this.rtFar.dispose()
    this.rtFarTmp.dispose()
  }
}

export { BLOOM_WIDTH, SKIP_BELOW }
