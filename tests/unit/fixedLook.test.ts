import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  chooseLook,
  lookDaylight,
  lookForHour,
  lookPinned,
  type LookName,
} from '../../src/world/look'
import { ShadowSchedule, SHADOW_REFRESH_MS } from '../../src/world/grade/shadowSchedule'
import { midnightStateAt, sequenceSeconds } from '../../src/world/pappanji/midnightSequence'
import { burnStateAt } from '../../src/world/pappanji/burn'
import { programmeAt } from '../../src/world/stage/programme'

const ROOT = join(import.meta.dirname, '..', '..')

/** A moment on New Year's Eve at the given Kochi (IST) wall-clock time. */
function ist(hhmm: string): Date {
  return new Date(`2026-12-31T${hhmm}:00+05:30`)
}

describe('fixed looks: which preset a visitor sees', () => {
  const cases: [string, LookName][] = [
    ['03:00', 'night'],
    ['05:59', 'night'],
    ['06:00', 'day'],
    ['09:00', 'day'],
    ['13:00', 'day'],
    ['17:30', 'day'],
    ['17:59', 'day'],
    ['18:00', 'evening'],
    ['18:15', 'evening'],
    ['18:29', 'evening'],
    ['18:30', 'night'],
    ['18:59', 'night'],
    ['19:00', 'night'],
    ['20:00', 'night'],
    ['23:59', 'night'],
    ['00:00', 'night'],
  ]
  for (const [time, look] of cases) {
    it(`${time} IST shows ${look}`, () => {
      expect(chooseLook('', ist(time))).toBe(look)
    })
  }

  it('uses the Kochi clock whatever the visitor timezone', () => {
    // 13:00 UTC is 18:30 IST: night in Kochi, though it is afternoon in London.
    expect(chooseLook('', new Date('2026-12-31T13:00:00Z'))).toBe('night')
    expect(chooseLook('', new Date('2026-12-31T12:59:00Z'))).toBe('evening')
    expect(chooseLook('', new Date('2026-12-31T12:29:00Z'))).toBe('day')
  })

  it('?look= names a preset outright and beats both ?hour= and the clock', () => {
    expect(chooseLook('?look=day', ist('23:00'))).toBe('day')
    expect(chooseLook('?look=evening', ist('23:00'))).toBe('evening')
    expect(chooseLook('?look=night', ist('09:00'))).toBe('night')
    expect(chooseLook('?look=evening&hour=23', ist('23:00'))).toBe('evening')
    // An unknown name is ignored rather than breaking the page.
    expect(chooseLook('?look=noon', ist('09:00'))).toBe('day')
  })

  it('?hour= maps onto the same three bands', () => {
    expect(chooseLook('?hour=23', ist('09:00'))).toBe('night')
    expect(chooseLook('?hour=23.9&seq=-70', ist('09:00'))).toBe('night')
    expect(chooseLook('?hour=12', ist('23:00'))).toBe('day')
    expect(chooseLook('?hour=18.2', ist('23:00'))).toBe('evening')
    expect(chooseLook('?hour=18.5', ist('09:00'))).toBe('night')
    expect(chooseLook('?hour=5.5', ist('09:00'))).toBe('night')
    expect(chooseLook('?hour=6', ist('23:00'))).toBe('day')
  })

  it('a pinned look is not re-checked against the clock', () => {
    expect(lookPinned('?look=night')).toBe(true)
    expect(lookPinned('?hour=21')).toBe(true)
    expect(lookPinned('?seq=-70')).toBe(false)
    expect(lookPinned('')).toBe(false)
  })

  it('lookForHour has exactly three boundaries a day', () => {
    let changes = 0
    for (let m = 1; m < 24 * 60; m++) {
      if (lookForHour(m / 60) !== lookForHour((m - 1) / 60)) changes++
    }
    expect(changes).toBe(3)
  })
})

describe('fixed looks: the presets themselves', () => {
  it('each preset is one stable object, so the memoised scene never re-renders for it', () => {
    expect(lookDaylight('night')).toBe(lookDaylight('night'))
    expect(lookDaylight('evening')).toBe(lookDaylight('evening'))
    expect(lookDaylight('day')).toBe(lookDaylight('day'))
  })

  it('day is daylight, evening a sunset with the lamps coming on, night full night', () => {
    const day = lookDaylight('day')
    expect(day.nightFactor).toBe(0)
    expect(day.showSun).toBe(true)
    expect(day.sunDiscPosition[1]).toBeGreaterThan(60)
    expect(day.showStars).toBe(false)

    const evening = lookDaylight('evening')
    expect(evening.showSun).toBe(true)
    expect(evening.sunDiscPosition[1]).toBeGreaterThan(2)
    expect(evening.sunDiscPosition[1]).toBeLessThan(20)
    expect(evening.nightFactor).toBeGreaterThan(0.1)
    expect(evening.nightFactor).toBeLessThan(0.3)

    const night = lookDaylight('night')
    expect(night.nightFactor).toBe(1)
    expect(night.showStars).toBe(true)
  })

  it('every preset keeps the bloom chain on, so no program set changes between looks', () => {
    // Below SKIP_BELOW the chain would bypass itself and every lit program
    // would recompile at 18:00; NightBloom.keepChain stops that, and the
    // night-only objects (stars, fireworks) are handled by the warm-up.
    const bloom = readFileSync(join(ROOT, 'src/world/grade/bloom.ts'), 'utf8')
    expect(bloom).toMatch(/strength: this\.keepChain \? CHAIN_IDLE_STRENGTH : 0/)
    const grade = readFileSync(join(ROOT, 'src/world/grade/NightGrade.tsx'), 'utf8')
    expect(grade).toMatch(/keepChain = true/)
    for (const name of ['evening', 'night'] as const) {
      expect(lookDaylight(name).nightFactor).toBeGreaterThan(0.04)
    }
  })
})

