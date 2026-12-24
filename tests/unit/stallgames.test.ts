/**
 * Stall games: ring toss and balloon shoot. The rules (throws, hits, scores),
 * the token cost and prize rules, and where the booths stand.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import {
  BOOTHS,
  BOOTH_DEPTH,
  BOOTH_WIDTH,
  GAME_COST,
  MAX_PRIZE_TOKENS,
  PLAY_RADIUS,
  boothBoxes,
} from '../../src/world/stallgames/config'
import {
  FAR_V,
  NEAR_V,
  PEGS,
  RIM,
  RINGER,
  RINGS_PER_ROUND,
  RING_TOSS_MAX_SCORE,
  arcHeight,
  clampAim,
  flightSeconds,
  idealLanding,
  judgeToss,
  landingFor,
  pegDistance,
  powerAt,
  POWER_RISE_SECONDS,
} from '../../src/world/stallgames/ringToss'
import {
  BALLOON_MAX_SCORE,
  GOLD_COUNT,
  GOLD_POINTS,
  SHOTS_PER_ROUND,
  balloonX,
  balloonY,
  fireShot,
  handDrift,
  makeBoard,
  shotHit,
} from '../../src/world/stallgames/balloonShoot'
import {
  MAX_SCORE,
  awardRound,
  bestScore,
  canAfford,
  payForRound,
  prizeFor,
  prizeTokens,
  recordScore,
  resetBestScores,
} from '../../src/world/stallgames/prizes'
import { START_BALANCE, resetWallet, spendTokens, walletState } from '../../src/world/tokens/wallet'
import { openStallGame, setOpenStallGame, subscribeStallGame } from '../../src/world/stallgames/store'

/** A tiny deterministic rng. */
function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}
const always = (value: number) => () => value

// Node has no localStorage; give the wallet and best scores one.
class MemoryStorage {
  private data = new Map<string, string>()
  getItem(key: string) {
    return this.data.has(key) ? (this.data.get(key) as string) : null
  }
  setItem(key: string, value: string) {
    this.data.set(key, String(value))
  }
  removeItem(key: string) {
    this.data.delete(key)
  }
  clear() {
    this.data.clear()
  }
}
if (typeof globalThis.localStorage === 'undefined') {
  ;(globalThis as { localStorage?: unknown }).localStorage = new MemoryStorage()
}

describe('ring toss: power and aim', () => {
  it('power climbs to full, falls back, and repeats', () => {
    expect(powerAt(0)).toBe(0)
    expect(powerAt(-1)).toBe(0)
    expect(powerAt(POWER_RISE_SECONDS / 2)).toBeCloseTo(0.5)
    expect(powerAt(POWER_RISE_SECONDS)).toBeCloseTo(1)
    expect(powerAt(POWER_RISE_SECONDS * 1.5)).toBeCloseTo(0.5)
    expect(powerAt(POWER_RISE_SECONDS * 2)).toBeCloseTo(0)
    for (let t = 0; t < 10; t += 0.037) {
      expect(powerAt(t)).toBeGreaterThanOrEqual(0)
      expect(powerAt(t)).toBeLessThanOrEqual(1)
    }
  })

  it('more power lands further into the table; aim is clamped', () => {
    expect(idealLanding(0, 0).v).toBeCloseTo(NEAR_V)
    expect(idealLanding(0, 1).v).toBeCloseTo(FAR_V)
    expect(idealLanding(0, 0.6).v).toBeGreaterThan(idealLanding(0, 0.3).v)
    expect(clampAim(5)).toBeLessThan(1)
    expect(clampAim(-5)).toBeGreaterThan(-1)
  })

  it('every peg can be reached by some power', () => {
    for (const peg of PEGS) {
      const p = (peg.v - NEAR_V) / (FAR_V - NEAR_V)
      expect(p).toBeGreaterThan(0)
      expect(p).toBeLessThan(1)
      expect(idealLanding(peg.u, p).v).toBeCloseTo(peg.v)
    }
  })

  it('the hand shakes a little, and only a little', () => {
    const rng = seeded(7)
    for (let i = 0; i < 200; i++) {
      const l = landingFor(0.2, 0.5, rng)
      const ideal = idealLanding(0.2, 0.5)
      expect(Math.abs(l.u - ideal.u)).toBeLessThan(0.05)
      expect(Math.abs(l.v - ideal.v)).toBeLessThan(0.05)
    }
    // With a perfectly central rng the shake is zero.
    expect(landingFor(0.2, 0.5, always(0.5))).toEqual(idealLanding(0.2, 0.5))
  })

  it('a throw arcs up and comes down on the table', () => {
    expect(arcHeight(0, 0.5)).toBe(0)
    expect(arcHeight(1, 0.5)).toBe(0)
    expect(arcHeight(0.5, 0.5)).toBeGreaterThan(arcHeight(0.2, 0.5))
    expect(arcHeight(0.5, 1)).toBeGreaterThan(arcHeight(0.5, 0))
    expect(flightSeconds(1)).toBeGreaterThan(flightSeconds(0))
    expect(flightSeconds(1)).toBeLessThan(1)
  })
})

