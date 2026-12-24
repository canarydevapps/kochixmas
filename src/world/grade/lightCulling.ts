/**
 * Skip the lighting maths for lights that cannot reach the pixel.
 *
 * THE PROBLEM, MEASURED. At night this scene has fourteen point and spot
 * lights -- the tree, the stage, the stalls, the island floods, the fire, the
 * firework flash. Every one has a finite range (7 m to 120 m; the flash light
 * is at intensity 0 between bursts), and three's shader already works out, per
 * pixel, that a light out of range contributes nothing: it sets the light's
 * colour to exactly zero and `directLight.visible` to false. Then it runs the
 * whole physically-based BRDF for that light anyway and multiplies the result
 * by the zero. Fourteen times, for every lit pixel on screen, when a typical
 * pixel of ground is in range of one light or none.
 *
 * THE FIX is the test three already computed and did not use: do the work only
 * `if ( directLight.visible )`.
 *
 * WHY THE PICTURE CANNOT CHANGE. The skipped term is `irradiance * BRDF` with
 * `irradiance = dotNL * directLight.color`, and `visible` is false exactly
 * when that colour is (0, 0, 0). So the term being skipped is zero times a
 * finite number, added to a sum: skipping it leaves every bit of the sum as it
 * was. Nothing is approximated, shortened or faded -- a light's reach, falloff
 * and colour are untouched, and a pixel a light does reach runs the same code
 * as before.
 *
 * HOW. One of three's shader chunks is patched, once, before any program is
 * compiled. `ShaderChunk` is the documented extension point for this, and the
 * patch is a plain text substitution on a line that has been stable for years;
 * if a three upgrade ever changes that line the substitution finds nothing,
 * says so in the console, and the scene renders exactly as stock three would.
 *
 * `/?nofix=lightcull` runs without it, for an A/B.
 */

import { ShaderChunk } from 'three'
import { fixDisabled } from '../perf/switches'

const CALL =
  'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );'

const MARK = '/* canary: light culling */'

/** Returns how many light loops were patched; 0 means three has changed. */
export function installLightCulling(): number {
  const chunk = ShaderChunk.lights_fragment_begin
  if (chunk.includes(MARK)) return -1
  if (fixDisabled('lightcull')) return 0

  const parts = chunk.split(CALL)
  const found = parts.length - 1
  if (found === 0) {
    console.warn(
      '[lightCulling] three\'s light loop no longer matches; lights are unculled (correct, slower).',
    )
    return 0
  }
  ShaderChunk.lights_fragment_begin =
    MARK + '\n' + parts.join(`if ( directLight.visible ) { ${CALL} }`)
  return found
}

installLightCulling()
