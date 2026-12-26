/**
 * THE BAND STAGE'S SONG — the score, the timing and the sound's reach, with
 * no Web Audio in it, so the stage's beat clock and the tests can read it
 * without pulling in the player (stageBand.ts).
 *
 * (2026-12-25, the owner at the band stage: "here we need to play DJ or any
 * music, only hearable here".) The band stage is the smaller stage with the
 * singer, drummer, keyboard and guitar and the LED wall — NOT the big DJ stage,
 * which has its own set (djMusic.ts).
 *
 * THE STYLE is a Kerala fusion live band, picked to sound nothing like the DJ
 * set next door: 96 BPM instead of 120-130, a back-beat drum kit with ghost
 * notes instead of four on the floor, a tabla-like hand drum in the gaps, a
 * walking electric bass, electric-piano chords, a bamboo-flute lead in the
 * verses and a sung "aah" vowel lead in the choruses. The melody is in raga
 * Hamsadhwani (Sa Ri Ga Pa Ni: D E F# A C#), the bright pentatonic Carnatic
 * fusion bands love, over a D / Bm / G / A pop progression. Original: written
 * here, imitating no song, and every note synthesised.
 *
 * THE FORM, 60 bars of 4/4 at 96 BPM = 150 s exactly, looped:
 *
 *   intro 4 · verse 16 · chorus 8 · break 4 · verse 16 · chorus 8 · outro 4
 *
 * The outro ends on A (the dominant), which resolves into the intro's D, so
 * the loop point is a cadence rather than a seam. Time is the WORLD clock
 * (`serverNow`), so everybody at the barrier hears the same bar.
 */

export const STAGE_BAND_BPM = 96
export const STAGE_BAND_BEATS_PER_BAR = 4
/** Sixteenth-note steps per bar. */
export const STAGE_BAND_STEPS = 16

export type BandSectionKind = 'intro' | 'verse' | 'chorus' | 'break' | 'outro'

export interface BandSection {
  readonly kind: BandSectionKind
  readonly bars: number
}

export const STAGE_BAND_SECTIONS: readonly BandSection[] = [
  { kind: 'intro', bars: 4 },
  { kind: 'verse', bars: 16 },
  { kind: 'chorus', bars: 8 },
  { kind: 'break', bars: 4 },
  { kind: 'verse', bars: 16 },
  { kind: 'chorus', bars: 8 },
  { kind: 'outro', bars: 4 },
]

export const STAGE_BAND_LOOP_BARS: number = STAGE_BAND_SECTIONS.reduce((n, s) => n + s.bars, 0)
export const STAGE_BAND_LOOP_BEATS: number = STAGE_BAND_LOOP_BARS * STAGE_BAND_BEATS_PER_BAR
export const STAGE_BAND_LOOP_SECONDS: number = (STAGE_BAND_LOOP_BEATS * 60) / STAGE_BAND_BPM

/**
 * Beats since the world clock's epoch: monotonic, fractional, the same number
 * in every browser that agrees on `serverNow()` (milliseconds).
 */
export function stageBandBeatsAt(serverMs: number): number {
  return (serverMs / 1000) * (STAGE_BAND_BPM / 60)
}

/* ------------------------------------------------------------ harmony --- */

/** Chord roots as semitones above D, and the quality. */
export interface Chord {
  readonly root: number
  readonly minor: boolean
}
const D: Chord = { root: 0, minor: false }
const Bm: Chord = { root: 9, minor: true }
const G: Chord = { root: 5, minor: false }
const A: Chord = { root: 7, minor: false }
const Fsm: Chord = { root: 4, minor: true }

const VERSE_CHORDS: readonly Chord[] = [D, Bm, G, A, D, Bm, G, A]
const CHORDS: Record<BandSectionKind, readonly Chord[]> = {
  intro: [D, Bm, G, A],
  verse: VERSE_CHORDS,
  chorus: [G, A, Fsm, Bm, G, A, D, D],
  break: [D, D, D, A],
  outro: [G, A, D, A],
}

/* ------------------------------------------------------------- melody --- */

/** Hamsadhwani over D: Sa Ri Ga Pa Ni, as semitones. */
export const HAMSADHWANI: readonly number[] = [0, 2, 4, 7, 11]