describe('ring toss: landing on a peg', () => {
  it('dead centre on a peg is a ringer worth that row', () => {
    PEGS.forEach((peg, i) => {
      const r = judgeToss(peg.u, peg.v, always(0.99))
      expect(r).toEqual({ kind: 'ringer', peg: i, points: peg.points })
    })
  })

  it('rows are worth 1, 2 and 3 from front to back', () => {
    expect(PEGS.filter((p) => p.step === 0).every((p) => p.points === 1)).toBe(true)
    expect(PEGS.filter((p) => p.step === 1).every((p) => p.points === 2)).toBe(true)
    expect(PEGS.filter((p) => p.step === 2).every((p) => p.points === 3)).toBe(true)
    expect(RING_TOSS_MAX_SCORE).toBe(RINGS_PER_ROUND * 3)
  })

  it('a landing on the rim wobbles and then drops on or slides off', () => {
    const peg = PEGS[5]
    const u = peg.u + (RINGER + RIM) / 2
    const on = judgeToss(u, peg.v, always(0))
    const off = judgeToss(u, peg.v, always(0.99))
    expect(on.kind).toBe('rim-on')
    expect(on.points).toBe(peg.points)
    expect(off.kind).toBe('rim-off')
    expect(off.points).toBe(0)
  })

  it('the nearer the middle of the rim band, the likelier it drops on', () => {
    const peg = PEGS[1]
    const chanceAt = (d: number) => {
      // Find the rng threshold below which it drops on.
      let lo = 0
      let hi = 1
      for (let i = 0; i < 30; i++) {
        const mid = (lo + hi) / 2
        if (judgeToss(peg.u + d, peg.v, always(mid)).kind === 'rim-on') lo = mid
        else hi = mid
      }
      return lo
    }
    expect(chanceAt(RINGER + 0.005)).toBeGreaterThan(chanceAt(RIM - 0.01))
  })

  it('far from every peg is a miss', () => {
    expect(judgeToss(0, 0.05, always(0))).toEqual({ kind: 'miss', peg: -1, points: 0 })
    expect(judgeToss(0.95, 0.95, always(0))).toEqual({ kind: 'miss', peg: -1, points: 0 })
  })

  it('pegs are far enough apart that a ring cannot catch two at once', () => {
    for (let i = 0; i < PEGS.length; i++) {
      for (let j = i + 1; j < PEGS.length; j++) {
        expect(pegDistance(PEGS[i].u, PEGS[i].v, PEGS[j])).toBeGreaterThan(2 * RIM)
      }
    }
  })

  it('an aimed throw usually scores; a wild one usually does not', () => {
    const rng = seeded(42)
    const peg = PEGS[5]
    const power = (peg.v - NEAR_V) / (FAR_V - NEAR_V)
    let aimedPoints = 0
    let wildPoints = 0
    for (let i = 0; i < 400; i++) {
      const aimed = landingFor(peg.u, power, rng)
      aimedPoints += judgeToss(aimed.u, aimed.v, rng).points
      const wild = landingFor(rng() * 1.8 - 0.9, rng(), rng)
      wildPoints += judgeToss(wild.u, wild.v, rng).points
    }
    expect(aimedPoints).toBeGreaterThan(wildPoints * 2)
  })
})

