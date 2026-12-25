import { describe, expect, it } from 'vitest'
import { createBeatClock, DJ_SEED } from '../../src/world/veli/dj/beat'
import {
  CYCLE_MS,
  dropTimesBetween,
  SECTIONS,
  SET_EPOCH_MS,
  SET_TRACKS,
  setBeatInfo,
  setPositionAt,
  TRACK_BEATS,
  trackMs,
} from '../../src/world/veli/dj/djSet'
import { createOnsetFollower } from '../../src/world/veli/dj/djPulse'
import { dropAgeSeconds } from '../../src/world/veli/dj/stageFx'
import { paLevel, paShelfDb } from '../../src/audio/djMusic'
import { djHintReason, HINT_RANGE } from '../../src/components/DjSoundHint'
import { SOURCES } from '../../src/audio/sources'

const NYE = Date.UTC(2026, 11, 31, 18, 30) // midnight in Kochi

describe('the DJ set: structure', () => {
  it('every section is whole eight-bar phrases, so lights and music agree on the grid', () => {
    for (const s of SECTIONS) expect(s.bars % 8).toBe(0)
    expect(TRACK_BEATS % 32).toBe(0)
    expect(TRACK_BEATS).toBe(352)
  })

  it('has builds and two drops per track, each drop straight after a build', () => {
    const kinds = SECTIONS.map((s) => s.kind)
    expect(kinds.filter((k) => k === 'drop')).toHaveLength(2)
    kinds.forEach((k, i) => {
      if (k === 'drop') expect(kinds[i - 1]).toBe('build')
    })
  })

  it('changes track every couple of minutes, ~16 minutes round the whole set', () => {
    for (const t of SET_TRACKS) {
      expect(trackMs(t)).toBeGreaterThan(150_000)
      expect(trackMs(t)).toBeLessThan(180_000)
    }
    expect(SET_TRACKS.length).toBeGreaterThanOrEqual(5)
    expect(CYCLE_MS).toBeGreaterThan(14 * 60_000)
    expect(CYCLE_MS).toBeLessThan(19 * 60_000)
    expect(new Set(SET_TRACKS.map((t) => t.title)).size).toBe(SET_TRACKS.length)
  })

  it('visits every track and every section in one cycle, in order', () => {
    const seen: string[] = []
    for (let ms = 0; ms < CYCLE_MS; ms += 500) {
      const p = setPositionAt(SET_EPOCH_MS + ms)
      const key = `${p.trackIndex}:${p.sectionIndex}`
      if (seen[seen.length - 1] !== key) seen.push(key)
    }
    expect(seen).toHaveLength(SET_TRACKS.length * SECTIONS.length)
    expect(seen[0]).toBe('0:0')
    expect(seen[seen.length - 1]).toBe(`${SET_TRACKS.length - 1}:${SECTIONS.length - 1}`)
  })
})

describe('the DJ set: on the world clock', () => {
  it('is a pure function of the clock: two visitors at the same instant hear the same bar', () => {
    for (const ms of [NYE, NYE + 12_345, NYE + 999_999]) {
      expect(setPositionAt(ms)).toEqual(setPositionAt(ms))
    }
    // And it repeats exactly once a cycle.
    const a = setPositionAt(NYE)
    const b = setPositionAt(NYE + CYCLE_MS)
    expect(b.trackIndex).toBe(a.trackIndex)
    expect(b.beats).toBeCloseTo(a.beats, 6)
  })

  it('drops land at deterministic instants, straight out of a build', () => {
    const drops = dropTimesBetween(NYE, NYE + CYCLE_MS)
    expect(drops).toHaveLength(SET_TRACKS.length * 2)
    for (const at of drops) {
      const on = setPositionAt(at + 1)
      expect(on.section).toBe('drop')
      expect(on.drop).toBe(true)
      expect(on.dropImpact).toBeGreaterThan(0.99)
      expect(on.sectionBeat).toBeLessThan(0.01)
      expect(setPositionAt(at - 50).section).toBe('build')
      expect(on.energy).toBe(1)
    }
    // Sorted, and never two inside the same minute.
    for (let i = 1; i < drops.length; i++) expect(drops[i] - drops[i - 1]).toBeGreaterThan(30_000)
  })

  it('builds rise in energy into the drop, the break is the quiet part', () => {
    const first = dropTimesBetween(NYE, NYE + CYCLE_MS).find((at) => setPositionAt(at + 1).sectionIndex === 3)!
    const track = setPositionAt(first + 1).track
    const bar = (4 * 60_000) / track.bpm
    const early = setPositionAt(first - 7.5 * bar)
    const late = setPositionAt(first - 0.5 * bar)
    expect(early.build && late.build).toBe(true)
    expect(late.energy).toBeGreaterThan(early.energy)
    const breakdown = setPositionAt(first + 17 * bar)
    expect(breakdown.section).toBe('break')
    expect(breakdown.energy).toBeLessThan(0.5)
  })

  it('setBeatInfo agrees with setPositionAt about where a beat falls', () => {
    for (let ms = 0; ms < CYCLE_MS; ms += 7_919) {
      const p = setPositionAt(SET_EPOCH_MS + ms)
      const info = setBeatInfo(p.beats)
      expect(info.trackIndex).toBe(p.trackIndex)
      expect(info.section).toBe(p.section)
    }
  })

  it('the beat clock follows the set: two browsers on one clock agree on the beat and the drop', () => {
    let now = NYE
    const timeline = () => now
    const a = createBeatClock(DJ_SEED, { timeline })
    const b = createBeatClock(DJ_SEED, { timeline })
    // `b` started 40 s later and runs at a different frame rate.
    for (let t = 0; t < 40; t += 1 / 60) {
      now = NYE + t * 1000
      a.advance(t, 1)
    }
    for (let t = 100; t < 130; t += 1 / 30) {
      now = NYE + (t - 90) * 1000
      a.advance(t - 90 + 1e-6, 1)
      b.advance(t, 1)
    }
    const want = setPositionAt(now)
    expect(Math.abs(a.state.beats - want.beats)).toBeLessThan(0.05)
    expect(Math.abs(b.state.beats - want.beats)).toBeLessThan(0.05)
    expect(a.state.section).toBe(want.section)
    expect(b.state.drop).toBe(want.drop)
    expect(b.state.trackIndex).toBe(want.trackIndex)
  })

  it('on a drop the clock reports the drop, its impact, and a full-energy floor', () => {
    const [at] = dropTimesBetween(NYE, NYE + CYCLE_MS)
    let now = at - 2000
    const clock = createBeatClock(DJ_SEED, { timeline: () => now })
    for (let t = 0; t < 2.5; t += 1 / 60) {
      now = at - 2000 + t * 1000
      clock.advance(t, 0)
    }
    expect(clock.state.drop).toBe(true)
    expect(clock.state.dropImpact).toBeGreaterThan(0.5)
    // Daylight (phase 0) still gets a proper drop: the set runs all day.
    expect(clock.state.energy).toBeGreaterThan(0.8)
    const age = dropAgeSeconds(clock.state.dropImpact, clock.state.bpm)
    expect(age).not.toBeNull()
    expect(age!).toBeGreaterThan(0.2)
    expect(age!).toBeLessThan(0.8)
  })

  it('without a timeline the clock still free-runs as before', () => {
    const clock = createBeatClock(DJ_SEED)
    clock.advance(0, 0.5)
    clock.advance(0.05, 0.5)
    expect(clock.state.section).toBe('free')
    expect(clock.state.trackIndex).toBe(-1)
  })
})

