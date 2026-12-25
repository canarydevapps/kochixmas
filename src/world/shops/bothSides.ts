/**
 * LETTERING THAT READS FROM BOTH SIDES, for a stock three.js material.
 *
 * A `DoubleSide` quad with lettering on it draws the back face with the same
 * texture coordinates as the front, which seen from behind runs right to left:
 * every board read backwards from the far side (the owner's "SENOC · MAERC
 * ECI"). `createSignMesh` fixes its own shader; this is the same fix for a
 * `MeshStandardMaterial` (or any built-in material using `map` /
 * `emissiveMap`), as an `onBeforeCompile` hook:
 *
 *   <meshStandardMaterial side={DoubleSide} map={board} onBeforeCompile={readableFromBehind} />
 *
 * Only correct for a quad whose UVs span the WHOLE texture, u from 0 to 1. A
 * quad cut from an atlas cell would be flipped across the atlas instead.
 */

import { ShaderChunk } from 'three'

type CompiledShader = { fragmentShader: string }

const SIDED_UV = /* glsl */ `
vec2 sidedUv( vec2 uv ) {
  return gl_FrontFacing ? uv : vec2( 1.0 - uv.x, uv.y );
}
`

export function readableFromBehind(shader: CompiledShader): void {
  shader.fragmentShader = shader.fragmentShader
    .replace('void main() {', `${SIDED_UV}\nvoid main() {`)
    .replace(
      '#include <map_fragment>',
      ShaderChunk.map_fragment.replace('vMapUv', 'sidedUv( vMapUv )'),
    )
    .replace(
      '#include <emissivemap_fragment>',
      ShaderChunk.emissivemap_fragment.replace('vEmissiveMapUv', 'sidedUv( vEmissiveMapUv )'),
    )
}
