/**
 * THE BIG STAGE'S DJ SET: an original, fully synthesised festival set with a
 * Kerala flavour, laid out on the WORLD clock so everybody in the room hears
 * the same track, the same build and the same drop at the same moment.
 *
 * NO RECORDINGS. Nothing here is a song by anybody: six original "tracks",
 * each a tempo, a key, a raga-flavoured scale, a riff and a mix of chenda,
 * thavil and ilathalam patterns, all rendered live by `audio/djMusic.ts`. The
 * owner's own licensed songs (public/media/dj/playlist.json) replace it.
 *
 * Pure and deterministic: the set position is arithmetic on `serverNow()`
 * milliseconds, so it runs in Node tests, and two browsers given the same
 * clock agree to the beat.
 *
 * SHAPE OF ONE TRACK (88 bars, ~2.7 minutes at 128 bpm):
 *
 *   intro 8 | groove 16 | build 8 | DROP 16 | break 8 | build 8 | DROP 16 | outro 8
 *
 * Every section is a whole number of eight-bar phrases, and every track is 352
 * beats, so the beat clock's phrase grid lines up with the sections and the
 * lights' phrase logic (`BeatState.onPhrase`) lands on the section changes.
 */

export type SectionKind = 'intro' | 'groove' | 'build' | 'drop' | 'break' | 'outro'

export type SetSection = { readonly kind: SectionKind; readonly bars: number }

export const SECTIONS: readonly SetSection[] = [
  { kind: 'intro', bars: 8 },
  { kind: 'groove', bars: 16 },
  { kind: 'build', bars: 8 },
  { kind: 'drop', bars: 16 },
  { kind: 'break', bars: 8 },
  { kind: 'build', bars: 8 },
  { kind: 'drop', bars: 16 },
  { kind: 'outro', bars: 8 },
]

const BEATS_PER_BAR = 4
/** Beats in one track; every track has the same shape. */
export const TRACK_BEATS = SECTIONS.reduce((sum, s) => sum + s.bars * BEATS_PER_BAR, 0)

/** Beat each section starts on, within a track. */
const SECTION_START: readonly number[] = (() => {
  const out: number[] = []
  let at = 0
  for (const s of SECTIONS) {
    out.push(at)
    at += s.bars * BEATS_PER_BAR
  }
  return out
})()

export type SetTrack = {
  /** Original working titles, shown on the LED wall's strip. */
  readonly title: string
  /** The same title in Malayalam, for the wall's title card. */
  readonly titleMl: string
  readonly bpm: number
  /** Root of the bass, Hz (A1 = 55). */
  readonly rootHz: number
  /** The mode, semitones from the root. */
  readonly scale: readonly number[]
  /** Lead riff: 16 sixteenth-steps, scale degree or -1 for a rest. */
  readonly riff: readonly number[]
  /** 0..1: how busy the chenda is. */
  readonly chenda: number
  /** 0..1: how much thavil. */
  readonly thavil: number
  /** True: the MC shouts on this track's first drop. */
  readonly mc: boolean
}

/*
 * Scales. Mayamalavagowla (the first raga a Carnatic student learns) and
 * Kharaharapriya give the riffs their South Indian colour; Mohanam is the
 * pentatonic one every festival crowd can sing.
 */
const MAYAMALAVAGOWLA = [0, 1, 4, 5, 7, 8, 11]
const KHARAHARAPRIYA = [0, 2, 3, 5, 7, 9, 10]
const MOHANAM = [0, 2, 4, 7, 9]
const HANUMATODI = [0, 1, 3, 5, 7, 8, 10]

