/**
 * What a round wins, and the best scores. Rounds are free: no tokens change
 * hands, the vendor just hands over a prize that matches the score.
 */
import type { StallGameId } from './config'
import { RING_TOSS_MAX_SCORE } from './ringToss'
import { BALLOON_MAX_SCORE } from './balloonShoot'

export const MAX_SCORE: Record<StallGameId, number> = {
  ringtoss: RING_TOSS_MAX_SCORE,
  balloons: BALLOON_MAX_SCORE,
}

export type Prize = {
  /** What the vendor hands over, in a sentence: "You won a teddy!" */
  line: string
  emoji: string
}

/** The prize for a share of the best possible score. */
export function prizeFor(game: StallGameId, score: number): Prize {
  const share = score > 0 ? Math.min(1, score / MAX_SCORE[game]) : 0
  if (share >= 0.8) return { line: 'You won the big teddy!', emoji: '🧸' }
  if (share >= 0.5) return { line: 'You won a teddy!', emoji: '🧸' }
  if (share >= 0.25) return { line: 'You won a toy whistle!', emoji: '🎺' }
  if (share > 0) return { line: 'You won a paper star!', emoji: '⭐' }
  return { line: 'No prize this time. Try again?', emoji: '🎪' }
}

/* ------------------------------------------------------------ best score */

const BEST_KEY = 'kochixmas.stallgames.best.v1'

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

type Best = Record<StallGameId, number>

function readBest(): Best {
  const best: Best = { ringtoss: 0, balloons: 0 }
  try {
    const raw = storage()?.getItem(BEST_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Best>
      for (const id of ['ringtoss', 'balloons'] as const) {
        const n = Number(parsed[id])
        if (Number.isFinite(n) && n > 0) best[id] = Math.min(MAX_SCORE[id], Math.round(n))
      }
    }
  } catch {
    // A corrupt entry starts over.
  }
  return best
}

export function bestScore(game: StallGameId): number {
  return readBest()[game]
}

/** Record a score. Returns true when it beats the stored best. */
export function recordScore(game: StallGameId, score: number): boolean {
  const best = readBest()
  const s = Math.round(score)
  if (!Number.isFinite(s) || s <= best[game]) return false
  best[game] = Math.min(MAX_SCORE[game], s)
  try {
    storage()?.setItem(BEST_KEY, JSON.stringify(best))
  } catch {
    // Private mode or full storage: the best score is simply not kept.
  }
  return true
}

/** For tests. */
export function resetBestScores(): void {
  try {
    storage()?.removeItem(BEST_KEY)
  } catch {
    // ignore
  }
}
