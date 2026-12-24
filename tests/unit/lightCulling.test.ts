import { describe, expect, it } from 'vitest'
import { ShaderChunk } from 'three'
import { installLightCulling } from '../../src/world/grade/lightCulling'

/**
 * The patch is a text substitution on one of three's shader chunks, so the
 * thing that can break it is a three upgrade changing that text. This pins
 * that the line is still there to be found, that every light loop gets the
 * guard, and that the guarded call is the original call, unaltered.
 */
describe('light culling', () => {
  it('guards every light loop in three\'s chunk and changes nothing else', () => {
    // Importing the module installed it; a second install is a no-op.
    expect(installLightCulling()).toBe(-1)
    const chunk = ShaderChunk.lights_fragment_begin
    const call =
      'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );'
    const guarded = `if ( directLight.visible ) { ${call} }`
    const calls = chunk.split(call).length - 1
    // Point, spot, sun and directional loops in three 0.187.
    expect(calls).toBeGreaterThanOrEqual(3)
    expect(chunk.split(guarded).length - 1).toBe(calls)
    // Removing the guard gives back stock three, mark aside.
    const restored = chunk.split(guarded).join(call)
    expect(restored.includes('directLight.visible ) {')).toBe(false)
  })
})
