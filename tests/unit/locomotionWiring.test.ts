import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/*
 * Negative controls for two hooks that were published and then written by
 * nobody. Both are inert at 0, so a fall compressed no leg and a ramp bent no
 * trunk, and every other test still passed -- the same shape of silence as the
 * emote relay that makes the midnight count always read 1.
 *
 * These assert the hooks are CALLED, not that they exist. A test that only
 * proves `rig.landingImpact` is declared would have passed throughout the
 * entire period the feature did nothing.
 */
const CONTROLLER = readFileSync(
  new URL('../../src/world/avatar/ThirdPersonController.tsx', import.meta.url),
  'utf8',
)
const GAIT = readFileSync(
  new URL('../../src/world/avatar/body/gait.ts', import.meta.url),
  'utf8',
)

/** Source with line and block comments removed, so a mention in prose cannot
 *  satisfy an assertion about a call. */
const code = (text: string) =>
  // CRLF-normalised first: a checkout with core.autocrlf hands back \r\n.
  text.replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')

describe('the gait is actually handed what physics measures', () => {
  const controller = code(CONTROLLER)

  it('writes landingImpact from the physics layer, not from a constant', () => {
    const line = controller
      .split('\n')
      .find((l) => l.includes('animator.gait.landingImpact'))
    expect(line, 'nothing assigns rig.landingImpact').toBeDefined()
    expect(line).toMatch(/vertical\.impactSpeed/)
  })

  it('gates landingImpact on the one-frame landing edge', () => {
    // impactSpeed is only meaningful on the frame `landed` is true; writing it
    // unconditionally would re-compress the leg every frame after a fall.
    const line = controller
      .split('\n')
      .find((l) => l.includes('animator.gait.landingImpact'))!
    expect(line).toMatch(/vertical\.landed/)
  })

  it('sets landingImpact BEFORE updateAnimator consumes it', () => {
    const write = controller.indexOf('animator.gait.landingImpact')
    const call = controller.indexOf('updateAnimator(\n', write)
    expect(write).toBeGreaterThan(-1)
    expect(call).toBeGreaterThan(write)
  })

  it('hands over the single smoothed grade, and does not re-filter it', () => {
    const line = controller
      .split('\n')
      .find((l) => l.includes('animator.gait.grade'))
    expect(line, 'nothing assigns rig.grade').toBeDefined()
    // `grade.current` is stepGrade's output. Anything else here -- a raw
    // measurement, or a second low-pass -- puts the lean on a different hill
    // from the speed.
    expect(line).toMatch(/grade\.current/)
    expect(line).not.toMatch(/stepGrade/)
  })

  it('smooths the grade in exactly one place', () => {
    const uses = controller.match(/stepGrade\s*\(/g) ?? []
    expect(uses.length).toBe(1)
  })
})

describe('the gait still expects them', () => {
  const gait = code(GAIT)

  it('consumes landingImpact and clears it, so it stays a one-frame value', () => {
    expect(gait).toMatch(/rig\.landingImpact/)
    expect(gait).toMatch(/rig\.landingImpact\s*=\s*0/)
  })

  it('feeds grade into the trunk lean', () => {
    expect(gait).toMatch(/slopeLean\s*\(\s*rig\.grade\s*\)/)
  })
})
