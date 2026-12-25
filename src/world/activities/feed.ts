/**
 * "Somebody hung a resolution" notices for everyone in the room, throttled.
 *
 * One notice at a time, and at least NOTICE_GAP_MS between two of them, so a
 * notice is never cut short by the next. Stars that arrive while a notice is
 * up wait in a queue; when the gap is over, one waiting star is shown by name
 * and words, two or more become one summary ("3 new resolutions on the tree").
 *
 * Plain logic with an injected clock, so it is tested without a renderer.
 */

/** How long a notice stays on screen, ms. ActivitiesOverlay reads this. */
export const NOTICE_MS = 3800
/** Least time between two notices, ms. More than NOTICE_MS: never overlap. */
export const NOTICE_GAP_MS = 4200
/** Characters of a resolution quoted in a notice. */
export const NOTICE_QUOTE = 56
/** Waiting stars kept; past this only the count matters. */
const QUEUE_CAP = 50

export type FeedItem = { name: string; text: string; filtered?: boolean }

/** Cuts `text` to `max` characters (code points), with an ellipsis. */
export function clip(text: string, max: number): string {
  const chars = Array.from(text)
  if (chars.length <= max) return text
  return `${chars
    .slice(0, Math.max(1, max - 1))
    .join('')
    .trimEnd()}…`
}

export function hungNoticeText(item: FeedItem): string {
  const who = item.name.trim() || 'Someone'
  if (item.filtered) return `⭐ ${who} hung a resolution on the tree`
  return `⭐ ${who} hung a resolution: “${clip(item.text, NOTICE_QUOTE)}”`
}

export function summaryText(count: number): string {
  return `⭐ ${count} new resolutions on the tree`
}

export type NoticeFeed = {
  /** A star went up (somebody else's). */
  push(item: FeedItem): void
  /** The text to show now, or null: nothing waiting, or too soon. */
  take(now: number): string | null
  /** Another notice (e.g. the writer's own confirmation) went up at `now`. */
  shown(now: number): void
  pending(): number
  reset(): void
}

export function createNoticeFeed(gapMs = NOTICE_GAP_MS): NoticeFeed {
  const queue: FeedItem[] = []
  let extra = 0
  let lastShown = Number.NEGATIVE_INFINITY
  return {
    push(item) {
      if (queue.length >= QUEUE_CAP) extra++
      else queue.push(item)
    },
    take(now) {
      const count = queue.length + extra
      if (count === 0 || now - lastShown < gapMs) return null
      lastShown = now
      const text = count === 1 ? hungNoticeText(queue[0]) : summaryText(count)
      queue.length = 0
      extra = 0
      return text
    },
    shown(now) {
      lastShown = now
    },
    pending() {
      return queue.length + extra
    },
    reset() {
      queue.length = 0
      extra = 0
      lastShown = Number.NEGATIVE_INFINITY
    },
  }
}
