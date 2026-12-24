import { describe, expect, it } from 'vitest'

import {
  BEATS_PER_BAR,
  DUEL_BARS,
  LANES,
  barsForRound,
  generateChart,
  roundSeconds,
} from '../../src/world/dancegame/chart'
import {
  GOOD_MS,
  MARK_MISS,
  PERFECT_MS,
  Round,
  TOKENS_PER_ROUND_CAP,
  applyJudgement,
  emptyScore,
  judge,
  maxScoreFor,
  multiplier,
  readBest,
  saveBest,
  tokensForScore,
} from '../../src/world/dancegame/scoring'
import { DANCE_MAX_SCORE, readDanceEvent, wireScore } from '../../src/world/dancegame/wire'

describe('chart generation', () => {
  it('is deterministic per seed and differs between seeds', () => {
    const a = generateChart(12345, DUEL_BARS)
    const b = generateChart(12345, DUEL_BARS)
    const c = generateChart(54321, DUEL_BARS)
    expect(a.notes).toEqual(b.notes)
    expect(a.notes).not.toEqual(c.notes)
  })

  it('stays on the beat grid, sorted, in range, never two notes at once', () => {
    for (const seed of [1, 7, 99, 2024, 0x7fffffff]) {
      const chart = generateChart(seed, 20)
      expect(chart.lengthBeats).toBe(20 * BEATS_PER_BAR)
      let previous = -1
      for (const note of chart.notes) {
        expect(note.beat).toBeGreaterThan(previous)
        expect(note.beat * 2).toBe(Math.round(note.beat * 2))
        expect(note.lane).toBeGreaterThanOrEqual(0)
        expect(note.lane).toBeLessThan(LANES)
        expect(note.beat).toBeLessThan(chart.lengthBeats)
        previous = note.beat
      }
      // Every bar's downbeat is a note.
      for (let bar = 0; bar < chart.bars; bar++) {
        expect(chart.notes.some((n) => n.beat === bar * BEATS_PER_BAR)).toBe(true)
      }
    }
  })

  it('never puts one lane three times in a row', () => {
    const chart = generateChart(31337, 24)
    for (let i = 2; i < chart.notes.length; i++) {
      const same = chart.notes[i].lane === chart.notes[i - 1].lane && chart.notes[i - 1].lane === chart.notes[i - 2].lane
      expect(same).toBe(false)
    }
  })

  it('a solo round lasts 30-45 s across the DJ tempo range', () => {
    for (let bpm = 96; bpm <= 132; bpm += 4) {
      const seconds = roundSeconds(barsForRound(bpm), bpm)
      expect(seconds).toBeGreaterThanOrEqual(30)
      expect(seconds).toBeLessThanOrEqual(45)
    }
  })
})

describe('timing windows and scoring', () => {
  it('judges Perfect, Good and no-hit by the ms windows', () => {
    expect(judge(0)).toBe('perfect')
    expect(judge(-PERFECT_MS)).toBe('perfect')
    expect(judge(PERFECT_MS + 1)).toBe('good')
    expect(judge(-GOOD_MS)).toBe('good')
    expect(judge(GOOD_MS + 1)).toBeNull()
    expect(judge(Number.NaN)).toBeNull()
  })

  it('combo multiplier steps every 10 and caps at x3', () => {
    expect(multiplier(1)).toBe(1)
    expect(multiplier(10)).toBe(1)
    expect(multiplier(11)).toBe(1.5)
    expect(multiplier(41)).toBe(3)
    expect(multiplier(500)).toBe(3)
  })

  it('a miss breaks the combo and scores nothing', () => {
    const s = emptyScore()
    applyJudgement(s, 'perfect')
    applyJudgement(s, 'good')
    expect(s.combo).toBe(2)
    expect(s.score).toBe(150)
    applyJudgement(s, 'miss')
    expect(s.combo).toBe(0)
    expect(s.maxCombo).toBe(2)
    expect(s.score).toBe(150)
  })

  it('tokens are score/200, capped at 30 a round', () => {
    expect(tokensForScore(0)).toBe(0)
    expect(tokensForScore(199)).toBe(0)
    expect(tokensForScore(1000)).toBe(5)
    expect(tokensForScore(maxScoreFor(200))).toBe(TOKENS_PER_ROUND_CAP)
    expect(tokensForScore(Number.POSITIVE_INFINITY)).toBe(0)
    expect(tokensForScore(-5)).toBe(0)
  })

  it('the highest possible chart score fits the wire cap', () => {
    const biggest = generateChart(1, 24)
    expect(maxScoreFor(24 * 8)).toBeLessThanOrEqual(DANCE_MAX_SCORE)
    expect(maxScoreFor(biggest.notes.length)).toBeLessThanOrEqual(DANCE_MAX_SCORE)
  })
})

