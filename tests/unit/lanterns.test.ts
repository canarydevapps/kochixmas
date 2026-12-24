import { beforeEach, describe, expect, it } from 'vitest'

import * as server from '../../server/lanterns.mjs'
import { MSG as SERVER_MSG } from '../../server/protocol.mjs'
import { MSG } from '../../src/net/protocol'
import { MAX_FLICKER_HZ } from '../../src/world/flashSafety'
import * as config from '../../src/world/lanterns/config'
import {
  CROWD,
  FLICKER_DEPTH,
  FLICKER_HZ_A,
  FLICKER_HZ_B,
  crowdPoseAt,
  crowdWindowOpen,
  emptyPose,
  lanternPoseAt,
} from '../../src/world/lanterns/flight'
import { LanternSky } from '../../src/world/lanterns/sky'
import {
  bindLanternSender,
  checkLantern,
  cleanWish,
  lanternSky,
  myWishes,
  receiveLanternFrame,
  releaseLantern,
  resetLanterns,
} from '../../src/world/lanterns/store'
import { decodeLanternFrame, encodeLanternRelease, isLanternFrame } from '../../src/world/lanterns/wire'
import { earnTokens, resetWallet, spendTokens, walletState } from '../../src/world/tokens/wallet'

describe('flight path', () => {
  it('starts in the hands, climbs, drifts out over the sea and goes out after ~2.5 min', () => {
    const pose = emptyPose()
    expect(lanternPoseAt(52, 1.35, -60, 1234, 0, pose)).toBe(true)
    expect(pose.x).toBeCloseTo(52, 6)
    expect(pose.z).toBeCloseTo(-60, 6)
    expect(pose.y).toBeCloseTo(1.35, 2)

    let lastY = pose.y
    for (let s = 1; s < config.LANTERN_LIFE_S; s += 1) {
      expect(lanternPoseAt(52, 1.35, -60, 1234, s, pose)).toBe(true)
      expect(pose.y).toBeGreaterThan(lastY - 0.11) // only the tiny bob may dip
      lastY = pose.y
    }
    lanternPoseAt(52, 1.35, -60, 1234, config.LANTERN_LIFE_S - 1, pose)
    expect(pose.y).toBeGreaterThan(90)
    expect(pose.x - 52).toBeGreaterThan(40) // east, over the water
    expect(pose.alpha).toBeLessThan(0.1)

    expect(lanternPoseAt(52, 1.35, -60, 1234, config.LANTERN_LIFE_S, pose)).toBe(false)
    expect(lanternPoseAt(52, 1.35, -60, 1234, -1, pose)).toBe(false)
  })

  it('is deterministic and differs per seed', () => {
    const a = emptyPose()
    const b = emptyPose()
    const c = emptyPose()
    lanternPoseAt(0, 0, 0, 7, 60, a)
    lanternPoseAt(0, 0, 0, 7, 60, b)
    lanternPoseAt(0, 0, 0, 8, 60, c)
    expect(a).toEqual(b)
    expect(Math.hypot(a.x - c.x, a.z - c.z, a.y - c.y)).toBeGreaterThan(0.5)
  })

  it('every crowd lantern rises inside the midnight window, and none outside it', () => {
    const pose = emptyPose()
    expect(crowdWindowOpen(-1)).toBe(false)
    expect(crowdWindowOpen(10)).toBe(true)
    let airborne = 0
    for (let i = 0; i < config.CROWD_LANTERN_COUNT; i++) {
      expect(Number.isFinite(CROWD.x[i]) && Number.isFinite(CROWD.z[i])).toBe(true)
      expect(CROWD.releaseS[i]).toBeLessThanOrEqual(config.CROWD_RELEASE_SPAN_S + 1)
      if (crowdPoseAt(i, 65, pose)) airborne++
    }
    expect(airborne).toBe(config.CROWD_LANTERN_COUNT)
  })

  it('flickers slowly enough to be flash-safe', () => {
    expect(Math.max(FLICKER_HZ_A, FLICKER_HZ_B)).toBeLessThanOrEqual(MAX_FLICKER_HZ)
    expect(FLICKER_DEPTH).toBeLessThanOrEqual(0.3)
  })
})