describe('balloon shoot', () => {
  it('a board has balloons, two gold, none overlapping', () => {
    const board = makeBoard(seeded(1))
    expect(board.length).toBeGreaterThanOrEqual(20)
    expect(board.filter((b) => b.points === GOLD_POINTS).length).toBe(GOLD_COUNT)
    for (let i = 0; i < board.length; i++) {
      for (let j = i + 1; j < board.length; j++) {
        const d = Math.hypot(board[i].x - board[j].x, board[i].y - board[j].y)
        expect(d).toBeGreaterThan(board[i].radius)
      }
      expect(board[i].x).toBeGreaterThan(0)
      expect(board[i].x).toBeLessThan(1)
      expect(board[i].y).toBeGreaterThan(0)
      expect(board[i].y).toBeLessThan(1)
    }
    expect(BALLOON_MAX_SCORE).toBe(GOLD_COUNT * GOLD_POINTS + SHOTS_PER_ROUND - GOLD_COUNT)
  })

  it('a shot at a balloon (where it has swayed to) pops it and scores', () => {
    const board = makeBoard(seeded(2))
    const t = 1.3
    const target = board.findIndex((b) => b.points === 1)
    const b = board[target]
    const shot = fireShot(board, balloonX(b, t), balloonY(b, t), t)
    expect(shot).toEqual({ hit: target, points: 1 })
    expect(board[target].popped).toBe(true)
    // The same spot again finds nothing: popped balloons cannot score twice.
    expect(fireShot(board, balloonX(b, t), balloonY(b, t), t).points).toBe(0)
  })

  it('gold balloons score three', () => {
    const board = makeBoard(seeded(3))
    const gold = board.findIndex((b) => b.points === GOLD_POINTS)
    const b = board[gold]
    expect(fireShot(board, balloonX(b, 0), balloonY(b, 0), 0)).toEqual({ hit: gold, points: GOLD_POINTS })
  })

  it('balloons sway, so aiming at the rest spot can miss', () => {
    const board = makeBoard(seeded(4))
    const b = board[0]
    let moved = false
    for (let t = 0; t < 4; t += 0.1) if (Math.abs(balloonX(b, t) - b.x) > b.radius * 0.2) moved = true
    expect(moved).toBe(true)
  })

  it('a shot at empty board misses', () => {
    const board = makeBoard(seeded(5))
    expect(shotHit(board, 0.02, 0.98, 0)).toBe(-1)
    expect(fireShot(board, 0.02, 0.98, 0)).toEqual({ hit: -1, points: 0 })
    expect(board.every((b) => !b.popped)).toBe(true)
  })

  it('the hand drift is small and needs no allocation', () => {
    const out = { x: 0, y: 0 }
    for (let t = 0; t < 20; t += 0.05) {
      expect(handDrift(t, out)).toBe(out)
      expect(Math.abs(out.x)).toBeLessThan(0.02)
      expect(Math.abs(out.y)).toBeLessThan(0.02)
    }
  })
})