/** [scale degree or null for a rest, length in eighth notes]; each bar sums to 8. */
export type MelodyNote = readonly [number | null, number]
type Bar = readonly MelodyNote[]

const INTRO_LEAD: readonly Bar[] = [
  [[3, 8]],
  [[2, 4], [1, 4]],
  [[0, 8]],
  [[-1, 4], [1, 4]],
]
const VERSE_LEAD_A: readonly Bar[] = [
  [[0, 3], [1, 1], [2, 2], [3, 2]],
  [[4, 4], [3, 2], [2, 2]],
  [[3, 3], [2, 1], [1, 2], [0, 2]],
  [[1, 6], [null, 2]],
  [[2, 2], [3, 2], [5, 4]],
  [[4, 3], [3, 1], [2, 4]],
  [[1, 2], [2, 2], [3, 2], [2, 2]],
  [[1, 4], [-1, 2], [0, 2]],
]
/** The second half of a verse: the same tune, turning up into the chorus. */
const VERSE_LEAD_B: readonly Bar[] = [
  ...VERSE_LEAD_A.slice(0, 7),
  [[1, 3], [3, 1], [4, 4]],
]
const CHORUS_LEAD: readonly Bar[] = [
  [[5, 4], [4, 2], [3, 2]],
  [[4, 6], [3, 2]],
  [[3, 4], [2, 2], [4, 2]],
  [[3, 8]],
  [[5, 4], [6, 2], [5, 2]],
  [[4, 4], [3, 4]],
  [[5, 8]],
  [[5, 4], [null, 4]],
]
const OUTRO_LEAD: readonly Bar[] = [
  [[5, 4], [4, 4]],
  [[3, 8]],
  [[2, 4], [1, 2], [0, 2]],
  [[1, 8]],
]

const LEAD: Record<BandSectionKind, readonly Bar[]> = {
  intro: INTRO_LEAD,
  verse: [...VERSE_LEAD_A, ...VERSE_LEAD_B],
  chorus: CHORUS_LEAD,
  // The break is the rhythm section's: no lead.
  break: [[[null, 8]], [[null, 8]], [[null, 8]], [[null, 8]]],
  outro: OUTRO_LEAD,
}

/** Semitones above the lead's D for a scale degree (negative wraps down). */
export function degreeSemitones(degree: number): number {
  const n = HAMSADHWANI.length
  const d = ((degree % n) + n) % n
  return (HAMSADHWANI[d] ?? 0) + 12 * Math.floor(degree / n)
}

/* ------------------------------------------------------ where we are --- */

export interface BandPosition {
  /** Bar within the 60-bar loop. */
  readonly loopBar: number
  readonly section: BandSection
  readonly sectionIndex: number
  /** Bar within the section. */
  readonly bar: number
  readonly chord: Chord
  /** The lead's bar: what is sung or played over this chord. */
  readonly lead: Bar
  /** True on the section's last bar: the drummer plays a fill. */
  readonly lastBar: boolean
}

/** Where an absolute bar number falls in the song. */
export function bandPositionAtBar(absoluteBar: number): BandPosition {
  const loopBar = ((Math.floor(absoluteBar) % STAGE_BAND_LOOP_BARS) + STAGE_BAND_LOOP_BARS) % STAGE_BAND_LOOP_BARS
  let start = 0
  for (let i = 0; i < STAGE_BAND_SECTIONS.length; i++) {
    const section = STAGE_BAND_SECTIONS[i]!
    if (loopBar < start + section.bars) {
      const bar = loopBar - start
      const chords = CHORDS[section.kind]
      const lead = LEAD[section.kind]
      return {
        loopBar,
        section,
        sectionIndex: i,
        bar,
        chord: chords[bar % chords.length]!,
        lead: lead[bar % lead.length]!,
        lastBar: bar === section.bars - 1,
      }
    }
    start += section.bars
  }
  // Unreachable: loopBar < STAGE_BAND_LOOP_BARS.
  return bandPositionAtBar(0)
}

/** Every lead bar in the score, for the tests: each must fill exactly 8 eighths. */
export function allLeadBars(): readonly Bar[] {
  return Object.values(LEAD).flat()
}
