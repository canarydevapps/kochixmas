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
 * Night is the `uNight` uniform: nothing recompiles when evening comes. The
 * two variants are compiled once each (the scene's shader warm-up catches them
 * with everything else, because the fair is mounted with the world).
 */

import { Color, MeshStandardMaterial, type IUniform, type Texture } from 'three'

export type CarnivalUniforms = {
  uTime: IUniform<number>
  uNight: IUniform<number>
}

export function createCarnivalUniforms(): CarnivalUniforms {
  return { uTime: { value: 0 }, uNight: { value: 0 } }
}

/** Emission gain by day and at full night. */
export const GLOW_DAY = 0.32
export const GLOW_NIGHT = 2.3
/** The chase: depth of the swell, and its speed (waves per second along a string). */
export const CHASE_DEPTH = 0.3
export const CHASE_SPEED = 0.25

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
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float aGlow;
attribute float aChase;
varying float vGlow;
varying float vChase;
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
#endif`,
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
varying float vChase;`,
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
