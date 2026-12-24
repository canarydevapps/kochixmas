import { describe, expect, it } from 'vitest'

import * as client from '../../src/net/protocol'
import * as server from '../../server/protocol.mjs'
import {
  DANCE_CHALLENGE_COOLDOWN_MS,
  DANCE_INVITE_TTL_MS,
  DANCE_MAX_SCORE,
  DANCE_ROUND_MAX_MS,
  DANCE_SCORE_MIN_INTERVAL_MS,
  DANCE_START_DELAY_MS,
  createDanceoffs,
  encodeDance,
} from '../../server/danceoff.mjs'
import * as wire from '../../src/world/dancegame/wire'

type Sent = Record<string, unknown>
type FakePlayer = { id: string; name: string; x: number; z: number; offline: boolean; inbox: Sent[]; send: (t: string) => void }

function player(id: string, x = 0, z = 0): FakePlayer {
  const p: FakePlayer = {
    id,
    name: id.toUpperCase(),
    x,
    z,
    offline: false,
    inbox: [],
    send: (text: string) => void p.inbox.push((JSON.parse(text) as { p: Sent }).p),
  }
  return p
}

function setup() {
  const a = player('a', 0, 0)
  const b = player('b', 2, 0)
  const c = player('c', 50, 0)
  const room = { id: 'r', players: new Map<string, FakePlayer>([['a', a], ['b', b], ['c', c]]) }
  const offs = createDanceoffs({ random: () => 0.5 })
  const msg = (p: Sent) => ({ t: 'd', p })
  return { a, b, c, room, offs, msg }
}

const last = (p: FakePlayer) => p.inbox[p.inbox.length - 1]

describe('dance-off protocol: both halves agree', () => {
  it('shares the tag and the limits', () => {
    expect(client.MSG.DANCE).toBe('d')
    expect(server.MSG.DANCE).toBe('d')
    expect(wire.DANCE_MAX_SCORE).toBe(DANCE_MAX_SCORE)
    expect(wire.DANCE_INVITE_TTL_MS).toBe(DANCE_INVITE_TTL_MS)
    expect(wire.DANCE_CHALLENGE_COOLDOWN_MS).toBe(DANCE_CHALLENGE_COOLDOWN_MS)
    expect(wire.DANCE_SCORE_MIN_INTERVAL_MS).toBe(DANCE_SCORE_MIN_INTERVAL_MS)
    // The client sends no faster than the server accepts (<= 4 Hz).
    expect(wire.DANCE_SCORE_SEND_MS).toBeGreaterThanOrEqual(250)
  })

  it('server frames decode on the client into valid events', () => {
    const frame = encodeDance({ k: 'go', id: 'd1', a: 'a', b: 'b', an: 'A', bn: 'B', seed: 9, at: 5 })
    const decoded = client.decodeServerMessage(frame)
    if (decoded === null || decoded.kind !== 'dance') throw new Error('not a dance frame')
    expect(wire.readDanceEvent(decoded.payload)).toMatchObject({ k: 'go', seed: 9, a: 'a', b: 'b' })
    const out = server.decode(client.encodeDance({ k: 'ch', to: 'b' }))
    expect(out).toEqual({ t: 'd', p: { k: 'ch', to: 'b' } })
  })
})