describe('client sky', () => {
  it('holds at most its capacity, replacing the oldest, and ignores duplicates', () => {
    const sky = new LanternSky(4)
    for (let i = 0; i < 6; i++) expect(sky.release(`p${i}`, 0, 1, 0, i, 1000 + i)).toBe(true)
    expect(sky.aliveCount(2000)).toBe(4)
    expect(sky.release('p5', 0, 1, 0, 5, 2000)).toBe(false)
    expect(sky.aliveCount(1000 + config.LANTERN_LIFE_MS + 10)).toBe(0)
  })
})

describe('wire: client and server halves agree', () => {
  it('shares the tag and the rules', () => {
    expect(MSG.LANTERN).toBe(SERVER_MSG.LANTERN)
    expect(server.LANTERN_LIFE_MS).toBe(config.LANTERN_LIFE_MS)
    expect(server.LANTERN_COOLDOWN_MS).toBe(config.LANTERN_COOLDOWN_MS)
    expect(server.LANTERN_ROOM_CAP).toBe(config.LANTERN_ROOM_CAP)
    expect(server.LANTERN_REACH_M).toBe(config.LANTERN_REACH_M)
    expect(server.LANTERN_SEED_MAX).toBe(config.LANTERN_SEED_MAX)
  })

  it('round-trips a server frame through the client decoder', () => {
    const frame = server.encodeLantern('abc', 52.4, -60.3, 999, 1500)
    expect(isLanternFrame(frame)).toBe(true)
    expect(decodeLanternFrame(frame)).toEqual({ id: 'abc', x: 52.4, z: -60.3, seed: 999, ageMs: 1500 })
    expect(decodeLanternFrame('{"t":"sl","i":"a","x":1,"z":1,"s":70000}')).toBeNull()
    expect(decodeLanternFrame('nonsense')).toBeNull()
  })
})

describe('server validation, rate limit and room cap', () => {
  type P = { id: string; x: number; z: number; offline: boolean; sent: string[]; send: (t: string) => void; lanternAt?: number }
  const player = (id: string): P => {
    const p: P = { id, x: 50, z: -60, offline: false, sent: [], send: (t) => p.sent.push(t) }
    return p
  }
  const roomOf = (...players: P[]) => ({ players: new Map(players.map((p) => [p.id, p])) }) as {
    players: Map<string, P>
    lanterns?: unknown[]
  }

  it('rejects malformed frames', () => {
    expect(server.readLantern({ x: 'a', z: 0, s: 1 })).toBeNull()
    expect(server.readLantern({ x: 0, z: 0, s: 1.5 })).toBeNull()
    expect(server.readLantern({ x: 0, z: 0, s: -1 })).toBeNull()
    expect(server.readLantern({ x: 1e9, z: 0, s: 1 })).toBeNull()
    expect(server.readLantern({ x: 500, z: -600, s: 1 })).toEqual({ x: 50, z: -60, seed: 1 })
  })

  it('one per player per 20 s (with 2 s of jitter slack), relayed to others only', () => {
    const a = player('a')
    const b = player('b')
    const room = roomOf(a, b)
    const lantern = { x: 50, z: -60, seed: 3 }
    expect(server.releaseLantern(room, a, lantern, 0)).toBe('ok')
    expect(a.sent).toHaveLength(0)
    expect(b.sent).toHaveLength(1)
    expect(server.releaseLantern(room, a, lantern, 10_000)).toBe('cooldown')
    expect(server.releaseLantern(room, a, lantern, 17_999)).toBe('cooldown')
    expect(server.releaseLantern(room, a, lantern, 18_000)).toBe('ok')
  })

  it('refuses releases far from the player', () => {
    const a = player('a')
    expect(server.releaseLantern(roomOf(a), a, { x: 80, z: -60, seed: 1 }, 0)).toBe('far')
  })

  it('caps the room at 120 alive and sends the backlog with ages', () => {
    const players = Array.from({ length: 50 }, (_, i) => player(`p${i}`))
    const room = roomOf(...players)
    let ok = 0
    for (let round = 0; round < 3; round++) {
      for (const p of players) {
        if (server.releaseLantern(room, p, { x: 50, z: -60, seed: 1 }, round * 20_000) === 'ok') ok++
      }
    }
    expect(ok).toBe(config.LANTERN_ROOM_CAP)
    const backlog = server.lanternBacklog(room, 50_000)
    expect(backlog).toHaveLength(config.LANTERN_ROOM_CAP)
    expect(decodeLanternFrame(backlog[0])?.ageMs).toBe(50_000)
    // Once the oldest go out there is room again.
    expect(server.lanternBacklog(room, config.LANTERN_LIFE_MS + 1)).toHaveLength(70)
    expect(server.releaseLantern(room, players[0], { x: 50, z: -60, seed: 2 }, config.LANTERN_LIFE_MS + 1)).toBe('ok')
  })
})

