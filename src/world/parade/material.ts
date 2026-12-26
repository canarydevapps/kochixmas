/**
 * THE PARADE'S ONE MATERIAL: a Lambert with vertex colours and the text atlas,
 * whose vertex shader places, faces and animates every unit from two small
 * per-unit uniform arrays, and whose fragment shader lets the bulbs, torches
 * and lettering light themselves (emissive, picked up by the night bloom; no
 * real lights).
 *
 * ONE PROGRAM, COMPILED ONCE. Everything that changes — where each unit is,
 * the clock, the night — is a uniform; nothing ever touches the defines, and
 * `customProgramCacheKey` is fixed, so the program is never rebuilt.
 *
 * Per unit u:
 *   uXf[u]   = (x, z, yaw, shown)   shown 0 collapses the unit to a point
 *   uAnim[u] = (style, phase, s, 0) style: config.ANIM; s: metres walked
 */

import { MeshLambertMaterial, type Texture } from 'three'
import { UNIT_COUNT } from './geometry'

export type ParadeUniforms = {
  uTime: { value: number }
  uGlowGain: { value: number }
  uXf: { value: Float32Array }
  uAnim: { value: Float32Array }
}

const HEAD = /* glsl */ `
uniform float uTime;
uniform vec4 uXf[${UNIT_COUNT}];
uniform vec4 uAnim[${UNIT_COUNT}];
attribute float aUnit;
attribute float aPart;
attribute vec3 aPivot;
attribute float aGlow;
varying float vParadeGlow;

mat3 pRotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 pRotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 pRotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }

// The part rotation P (about aPivot) and the whole-body motion B (about the
// unit origin) plus a lift, for one vertex.
void paradePose(vec4 an, out mat3 P, out mat3 B, out vec3 lift) {
  int style = int(an.x + 0.5);
  float t = uTime + an.y * 17.0;
  float stride = an.z * 4.83 + an.y * 6.2832;  // one full stride every 1.3 m
  float sw = sin(stride);
  int part = int(aPart + 0.5);
  P = mat3(1.0);
  B = mat3(1.0);
  lift = vec3(0.0);
  if (style <= 5) {
    // People. Legs walk on the distance covered, so feet do not skate.
    float leg = 0.42 * sw;
    if (style == 3 || style == 4) leg *= 0.55;
    if (part == 3) P = pRotX(leg);
    else if (part == 4) P = pRotX(-leg);
    lift.y = abs(cos(stride)) * 0.035;
    float armL = -0.55 * leg;
    float armR = 0.55 * leg;
    if (style == 0) {
      if (part == 1) P = pRotX(armL); else if (part == 2) P = pRotX(armR);
    } else if (style == 1) {
      // Chenda: both sticks up and down, alternately, on the melam's beat.
      // (132 a minute; starts are on whole minutes, so the shared clock is on the beat.)
      float beat = t * 6.2832 * 2.2 + 1.5708;
      if (part == 1) P = pRotX(-1.05 + 0.38 * sin(beat));
      else if (part == 2) P = pRotX(-1.05 + 0.38 * sin(beat + 3.1416));
      B = pRotZ(0.04 * sin(beat * 0.25));
    } else if (style == 2) {
      // Waving the right hand high; the left swings.
      if (part == 1) P = pRotX(armL);
      else if (part == 2) P = pRotZ(-(2.55 + 0.38 * sin(t * 7.0)));
    } else if (style == 3) {
      // Kathakali: arms out and turning slowly, the body swaying.
      if (part == 1) P = pRotZ(1.15 + 0.35 * sin(t * 1.7)) * pRotX(-0.3);
      else if (part == 2) P = pRotZ(-(1.15 + 0.35 * sin(t * 1.7 + 1.5))) * pRotX(-0.3);
      B = pRotY(0.28 * sin(t * 0.9));
      lift.y += 0.04 * max(0.0, sin(t * 1.8));
    } else if (style == 4) {
      // Theyyam: a slow turning sway under the great headdress, arms raised.
      if (part == 1) P = pRotZ(0.85 + 0.2 * sin(t * 1.3));
      else if (part == 2) P = pRotZ(-(0.7 + 0.25 * sin(t * 1.3 + 2.0))) * pRotX(-0.6);
      B = pRotY(0.45 * sin(t * 0.6)) * pRotZ(0.05 * sin(t * 1.2));
    } else if (style == 5) {
      // Carrying the banner pole: both arms up and forward.
      if (part == 1 || part == 2) P = pRotX(-2.35);
    }
  } else if (style == 7) {
    // Floats: a gentle roll and pitch; wheels roll on the distance covered.
    B = pRotZ(0.022 * sin(t * 1.1)) * pRotX(0.01 * sin(t * 0.8));
    if (part == 7) P = pRotX(an.z / 0.36);
    else if (part == 5) P = pRotZ(0.07 * sin(t * 0.9)) * pRotX(0.05 * sin(t * 1.3));
    else if (part == 6) P = pRotY(t * 0.9);
    else if (part == 8) P = pRotY(sign(aPivot.x) * 0.3 * (0.5 + 0.5 * sin(t * 2.2)));
  } else if (part == 6) {
    P = pRotY(t * 0.9);
  }
}
`

/** Build the material and its uniforms. `atlas` is the text canvas texture. */
export function createParadeMaterial(atlas: Texture): { material: MeshLambertMaterial; uniforms: ParadeUniforms } {
  const uniforms: ParadeUniforms = {
    uTime: { value: 0 },
    uGlowGain: { value: 0.3 },
    uXf: { value: new Float32Array(UNIT_COUNT * 4) },
    uAnim: { value: new Float32Array(UNIT_COUNT * 4) },
  }
  const material = new MeshLambertMaterial({ map: atlas, vertexColors: true })
  material.name = 'carnival-parade'
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${HEAD}`)
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `
        int pUnit = int(aUnit + 0.5);
        vec4 pXf = uXf[pUnit];
        mat3 pP; mat3 pB; vec3 pLift;
        paradePose(uAnim[pUnit], pP, pB, pLift);
        mat3 pYaw = pRotY(pXf.z);
        mat3 pR = pYaw * pB * pP;
        vec3 pOff = pYaw * (pB * (aPivot - pP * aPivot) + pLift) + vec3(pXf.x, 0.0, pXf.y);
        float pKeep = pXf.w;
        vec3 objectNormal = pR * normal;
        float pTw = int(aPart + 0.5) == 9 ? 0.62 + 0.38 * sin(uTime * 1.9 + (aPivot.x + aPivot.z) * 2.3) : 1.0;
        vParadeGlow = aGlow * pTw;
        `,
      )
      .replace('#include <begin_vertex>', 'vec3 transformed = (pR * position + pOff) * pKeep;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uGlowGain;\nvarying float vParadeGlow;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vParadeGlow * uGlowGain;',
      )
  }
  material.customProgramCacheKey = () => 'carnival-parade-v2'
  return { material, uniforms }
}