describe('dance-off server validation', () => {
  it('runs a whole dance-off: challenge, accept, scores, result to the room', () => {
    const { a, b, c, room, offs, msg } = setup()
    expect(offs.handle(room, a, msg({ k: 'ch', to: 'b' }), 1000)).toBe(true)
    const invite = last(b)
    expect(invite).toMatchObject({ k: 'ch', from: 'a', n: 'A' })
    expect(last(a)).toMatchObject({ k: 'pd', to: 'b' })
    const id = invite.id as string

    expect(offs.handle(room, b, msg({ k: 'ac', id }), 2000)).toBe(true)
    const go = last(a)
    expect(go).toMatchObject({ k: 'go', id, a: 'a', b: 'b', at: 2000 + DANCE_START_DELAY_MS })
    expect(last(b)).toEqual(go)
    expect(Number.isInteger(go.seed)).toBe(true)

    // Scores relay to the other dancer only.
    offs.handle(room, a, msg({ k: 'sc', id, s: 300, c: 3 }), 7000)
    expect(last(b)).toMatchObject({ k: 'sc', from: 'a', s: 300, c: 3 })
    const cBefore = c.inbox.length
    offs.handle(room, a, msg({ k: 'fn', id, s: 900 }), 40000)
    offs.handle(room, b, msg({ k: 'fn', id, s: 700 }), 40100)
    const rs = last(c)
    expect(c.inbox.length).toBe(cBefore + 1)
    expect(rs).toMatchObject({ k: 'rs', id, sa: 900, sb: 700, w: 'a' })
    expect(last(a)).toEqual(rs)
    expect(offs.activeCount).toBe(0)
  })

  it('refuses self, strangers, far players and players in another dance-off', () => {
    const { a, b, room, offs, msg } = setup()
    offs.handle(room, a, msg({ k: 'ch', to: 'a' }), 0)
    expect(last(a)).toMatchObject({ k: 'no', r: 'gone' })
    offs.handle(room, a, msg({ k: 'ch', to: 'nobody' }), 10_000)
    expect(last(a)).toMatchObject({ k: 'no', r: 'gone' })
    offs.handle(room, a, msg({ k: 'ch', to: 'c' }), 20_000)
    expect(last(a)).toMatchObject({ k: 'no', r: 'far' })
    // Not in the room at all: a player from elsewhere cannot be challenged.
    const outsider = player('z', 1, 0)
    offs.handle(room, a, msg({ k: 'ch', to: 'z' }), 30_000)
    expect(last(a)).toMatchObject({ k: 'no', r: 'gone' })
    expect(outsider.inbox).toHaveLength(0)
    // Offline (held for resume) counts as gone.
    b.offline = true
    offs.handle(room, a, msg({ k: 'ch', to: 'b' }), 40_000)
    expect(last(a)).toMatchObject({ k: 'no', r: 'gone' })
    expect(b.inbox).toHaveLength(0)
  })

  it('rate-limits challenges and allows one outstanding at a time', () => {
    const { a, b, room, offs, msg } = setup()
    offs.handle(room, a, msg({ k: 'ch', to: 'b' }), 0)
    offs.handle(room, a, msg({ k: 'ch', to: 'b' }), 100)
    expect(last(a)).toMatchObject({ k: 'no', r: 'rate' })
    expect(b.inbox.filter((m) => m.k === 'ch')).toHaveLength(1)
    // Still pending past the cooldown: still one at a time.
    offs.handle(room, a, msg({ k: 'ch', to: 'b' }), DANCE_CHALLENGE_COOLDOWN_MS + 10)
    expect(last(a)).toMatchObject({ k: 'no', r: 'rate' })
    // Expired: the challenger hears "timeout", and may try again.
    offs.sweep(DANCE_INVITE_TTL_MS + 1)
    expect(last(a)).toMatchObject({ k: 'no', r: 'timeout' })
    offs.handle(room, a, msg({ k: 'ch', to: 'b' }), DANCE_INVITE_TTL_MS + DANCE_CHALLENGE_COOLDOWN_MS + 10)
    expect(last(a)).toMatchObject({ k: 'pd' })
  })

  it('only the challenged player can accept, and declines reach the challenger', () => {
    const { a, b, c, room, offs, msg } = setup()
    offs.handle(room, a, msg({ k: 'ch', to: 'b' }), 0)
    const id = last(b).id as string
    expect(offs.handle(room, c, msg({ k: 'ac', id }), 10)).toBe(false)
    expect(offs.activeCount).toBe(0)
    offs.handle(room, b, msg({ k: 'dn', id }), 20)
    expect(last(a)).toMatchObject({ k: 'no', id, r: 'declined' })
    expect(offs.pendingCount).toBe(0)
  })

  it('validates scores: integers, capped, never falling, at most ~4 Hz, participants only', () => {
    const { a, b, c, room, offs, msg } = setup()
    offs.handle(room, a, msg({ k: 'ch', to: 'b' }), 0)
    const id = last(b).id as string
    offs.handle(room, b, msg({ k: 'ac', id }), 0)
    const relayed = () => b.inbox.filter((m) => m.k === 'sc').length

    expect(offs.handle(room, a, msg({ k: 'sc', id, s: 1.5 }), 5000)).toBe(false)
    expect(offs.handle(room, a, msg({ k: 'sc', id, s: DANCE_MAX_SCORE + 1 }), 5000)).toBe(false)
    expect(offs.handle(room, c, msg({ k: 'sc', id, s: 10 }), 5000)).toBe(false)
    offs.handle(room, a, msg({ k: 'sc', id, s: 100 }), 5000)
    offs.handle(room, a, msg({ k: 'sc', id, s: 200 }), 5050) // too soon: dropped
    expect(relayed()).toBe(1)
    expect(offs.stats.scoresDropped).toBe(1)
    expect(offs.handle(room, a, msg({ k: 'sc', id, s: 50 }), 6000)).toBe(false) // falling
    offs.handle(room, a, msg({ k: 'sc', id, s: 300 }), 6000)
    expect(relayed()).toBe(2)
  })

  it('a quit forfeits, and an overdue dance-off is settled at its deadline', () => {
    const { a, b, room, offs, msg } = setup()
    offs.handle(room, a, msg({ k: 'ch', to: 'b' }), 0)
    let id = last(b).id as string
    offs.handle(room, b, msg({ k: 'ac', id }), 0)
    offs.handle(room, a, msg({ k: 'sc', id, s: 5000 }), 5000)
    offs.handle(room, a, msg({ k: 'qt', id }), 6000)
    expect(last(b)).toMatchObject({ k: 'rs', w: 'b' })

    offs.handle(room, a, msg({ k: 'ch', to: 'b' }), 20_000)
    id = last(b).id as string
    offs.handle(room, b, msg({ k: 'ac', id }), 20_000)
    offs.handle(room, b, msg({ k: 'sc', id, s: 10 }), 25_000)
    offs.sweep(20_000 + DANCE_START_DELAY_MS + DANCE_ROUND_MAX_MS - 1)
    expect(offs.activeCount).toBe(1)
    offs.sweep(20_000 + DANCE_START_DELAY_MS + DANCE_ROUND_MAX_MS)
    expect(last(a)).toMatchObject({ k: 'rs', id, sa: 0, sb: 10, w: 'b' })
  })

  it('a dancer who leaves the room loses; a late frame after the end is harmless', () => {
    const { a, b, room, offs, msg } = setup()
    offs.handle(room, a, msg({ k: 'ch', to: 'b' }), 0)
    const id = last(b).id as string
    offs.handle(room, b, msg({ k: 'ac', id }), 0)
    room.players.delete('a')
    offs.sweep(1000)
    expect(last(b)).toMatchObject({ k: 'rs', w: 'b' })
    expect(offs.handle(room, b, msg({ k: 'fn', id, s: 10 }), 2000)).toBe(true)
  })

  it('ignores junk without throwing', () => {
    const { a, room, offs } = setup()
    for (const junk of [null, {}, { p: null }, { p: [] }, { p: { k: 'zz' } }, { p: { k: 'sc' } }, { p: { k: 'ch', to: 5 } }]) {
      expect(() => offs.handle(room, a, junk, 0)).not.toThrow()
      expect(offs.handle(room, a, junk, 0)).toBe(false)
    }
  })
})
