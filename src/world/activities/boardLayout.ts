/**
 * What the Resolution board shows, as plain data: the latest stars, newest
 * first, each cut into a few lines that fit a card. The canvas drawing in
 * ResolutionBoard.tsx only paints what this returns, so the wrapping and the
 * truncation are tested here with a fake text measure.
 */

import { FILTERED_TEXT, type Star } from './protocol'

/** Cards on the board: two columns of four. */
export const BOARD_ENTRIES = 8
/** Lines of a resolution on one card. */
export const BOARD_LINES = 3
/** Characters of a name under a card. */
export const BOARD_NAME = 18

export type BoardCard = { id: string; lines: string[]; name: string }

/** Width of a string in canvas pixels. */
export type Measure = (text: string) => number

/** Grapheme clusters where the runtime can split them (Malayalam needs it),
 *  code points where it cannot. */
function graphemes(text: string): string[] {
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter
  if (Segmenter) {
    return Array.from(new Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (s) => s.segment)
  }
  return Array.from(text)
}

/** The longest head of `text` (whole graphemes) that fits `width` with `tail`. */
function fitHead(text: string, width: number, measure: Measure, tail = ''): string {
  const parts = graphemes(text)
  let lo = 0
  let hi = parts.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (measure(parts.slice(0, mid).join('') + tail) <= width) lo = mid
    else hi = mid - 1
  }
  return parts.slice(0, lo).join('')
}

/**
 * Word-wraps `text` into at most `maxLines` lines no wider than `width`. A word
 * longer than a line is broken. If it does not all fit, the last line ends in
 * an ellipsis. Never returns an empty array for non-empty text.
 */
export function wrapText(text: string, width: number, measure: Measure, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter((w) => w.length > 0)
  const lines: string[] = []
  let line = ''
  let i = 0
  while (i < words.length && lines.length < maxLines) {
    const word = words[i]
    const candidate = line.length === 0 ? word : `${line} ${word}`
    if (measure(candidate) <= width) {
      line = candidate
      i++
      continue
    }
    if (line.length > 0) {
      lines.push(line)
      line = ''
      continue
    }
    // One word wider than the whole line: break it.
    const head = fitHead(word, width, measure) || graphemes(word)[0]
    lines.push(head)
    const rest = word.slice(head.length)
    if (rest.length > 0) words[i] = rest
    else i++
  }
  // The loop only leaves a line unpushed when it ran out of words.
  if (line.length > 0) lines.push(line)
  const overflow = i < words.length
  if (overflow && lines.length > 0) {
    const last = lines[lines.length - 1]
    const ell = '…'
    lines[lines.length - 1] =
      measure(last + ell) <= width ? last + ell : `${fitHead(last, width, measure, ell).trimEnd()}${ell}`
  }
  return lines
}

/** Newest first, at most `max`. Stars are kept oldest first. */
export function latestStars(stars: readonly Star[], max = BOARD_ENTRIES): Star[] {
  return stars.slice(-max).reverse()
}

/** Cuts a name to BOARD_NAME characters. */
export function boardName(name: string): string {
  const chars = Array.from(name.trim() || 'guest')
  return chars.length <= BOARD_NAME ? chars.join('') : `${chars.slice(0, BOARD_NAME - 1).join('')}…`
}

/** The board's cards, newest first. */
export function layoutBoard(
  stars: readonly Star[],
  width: number,
  measure: Measure,
  max = BOARD_ENTRIES,
  maxLines = BOARD_LINES,
): BoardCard[] {
  return latestStars(stars, max).map((star) => ({
    id: star.id,
    lines:
      star.text === FILTERED_TEXT
        ? ['★ (kept private)']
        : wrapText(`“${star.text}”`, width, measure, maxLines),
    name: boardName(star.name),
  }))
}

/** Changes exactly when what the board shows changes. */
export function boardKey(stars: readonly Star[], max = BOARD_ENTRIES): string {
  return latestStars(stars, max)
    .map((s) => `${s.id}\u0001${s.name}\u0001${s.text}`)
    .join('\u0002')
}
