/**
 * The greeting cards a player can send.
 *
 * Only the INDEX of a preset crosses the wire, never its text, so nothing a
 * player sends needs moderating. The server knows only how many there are
 * (GREET_PRESET_COUNT in protocol); everything else here is a constant both
 * ends already have.
 *
 * APPEND-ONLY. The index is the wire code: reordering this list would make an
 * older client show "Merry Christmas" for "Let's dance". Add new presets at the
 * end and bump GREET_PRESET_COUNT in BOTH protocol halves.
 */

import { GREET_PRESET_COUNT } from '../../net/protocol'

/** Which drawing goes on the card. */
export type CardMotif = 'stars' | 'lamp' | 'tree' | 'hands' | 'dance' | 'clock' | 'wave' | 'moon'

export type GreetingPreset = {
  /** Wire code; equals the index in GREETING_PRESETS. */
  code: number
  /** Short line on the card and on the menu button. */
  text: string
  emoji: string
  /** Optional second line in a smaller hand: a translation or the script. */
  subtitle?: string
  motif: CardMotif
  /** Card paper and accent colours. Kasavu gold border is shared by all. */
  paper: string
  ink: string
  accent: string
  /** False: not offered in the menu (the "wave back" reply has its own button). */
  inMenu: boolean
}

export const GREETING_PRESETS: readonly GreetingPreset[] = [
  {
    code: 0,
    text: 'Happy New Year!',
    emoji: '🎉',
    motif: 'stars',
    paper: '#fff7e2',
    ink: '#3b2a12',
    accent: '#c8102e',
    inMenu: true,
  },
  {
    code: 1,
    text: 'Puthuvalsara Aashamsakal!',
    emoji: '✨',
    subtitle: 'പുതുവത്സരാശംസകൾ · Happy New Year in Malayalam',
    motif: 'lamp',
    paper: '#fbf1d6',
    ink: '#3a2a0e',
    accent: '#b8860b',
    inMenu: true,
  },
  {
    code: 2,
    text: 'Merry Christmas!',
    emoji: '🎄',
    motif: 'tree',
    paper: '#f4f8ec',
    ink: '#163a20',
    accent: '#1f7a3a',
    inMenu: true,
  },
  {
    code: 3,
    text: 'Nice to meet you',
    emoji: '👋',
    motif: 'hands',
    paper: '#fff6ea',
    ink: '#3d2314',
    accent: '#d2691e',
    inMenu: true,
  },
  {
    code: 4,
    text: "Let's dance!",
    emoji: '💃',
    motif: 'dance',
    paper: '#fff0f3',
    ink: '#4a1030',
    accent: '#c2185b',
    inMenu: true,
  },
  {
    code: 5,
    text: 'See you at midnight!',
    emoji: '🕛',
    motif: 'clock',
    paper: '#eef1fb',
    ink: '#1b2350',
    accent: '#3949ab',
    inMenu: true,
  },
  {
    code: 6,
    text: 'Have a lovely night!',
    emoji: '🪔',
    motif: 'moon',
    paper: '#f3efe6',
    ink: '#2b2418',
    accent: '#8d6e3f',
    inMenu: true,
  },
  {
    code: 7,
    text: 'Waves back',
    emoji: '👋',
    motif: 'wave',
    paper: '#eef8f6',
    ink: '#12352f',
    accent: '#00897b',
    inMenu: false,
  },
]

/** Sent by the "Wave back" button on a received card. */
export const WAVE_BACK_CODE = 7

/** The presets offered in the send menu, in display order. */
export const MENU_PRESETS: readonly GreetingPreset[] = GREETING_PRESETS.filter((p) => p.inMenu)

/**
 * Narrows an untrusted code to a preset, or null. Null — never a default — for
 * anything unknown: a malformed frame must not put words in someone's mouth.
 */
export function greetingFromCode(code: unknown): GreetingPreset | null {
  if (typeof code !== 'number' || !Number.isInteger(code)) return null
  if (code < 0 || code >= GREET_PRESET_COUNT || code >= GREETING_PRESETS.length) return null
  return GREETING_PRESETS[code]
}
