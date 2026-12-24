/**
 * The festival passport: landmarks, the stamping rule, saving, the reward and
 * the book's keyboard capture.
 *
 * The reachability test walks the REAL player solver (`nav.move`) outward from
 * the spawn on a 1 m grid, so "reachable" means the controller can actually
 * get there -- over the bridge deck, out along the jetty, through the park
 * gates -- not merely that the ground under a stamp is standable.
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  PLAYER_RADIUS,
  PLAY_BOUNDS,
  createGroundSample,
  createPlayerMove,
  getPlayerNav,
  safeSpawn,
} from '../../src/world/navigation'
import { RAIN_TREE } from '../../src/world/marine/composition'
import {
  LANDMARKS,
  STAMP_TOTAL,
  insideLandmark,
  type Landmark,
} from '../../src/world/passport/landmarks'
import { createStampTracker } from '../../src/world/passport/tracker'
import { attachBookKeys, bookKeyAction, BOOK_KEY_CODE } from '../../src/world/passport/bookKeys'

/* ----------------------------------------------------- a fake storage --- */

class MemoryStorage {
  private map = new Map<string, string>()
  get length() {
    return this.map.size
  }
  clear() {
    this.map.clear()
  }
  getItem(key: string) {
    return this.map.has(key) ? (this.map.get(key) as string) : null
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null
  }
  removeItem(key: string) {
    this.map.delete(key)
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value))
  }
}

/* ------------------------------------------------------ reachability --- */

type Reach = { minX: number; minZ: number; w: number; h: number; seen: Uint8Array }

/** Flood fill over a 1 m grid, every step taken by the real solver. */
function floodFromSpawn(): Reach {
  const nav = getPlayerNav()
  const minX = Math.ceil(PLAY_BOUNDS.minX)
  const minZ = Math.ceil(PLAY_BOUNDS.minZ)
  const w = Math.floor(PLAY_BOUNDS.maxX) - minX + 1
  const h = Math.floor(PLAY_BOUNDS.maxZ) - minZ + 1
  const seen = new Uint8Array(w * h)
  const out = createPlayerMove()

  // Same spawn rule as Scene.tsx.
  const [sx, sz] = safeSpawn(RAIN_TREE[0], RAIN_TREE[1] + 44)
  let si = Math.round(sx) - minX
  let sj = Math.round(sz) - minZ
  nav.move(sx, sz, si + minX - sx, sj + minZ - sz, PLAYER_RADIUS, out)
  if (Math.hypot(out.x - (si + minX), out.z - (sj + minZ)) > 0.1) {
    // Spawn is between cells next to something: search a neighbour that works.
    outer: for (let dj = -2; dj <= 2; dj++) {
      for (let di = -2; di <= 2; di++) {
        const tx = si + di + minX
        const tz = sj + dj + minZ
        nav.move(sx, sz, tx - sx, tz - sz, PLAYER_RADIUS, out)
        if (Math.hypot(out.x - tx, out.z - tz) < 0.1) {
          si += di
          sj += dj
          break outer
        }
      }
    }
  }

  const queue = new Int32Array(w * h)
  let head = 0
  let tail = 0
  seen[sj * w + si] = 1
  queue[tail++] = sj * w + si
  const steps = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const
  while (head < tail) {
    const cell = queue[head++]
    const i = cell % w
    const j = (cell - i) / w
    const x = i + minX
    const z = j + minZ
    for (const [di, dj] of steps) {
      const ni = i + di
      const nj = j + dj
      if (ni < 0 || nj < 0 || ni >= w || nj >= h) continue
      const next = nj * w + ni
      if (seen[next]) continue
      nav.move(x, z, di, dj, PLAYER_RADIUS, out)
      if (Math.hypot(out.x - (x + di), out.z - (z + dj)) > 0.05) continue
      seen[next] = 1
      queue[tail++] = next
    }
  }
  return { minX, minZ, w, h, seen }
}

/** Reachable 1 m cells inside a landmark's spots. */
function reachableInside(reach: Reach, landmark: Landmark): [number, number][] {
  const cells: [number, number][] = []
  for (let j = 0; j < reach.h; j++) {
    for (let i = 0; i < reach.w; i++) {
      if (!reach.seen[j * reach.w + i]) continue
      const x = i + reach.minX
      const z = j + reach.minZ
      if (insideLandmark(landmark, x, z)) cells.push([x, z])
    }
  }
  return cells
}

