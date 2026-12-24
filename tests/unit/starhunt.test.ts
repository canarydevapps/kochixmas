/**
 * THE STAR HUNT: twelve golden stars hidden round the site.
 *
 * Pins the promises the feature makes to a player:
 *
 *   - every star stands on open ground a body can stand on, never in the
 *     water, never inside a stall, trunk, railing or any other solid;
 *   - every star can be walked to from the spawn point (a flood fill over the
 *     real collision world, bridge and jetty included);
 *   - every star is inside the boundary fence, well clear of it;
 *   - the twelve are spread across the site, both banks of the canal;
 *   - the pickup radius, the nearest-star search and the rough compass;
 *   - progress saves per player, reloads, and pays tokens once only.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PLAYER_RADIUS, buildPlayerNav, createGroundSample, safeSpawn } from '../../src/world/navigation/playerNav'
import type { PlayerNav } from '../../src/world/navigation/playerNav'
import { PLAY_BOUNDS, inWater } from '../../src/world/navigation/festivalSolids'
import { CHANNEL_NORTH_BANK_Z, CHANNEL_SOUTH_BANK_Z, RAIN_TREE } from '../../src/world/marine/composition'
import { FENCE_LANDS, fencedLandAt } from '../../src/world/fence/plan'
import {
  FINDER_BONUS_TOKENS,
  PICKUP_RADIUS,
  STAR_SPOTS,
  STAR_TOKENS,
  STAR_TOTAL,
} from '../../src/world/starhunt/spots'
import { distanceWord, nearestUnfound, roughBearing, starInReach } from '../../src/world/starhunt/rules'

/* --------------------------------------------------------------- places --- */