describe('a round against the beat', () => {
  const bpm = 120 // 500 ms a beat
  it('perfect presses on every note score the maximum', () => {
    const chart = generateChart(42, 8)
    const round = new Round(chart)
    for (const note of chart.notes) {
      round.update(note.beat, bpm)
      expect(round.press(note.lane, note.beat + 0.02, bpm)?.judgement).toBe('perfect')
    }
    round.update(chart.lengthBeats + 2, bpm)
    expect(round.finished).toBe(true)
    expect(round.score.score).toBe(maxScoreFor(chart.notes.length))
    expect(round.score.miss).toBe(0)
  })

  it('unpressed notes become misses once past the window', () => {
    const chart = generateChart(42, 8)
    const round = new Round(chart)
    round.update(chart.notes[0].beat + GOOD_MS / 500 - 0.01, bpm)
    expect(round.score.miss).toBe(0)
    round.update(chart.notes[0].beat + GOOD_MS / 500 + 0.01, bpm)
    expect(round.marks[0]).toBe(MARK_MISS)
    round.update(chart.lengthBeats + 2, bpm)
    expect(round.score.miss).toBe(chart.notes.length)
  })

  it('a stray press in the wrong lane or far from a note does nothing', () => {
    const chart = generateChart(42, 8)
    const round = new Round(chart)
    const first = chart.notes[0]
    expect(round.press((first.lane + 1) % 4, first.beat, bpm)).toBeNull()
    expect(round.press(first.lane, first.beat - 1, bpm)).toBeNull()
    expect(round.score.combo).toBe(0)
    expect(round.press(first.lane, first.beat + 0.2, bpm)?.judgement).toBe('good') // 100 ms late
  })
})

describe('personal best', () => {
  it('keeps only a higher score', () => {
    const map = new Map<string, string>()
    const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) }
    expect(readBest(storage)).toBe(0)
    expect(saveBest(500, storage)).toBe(true)
    expect(saveBest(400, storage)).toBe(false)
    expect(readBest(storage)).toBe(500)
    map.set('canarymas.dancegame.best', 'garbage')
    expect(readBest(storage)).toBe(0)
  })
})

describe('dance-off events from the server', () => {
  it('accepts well-formed events', () => {
    expect(readDanceEvent({ k: 'ch', id: 'd1', from: 'p-2', n: 'Anu' })).toEqual({
      k: 'ch',
      id: 'd1',
      from: 'p-2',
      name: 'Anu',
    })
    const go = readDanceEvent({ k: 'go', id: 'd1', a: 'p-1', b: 'p-2', an: 'Ravi', bn: 'Anu', seed: 77, at: 1000 })
    expect(go?.k).toBe('go')
    const rs = readDanceEvent({ k: 'rs', id: 'd1', a: 'p-1', b: 'p-2', an: 'R', bn: 'A', sa: 10, sb: 5, w: 'p-1' })
    expect(rs).toMatchObject({ winner: 'p-1', aScore: 10, bScore: 5 })
  })

  it('rejects anything malformed or hostile', () => {
    const bad: unknown[] = [
      null,
      [],
      'x',
      { k: 'ch' },
      { k: 'ch', id: 'd1' },
      { k: 'go', id: 'd1', a: 'p', b: 'p', seed: 1, at: 1 },
      { k: 'go', id: 'd1', a: 'p', b: 'q', seed: 0, at: 1 },
      { k: 'go', id: 'd1', a: 'p', b: 'q', seed: 1.5, at: 1 },
      { k: 'sc', id: 'd1', from: 'p', s: -1 },
      { k: 'sc', id: 'd1', from: 'p', s: DANCE_MAX_SCORE + 1 },
      { k: 'no', id: 'd1', r: 'whatever' },
      { k: 'zz', id: 'd1' },
      { k: 'ch', id: 'x'.repeat(65), from: 'p' },
    ]
    for (const payload of bad) expect(readDanceEvent(payload)).toBeNull()
    // A winner that is neither dancer reads as a draw, not a crown for a stranger.
    expect(readDanceEvent({ k: 'rs', id: 'd', a: 'a', b: 'b', sa: 1, sb: 1, w: 'c' })).toMatchObject({ winner: '' })
    // Names cannot carry markup.
    expect(readDanceEvent({ k: 'ch', id: 'd', from: 'p', n: '<b>Hi</b>' })).toMatchObject({ name: 'bHi/b' })
  })

  it('clamps outgoing scores to what the server accepts', () => {
    expect(wireScore(-3)).toBe(0)
    expect(wireScore(12.7)).toBe(12)
    expect(wireScore(1e9)).toBe(DANCE_MAX_SCORE)
  })
})
