/**
 * The carnival's one material family: vertex-coloured standard material on
 * the sign atlas, with the fair's own light added in the shader.
 *
 *   aGlow * colour    is added as emission: a little by day (the bulbs look lit
 *                     and the paint stays bright), strongly at night, past the
 *                     night grade's bloom threshold. No real light is added.
 *   aChase            a slow, smooth swell travelling along each string of
 *                     bulbs (a 4 s wave, 30 % deep): a chase, never a strobe.
 *   CV_KIND           (instanced meshes) an instance draws only its own kind of
 *                     vertex (horse or elephant, loco or carriage, driver or
 *                     none); the others collapse to a point.
 *   CV_PAINT          (instanced meshes) an instance's own colour on `aPaint`
 *                     vertices: each car, carriage and animal its own colour.
 *
 *   uCut              while you drive a bumper car, what
 *                     stands between the lens and your car is left out: a cone
 *                     from the lens to the car, dithered at its edge (posts,
 *                     lamps, bunting, the arch, the other cars' poles). The rail
 *                     and the floor (below `CUT_FLOOR`) always stay.
 *
 * Night is the `uNight` uniform: nothing recompiles when evening comes. The
 * two variants are compiled once each (the scene's shader warm-up catches them
 * with everything else, because the fair is mounted with the world).
 */

import { Color, MeshStandardMaterial, Vector4, type IUniform, type Texture } from 'three'

import { ARENA } from './site'

export type CarnivalUniforms = {
  uTime: IUniform<number>
  uNight: IUniform<number>
  /** The driven car, world xyz, and w = 1 while driving (`nav.bumperCut`). */
  uCut: IUniform<Vector4>
}

export function createCarnivalUniforms(): CarnivalUniforms {
  return { uTime: { value: 0 }, uNight: { value: 0 }, uCut: { value: new Vector4() } }
}

/** Emission gain by day and at full night. */
export const GLOW_DAY = 0.32
export const GLOW_NIGHT = 2.3
/** The chase: depth of the swell, and its speed (waves per second along a string). */
export const CHASE_DEPTH = 0.3
export const CHASE_SPEED = 0.25
/** The see-through cone's radius at the car, metres (a car is 0.8 m round its middle). */
export const CUT_RADIUS = 1.25
/** Along the cone (0 lens, 1 car), the other cars' poles are cut only this far: your own car, pole and all, stays whole. */
export const CUT_CARS_TO = 0.8
/** Nothing below this is ever cut: just over the arena's rail. */
export const CUT_FLOOR = ARENA.floorY + ARENA.railHeight + 0.1

export function createCarnivalMaterial(
  atlas: Texture | null,
  uniforms: CarnivalUniforms,
  variant: { instanced: boolean },
): MeshStandardMaterial {
  const m = new MeshStandardMaterial({
    vertexColors: true,
    map: atlas,
    roughness: 0.55,
    metalness: 0.08,
    color: new Color('#ffffff'),
  })
  if (variant.instanced) m.defines = { CV_KIND: '', CV_PAINT: '' }
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime
    shader.uniforms.uNight = uniforms.uNight
    shader.uniforms.uCut = uniforms.uCut
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float aGlow;
attribute float aChase;
varying float vGlow;
varying float vChase;
varying vec3 vCvWorld;
#ifdef CV_KIND
attribute float aKind;
attribute float iKind;
#endif
#ifdef CV_PAINT
attribute float aPaint;
attribute vec3 iPaint;
#endif`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vGlow = aGlow;
vChase = aChase;
#ifdef CV_KIND
if (aKind > -0.5 && abs(aKind - iKind) > 0.5) transformed = vec3(0.0);
#endif
vec4 cvPlace = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
cvPlace = instanceMatrix * cvPlace;
#endif
vCvWorld = (modelMatrix * cvPlace).xyz;`,
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
#ifdef CV_PAINT
vColor.xyz = mix(vColor.xyz, vColor.xyz * iPaint, aPaint);
#endif`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uTime;
uniform float uNight;
varying float vGlow;
varying float vChase;
uniform vec4 uCut;
varying vec3 vCvWorld;`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
if (uCut.w > 0.5 && vCvWorld.y > ${CUT_FLOOR.toFixed(3)}) {
  vec3 cvAxis = uCut.xyz - cameraPosition;
  vec3 cvTo = vCvWorld - cameraPosition;
  float cvT = dot(cvTo, cvAxis) / max(dot(cvAxis, cvAxis), 1e-4);
  if (cvT > 0.0 && cvT < ${variant.instanced ? CUT_CARS_TO.toFixed(3) : '1.0'}) {
    float cvOff = length(cvTo - cvAxis * cvT) / (cvT * ${CUT_RADIUS.toFixed(3)});
    float cvDither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (cvOff < 0.8 + 0.2 * cvDither) discard;
  }
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
float cvSwell = 1.0 - ${CHASE_DEPTH.toFixed(3)} * (0.5 + 0.5 * sin(6.2831853 * (vChase - uTime * ${CHASE_SPEED.toFixed(3)})));
totalEmissiveRadiance += diffuseColor.rgb * vGlow * mix(${GLOW_DAY.toFixed(3)}, ${GLOW_NIGHT.toFixed(3)} * cvSwell, uNight);`,
      )
  }
  m.customProgramCacheKey = () => (variant.instanced ? 'carnival-instanced' : 'carnival')
  return m
}
