/**
 * The two shaders the market needs, kept in a file of their own for ONE reason:
 * GLSL cannot be compiled in Node, so the only way to know a shader is sound is
 * to hand it to a real WebGL context. Exporting the sources lets `shopcheck.html`
 * compile EXACTLY what ships rather than a copy that can drift.
 *
 * Two shader bugs have already cost this project dearly, and both are guarded
 * against here:
 *
 *   - A duplicate `#include <tonemapping_pars_fragment>` made the water render
 *     as nothing while typecheck and build stayed green. three.js injects that
 *     chunk itself. NEITHER SHADER BELOW INCLUDES IT, and neither should.
 *   - A backtick inside a GLSL template literal silently ended the literal and
 *     broke the whole page. There is no backtick in either source below; the
 *     check asserts that too.
 */

export const lightVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uNight;
  uniform float uPixelScale;

  attribute float aSeed;
  attribute float aSize;
  attribute vec3 aTint;
  attribute float aKind;

  varying vec3 vColor;
  varying float vSoft;

  void main() {
    vec3 displaced = position;
    float brightness = 1.0;
    float size = aSize;
    float soft = 0.0;

    if (aKind < 0.5) {
      // Mains bulb: the festoon sways, the supply hums, some bulbs are dead.
      displaced.y += sin(uTime * 1.3 + aSeed * 23.0) * 0.02;
      displaced.x += cos(uTime * 0.9 + aSeed * 31.0) * 0.015;
      float mains = 0.86 + 0.14 * sin(uTime * 2.1 + aSeed * 17.0);
      float dud = step(0.02, fract(aSeed * 97.0));
      brightness = mains * dud * uNight;
      size *= 1.0 + 0.16 * mains;
    } else if (aKind < 1.5) {
      // A gas ring: fast, irregular, and lit whatever the hour is.
      float lick = 0.62 + 0.38 * sin(uTime * 17.0 + aSeed * 53.0)
                 + 0.18 * sin(uTime * 29.0 + aSeed * 11.0);
      displaced.y += max(lick, 0.0) * 0.035;
      brightness = clamp(lick, 0.25, 1.4);
      size *= 0.8 + 0.5 * clamp(lick, 0.0, 1.0);
    } else if (aKind < 2.5) {
      // Charcoal: a slow breath as the air moves across it.
      float breath = 0.55 + 0.45 * sin(uTime * 1.7 + aSeed * 41.0);
      brightness = breath;
      size *= 0.85 + 0.3 * breath;
    } else {
      // Steam and smoke: rises, swells, fades. Lit by the stall, not emissive,
      // so it keeps a floor by day as well as at night.
      float rise = fract(uTime * 0.26 + aSeed);
      displaced.y += rise * 0.95;
      displaced.x += sin(uTime * 0.7 + aSeed * 19.0) * rise * 0.18;
      size *= 0.45 + rise * 2.2;
      brightness = (1.0 - rise) * (1.0 - rise) * (0.30 + 0.45 * uNight);
      soft = 1.0;
    }

    vColor = aTint * brightness;
    vSoft = soft;

    vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    // SIZE IN METRES, not in arbitrary pixels. uPixelScale is the drawing
    // buffer height over tan(half the vertical field), fed from the live
    // camera, so aSize is a real sprite radius: a 85 mm bulb is 85 mm at 2 m
    // and at 40 m, instead of the half-metre blob the old formula drew at
    // walking distance.
    gl_PointSize = clamp(size * uPixelScale / max(-mvPosition.z, 0.05), 1.0, 170.0);
  }
`

export const lightFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vSoft;

  void main() {
    vec2 offset = gl_PointCoord - vec2(0.5);
    float dist = length(offset);
    if (dist > 0.5) discard;
    float falloff = smoothstep(0.5, 0.0, dist);
    // A bulb is a hot filament inside a halo. Steam has no core at all.
    float core = pow(falloff, 4.0) * (1.0 - vSoft);
    float body = mix(falloff + core * 2.2, falloff * falloff * 0.9, vSoft);
    gl_FragColor = vec4(vColor * body, falloff);
  }
`

export const glowVertexShader = /* glsl */ `
  attribute vec3 aTint;
  attribute float aStrength;

  varying vec2 vUv;
  varying vec3 vTint;
  varying float vStrength;

  void main() {
    vUv = uv;
    vTint = aTint;
    vStrength = aStrength;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`

export const glowFragmentShader = /* glsl */ `
  uniform float uNight;

  varying vec2 vUv;
  varying vec3 vTint;
  varying float vStrength;

  void main() {
    vec2 d = (vUv - 0.5) * 2.0;
    float r = length(d);
    if (r > 1.0) discard;
    float falloff = 1.0 - smoothstep(0.0, 1.0, r);
    falloff *= falloff;
    gl_FragColor = vec4(vTint, falloff * vStrength * uNight);
  }
`

