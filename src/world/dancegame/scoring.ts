/**
 * Timing windows, points, combos, tokens and the personal best.
 *
 * Plus `Round`: the judge for one play of a chart. It holds no clock. The
 * caller tells it where the song is (in beats, from the DJ's beat clock) and
 * at what tempo; that keeps it testable in a loop and keeps it on the same
 * grid as the lights and the music.
 */

import type { Chart } from './chart'

export type Judgement = 'perfect' | 'good' | 'miss'

/** Hit within this many ms of the note: Perfect. */
export const PERFECT_MS = 70
/** Hit within this many ms: Good. Further out a press does not count. */
export const GOOD_MS = 140

export const POINTS: Readonly<Record<Judgement, number>> = { perfect: 100, good: 50, miss: 0 }

/** Every 10 in a row adds x0.5, up to x3. */
export const COMBO_STEP = 10
export const MAX_MULTIPLIER = 3

/** Tokens: one per this many points... */
export const SCORE_PER_TOKEN = 200
/** ...and never more than this from one round. */
export const TOKENS_PER_ROUND_CAP = 30
/** Extra tokens for winning a dance-off. */
export const DUEL_WIN_BONUS = 5

/** Judge a press `offsetMs` away from its note (negative = early). */
export function judge(offsetMs: number): Judgement | null {
  if (!Number.isFinite(offsetMs)) return null
  const off = Math.abs(offsetMs)
  if (off <= PERFECT_MS) return 'perfect'
  if (off <= GOOD_MS) return 'good'
  return null
}

/** Multiplier for a hit that brings the combo to `combo`. */
export function multiplier(combo: number): number {
  if (combo <= 0) return 1
  const steps = Math.floor((combo - 1) / COMBO_STEP)
  return Math.min(MAX_MULTIPLIER, 1 + steps * 0.5)
}

export type ScoreState = {
  score: number
  combo: number
  maxCombo: number
  perfect: number
  good: number
  miss: number
}

export function emptyScore(): ScoreState {
  return { score: 0, combo: 0, maxCombo: 0, perfect: 0, good: 0, miss: 0 }
}

/** Fold one judgement into the score, in place. Returns points gained. */
export function applyJudgement(state: ScoreState, judgement: Judgement): number {
  if (judgement === 'miss') {
    state.miss++
    state.combo = 0
    return 0
  }
  state.combo++
  if (state.combo > state.maxCombo) state.maxCombo = state.combo
  if (judgement === 'perfect') state.perfect++
  else state.good++
  const gained = Math.round(POINTS[judgement] * multiplier(state.combo))
  state.score += gained
  return gained
}

/** The best possible score for `noteCount` notes, all Perfect. */
export function maxScoreFor(noteCount: number): number {
  let total = 0
  for (let combo = 1; combo <= noteCount; combo++) {
    total += Math.round(POINTS.perfect * multiplier(combo))
  }
  return total
}

export function tokensForScore(score: number): number {
  if (!Number.isFinite(score) || score <= 0) return 0
  return Math.min(TOKENS_PER_ROUND_CAP, Math.floor(score / SCORE_PER_TOKEN))
}

/** 0..100, hits weighted Perfect 1 / Good 0.5. */
export function accuracy(state: ScoreState): number {
  const total = state.perfect + state.good + state.miss
  if (total === 0) return 0
  return Math.round(((state.perfect + state.good * 0.5) / total) * 100)
}

/* ------------------------------------------------------------- the round --- */

/** Per-note state in `Round.marks`. */
export const MARK_NONE = 0
export const MARK_PERFECT = 1
export const MARK_GOOD = 2
export const MARK_MISS = 3

const MARK_OF: Readonly<Record<Judgement, number>> = {
  perfect: MARK_PERFECT,
  good: MARK_GOOD,
  miss: MARK_MISS,
}

export type HitResult = { judgement: Judgement; noteIndex: number }

/**
 * One play of a chart. `rel` everywhere is the song position in beats from the
 * round's first beat (beat clock `beats` minus the round's start beat).
 */
export class Round {
  readonly chart: Chart
  readonly score: ScoreState = emptyScore()
  /** One of the MARK_ values per note. */
  readonly marks: Uint8Array
  /** First note that might still be unjudged. */
  cursor = 0
  /** Index and kind of the latest judgement, for the overlay. -1 = none yet. */
  lastNote = -1
  lastJudgement: Judgement | null = null
  /** Bumped on every judgement, so a reader can spot a new one cheaply. */
  judgements = 0

  constructor(chart: Chart) {
    this.chart = chart
    this.marks = new Uint8Array(chart.notes.length)
  }

  /** True once every note has been judged. */
  get finished(): boolean {
    return this.cursor >= this.chart.notes.length
  }

  /**
   * A press in `lane` at song position `rel`. Takes the earliest unjudged
   * note in that lane inside the Good window. A press with no note near is
   * ignored: no penalty, because a stray tap is not worth breaking a combo.
   */
  press(lane: number, rel: number, bpm: number): HitResult | null {
    const msPerBeat = 60000 / (bpm > 1 ? bpm : 120)
    const notes = this.chart.notes
    const windowBeats = GOOD_MS / msPerBeat
    for (let i = this.cursor; i < notes.length; i++) {
      const note = notes[i]
      if (note.beat - rel > windowBeats) break
      if (this.marks[i] !== MARK_NONE || note.lane !== lane) continue
      const judgement = judge((rel - note.beat) * msPerBeat)
      if (judgement === null) continue
      this.mark(i, judgement)
      return { judgement, noteIndex: i }
    }
    return null
  }

  /**
   * Song moved on to `rel`: every note now more than the Good window in the
   * past is a Miss. Returns how many were missed this call.
   */
  update(rel: number, bpm: number): number {
    const msPerBeat = 60000 / (bpm > 1 ? bpm : 120)
    const windowBeats = GOOD_MS / msPerBeat
    const notes = this.chart.notes
    let missed = 0
    while (this.cursor < notes.length) {
      const i = this.cursor
      if (this.marks[i] !== MARK_NONE) {
        this.cursor++
        continue
      }
      if (rel - notes[i].beat <= windowBeats) break
      this.mark(i, 'miss')
      missed++
      this.cursor++
    }
    return missed
  }

  private mark(index: number, judgement: Judgement): void {
    this.marks[index] = MARK_OF[judgement]
    applyJudgement(this.score, judgement)
    this.lastNote = index
    this.lastJudgement = judgement
    this.judgements++
  }
}

/* --------------------------------------------------------- personal best --- */

export const BEST_STORAGE_KEY = 'canarymas.dancegame.best'

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function readBest(storage: StorageLike | null = defaultStorage()): number {
  try {
    const raw = storage?.getItem(BEST_STORAGE_KEY)
    const value = raw === null || raw === undefined ? 0 : Number(raw)
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
  } catch {
    return 0
  }
}

/** Saves `score` if it beats the stored best. Returns true when it did. */
export function saveBest(score: number, storage: StorageLike | null = defaultStorage()): boolean {
  if (!Number.isFinite(score) || score <= 0) return false
  if (score <= readBest(storage)) return false
  try {
    storage?.setItem(BEST_STORAGE_KEY, String(Math.floor(score)))
  } catch {
    // Private mode or a full disk: the best still shows for this visit.
  }
  return true
}
