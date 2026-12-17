/**
 * The evening's running order on the Parade Ground stage, on IST wall-clock.
 *
 * Fort Kochi's New Year programme is a civic event, not a club night: the
 * ground fills from late afternoon around the stalls, the official programme
 * opens around 20:00 with school and troupe items, local bands play through
 * the evening, a chenda melam ensemble takes over around 22:15, and the DJ set
 * only really lifts after 23:30. Pappanji burns at midnight; the after-party
 * runs until the ground is cleared.
 *
 * WHY this lives in its own module: the Scene owns the clock, and the stage
 * must never read it. The Scene asks `programmeAt(hour)` and hands the answer
 * down as props, so the whole stage stays a pure function of its inputs and
 * can be scrubbed to any hour for testing.
 */

/** Who is physically on the deck. Performers.tsx renders exactly this set. */
export type PerformerRole =
  | 'dj'
  | 'singer'
  | 'guitarist'
  | 'keyboardist'
  | 'drummer'
  | 'percussionist'

/** Broad shape of an act — drives lighting preset and crowd energy. */
export type ActKind =
  | 'soundcheck'
  | 'mc'
  | 'dance'
  | 'band'
  | 'percussion'
  | 'dj'
  | 'countdown'
  | 'celebration'
  | 'afterparty'
  | 'closing'

export type Act = {
  id: string
  /** English billing, as it would be printed on the programme card. */
  title: string
  /** Second line of the billing; Malayalam where the real card would carry it. */
  subtitle: string
  kind: ActKind
  /** Start and end as IST hours since 17:00 of the 31st, so midnight = 7. */
  startHour: number
  endHour: number
  /** Tempo the beat clock should run at. */
  bpm: number
  /** 0 = background, 1 = everything at maximum. */
  energy: number
  /** Lighting preset key consumed by stageLights.ts. */
  lighting: LightingPreset
  /** Who is on stage. */
  cast: readonly PerformerRole[]
  /** Default LED wall message, overridden by the countdown. */
  ledMessage: string
}

export type LightingPreset =
  | 'house'
  | 'warm'
  | 'colourwash'
  | 'rock'
  | 'festival'
  | 'peak'
  | 'whiteout'
  | 'afterglow'

/**
 * Hours are stored on a continuous axis that starts at 17:00 on 31 December,
 * so the night does not wrap through zero halfway through the schedule.
 * 17:00 → 0, midnight → 7, 02:00 → 9.
 */
const DAY_START = 17

/** Convert an IST wall-clock hour (0..24, fractional) onto the evening axis. */
export function eveningHour(istHour: number): number {
  // Anything before 15:00 is "the small hours of the 1st", i.e. after midnight.
  return istHour < 15 ? istHour + 24 - DAY_START : istHour - DAY_START
}

