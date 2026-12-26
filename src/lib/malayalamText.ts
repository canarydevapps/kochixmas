/**
 * MALAYALAM ON A CANVAS: one font stack, one way to draw, one validator.
 *
 * Malayalam is a complex script. What is STORED is the logical (typed) order,
 * e.g. ഡ്രൈവ് "drive" is ഡ ് ര ൈ വ ് (U+0D21 0D4D 0D30 0D48 0D35 0D4D). What
 * is DRAWN is reordered by the font's shaper: the pre-base vowel sign ൈ and
 * the pre-base ra-sign ്ര both sit LEFT of ഡ, so the correct picture reads
 * visually as "ൈ ്ര ഡ വ്". That only happens when the shaper sees the whole
 * cluster in ONE run, so:
 *
 *   - Every Malayalam string is drawn with ONE `fillText` / `strokeText` call.
 *     Never per character, per grapheme or per code point (for letter-spacing,
 *     a typewriter effect or a wave): each piece is shaped alone and ൈ, ്
 *     and ്ര fall off their consonant.
 *   - No `ctx.letterSpacing`: Chrome splits the run to space it.
 *   - A font that carries the script and its OpenType shaping tables:
 *     Nirmala UI (Windows 8+), Kartika (older Windows), Noto Sans Malayalam
 *     (Android, Linux), Manjari, Malayalam Sangam MN (macOS / iOS).
 *
 * `malayalamIssues` checks a stored string is in valid logical order (no
 * vowel sign or virama without a consonant in front of it), which is what a
 * string copied from a rendered screen, or typed in visual order, gets wrong.
 */

/** The system Malayalam fonts, best shaper first. No generic family. */
export const MALAYALAM_FONTS = `'Nirmala UI', 'Kartika', 'Noto Sans Malayalam', 'Manjari', 'Malayalam Sangam MN'`

/** A whole stack for mixed Malayalam + English canvas text. */
export const MALAYALAM_FONT_STACK = `${MALAYALAM_FONTS}, 'Segoe UI', sans-serif`

/** A CSS `font` shorthand with the Malayalam stack. */
export function malayalamFont(weight: number | string, px: number, stack: string = MALAYALAM_FONT_STACK): string {
  return `${weight} ${Math.round(px)}px ${stack}`
}

const MALAYALAM = /[\u0D00-\u0D7F]/

export function hasMalayalam(text: string): boolean {
  return MALAYALAM.test(text)
}

/* ------------------------------------------------------------ drawing --- */

/** The slice of a 2D context the helpers use; a test can record it. */
export type TextCanvas = {
  font: string
  fillText(text: string, x: number, y: number, maxWidth?: number): void
  strokeText(text: string, x: number, y: number, maxWidth?: number): void
  measureText(text: string): { width: number }
  letterSpacing?: string
}

/**
 * Put the context in a state where the shaper gets whole runs: no letter
 * spacing (Chrome breaks the run up to space it).
 */
export function prepareShaping(ctx: TextCanvas): void {
  if ('letterSpacing' in ctx && ctx.letterSpacing !== undefined && ctx.letterSpacing !== '0px') ctx.letterSpacing = '0px'
}

/** Fill a whole string in ONE call, so it is shaped as one run. */
export function fillTextWhole(ctx: TextCanvas, text: string, x: number, y: number, maxWidth?: number): void {
  prepareShaping(ctx)
  if (maxWidth === undefined) ctx.fillText(text, x, y)
  else ctx.fillText(text, x, y, maxWidth)
}

/** Stroke a whole string in ONE call (an outline under `fillTextWhole`). */
export function strokeTextWhole(ctx: TextCanvas, text: string, x: number, y: number, maxWidth?: number): void {
  prepareShaping(ctx)
  if (maxWidth === undefined) ctx.strokeText(text, x, y)
  else ctx.strokeText(text, x, y, maxWidth)
}

/**
 * Set `ctx.font` to `size` px, shrunk so the WHOLE string fits `maxWidth`.
 * Measures the whole shaped string (never its pieces). Returns the size used.
 */