describe('fixed looks: the event timeline is not part of the look', () => {
  it('the midnight sequence and the burn are pure functions of the countdown', () => {
    // Same inputs, same answers: nothing about the look reaches them.
    for (const t of [-70, -10, 0, 55, 300, 520]) {
      expect(midnightStateAt(t)).toEqual(midnightStateAt(t))
      expect(burnStateAt(Math.max(t, 0))).toEqual(burnStateAt(Math.max(t, 0)))
    }
    expect(sequenceSeconds(10)).toBe(-10)
  })

  it('no timeline module imports the look or the daylight model', () => {
    const files = [
      'src/world/pappanji/midnightSequence.ts',
      'src/world/pappanji/burn.ts',
      'src/world/pappanji/rehearsal.ts',
      'src/world/social/midnight.ts',
      'src/world/stage/programme.ts',
      ...listTs('src/world/midnight'),
    ]
    for (const file of files) {
      const source = readFileSync(join(ROOT, file), 'utf8')
      expect(source, file).not.toMatch(/from ['"][./]*(?:world\/)?(?:look|daylight)['"]/)
      expect(source, file).not.toMatch(/useDaylight/)
    }
  })

  it('the stage programme still follows the clock hour, not the preset', () => {
    // 21:00 and 23:30 are both the night preset, but different acts.
    expect(programmeAt(21).act.id).not.toBe(programmeAt(23.5).act.id)
    const scene = readFileSync(join(ROOT, 'src/world/Scene.tsx'), 'utf8')
    expect(scene).toMatch(/programmeAt\(hour\)/)
    expect(scene).not.toMatch(/programmeAt\(daylight\.hour\)/)
  })
})

describe('static shadows: the map is not redrawn every frame', () => {
  it('redraws on the first frames, on a look change and every refresh interval only', () => {
    const schedule = new ShadowSchedule(SHADOW_REFRESH_MS, 8)
    const look = {}
    let redraws = 0
    const frames = 600 // ten seconds at 60 fps
    for (let f = 0; f < frames; f++) if (schedule.due(f * (1000 / 60), look)) redraws++
    // 8 settle frames, then one every two seconds.
    expect(redraws).toBeLessThanOrEqual(8 + Math.ceil(10_000 / SHADOW_REFRESH_MS) + 1)
    expect(redraws).toBeLessThan(frames / 20)

    // The look changes: redrawn on that very frame.
    const night = { other: true }
    expect(schedule.due(frames * (1000 / 60), night)).toBe(true)
    expect(schedule.due(frames * (1000 / 60) + 16, night)).toBe(false)
  })

  it('the scene mounts it, and moving figures do not cast into the static map', () => {
    const scene = readFileSync(join(ROOT, 'src/world/Scene.tsx'), 'utf8')
    expect(scene).toMatch(/<StaticShadows lookKey=\{daylight\} \/>/)
    const remote = readFileSync(join(ROOT, 'src/world/RemotePlayers.tsx'), 'utf8')
    expect(remote).not.toMatch(/Instances[^>]*\bcastShadow\b/)
    const controller = readFileSync(join(ROOT, 'src/world/avatar/ThirdPersonController.tsx'), 'utf8')
    expect(controller).toMatch(/<AvatarRig[^>]*castShadow=\{false\}/)
    const performers = readFileSync(join(ROOT, 'src/world/stage/humanRig.ts'), 'utf8')
    expect(performers).toMatch(/mesh\.castShadow = false/)
  })
})

function listTs(dir: string): string[] {
  const out: string[] = []
  const walk = (rel: string) => {
    for (const name of readdirSync(join(ROOT, rel))) {
      const child = `${rel}/${name}`
      if (statSync(join(ROOT, child)).isDirectory()) walk(child)
      else if (/\.tsx?$/.test(name)) out.push(child)
    }
  }
  walk(dir)
  return out
}
