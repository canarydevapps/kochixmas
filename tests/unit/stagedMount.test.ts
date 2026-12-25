import { Fragment, createElement as h } from 'react'
import { describe, expect, it } from 'vitest'
import { planUnits } from '../../src/world/loading/StagedMount'
import { isStaging, stagedFraction, stagingBegin, stagingEnd, stagingProgress } from '../../src/world/loading/staging'

/**
 * The world is mounted in parts (src/world/loading/StagedMount.tsx). What is
 * pinned here is the ORDER: everything shader programs depend on -- lights,
 * fog, background, the frame owner -- goes in the first commit, groups are
 * opened so one lit child does not drag eight unlit siblings up front, and the
 * rest keeps its JSX order.
 */

function Lit() {
  return null
}
function Heavy() {
  return null
}
function Owner() {
  return null
}

describe('StagedMount.planUnits', () => {
  it('puts lights, attachments, fragments and upfront components first, the rest in order', () => {
    const top = [
      h('color', { key: 'c', attach: 'background' }),
      h(Heavy, { key: 'a' }),
      h('pointLight', { key: 'l' }),
      h('group', { key: 'g' }, h(Heavy, { key: 'h1' }), h(Lit, { key: 'lit' }), h(Heavy, { key: 'h2' })),
      h(Owner, { key: 'o' }),
      h(Fragment, { key: 'f' }),
      h(Heavy, { key: 'z' }),
    ]
    const units = planUnits(top, [Lit, Owner])
    const names = units.map((u) => `${u.first ? '!' : ''}${u.top}.${u.inner}`)
    expect(names).toEqual([
      // first commit, in JSX order
      '!0.-1', '!2.-1', '!3.1', '!4.-1', '!5.-1',
      // then the rest, in JSX order, group children one by one
      '1.-1', '3.0', '3.2', '6.-1',
    ])
  })
})

describe('staging state', () => {
  it('reports how much of the world is in, and when it is all in', () => {
    stagingBegin(4)
    expect(isStaging()).toBe(true)
    expect(stagedFraction()).toBe(0)
    stagingProgress(2)
    expect(stagedFraction()).toBe(0.5)
    // Never backwards.
    stagingProgress(1)
    expect(stagedFraction()).toBe(0.5)
    stagingEnd()
    expect(isStaging()).toBe(false)
    expect(stagedFraction()).toBe(1)
  })
})