describe('passport landmarks', () => {
  it('has 8 to 11 stamps with unique ids and sane spots', () => {
    expect(LANDMARKS.length).toBeGreaterThanOrEqual(8)
    expect(LANDMARKS.length).toBeLessThanOrEqual(11)
    expect(STAMP_TOTAL).toBe(LANDMARKS.length)
    expect(new Set(LANDMARKS.map((l) => l.id)).size).toBe(LANDMARKS.length)
    for (const landmark of LANDMARKS) {
      expect(landmark.spots.length, landmark.id).toBeGreaterThan(0)
      for (const spot of landmark.spots) {
        expect(Number.isFinite(spot.x) && Number.isFinite(spot.z), landmark.id).toBe(true)
        expect(spot.radius, landmark.id).toBeGreaterThan(2)
      }
      expect(landmark.name.length, landmark.id).toBeLessThanOrEqual(18)
      expect(landmark.hint.length, landmark.id).toBeGreaterThan(10)
    }
  })

  it('no stamp is collected just by arriving at the spawn', () => {
    const [sx, sz] = safeSpawn(RAIN_TREE[0], RAIN_TREE[1] + 44)
    for (const landmark of LANDMARKS) {
      expect(insideLandmark(landmark, sx, sz), landmark.id).toBe(false)
    }
  })

  describe('every landmark is on walkable ground the player can reach', () => {
    let reach: Reach
    beforeAll(() => {
      reach = floodFromSpawn()
    })

    it.each(LANDMARKS.map((l) => [l.id, l] as const))('%s', (_id, landmark) => {
      const cells = reachableInside(reach, landmark)
      // Room to stand still for the dwell, not a single lucky cell.
      expect(cells.length, `${landmark.id}: reachable 1 m cells inside`).toBeGreaterThanOrEqual(6)
      // Walkable ground under every one of them (not water, not off the map).
      const nav = getPlayerNav()
      const ground = createGroundSample()
      for (const [x, z] of cells) {
        expect(nav.groundAt(x, z, ground).standable, `${landmark.id} @ ${x},${z}`).toBe(true)
      }
    })

    it('the bridge stamp is only ever earned on the bridge deck', () => {
      const bridge = LANDMARKS.find((l) => l.id === 'bridge') as Landmark
      const ground = createGroundSample()
      const nav = getPlayerNav()
      for (const [x, z] of reachableInside(reach, bridge)) {
        expect(nav.groundAt(x, z, ground).onBridge, `${x},${z}`).toBe(true)
      }
    })

    it('the jetty stamp is only ever earned on the jetty', () => {
      const jetty = LANDMARKS.find((l) => l.id === 'jetty') as Landmark
      const ground = createGroundSample()
      const nav = getPlayerNav()
      for (const [x, z] of reachableInside(reach, jetty)) {
        expect(nav.groundAt(x, z, ground).onJetty, `${x},${z}`).toBe(true)
      }
    })
  })
})

/* ---------------------------------------------------------- stamping --- */

describe('stamping rule', () => {
  const quick: Landmark = {
    id: 'quick',
    name: 'Quick',
    hint: 'A test landmark',
    icon: 'tree',
    ink: '#000',
    spots: [{ x: 0, z: 0, radius: 5 }],
    dwellMs: 0,
    marker: [0, 3, 0],
  }
  const slow: Landmark = { ...quick, id: 'slow', spots: [{ x: 100, z: 0, radius: 3 }], dwellMs: 2000 }
  const never = () => false

  it('stamps inside the radius and not outside it', () => {
    const tracker = createStampTracker([quick])
    expect(tracker.update(5.1, 0, 0, never)).toBeNull()
    expect(tracker.update(3, 3.9, 100, never)).toBe('quick')
  })

  it('waits out the dwell, and leaving resets the clock', () => {
    const tracker = createStampTracker([slow])
    expect(tracker.update(100, 0, 1000, never)).toBeNull()
    expect(tracker.dwell.id).toBe('slow')
    expect(tracker.update(101, 0, 2500, never)).toBeNull()
    expect(tracker.dwell.progress).toBeCloseTo(0.75, 5)
    // Step out, then back in: the clock starts again.
    expect(tracker.update(110, 0, 2600, never)).toBeNull()
    expect(tracker.dwell.id).toBeNull()
    expect(tracker.update(100, 0, 2700, never)).toBeNull()
    expect(tracker.update(100, 0, 4600, never)).toBeNull()
    expect(tracker.update(100, 0, 4700, never)).toBe('slow')
  })

  it('skips stamps already held, and lands at most one per update', () => {
    const twin: Landmark = { ...quick, id: 'twin' }
    const tracker = createStampTracker([quick, twin])
    expect(tracker.update(0, 0, 0, (id) => id === 'quick')).toBe('twin')
    const fresh = createStampTracker([quick, twin])
    const first = fresh.update(0, 0, 0, never)
    const second = fresh.update(0, 0, 200, (id) => id === first)
    expect(new Set([first, second])).toEqual(new Set(['quick', 'twin']))
  })
})

/* ------------------------------------------------- saving and reward --- */

