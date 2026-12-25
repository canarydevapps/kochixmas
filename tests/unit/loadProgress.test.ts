import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  STAGES,
  currentStage,
  overallFraction,
  percentText,
  scriptsFraction,
  stageLine,
  stageStart,
  type StageStates,
} from '../../src/world/loading/stages'

/** Anything that reads as a time: "5 s", "12s", "3 sec", "seconds". */
const SECONDS = /\d\s*s\b|\bsec(ond)?s?\b/i

describe('stages', () => {
  it('weights sum to 1', () => {
    const sum = STAGES.reduce((a, s) => a + s.weight, 0)
    expect(sum).toBeCloseTo(1, 10)
    for (const s of STAGES) expect(s.weight).toBeGreaterThan(0)
  })

  it('a stage starts where the ones before it end', () => {
    expect(stageStart('scripts')).toBe(0)
    expect(stageStart('world')).toBeCloseTo(STAGES[0].weight + STAGES[1].weight, 10)
    const done: StageStates = { scripts: { fraction: 1 }, assets: { fraction: 1 } }
    expect(overallFraction(done)).toBeCloseTo(stageStart('world'), 10)
  })

  it('counts real work: shader programs move the bar program by program', () => {
    const base: StageStates = {
      scripts: { fraction: 1 },
      assets: { fraction: 1 },
      world: { fraction: 1 },
    }
    let last = overallFraction(base)
    for (let done = 0; done <= 104; done++) {
      const f = overallFraction({ ...base, shaders: { fraction: done / 104, done, total: 104 } })
      expect(f).toBeGreaterThanOrEqual(last)
      last = f
    }
    expect(last).toBeCloseTo(stageStart('firstFrame'), 10)
  })

  it('names the step under way, with its count', () => {
    const states: StageStates = {
      scripts: { fraction: 1 },
      world: { fraction: 1 },
      shaders: { fraction: 48 / 104, done: 48, total: 104 },
    }
    const info = currentStage(states)
    expect(info.name).toBe('shaders')
    expect(stageLine(info, states.shaders)).toBe('Preparing graphics (48/104)')
  })

  it('skips the picture step when nothing ever loads a picture', () => {
    expect(currentStage({ scripts: { fraction: 1 }, world: { fraction: 0 } }).name).toBe('world')
    expect(
      currentStage({ scripts: { fraction: 1 }, assets: { fraction: 0.5, done: 1, total: 2 } }).name,
    ).toBe('assets')
  })

  it('scripts: counts files against the last visit, never claims done early', () => {
    expect(scriptsFraction(0, 300)).toBe(0)
    expect(scriptsFraction(150, 300)).toBeCloseTo(0.5)
    expect(scriptsFraction(400, 300)).toBeLessThan(1)
    // No total to go on: rises with every file, never reaches 1.
    expect(scriptsFraction(20, null)).toBeLessThan(scriptsFraction(200, null))
    expect(scriptsFraction(5000, null)).toBeLessThan(1)
  })

  it('percent: whole numbers, 99% at most until ready', () => {
    expect(percentText(0.466, false)).toBe('46%')
    expect(percentText(0.999, false)).toBe('99%')
    expect(percentText(1, false)).toBe('99%')
    expect(percentText(0.2, true)).toBe('100%')
  })

  it('never shows seconds', () => {
    const samples: StageStates[] = [
      {},
      { scripts: { fraction: 0.4, done: 120, total: 300 } },
      { scripts: { fraction: 1 }, world: { fraction: 0 } },
      { scripts: { fraction: 1 }, world: { fraction: 1 }, shaders: { fraction: 0.5, done: 5, total: 10 } },
      { scripts: { fraction: 1 }, world: { fraction: 1 }, shaders: { fraction: 1 }, firstFrame: { fraction: 0.45 } },
    ]
    for (const states of samples) {
      const info = currentStage(states)
      const text = `${percentText(overallFraction(states), false)} ${stageLine(info, states[info.name])}`
      expect(text).not.toMatch(SECONDS)
    }
    for (const s of STAGES) expect(s.label).not.toMatch(SECONDS)
  })
})

describe('progress store', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  async function freshStore() {
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    })
    vi.resetModules()
    const mod = await import('../../src/world/loading/progress')
    return { mod, data }
  }

  it('starts with the scripts in and the world build next', async () => {
    const { mod } = await freshStore()
    const p = mod.getLoadProgress()
    expect(p.ready).toBe(false)
    expect(p.stage).toBe('world')
    expect(p.fraction).toBeCloseTo(stageStart('assets'), 10)
    expect(p.line).toBe('Building Fort Kochi')
  })

  it('only moves forward, finishes at 100% on ready, never shows seconds', async () => {
    vi.useFakeTimers()
    const { mod } = await freshStore()
    const seen: number[] = []
    const texts: string[] = []
    const off = mod.subscribeLoadProgress(() => {
      const p = mod.getLoadProgress()
      seen.push(p.fraction)
      texts.push(`${p.percent} ${p.line}`)
    })
    mod.markDone('world')
    for (let done = 0; done <= 50; done += 5) {
      mod.reportStage('shaders', done / 100, [done, 100])
      vi.advanceTimersByTime(250)
    }
    mod.reportStage('shaders', 0.1, [10, 100]) // a late, smaller report: ignored
    vi.advanceTimersByTime(250)
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1])
    expect(mod.getLoadProgress().stage).toBe('shaders')

    mod.markWorldReady()
    const done = mod.getLoadProgress()
    expect(done.ready).toBe(true)
    expect(done.fraction).toBe(1)
    expect(done.percent).toBe('100%')
    for (const t of texts) expect(t).not.toMatch(SECONDS)
    off()
  })

  it('ignores names it does not know instead of skewing the bar', async () => {
    const { mod } = await freshStore()
    const before = mod.getLoadProgress().fraction
    mod.reportStage('somethingElse', 1)
    vi.useFakeTimers()
    const off = mod.subscribeLoadProgress(() => {})
    vi.advanceTimersByTime(250)
    expect(mod.getLoadProgress().fraction).toBe(before)
    off()
  })
})