describe('star spots', () => {
  let nav: PlayerNav
  beforeAll(() => {
    nav = buildPlayerNav()
  })

  it('are twelve, with unique ids', () => {
    expect(STAR_TOTAL).toBe(12)
    expect(new Set(STAR_SPOTS.map((s) => s.id)).size).toBe(12)
  })

  it('every star stands on standable ground with room round it, not in water', () => {
    const g = createGroundSample()
    for (const s of STAR_SPOTS) {
      nav.groundAt(s.x, s.z, g)
      expect(g.standable, `${s.id}: no ground`).toBe(true)
      // Over water only where there is a deck to stand on (the jetty).
      if (inWater(s.x, s.z)) expect(g.onJetty, `${s.id}: in the water`).toBe(true)
      expect(g.onBridge, `${s.id}: on the bridge deck`).toBe(false)
      // 0.6 m clear of every solid: a body can stand right on it, so nothing
      // solid is drawn through the star.
      expect(nav.canStand(s.x, s.z, 0.6), `${s.id}: inside or against a solid`).toBe(true)
    }
  })

  it('every star can be reached on foot from the spawn point', () => {
    const step = 0.5
    const minX = PLAY_BOUNDS.minX
    const minZ = PLAY_BOUNDS.minZ
    const w = Math.ceil((PLAY_BOUNDS.maxX - minX) / step)
    const h = Math.ceil((PLAY_BOUNDS.maxZ - minZ) / step)
    const seen = new Uint8Array(w * h)
    const queue = new Int32Array(w * h)
    const [sx, sz] = safeSpawn(RAIN_TREE[0], RAIN_TREE[1] + 44)
    const si = Math.round((sx - minX) / step)
    const sj = Math.round((sz - minZ) / step)
    let head = 0
    let tail = 0
    seen[sj * w + si] = 1
    queue[tail++] = sj * w + si
    while (head < tail) {
      const cell = queue[head++]
      const i = cell % w
      const j = (cell - i) / w
      for (let k = 0; k < 4; k++) {
        const ni = i + (k === 0 ? 1 : k === 1 ? -1 : 0)
        const nj = j + (k === 2 ? 1 : k === 3 ? -1 : 0)
        if (ni < 0 || nj < 0 || ni >= w || nj >= h) continue
        const n = nj * w + ni
        if (seen[n]) continue
        seen[n] = 2
        if (nav.canStand(minX + ni * step, minZ + nj * step, PLAYER_RADIUS)) {
          seen[n] = 1
          queue[tail++] = n
        }
      }
    }
    for (const s of STAR_SPOTS) {
      let reached = false
      const r = Math.ceil(PICKUP_RADIUS / step)
      const ci = Math.round((s.x - minX) / step)
      const cj = Math.round((s.z - minZ) / step)
      for (let j = cj - r; j <= cj + r && !reached; j++) {
        for (let i = ci - r; i <= ci + r && !reached; i++) {
          if (i < 0 || j < 0 || i >= w || j >= h || seen[j * w + i] !== 1) continue
          const d = Math.hypot(minX + i * step - s.x, minZ + j * step - s.z)
          if (d < PICKUP_RADIUS - 0.2) reached = true
        }
      }
      expect(reached, `${s.id}: cannot be walked to from the spawn`).toBe(true)
    }
  }, 120_000)

  it('every star is inside the boundary fence, at least 6 m from it', () => {
    for (const s of STAR_SPOTS) {
      expect(fencedLandAt(s.x, s.z), `${s.id}: outside the fence`).not.toBeNull()
      let nearest = Infinity
      for (const land of FENCE_LANDS) {
        for (let k = 0; k + 1 < land.posts.length; k++) {
          const a = land.posts[k]
          const b = land.posts[k + 1]
          const ex = b.x - a.x
          const ez = b.z - a.z
          const l2 = ex * ex + ez * ez
          let t = l2 > 0 ? ((s.x - a.x) * ex + (s.z - a.z) * ez) / l2 : 0
          t = Math.max(0, Math.min(1, t))
          nearest = Math.min(nearest, Math.hypot(s.x - (a.x + ex * t), s.z - (a.z + ez * t)))
        }
      }
      expect(nearest, `${s.id}: ${nearest.toFixed(1)} m from the fence`).toBeGreaterThanOrEqual(6)
    }
  })

  it('are spread across the site, on both banks, away from the spawn', () => {
    const [sx, sz] = safeSpawn(RAIN_TREE[0], RAIN_TREE[1] + 44)
    for (let a = 0; a < STAR_SPOTS.length; a++) {
      const s = STAR_SPOTS[a]
      expect(Math.hypot(s.x - sx, s.z - sz), `${s.id}: in plain sight of the spawn`).toBeGreaterThan(30)
      for (let b = a + 1; b < STAR_SPOTS.length; b++) {
        const t = STAR_SPOTS[b]
        expect(Math.hypot(s.x - t.x, s.z - t.z), `${s.id} / ${t.id} too close`).toBeGreaterThan(14)
      }
    }
    const partySide = STAR_SPOTS.filter((s) => s.z < CHANNEL_NORTH_BANK_Z).length
    const treeSide = STAR_SPOTS.filter((s) => s.z > CHANNEL_SOUTH_BANK_Z).length
    expect(partySide).toBeGreaterThanOrEqual(2)
    expect(treeSide + partySide).toBe(12)
    const xs = STAR_SPOTS.map((s) => s.x)
    const zs = STAR_SPOTS.map((s) => s.z)
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(150)
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(250)
  })
})

/* ---------------------------------------------------------------- rules --- */

describe('star rules', () => {
  const none = new Uint8Array(STAR_TOTAL)

  it('picks a star up inside the pickup radius and not outside it', () => {
    const s = STAR_SPOTS[3]
    expect(starInReach(s.x + PICKUP_RADIUS - 0.05, s.z, none)).toBe(3)
    expect(starInReach(s.x, s.z + PICKUP_RADIUS + 0.05, none)).toBe(-1)
    const found = new Uint8Array(STAR_TOTAL)
    found[3] = 1
    expect(starInReach(s.x, s.z, found)).toBe(-1)
  })

  it('finds the nearest unfound star, and -1 when all are found', () => {
    const s = STAR_SPOTS[7]
    expect(nearestUnfound(s.x + 2, s.z, none)).toBe(7)
    const found = new Uint8Array(STAR_TOTAL)
    found[7] = 1
    expect(nearestUnfound(s.x + 2, s.z, found)).not.toBe(7)
    expect(nearestUnfound(0, 0, new Uint8Array(STAR_TOTAL).fill(1))).toBe(-1)
  })

  it('points the compass roughly: right is +, snapped to eighths', () => {
    // Facing north (0, -1).
    expect(roughBearing(0, -1, 0, -10)).toBeCloseTo(0)
    expect(roughBearing(0, -1, 10, 0)).toBeCloseTo(Math.PI / 2)
    expect(roughBearing(0, -1, -10, 0)).toBeCloseTo(-Math.PI / 2)
    expect(roughBearing(0, -1, 0, 10)).toBeCloseTo(Math.PI)
    // 20 degrees right of ahead still reads as ahead: rough, not exact.
    const a = (20 * Math.PI) / 180
    expect(roughBearing(0, -1, Math.sin(a), -Math.cos(a))).toBeCloseTo(0)
    expect(distanceWord(5)).toBe('very close')
    expect(distanceWord(200)).toBe('far')
  })
})