describe('saving, loading and the reward', () => {
  let store: typeof import('../../src/world/passport/store')
  let wallet: typeof import('../../src/world/tokens/wallet')
  let storage: MemoryStorage

  beforeAll(async () => {
    storage = new MemoryStorage()
    vi.stubGlobal('localStorage', storage)
    vi.resetModules()
    wallet = await import('../../src/world/tokens/wallet')
    store = await import('../../src/world/passport/store')
  })

  beforeEach(() => {
    store.resetPassportForTests()
    wallet.resetWallet()
  })

  it('saves each stamp under a versioned key and reloads it', () => {
    expect(store.PASSPORT_KEY).toMatch(/\.v\d+$/)
    const event = store.collectStamp('bridge', 1_000)
    expect(event?.count).toBe(1)
    const saved = JSON.parse(storage.getItem(store.PASSPORT_KEY) as string)
    expect(saved.stamps.bridge).toBe(1_000)

    store.reloadPassport()
    expect(store.hasStamp('bridge')).toBe(true)
    expect(store.passportState().stamps.bridge).toBe(1_000)
  })

  it('ignores unknown ids and junk in a saved passport', () => {
    const parsed = store.parsePassport(
      JSON.stringify({ stamps: { bridge: 5, nowhere: 7, jetty: 'yes', park: -1 } }),
    )
    expect(parsed.stamps).toEqual({ bridge: 5 })
    expect(parsed.completedAt).toBeNull()
    expect(store.parsePassport('{not json').stamps).toEqual({})
    expect(store.parsePassport(null).stamps).toEqual({})
  })

  it('pays once per stamp, never twice', () => {
    const start = wallet.walletState().balance
    expect(store.collectStamp('raintree')?.tokens).toBe(store.STAMP_TOKENS)
    expect(store.collectStamp('raintree')).toBeNull()
    expect(store.collectStamp('no-such-place')).toBeNull()
    expect(wallet.walletState().balance).toBe(start + store.STAMP_TOKENS)
  })

  it('completing the set gives the badge and the bonus, exactly once', () => {
    const start = wallet.walletState().balance
    const events: { completed: boolean }[] = []
    const off = store.onStampCollected((event) => events.push(event))
    LANDMARKS.forEach((landmark, i) => store.collectStamp(landmark.id, 10_000 + i))
    off()

    expect(events).toHaveLength(STAMP_TOTAL)
    expect(events.filter((e) => e.completed)).toHaveLength(1)
    expect(events[events.length - 1].completed).toBe(true)
    expect(store.passportState().completedAt).toBe(10_000 + STAMP_TOTAL - 1)
    expect(wallet.walletState().balance).toBe(
      start + STAMP_TOTAL * store.STAMP_TOKENS + store.SET_BONUS_TOKENS,
    )

    // Survives a reload with the badge intact.
    store.reloadPassport()
    expect(store.stampCount()).toBe(STAMP_TOTAL)
    expect(store.passportState().completedAt).not.toBeNull()
  })
})

/* ---------------------------------------------------- input capture --- */

function keydown(code: string, extra: Record<string, unknown> = {}): Event {
  const event = new Event('keydown', { cancelable: true })
  Object.assign(event, { code, repeat: false, ...extra })
  return event
}

describe('book keyboard capture', () => {
  it('decides what each key does', () => {
    expect(bookKeyAction({ code: BOOK_KEY_CODE }, false)).toBe('toggle')
    expect(bookKeyAction({ code: 'KeyW' }, false)).toBe('pass')
    expect(bookKeyAction({ code: 'KeyP' }, false)).toBe('pass')
    expect(bookKeyAction({ code: BOOK_KEY_CODE, ctrlKey: true }, false)).toBe('pass')
    expect(bookKeyAction({ code: 'Escape' }, true)).toBe('close')
    expect(bookKeyAction({ code: BOOK_KEY_CODE }, true)).toBe('toggle')
    expect(bookKeyAction({ code: 'Tab' }, true)).toBe('pass')
    for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'Space', 'KeyE', 'KeyP', 'Digit3']) {
      expect(bookKeyAction({ code }, true), code).toBe('swallow')
    }
  })

  it('keeps game keys from every later listener while open, and only then', () => {
    const target = new EventTarget()
    let open = false
    const detach = attachBookKeys(target, {
      isOpen: () => open,
      toggle: () => {
        open = !open
      },
      close: () => {
        open = false
      },
    })
    // The game's own listeners, registered after the book's (as on window,
    // where they listen in the bubble phase and the book in capture).
    const game: string[] = []
    target.addEventListener('keydown', (e) => game.push((e as Event & { code: string }).code))

    target.dispatchEvent(keydown('KeyW'))
    expect(game).toEqual(['KeyW'])

    target.dispatchEvent(keydown(BOOK_KEY_CODE))
    expect(open).toBe(true)
    expect(game).toEqual(['KeyW'])

    for (const code of ['KeyW', 'KeyD', 'KeyE', 'Digit1', 'KeyP']) target.dispatchEvent(keydown(code))
    expect(game).toEqual(['KeyW'])

    const esc = keydown('Escape')
    target.dispatchEvent(esc)
    expect(open).toBe(false)
    expect(esc.defaultPrevented).toBe(true)
    expect(game).toEqual(['KeyW'])

    target.dispatchEvent(keydown('KeyS'))
    expect(game).toEqual(['KeyW', 'KeyS'])

    detach()
    target.dispatchEvent(keydown(BOOK_KEY_CODE))
    expect(open).toBe(false)
  })
})