describe('the PA: loud near the stage, louder the closer you are', () => {
  it('is loud at the barrier, falls with distance, and is gone past `far`', () => {
    const atBarrier = paLevel(4, 1, 0, 0)
    expect(atBarrier).toBeGreaterThan(0.8)
    let last = Infinity
    for (const d of [5, 18, 25, 40, 60, 90, 140, 200]) {
      const g = paLevel(d, 1, 0, 0.5)
      expect(g).toBeLessThanOrEqual(last)
      last = g
    }
    expect(paLevel(30, 1, 0, 0.5)).toBeGreaterThan(0.4)
    expect(paLevel(SOURCES.dj_stage.far + 1, 1, 0, 1)).toBe(0)
  })

  it('is loud in daylight too, and the front beats behind the stage', () => {
    expect(paLevel(10, 1, 0, 0) / paLevel(10, 1, 0, 1)).toBeGreaterThan(0.8)
    expect(paLevel(20, 1, 0, 1)).toBeGreaterThan(paLevel(20, -1, 0, 1))
    expect(paLevel(20, -1, 0, 1)).toBeGreaterThan(0.3)
  })

  it('adds bass as you walk in', () => {
    expect(paShelfDb(5)).toBeCloseTo(9, 3)
    expect(paShelfDb(80)).toBe(0)
  })
})

describe('the "Tap to hear the DJ" hint', () => {
  it('shows near the stage when sound is locked, muted or at zero; never far away', () => {
    expect(djHintReason(false, true, 0.8, 30)).toBe('locked')
    expect(djHintReason(true, true, 0.8, 30)).toBe('muted')
    expect(djHintReason(true, false, 0, 30)).toBe('slider')
    expect(djHintReason(true, false, 0.8, 30)).toBeNull()
    expect(djHintReason(false, true, 0.8, HINT_RANGE + 1)).toBeNull()
  })
})

describe('a playlist song without a bpm still drives the show', () => {
  it('the onset follower finds a 128 bpm kick in a bass envelope', () => {
    const follow = createOnsetFollower()
    const dt = 1 / 60
    const period = 60 / 128
    let onsets = 0
    for (let t = 0; t < 30; t += dt) {
      const phase = (t % period) / period
      const energy = 0.15 + 0.6 * Math.exp(-phase * 10)
      if (follow(energy, dt).onset && t > 2) onsets++
    }
    const expected = (28 / period) | 0
    expect(onsets).toBeGreaterThan(expected * 0.85)
    expect(onsets).toBeLessThan(expected * 1.15)
  })
})

describe('the wall\'s original "now playing" artwork', () => {
  it('every motif and theme comes round in one set, in sync with the sections', async () => {
    const { ART_MOTIFS, ART_THEMES, setCardStyle, songCardStyle } = await import('../../src/world/veli/dj/djArt')
    const motifs = new Set<string>()
    const themes = new Set<number>()
    for (let t = 0; t < SET_TRACKS.length; t++) {
      for (let s = 0; s < SECTIONS.length; s++) {
        const style = setCardStyle(t, s)
        motifs.add(style.motif)
        themes.add(style.theme)
      }
    }
    expect(motifs.size).toBe(ART_MOTIFS.length)
    expect(themes.size).toBe(Math.min(ART_THEMES.length, SET_TRACKS.length))
    expect(songCardStyle('Kochi Nights')).toEqual(songCardStyle('Kochi Nights'))
    for (const t of SET_TRACKS) expect(t.titleMl).toMatch(/[\u0D00-\u0D7F]/)
  })
})