export const PROGRAMME: readonly Act[] = [
  {
    id: 'soundcheck',
    title: 'Sound Check',
    subtitle: 'ശബ്ദ പരിശോധന',
    kind: 'soundcheck',
    startHour: eveningHour(17),
    endHour: eveningHour(18.5),
    bpm: 84,
    energy: 0.12,
    lighting: 'house',
    cast: ['guitarist', 'drummer'],
    ledMessage: 'FORT KOCHI\nNEW YEAR 2027',
  },
  {
    id: 'stalls-open',
    title: 'Ground Open',
    subtitle: 'Stalls and exhibition',
    kind: 'soundcheck',
    startHour: eveningHour(18.5),
    endHour: eveningHour(20),
    bpm: 88,
    energy: 0.2,
    lighting: 'house',
    cast: [],
    ledMessage: 'FORT KOCHI\nCARNIVAL 2026-27',
  },
  {
    id: 'inauguration',
    title: 'Inauguration & Welcome',
    subtitle: 'ഉദ്ഘാടനം',
    kind: 'mc',
    startHour: eveningHour(20),
    endHour: eveningHour(20.5),
    bpm: 92,
    energy: 0.25,
    lighting: 'warm',
    cast: ['singer'],
    ledMessage: 'FORT KOCHI CARNIVAL\nINAUGURATION',
  },
  {
    id: 'classical',
    title: 'Classical Dance',
    subtitle: 'മോഹിനിയാട്ടം',
    kind: 'dance',
    startHour: eveningHour(20.5),
    endHour: eveningHour(21.25),
    bpm: 76,
    energy: 0.3,
    lighting: 'warm',
    cast: ['keyboardist', 'percussionist'],
    ledMessage: 'MOHINIYATTAM\nKALAMANDALAM TROUPE',
  },
  {
    id: 'folk',
    title: 'Folk & Film Songs',
    subtitle: 'നാടൻ പാട്ട്',
    kind: 'band',
    startHour: eveningHour(21.25),
    endHour: eveningHour(22.25),
    bpm: 104,
    energy: 0.5,
    lighting: 'colourwash',
    cast: ['singer', 'guitarist', 'keyboardist', 'drummer'],
    ledMessage: 'LIVE BAND\nFORT KOCHI',
  },
  {
    id: 'chenda',
    title: 'Chenda Melam',
    subtitle: 'ചെണ്ടമേളം',
    kind: 'percussion',
    startHour: eveningHour(22.25),
    endHour: eveningHour(22.75),
    bpm: 132,
    energy: 0.62,
    lighting: 'rock',
    cast: ['percussionist', 'drummer'],
    ledMessage: 'CHENDA MELAM',
  },
  {
    id: 'rockband',
    title: 'Rock Set',
    subtitle: 'Kochi city band',
    kind: 'band',
    startHour: eveningHour(22.75),
    endHour: eveningHour(23.5),
    bpm: 118,
    energy: 0.7,
    lighting: 'rock',
    cast: ['singer', 'guitarist', 'keyboardist', 'drummer'],
    ledMessage: 'LIVE ON STAGE',
  },
  {
    id: 'dj-build',
    title: 'DJ Set',
    subtitle: 'ഹാപ്പി ന്യൂ ഇയർ',
    kind: 'dj',
    startHour: eveningHour(23.5),
    endHour: eveningHour(23.9),
    bpm: 126,
    energy: 0.85,
    lighting: 'festival',
    cast: ['dj', 'singer'],
    ledMessage: 'NEW YEAR\nCOUNTDOWN SOON',
  },
  {
    id: 'countdown',
    title: 'Countdown',
    subtitle: 'The last sixty seconds',
    kind: 'countdown',
    startHour: eveningHour(23.9),
    // 00:00 on the evening axis.
    endHour: 7,
    bpm: 128,
    energy: 1,
    lighting: 'peak',
    cast: ['dj', 'singer'],
    ledMessage: 'COUNTDOWN',
  },
  {
    id: 'midnight',
    title: 'Happy New Year',
    subtitle: 'ഹാപ്പി ന്യൂ ഇയർ 2027',
    kind: 'celebration',
    startHour: 7,
    endHour: eveningHour(0.25),
    bpm: 130,
    energy: 1,
    lighting: 'whiteout',
    cast: ['dj', 'singer'],
    ledMessage: 'HAPPY NEW YEAR\n2027',
  },
  {
    id: 'afterparty',
    title: 'After Party',
    subtitle: 'DJ till late',
    kind: 'afterparty',
    startHour: eveningHour(0.25),
    endHour: eveningHour(1.5),
    bpm: 124,
    energy: 0.8,
    lighting: 'festival',
    cast: ['dj'],
    ledMessage: '2027',
  },
  {
    id: 'closing',
    title: 'Good Night',
    subtitle: 'നന്ദി',
    kind: 'closing',
    startHour: eveningHour(1.5),
    endHour: eveningHour(3),
    bpm: 96,
    energy: 0.25,
    lighting: 'afterglow',
    cast: [],
    ledMessage: 'THANK YOU\nFORT KOCHI',
  },
]

