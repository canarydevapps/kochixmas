/**
 * The facade shader: windows, frames, storey lines, roof tiling and the warm
 * spill of street lighting, all as fragment work on the wall geometry itself.
 *
 * Why a shader and not window quads. At the scene's current 430 m radius the
 * city in range is 27 buildings with 3.5 km of surveyed wall over a mean of
 * six storeys: one window every 3.4 m is 7,531 of them, which as quads is
 * 15,062 triangles and ~700 KB of vertex data to put lights in rooms — against
 * 272 triangles for the walls they sit on. At 940 m it is 20,213 windows,
 * 40,426 triangles and 1.9 MB, and it keeps growing with the radius. The
 * previous build dodged that cost with a 4000-window budget inside a 180 m
 * cutoff, and since the nearest surveyed footprint is 153 m away and the next
 * is 213 m, exactly ONE building in the frame had any windows at all.
 * Everything else was a blank box. Drawing the pattern in the fragment shader
 * costs no triangles, no extra draw call and no radius cutoff: every building
 * is lit at every distance, and `fwidth` folds the pattern into an average
 * tint as it goes sub-pixel instead of aliasing.
 *
 * The pattern is a pure function of per-vertex data (metres along the wall,
 * bay width, building seed, facade kind) so it is deterministic: the same
 * survey gives the same lit rooms on every build and every machine.
 */
import { MeshStandardMaterial } from 'three'

/** `aFacade.w` — what a triangle is, so one material can draw the whole city. */
export const FACADE = {
  /** Roof decks, parapets, balcony slabs, railings, roof clutter, blank walls. */
  PLAIN: 0,
  /** Apartments and hotels: tall punched windows, warm rooms, many lit. */
  RESIDENTIAL: 1,
  /** Offices and institutions: wider glazing, cooler light, fewer lit. */
  OFFICE: 2,
  /** Shophouses and small houses: small windows over a glazed ground floor. */
  LOW: 3,
  /** Pitched roof slopes, battened into Mangalore tile courses. */
  TILE: 4,
} as const

export type FacadeCode = (typeof FACADE)[keyof typeof FACADE]

/** Floor-to-floor height. The vertical window grid is laid out against it. */
export const STOREY_HEIGHT = 3.2

/** Tile course spacing on a pitched roof, in metres up the slope. */
const TILE_COURSE = 0.34

const COMMON_GLSL = /* glsl */ `
uniform float uNight;
uniform float uStorey;
varying vec4 vFacade;
varying float vUp;
`

/**
 * iq's integer-free hash. Chosen over the usual sin(dot(..)) because that one
 * loses its low bits at mediump and makes visible stripes on Mali and Adreno
 * parts, which is exactly the hardware this has to hold 60 fps on.
 */
const HASH_GLSL = /* glsl */ `
float cityHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.71, 0.1137, 0.4191));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
`

/**
 * One window cell. Returns
 *   x: glass coverage, y: how much of that glass is a lit room,
 *   z: the recessed frame around it, w: 1 while the pattern is still resolved.
 */
const WINDOW_GLSL = /* glsl */ `
vec4 cityWindow(float u, float y, float bay, float seed, float kind) {
  float fy = y / uStorey;
  float level = floor(fy);
  float yIn = fy - level;
  float cf = u / max(bay, 0.25);
  float cell = floor(cf);
  float xIn = cf - cell;

  // Quantising the seed keeps the hash input well away from the precision
  // cliff a raw float seed walks into once cell indices get large.
  vec3 id = vec3(cell, level, floor(seed * 64.0));
  float present = cityHash(id + 3.11);
  float litR = cityHash(id + 17.77);
  float jit = cityHash(id + 41.33);

  float office = step(1.5, kind) * step(kind, 2.5);
  float halfW = mix(0.24 + 0.09 * jit, 0.34 + 0.06 * jit, office);
  float bot = mix(0.30 - 0.04 * jit, 0.24, office);
  float top = mix(0.76 + 0.04 * jit, 0.80, office);

  // Commercial ground floors are shopfronts, not bedroom windows.
  float shop = step(level, 0.5) * step(1.5, kind);
  halfW = mix(halfW, 0.40, shop);
  bot = mix(bot, 0.12, shop);
  top = mix(top, 0.68, shop);

  // Derivatives of the continuous coordinates, never of the fract() of them:
  // fract's derivative spikes at every cell edge and would ring there.
  float du = max(fwidth(cf), 1e-4);
  float dv = max(fwidth(fy), 1e-4);

  float ax = abs(xIn - 0.5);
  float glass =
    smoothstep(halfW + du, halfW - du, ax) *
    smoothstep(bot - dv, bot + dv, yIn) *
    smoothstep(top + dv, top - dv, yIn);

  // A few bays are blank wall, which is what stops the grid reading as graph paper.
  float exists = step(0.08, present);
  glass *= exists;

  float fw = halfW + 0.055;
  float frame =
    smoothstep(fw + du, fw - du, ax) *
    smoothstep(bot - 0.05 - dv, bot - 0.05 + dv, yIn) *
    smoothstep(top + 0.05 + dv, top + 0.05 - dv, yIn);
  frame = max(frame * exists - glass, 0.0);

  // Residential rooms outnumber lit offices at midnight, and a hospital or a
  // station keeps more on than a block of flats.
  float litFrac = mix(mix(0.48, 0.54, step(kind, 1.5)), 0.36, office);
  float lit = 1.0 - smoothstep(litFrac * uNight - 0.05, litFrac * uNight + 0.05, litR);

  // Past roughly half a cell per pixel the pattern is gone; let callers fade
  // the high-frequency detail out rather than letting it shimmer.
  float resolved = clamp(1.0 - 2.2 * du, 0.0, 1.0);

  return vec4(glass, glass * lit, frame, resolved);
}
`