describe('tokens: cost and prizes', () => {
  beforeEach(() => {
    resetWallet()
    resetBestScores()
  })

  it('a round costs GAME_COST tokens', () => {
    expect(walletState().balance).toBe(START_BALANCE)
    expect(payForRound()).toBe(true)
    expect(walletState().balance).toBe(START_BALANCE - GAME_COST)
  })

  it('without enough tokens a round is refused and nothing is taken', () => {
    expect(spendTokens(START_BALANCE - (GAME_COST - 1))).toBe(true)
    expect(walletState().balance).toBe(GAME_COST - 1)
    expect(canAfford()).toBe(false)
    expect(payForRound()).toBe(false)
    expect(walletState().balance).toBe(GAME_COST - 1)
  })

  it('exactly enough is enough', () => {
    spendTokens(START_BALANCE - GAME_COST)
    expect(canAfford()).toBe(true)
    expect(payForRound()).toBe(true)
    expect(walletState().balance).toBe(0)
  })

  it('prize tokens grow with the score, top out at MAX_PRIZE_TOKENS, never go negative', () => {
    for (const game of ['ringtoss', 'balloons'] as const) {
      expect(prizeTokens(game, 0)).toBe(0)
      expect(prizeTokens(game, -3)).toBe(0)
      expect(prizeTokens(game, Number.NaN)).toBe(0)
      expect(prizeTokens(game, MAX_SCORE[game])).toBe(MAX_PRIZE_TOKENS)
      expect(prizeTokens(game, MAX_SCORE[game] * 5)).toBe(MAX_PRIZE_TOKENS)
      let previous = 0
      for (let s = 0; s <= MAX_SCORE[game]; s++) {
        const tokens = prizeTokens(game, s)
        expect(tokens).toBeGreaterThanOrEqual(previous)
        previous = tokens
      }
    }
    // Ring toss pays a token a point.
    expect(prizeTokens('ringtoss', 7)).toBe(7)
  })

  it('a good round pays back more than it costs; a poor one does not', () => {
    expect(prizeTokens('ringtoss', 9)).toBeGreaterThan(GAME_COST)
    expect(prizeTokens('balloons', 8)).toBeGreaterThan(GAME_COST)
    expect(prizeTokens('ringtoss', 2)).toBeLessThan(GAME_COST)
  })

  it('awarding a round puts the tokens in the wallet', () => {
    payForRound()
    const paid = awardRound('ringtoss', 12)
    expect(paid).toBe(12)
    expect(walletState().balance).toBe(START_BALANCE - GAME_COST + 12)
    expect(awardRound('balloons', 0)).toBe(0)
    expect(walletState().balance).toBe(START_BALANCE - GAME_COST + 12)
  })

  it('prizes: a teddy for a good score, something small for a little, nothing for zero', () => {
    expect(prizeFor('ringtoss', 15).line).toMatch(/big teddy/)
    expect(prizeFor('ringtoss', 8).line).toMatch(/teddy/)
    expect(prizeFor('ringtoss', 1).line).toMatch(/You won/)
    expect(prizeFor('ringtoss', 0).line).not.toMatch(/You won/)
    expect(prizeFor('balloons', 12).line).toMatch(/big teddy/)
  })

  it('best scores are kept per game and only go up', () => {
    expect(bestScore('ringtoss')).toBe(0)
    expect(recordScore('ringtoss', 6)).toBe(true)
    expect(recordScore('ringtoss', 4)).toBe(false)
    expect(bestScore('ringtoss')).toBe(6)
    expect(bestScore('balloons')).toBe(0)
    expect(recordScore('balloons', 9)).toBe(true)
    expect(bestScore('balloons')).toBe(9)
    expect(bestScore('ringtoss')).toBe(6)
  })

  it('a tampered best score is clamped to what the game allows', () => {
    localStorage.setItem('kochixmas.stallgames.best.v1', JSON.stringify({ ringtoss: 999, balloons: 'x' }))
    expect(bestScore('ringtoss')).toBe(MAX_SCORE.ringtoss)
    expect(bestScore('balloons')).toBe(0)
    localStorage.setItem('kochixmas.stallgames.best.v1', '{not json')
    expect(bestScore('ringtoss')).toBe(0)
  })
})

describe('open game store', () => {
  it('announces changes once', () => {
    let calls = 0
    const off = subscribeStallGame(() => calls++)
    setOpenStallGame('ringtoss')
    setOpenStallGame('ringtoss')
    expect(openStallGame()).toBe('ringtoss')
    setOpenStallGame(null)
    off()
    setOpenStallGame('balloons')
    setOpenStallGame(null)
    expect(calls).toBe(2)
  })
})

describe('booth placement', () => {
  it('two booths, apart from each other, with a play spot in front', () => {
    expect(BOOTHS.map((b) => b.id)).toEqual(['ringtoss', 'balloons'])
    const [a, b] = BOOTHS
    // At least a metre and a half of walkway between the two booths.
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(BOOTH_WIDTH + 1.5)
    // The play spots are further apart than the prompt radius, so only one
    // "press E" is ever offered at a time.
    expect(Math.hypot(a.playX - b.playX, a.playZ - b.playZ)).toBeGreaterThan(PLAY_RADIUS * 2)
    for (const booth of BOOTHS) {
      // The play spot is in front of the counter (the way the booth faces).
      const fx = Math.sin(booth.yaw)
      const fz = Math.cos(booth.yaw)
      expect((booth.playX - booth.x) * fx + (booth.playZ - booth.z) * fz).toBeGreaterThan(BOOTH_DEPTH / 2)
    }
  })

  it('booth boxes contain the booth and are sized to it', () => {
    for (const box of boothBoxes()) {
      const booth = BOOTHS.find((b) => b.id === box.id)!
      expect(booth.x).toBeGreaterThan(box.minX)
      expect(booth.x).toBeLessThan(box.maxX)
      expect(booth.z).toBeGreaterThan(box.minZ)
      expect(booth.z).toBeLessThan(box.maxZ)
      const area = (box.maxX - box.minX) * (box.maxZ - box.minZ)
      expect(area).toBeCloseTo(BOOTH_WIDTH * BOOTH_DEPTH, 1)
    }
  })
})