describe('release flow: tokens, cooldown and privacy', () => {
  beforeEach(() => {
    resetLanterns()
    resetWallet()
  })

  it('the network message carries no text, ever', () => {
    const sent: string[] = []
    bindLanternSender((text) => {
      sent.push(text)
      return true
    })
    const wish = 'secret wish for my family 2027'
    const result = releaseLantern({ wish, x: 51, z: -60, heading: 0, nowMs: 1_000_000, seed: 42 })
    expect(result).toEqual({ ok: true, shared: true })
    expect(sent).toHaveLength(1)
    expect(sent[0]).not.toContain('secret')
    const parsed = JSON.parse(sent[0]) as Record<string, unknown>
    expect(Object.keys(parsed).sort()).toEqual(['s', 't', 'x', 'z'])
    expect(parsed.t).toBe('sl')
    expect(typeof parsed.x).toBe('number')
    expect(encodeLanternRelease.length).toBe(3)
    // The wish stays on the device, in memory, for this player only.
    expect(myWishes()).toEqual([wish])
  })

  it('charges 5 tokens, enforces the 20 s cooldown, and works offline', () => {
    const before = walletState().balance
    expect(releaseLantern({ wish: '', x: 51, z: -60, heading: 0, nowMs: 0 }).ok).toBe(true)
    expect(walletState().balance).toBe(before - config.LANTERN_COST)
    expect(lanternSky.aliveCount(1)).toBe(1)
    const again = releaseLantern({ wish: '', x: 51, z: -60, heading: 0, nowMs: 5_000 })
    expect(again).toEqual({ ok: false, reason: 'cooldown', waitS: 15 })
    expect(walletState().balance).toBe(before - config.LANTERN_COST)
    expect(releaseLantern({ wish: '', x: 51, z: -60, heading: 0, nowMs: 20_000 }).ok).toBe(true)
  })

  it('says how many tokens are missing when short, and charges nothing', () => {
    spendTokens(walletState().balance - 2)
    expect(checkLantern(0)).toEqual({ ok: false, reason: 'tokens', short: 3 })
    expect(releaseLantern({ wish: 'x', x: 0, z: 0, heading: 0, nowMs: 0 }).ok).toBe(false)
    expect(walletState().balance).toBe(2)
    earnTokens(3)
    expect(checkLantern(0).ok).toBe(true)
  })

  it('refuses when the sky already holds the room cap', () => {
    for (let i = 0; i < config.LANTERN_ROOM_CAP; i++) {
      receiveLanternFrame(server.encodeLantern(`p${i}`, 50, -60, i, 0), 0)
    }
    expect(checkLantern(1)).toEqual({ ok: false, reason: 'full' })
  })

  it('cleans wishes to one line of at most 60 characters', () => {
    expect(cleanWish('  hello\n\tworld  ')).toBe('hello world')
    expect(Array.from(cleanWish('🎆'.repeat(80)))).toHaveLength(config.WISH_MAX_CHARS)
  })
})