const COLOR_GLSL = /* glsl */ `
#include <color_fragment>
{
  float kind = vFacade.w;
  float walls = step(0.5, kind) * step(kind, 3.5);
  if (walls > 0.5) {
    vec4 w = cityWindow(vFacade.x, vUp, vFacade.y, vFacade.z, kind);
    float office = step(1.5, kind) * step(kind, 2.5);
    // Tungsten in the flats, fluorescent in the offices. Both are kept well
    // under the exposure where ACES desaturates a highlight to flat white --
    // measured, the warm one reaches rgb 241,229,206 against a 199,123,82
    // wash, which reads as a lit room rather than a blown pixel.
    vec3 warm = mix(vec3(1.0, 0.70, 0.38), vec3(0.86, 0.93, 1.0), office);

    // Unlit glass is darker than any wash; lit glass takes the room's colour.
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.10, 0.12, 0.15), (w.x - w.y) * 0.85);
    diffuseColor.rgb = mix(diffuseColor.rgb, warm * 0.62, w.y * 0.9);
    // Reveal: the frame sits back from the wash, so it reads as depth.
    diffuseColor.rgb *= 1.0 - 0.42 * w.z * w.w;

    // The slab edge at every floor line. Without it a tower is one tall box
    // with windows painted on; with it the storeys are legible from far off.
    float fy = vUp / uStorey;
    float dv = max(fwidth(fy), 1e-4);
    float edge = min(fract(fy), 1.0 - fract(fy));
    float slab = (1.0 - smoothstep(0.012, 0.032 + dv, edge)) * clamp(1.0 - 3.0 * dv, 0.0, 1.0);
    diffuseColor.rgb *= 1.0 - 0.16 * slab;

    gCityGlow = warm * w.y * 1.35;
  } else if (kind > 3.5) {
    // Mangalore pantile: a batten shadow every 34 cm up the slope.
    float cf = vFacade.x / ${TILE_COURSE.toFixed(2)};
    float d = max(fwidth(cf), 1e-4);
    float course = fract(cf);
    float groove = smoothstep(0.0, 0.09 + d, course) * smoothstep(1.0, 0.91 - d, course);
    float sharp = clamp(1.0 - 2.0 * d, 0.0, 1.0);
    diffuseColor.rgb *= mix(1.0, mix(0.76, 1.07, groove), sharp);
  }

  // Street lighting, washing up the first few metres of every surface. This is
  // the only thing standing between the night city and a black silhouette, and
  // it costs no light in the scene budget.
  float spill = exp(-max(vUp - 1.0, 0.0) * 0.22) * uNight;
  diffuseColor.rgb *= mix(vec3(1.0), vec3(1.20, 1.05, 0.86), spill * 0.5);
  gCityGlow += vec3(1.0, 0.72, 0.42) * spill * 0.17;
  // A floor under the whole facade: dark pigment times a dark sky is black, and
  // black mid-distance buildings are the complaint this scene keeps earning.
  gCityGlow += vec3(0.040, 0.044, 0.052) * uNight;
}
`

export type FacadeUniforms = {
  uNight: { value: number }
  uStorey: { value: number }
}

/**
 * A MeshStandardMaterial that draws the window pattern. Patched rather than
 * written from scratch so the city keeps the scene's shadows, fog and tone
 * mapping — a bare ShaderMaterial would have to reimplement all three, and get
 * the ACES chain the client's "too dark" notes are measured against wrong.
 */
export type FacadeMaterial = {
  material: MeshStandardMaterial
  /** 0 = day, 1 = night. A uniform write, so the program is never recompiled. */
  setNight: (night: number) => void
}

export function createFacadeMaterial(): FacadeMaterial {
  const uniforms: FacadeUniforms = {
    uNight: { value: 0 },
    uStorey: { value: STOREY_HEIGHT },
  }

  const material = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.84,
    metalness: 0,
  })

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = uniforms.uNight
    shader.uniforms.uStorey = uniforms.uStorey

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 aFacade;\n${COMMON_GLSL}`)
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n  vFacade = aFacade;\n  vUp = transformed.y;',
      )

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n${COMMON_GLSL}${HASH_GLSL}${WINDOW_GLSL}\nvec3 gCityGlow = vec3(0.0);`,
      )
      .replace('#include <color_fragment>', COLOR_GLSL)
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n  totalEmissiveRadiance += gCityGlow;',
      )
  }

  // Without this the patched program shares a cache entry with every other
  // plain MeshStandardMaterial in the scene and the city renders untouched.
  material.customProgramCacheKey = () => 'fort-kochi-facade-1'

  return {
    material,
    setNight: (night: number) => {
      uniforms.uNight.value = night
    },
  }
}