export const SET_TRACKS: readonly SetTrack[] = [
  {
    title: 'Fort Kochi Warm-Up',
    titleMl: 'ഫോർട്ട് കൊച്ചി',
    bpm: 124,
    rootHz: 55,
    scale: MOHANAM,
    riff: [0, -1, 2, -1, 4, -1, 2, 3, -1, 2, -1, 1, 0, -1, -1, -1],
    chenda: 0.45,
    thavil: 0.5,
    mc: false,
  },
  {
    title: 'Chenda Rave',
    titleMl: 'ചെണ്ട റേവ്',
    bpm: 128,
    rootHz: 58.27,
    scale: MAYAMALAVAGOWLA,
    riff: [0, 0, -1, 1, 2, -1, 4, -1, 3, 2, -1, 1, 2, -1, 0, -1],
    chenda: 1,
    thavil: 0.4,
    mc: true,
  },
  {
    title: 'Backwater Bounce',
    titleMl: 'കായൽ ബൗൺസ്',
    bpm: 126,
    rootHz: 61.74,
    scale: KHARAHARAPRIYA,
    riff: [0, -1, -1, 2, -1, 3, -1, 4, -1, -1, 3, -1, 2, -1, 1, -1],
    chenda: 0.6,
    thavil: 1,
    mc: false,
  },
  {
    title: 'Pooram Drop',
    titleMl: 'പൂരം ഡ്രോപ്പ്',
    bpm: 130,
    rootHz: 55,
    scale: HANUMATODI,
    riff: [0, 1, 2, -1, 4, -1, 3, -1, 0, 1, 2, -1, 5, -1, 4, -1],
    chenda: 0.9,
    thavil: 0.7,
    mc: true,
  },
  {
    title: 'Marine Drive Nights',
    titleMl: 'മറൈൻ ഡ്രൈവ് രാവുകൾ',
    bpm: 128,
    rootHz: 49,
    scale: MOHANAM,
    riff: [4, -1, 3, -1, 2, -1, 3, 4, -1, -1, 2, -1, 1, -1, 0, -1],
    chenda: 0.55,
    thavil: 0.6,
    mc: false,
  },
  {
    title: 'Puthuvalsaram Anthem',
    titleMl: 'പുതുവത്സര ഗീതം',
    bpm: 132,
    rootHz: 58.27,
    scale: MAYAMALAVAGOWLA,
    riff: [0, -1, 4, -1, 5, 4, -1, 2, 1, -1, 2, -1, 4, -1, 6, 5],
    chenda: 1,
    thavil: 0.8,
    mc: true,
  },
]

/** Who the original set is credited to on the wall. */
export const SET_ARTIST = 'DJ Canary · original live set'

/** Milliseconds one track lasts. */
export function trackMs(track: SetTrack): number {
  return (TRACK_BEATS * 60000) / track.bpm
}

/** Milliseconds the whole set takes before it starts again (~16 minutes). */
export const CYCLE_MS = SET_TRACKS.reduce((sum, t) => sum + trackMs(t), 0)
/** Beats in the whole set. */
export const CYCLE_BEATS = TRACK_BEATS * SET_TRACKS.length

const TRACK_START_MS: readonly number[] = (() => {
  const out: number[] = []
  let at = 0
  for (const t of SET_TRACKS) {
    out.push(at)
    at += trackMs(t)
  }
  return out
})()

/**
 * When the set's beat zero was. Any fixed instant works; this one is midnight
 * UTC on 1 January 2026, so the set is the same for everybody, forever.
 */
export const SET_EPOCH_MS = Date.UTC(2026, 0, 1)

export type SetPosition = {
  readonly trackIndex: number
  readonly track: SetTrack
  /** Beats into the cycle (track index x 352 + beats into the track). */
  readonly beats: number
  readonly beatsInTrack: number
  readonly bpm: number
  readonly sectionIndex: number
  readonly section: SectionKind
  /** Beats into the current section, fractional. */
  readonly sectionBeat: number
  readonly sectionBeats: number
  /** 0..1 — how hard the music is right now. */
  readonly energy: number
  readonly drop: boolean
  readonly build: boolean
  /** 1 on the downbeat a drop lands, fading to 0 over two bars. */
  readonly dropImpact: number
}

const mod = (a: number, n: number): number => ((a % n) + n) % n

/** Which section a beat of a track falls in. */
export function sectionAt(beatsInTrack: number): { index: number; beat: number; beats: number } {
  const b = mod(beatsInTrack, TRACK_BEATS)
  for (let i = SECTIONS.length - 1; i >= 0; i--) {
    const start = SECTION_START[i] ?? 0
    if (b >= start) return { index: i, beat: b - start, beats: (SECTIONS[i]?.bars ?? 8) * BEATS_PER_BAR }
  }
  return { index: 0, beat: b, beats: SECTIONS[0].bars * BEATS_PER_BAR }
}