/* ---------------------------------------------------------------- store --- */

class MemoryStorage {
  private map = new Map<string, string>()
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value))
  }
  removeItem(key: string): void {
    this.map.delete(key)
  }
  clear(): void {
    this.map.clear()
  }
}

describe('star store', () => {
  const memory = new MemoryStorage()
  let store: typeof import('../../src/world/starhunt/store')
  let wallet: typeof import('../../src/world/tokens/wallet')

  beforeAll(async () => {
    ;(globalThis as { localStorage?: unknown }).localStorage = memory
    store = await import('../../src/world/starhunt/store')
    wallet = await import('../../src/world/tokens/wallet')
  })

  beforeEach(() => {
    memory.clear()
    store.setStarPlayer(null)
    store.resetStarHunt()
    wallet.resetWallet()
  })

  it('collects nothing without a player', () => {
    expect(store.collectStar(STAR_SPOTS[0].id)).toBeNull()
  })

  it('saves under a versioned key, per player, and reloads', () => {
    store.setStarPlayer('Anu')
    const event = store.collectStar(STAR_SPOTS[2].id)
    expect(event).toMatchObject({ count: 1, total: 12, tokens: STAR_TOKENS, finder: false })
    expect(memory.getItem(store.STARHUNT_KEY)).toContain('"v":1')
    expect(store.STARHUNT_KEY).toMatch(/\.v\d+$/)

    // Someone else on the same device starts from nothing.
    store.setStarPlayer('Basil')
    expect(store.starFoundCount()).toBe(0)

    // The same name, spelled loosely, is the same player.
    store.setStarPlayer('  anu ')
    store.reloadStarHunt()
    expect(store.starFoundCount()).toBe(1)
    expect(store.starFoundFlags()[2]).toBe(1)
  })

  it('pays each star once, and the Star Finder bonus once', () => {
    store.setStarPlayer('Anu')
    const before = wallet.walletState().earned
    const events = STAR_SPOTS.map((s) => store.collectStar(s.id))
    expect(events.every((e) => e !== null)).toBe(true)
    expect(events[3]?.count).toBe(4)
    expect(events[11]).toMatchObject({ count: 12, finder: true, tokens: STAR_TOKENS + FINDER_BONUS_TOKENS })
    expect(store.starHasBadge()).toBe(true)
    const paid = wallet.walletState().earned - before
    expect(paid).toBe(12 * STAR_TOKENS + FINDER_BONUS_TOKENS)

    // Again, and after a reload: nothing more.
    for (const s of STAR_SPOTS) expect(store.collectStar(s.id)).toBeNull()
    store.reloadStarHunt()
    for (const s of STAR_SPOTS) expect(store.collectStar(s.id)).toBeNull()
    expect(wallet.walletState().earned - before).toBe(paid)
  })

  it('reads a corrupt or hand-edited save as safely as it can', () => {
    expect(store.parseStarHunt('not json').players).toEqual({})
    expect(store.parseStarHunt('{"v":2,"players":{}}').players).toEqual({})
    const edited = store.parseStarHunt(
      JSON.stringify({ v: 1, players: { anu: { found: ['tree-shade', 'nope', 'tree-shade', 4], badge: true } } }),
    )
    expect(edited.players.anu.found).toEqual(['tree-shade'])
    // A badge without twelve stars is not a badge.
    expect(edited.players.anu.badge).toBe(false)
  })
})