/** Nothing is on the deck outside the programme; the rig sits dark. */
const DARK: Act = {
  id: 'dark',
  title: 'Stage Dark',
  subtitle: '',
  kind: 'closing',
  startHour: -1,
  endHour: -1,
  bpm: 90,
  energy: 0,
  lighting: 'house',
  cast: [],
  ledMessage: '',
}

export type ProgrammeState = {
  /** What is on stage right now. */
  act: Act
  /** What follows, for a "coming up" strip on the LED wall. */
  next: Act | null
  /** 0 → 1 through the current act. */
  progress: number
  /** Tempo for the beat clock, already including the within-act build. */
  bpm: number
  /** 0 → 1 energy, already including the within-act build. */
  energy: number
  /** True once the stage rig is live at all (anything but `dark`). */
  live: boolean
  /** Seconds to midnight, negative after. Only meaningful near the turn. */
  secondsToMidnight: number
}

/**
 * What is on stage at a given IST wall-clock hour.
 *
 * @param istHour fractional IST hour, 0..24 (23.5 = 23:30)
 */
export function programmeAt(istHour: number): ProgrammeState {
  const h = eveningHour(istHour)
  const index = PROGRAMME.findIndex((act) => h >= act.startHour && h < act.endHour)
  const act = index >= 0 ? PROGRAMME[index] : DARK
  const next = index >= 0 && index + 1 < PROGRAMME.length ? PROGRAMME[index + 1] : null

  const span = act.endHour - act.startHour
  const progress = span > 0 ? Math.min(Math.max((h - act.startHour) / span, 0), 1) : 0

  // Within a set the music builds; the last third is always the loudest part.
  const build = act.kind === 'dj' || act.kind === 'band' ? progress * progress : progress * 0.4
  const nextBpm = next ? next.bpm : act.bpm
  const bpm = act.bpm + (nextBpm - act.bpm) * build * 0.5
  const energy = Math.min(act.energy + (1 - act.energy) * build * 0.45, 1)

  return {
    act,
    next,
    progress,
    bpm,
    energy,
    live: index >= 0,
    secondsToMidnight: (7 - h) * 3600,
  }
}

/**
 * The LED wall message for an hour: the countdown takes over the wall for the
 * last minute, and the new year holds it for ten minutes after.
 */
export function ledMessageAt(istHour: number): string {
  const programme = programmeAt(istHour)
  const seconds = programme.secondsToMidnight
  if (seconds > 0 && seconds <= 60) {
    return `${Math.ceil(seconds)}`
  }
  if (seconds <= 0 && seconds > -600) {
    return 'HAPPY NEW YEAR\n2027'
  }
  return programme.act.ledMessage
}

/**
 * How full the ground is at a given hour, 0 → 1. Peaks in the last ten minutes
 * before midnight and empties over the following hour. Exported so the crowd
 * simulation and the stalls agree on how busy the night is.
 */
export function groundFillAt(istHour: number): number {
  const h = eveningHour(istHour)
  const curve: readonly [number, number][] = [
    [eveningHour(16), 0.02],
    [eveningHour(18), 0.1],
    [eveningHour(20), 0.32],
    [eveningHour(21.5), 0.55],
    [eveningHour(22.5), 0.78],
    [eveningHour(23.5), 0.95],
    [7, 1],
    [eveningHour(0.5), 0.82],
    [eveningHour(1.5), 0.4],
    [eveningHour(3), 0.06],
  ]
  if (h <= curve[0][0]) return curve[0][1]
  for (let i = 1; i < curve.length; i++) {
    const [hourB, valueB] = curve[i]
    if (h <= hourB) {
      const [hourA, valueA] = curve[i - 1]
      const t = (h - hourA) / (hourB - hourA)
      return valueA + (valueB - valueA) * t
    }
  }
  return curve[curve.length - 1][1]
}