/** Energy of a section at `t` (0..1 through it). */
export function sectionEnergy(kind: SectionKind, t: number): number {
  const u = t < 0 ? 0 : t > 1 ? 1 : t
  switch (kind) {
    case 'intro':
      return 0.38 + 0.12 * u
    case 'groove':
      return 0.6 + 0.08 * u
    case 'build':
      return 0.66 + 0.3 * u * u
    case 'drop':
      return 1
    case 'break':
      return 0.3
    case 'outro':
      return 0.55 - 0.15 * u
  }
}

/** Where the set is at a world-clock instant. */
export function setPositionAt(ms: number): SetPosition {
  const inCycle = mod(ms - SET_EPOCH_MS, CYCLE_MS)
  let trackIndex = SET_TRACKS.length - 1
  for (let i = 1; i < SET_TRACKS.length; i++) {
    if (inCycle < (TRACK_START_MS[i] ?? Infinity)) {
      trackIndex = i - 1
      break
    }
  }
  const track = SET_TRACKS[trackIndex] ?? SET_TRACKS[0]
  const beatsInTrack = Math.min(
    TRACK_BEATS - 1e-6,
    ((inCycle - (TRACK_START_MS[trackIndex] ?? 0)) * track.bpm) / 60000,
  )
  const sec = sectionAt(beatsInTrack)
  const kind = SECTIONS[sec.index]?.kind ?? 'groove'
  const drop = kind === 'drop'
  const impact = drop ? Math.max(0, 1 - sec.beat / 8) : 0
  return {
    trackIndex,
    track,
    beats: trackIndex * TRACK_BEATS + beatsInTrack,
    beatsInTrack,
    bpm: track.bpm,
    sectionIndex: sec.index,
    section: kind,
    sectionBeat: sec.beat,
    sectionBeats: sec.beats,
    energy: sectionEnergy(kind, sec.beat / sec.beats),
    drop,
    build: kind === 'build',
    dropImpact: impact * impact,
  }
}

/** A beat of the cycle (as `SetPosition.beats`), as track + section. */
export function setBeatInfo(cycleBeat: number): {
  trackIndex: number
  track: SetTrack
  beatInTrack: number
  section: SectionKind
  sectionIndex: number
  sectionBeat: number
  sectionBeats: number
} {
  const b = mod(Math.floor(cycleBeat), CYCLE_BEATS)
  const trackIndex = Math.floor(b / TRACK_BEATS)
  const beatInTrack = b - trackIndex * TRACK_BEATS
  const sec = sectionAt(beatInTrack)
  return {
    trackIndex,
    track: SET_TRACKS[trackIndex] ?? SET_TRACKS[0],
    beatInTrack,
    section: SECTIONS[sec.index]?.kind ?? 'groove',
    sectionIndex: sec.index,
    sectionBeat: sec.beat,
    sectionBeats: sec.beats,
  }
}

/** World-clock times (ms) at which a drop lands, in [fromMs, toMs). */
export function dropTimesBetween(fromMs: number, toMs: number): number[] {
  const out: number[] = []
  if (!(toMs > fromMs)) return out
  const firstCycle = Math.floor((fromMs - SET_EPOCH_MS) / CYCLE_MS)
  for (let c = firstCycle; SET_EPOCH_MS + c * CYCLE_MS < toMs; c++) {
    const cycleStart = SET_EPOCH_MS + c * CYCLE_MS
    for (let t = 0; t < SET_TRACKS.length; t++) {
      const track = SET_TRACKS[t]
      for (let s = 0; s < SECTIONS.length; s++) {
        if (SECTIONS[s]?.kind !== 'drop') continue
        const at = cycleStart + (TRACK_START_MS[t] ?? 0) + ((SECTION_START[s] ?? 0) * 60000) / track.bpm
        if (at >= fromMs && at < toMs) out.push(at)
      }
    }
  }
  return out
}