export function fitFontWhole(
  ctx: TextCanvas,
  text: string,
  weight: number | string,
  size: number,
  maxWidth: number,
  minPx = 12,
  stack: string = MALAYALAM_FONT_STACK,
): number {
  let px = size
  ctx.font = malayalamFont(weight, px, stack)
  prepareShaping(ctx)
  const w = ctx.measureText(text).width
  if (w > maxWidth && w > 0) {
    px = Math.max(minPx, Math.floor((px * maxWidth) / w))
    ctx.font = malayalamFont(weight, px, stack)
  }
  return px
}

/* --------------------------------------------------------- validation --- */

const cp = (ch: string): number => ch.codePointAt(0) ?? 0

const isConsonant = (c: number): boolean => c >= 0x0d15 && c <= 0x0d3a
const isIndependentVowel = (c: number): boolean => (c >= 0x0d05 && c <= 0x0d14) || (c >= 0x0d5f && c <= 0x0d61)
/** Dependent vowel signs (matras), including the AU length mark ൗ. */
const isVowelSign = (c: number): boolean =>
  (c >= 0x0d3e && c <= 0x0d44) || (c >= 0x0d46 && c <= 0x0d48) || (c >= 0x0d4a && c <= 0x0d4c) || c === 0x0d57 || c === 0x0d62 || c === 0x0d63
const VIRAMA = 0x0d4d
/** Anusvara above, candrabindu, anusvara ം, visarga ഃ. */
const isBindu = (c: number): boolean => c >= 0x0d00 && c <= 0x0d03
const isChillu = (c: number): boolean => (c >= 0x0d54 && c <= 0x0d56) || (c >= 0x0d7a && c <= 0x0d7f)
const ZWNJ = 0x200c
const ZWJ = 0x200d

const hex = (c: number): string => `U+${c.toString(16).toUpperCase().padStart(4, '0')}`

/**
 * Everything wrong with a stored Malayalam string's code-point order; empty
 * when it is valid logical order. Catches visual-order (pre-reordered) text
 * such as "ൈഡ്രവ്" (ൈ with no consonant before it), a virama or vowel sign
 * at the start of a word or after a space, two vowel signs in a row, a vowel
 * sign straight after a virama, and text that is not NFC.
 */
export function malayalamIssues(text: string): string[] {
  const issues: string[] = []
  if (text !== text.normalize('NFC')) issues.push('not NFC-normalised')
  const chars = Array.from(text)
  for (let i = 0; i < chars.length; i++) {
    const c = cp(chars[i] ?? '')
    const prev = i > 0 ? cp(chars[i - 1] ?? '') : -1
    const at = `${hex(c)} "${chars[i]}" at ${i}`
    if (isVowelSign(c)) {
      // A matra belongs to the consonant BEFORE it in storage, whatever side
      // it is drawn on. (Decomposed ൊ / ോ / ൌ are flagged as not NFC above.)
      if (!isConsonant(prev)) {
        issues.push(
          prev === VIRAMA
            ? `vowel sign ${at} directly after a virama`
            : isVowelSign(prev)
              ? `vowel sign ${at} directly after another vowel sign`
              : `vowel sign ${at} with no consonant before it (start of a word or after "${chars[i - 1] ?? ''}"): visual order stored?`,
        )
      }
    } else if (c === VIRAMA) {
      if (!isConsonant(prev)) issues.push(`virama ${at} with no consonant before it`)
    } else if (isBindu(c)) {
      if (!(isConsonant(prev) || isVowelSign(prev) || isIndependentVowel(prev))) {
        issues.push(`sign ${at} with no letter before it`)
      }
    } else if (c === ZWJ || c === ZWNJ) {
      if (prev !== VIRAMA && !isChillu(prev) && !isConsonant(prev)) issues.push(`joiner ${at} out of place`)
    }
  }
  return issues
}

/** Every run of Malayalam (with joiners) in a block of text, e.g. a source file. */
export function malayalamRuns(text: string): string[] {
  return text.match(/[\u0D00-\u0D7F\u200C\u200D]+(?:[ \t]+[\u0D00-\u0D7F\u200C\u200D]+)*/g) ?? []
}
