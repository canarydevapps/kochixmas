/**
 * What a round costs, what it pays, and the best scores.
 *
 * Paying goes through the festival wallet (`tokens/wallet`), the one place
 * token rules live. This file only decides how many, and when.
 */
import { earnTokens, spendTokens, walletState } from '../tokens/wallet'
import { GAME_COST, MAX_PRIZE_TOKENS, type StallGameId } from './config'
import { RING_TOSS_MAX_SCORE } from './ringToss'
import { BALLOON_MAX_SCORE } from './balloonShoot'

export const MAX_SCORE: Record<StallGameId, number> = {
  ringtoss: RING_TOSS_MAX_SCORE,
  balloons: BALLOON_MAX_SCORE,
}

/** Can the player afford a round right now? */
export function canAfford(balance = walletState().balance): boolean {
  return balance >= GAME_COST
}

/**
 * Pay for a round. Returns false, and takes nothing, when the balance is
 * short.
 */
export function payForRound(): boolean {
  return spendTokens(GAME_COST)
}

/**
 * Tokens a score pays: one token a point, scaled so a perfect round of either
 * game pays MAX_PRIZE_TOKENS, never more, never negative.
 */
export function prizeTokens(game: StallGameId, score: number): number {
  if (!Number.isFinite(score) || score <= 0) return 0
  const max = MAX_SCORE[game]
  const scaled = Math.round((Math.min(score, max) / max) * MAX_PRIZE_TOKENS)
  return Math.max(0, Math.min(MAX_PRIZE_TOKENS, scaled))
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

/** Pay out a finished round. Returns the tokens paid. */
export function awardRound(game: StallGameId, score: number): number {
  const tokens = prizeTokens(game, score)
  if (tokens > 0) earnTokens(tokens)
  return tokens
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
