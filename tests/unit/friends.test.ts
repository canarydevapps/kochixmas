/**
 * Meet your friends: invite codes, parties, the lookup limiter, the meeting
 * relay (server/friends.mjs), the client decoder against the server's own
 * frames, the store, the channel and the screen-edge placement.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import * as server from '../../server/friends.mjs'
import * as client from '../../src/world/friends/protocol'
import { friendChannel, resetFriendChannelForTests } from '../../src/world/friends/channel'
import { emptyPlacement, formatDistance, placeOnEdge } from '../../src/world/friends/edge'
import { createFriendStore, friendStore } from '../../src/world/friends/store'
import { voiceReachFor, FRIEND_VOICE_REACH } from '../../src/voice/voiceReach'

type FakePlayer = {
  id: string
  name: string
  x: number
  z: number
  offline: boolean
  lastMoveAt: number
  inbox: string[]
  send: (text: string) => void
}

function player(id: string, name = id): FakePlayer {
  const p: FakePlayer = {
    id,
    name,
    x: 0,
    z: 0,
    offline: false,
    lastMoveAt: Date.now(),
    inbox: [],
    send: (text) => p.inbox.push(text),
  }
  return p
}

function room(id: string, ...players: FakePlayer[]) {
  return { id, players: new Map(players.map((p) => [p.id, p])) }
}

const frames = (p: FakePlayer) => p.inbox.map((text) => JSON.parse(text) as Record<string, unknown>)

describe('server: invite codes', () => {
  it('mints opaque codes of the agreed shape, stable per player', () => {
    const friends = server.createFriends()
    const a = player('a1')
    const r = room('kochi-1', a)
    const code = friends.inviteCodeFor(r, a, 0)
    expect(server.sanitizeInviteCode(code)).toBe(code)
    expect(code).not.toContain('kochi')
    expect(friends.inviteCodeFor(r, a, 1)).toBe(code)
    expect(friends.inviteCodeFor(r, player('b2'), 1)).not.toBe(code)
  })

  it('accepts only the exact shape', () => {
    for (const bad of [null, 42, '', 'ABCDEFG', 'abc', 'abcdefgh', 'abc0efg', 'kochi-1', '../../x']) {
      expect(server.sanitizeInviteCode(bad)).toBeNull()
    }
    expect(server.sanitizeInviteCode('23456ab')).toBe('23456ab')
  })

  it('answers unknown, expired and closed codes the same way', () => {
    let live = true
    const friends = server.createFriends({ isLive: () => live })
    const a = player('a1')
    const r = room('kochi-1', a)
    const code = friends.inviteCodeFor(r, a, 0)
    expect(friends.resolve('zzzzzzz', '1.1.1.1', 0)).toEqual({ error: 'gone' })
    expect(friends.resolve(code, '1.1.1.2', server.INVITE_TTL_MS + 1)).toEqual({ error: 'gone' })
    const fresh = friends.inviteCodeFor(r, a, 0)
    live = false
    expect(friends.resolve(fresh, '1.1.1.3', 1)).toEqual({ error: 'gone' })
  })

  it('reports a full room so the caller can refuse plainly', () => {
    const friends = server.createFriends()
    const a = player('a1')
    const r = room('kochi-1', a)
    const code = friends.inviteCodeFor(r, a, 0)
    const lookup = friends.resolve(code, 'ip', 0)
    expect(lookup.party).toBeDefined()
    expect(friends.hasSpace(lookup.party!)).toBe(true)
    for (let i = 0; i < 49; i++) r.players.set(`p${i}`, player(`p${i}`))
    expect(friends.hasSpace(lookup.party!)).toBe(false)
  })
})

describe('server: the lookup limiter', () => {
  it('lets a crowd behind one address through, but starves a guesser', () => {
    const limiter = server.createInviteLimiter()
    let ok = 0
    for (let i = 0; i < 30; i++) if (limiter.take('nat', 0)) ok++
    expect(ok).toBe(30)
    expect(limiter.take('nat', 0)).toBe(false)

    const guesser = server.createInviteLimiter()
    let guesses = 0
    for (let i = 0; i < 100; i++) {
      if (!guesser.take('bot', 0)) break
      guesser.miss('bot', 0)
      guesses++
    }
    expect(guesses).toBeLessThanOrEqual(7)
  })

  it('a busy address is told busy, not whether the code exists', () => {
    const friends = server.createFriends()
    for (let i = 0; i < 40; i++) friends.resolve('zzzzzzz', 'bot', 0)
    expect(friends.resolve('zzzzzzz', 'bot', 0)).toEqual({ error: 'busy' })
  })
})

describe('server: parties and friendships', () => {
  it('a newcomer by link befriends the whole party, and both sides hear it', () => {
    const friends = server.createFriends()
    const a = player('a1', 'Anu')
    const b = player('b2', 'Ravi')
    const c = player('c3', 'Meera')
    const stranger = player('s9')
    const r = room('kochi-1', a, b, c, stranger)
    const code = friends.inviteCodeFor(r, a, 0)
    const party = friends.resolve(code, 'ip', 0).party!
    friends.joinParty(party, b)
    friends.joinParty(party, c)

    const toC = frames(c).at(-1)!
    expect(toC).toMatchObject({ t: 'fa', s: 'c3', r: 1, j: 1 })
    expect(toC.p).toEqual([
      ['a1', 'Anu'],
      ['b2', 'Ravi'],
    ])
    expect(frames(a).map((f) => f.p)).toEqual([[['b2', 'Ravi']], [['c3', 'Meera']]])
    expect(stranger.inbox).toEqual([])
  })

  it('meeting requests reach friends only, carry no position, and are rate limited', () => {
    const friends = server.createFriends()
    const a = player('a1')
    const b = player('b2')
    const stranger = player('s9')
    const r = room('kochi-1', a, b, stranger)
    friends.joinParty(friends.resolve(friends.inviteCodeFor(r, a, 0), 'ip', 0).party!, b)
    b.inbox.length = 0
    a.inbox.length = 0

    expect(friends.handle(r, a, { t: 'fm', k: 'tree' }, 1000)).toBe(true)
    expect(frames(b)).toEqual([{ t: 'fm', i: 'a1', k: 'tree' }])
    expect(frames(a)).toEqual([{ t: 'fm', i: 'a1', k: 'tree', n: 1 }])
    expect(stranger.inbox).toEqual([])

    friends.handle(r, a, { t: 'fm', k: 'tree' }, 2000)
    expect(b.inbox.length).toBe(1)
    friends.handle(r, a, { t: 'fm', k: 'tree' }, 1000 + server.MEET_COOLDOWN_MS)
    expect(b.inbox.length).toBe(2)

    expect(friends.handle(r, a, { t: 'fm', k: 'stage' }, 99_999)).toBe(false)
    expect(friends.handle(r, a, { t: 'fm', k: { x: 1 } }, 99_999)).toBe(false)
  })

  it('relays friends\' positions past the interest radius, and nobody else\'s', () => {
    const friends = server.createFriends()
    const a = player('a1')
    const b = player('b2')
    const stranger = player('s9')
    b.x = 400
    b.z = -12.3
    const r = room('kochi-1', a, b, stranger)
    friends.joinParty(friends.resolve(friends.inviteCodeFor(r, a, 0), 'ip', 0).party!, b)
    a.inbox.length = 0
    stranger.inbox.length = 0
    friends.tick(r, Date.now())
    expect(frames(a)).toEqual([{ t: 'fp', p: [['b2', 4000, -123]] }])
    expect(stranger.inbox).toEqual([])
  })

  it('forgets a record for good, so a reused id inherits nothing', () => {
    const friends = server.createFriends()
    const a = player('a1')
    const b = player('b2')
    const r = room('kochi-1', a, b)
    friends.joinParty(friends.resolve(friends.inviteCodeFor(r, a, 0), 'ip', 0).party!, b)
    a.inbox.length = 0
    r.players.delete('b2')
    friends.forget(r, 'b2')
    expect(frames(a)).toEqual([{ t: 'fx', i: 'b2' }])

    const impostor = player('b2')
    r.players.set('b2', impostor)
    a.inbox.length = 0
    friends.handle(r, a, { t: 'fm', k: 'tree' }, 50_000)
    expect(impostor.inbox).toEqual([])
  })

  it('resends the whole list after a resume', () => {
    const friends = server.createFriends()
    const a = player('a1', 'Anu')
    const b = player('b2', 'Ravi')
    const r = room('kochi-1', a, b)
    friends.joinParty(friends.resolve(friends.inviteCodeFor(r, a, 0), 'ip', 0).party!, b)
    a.inbox.length = 0
    friends.resend(r, a)
    expect(frames(a)).toEqual([{ t: 'fa', s: 'a1', p: [['b2', 'Ravi']], r: 1, j: 0 }])
  })
})

describe('client and server halves agree', () => {
  it('share tags, alphabet, code length, spots and cooldown', () => {
    expect(client.FRIEND_MSG).toEqual(server.FRIEND_MSG)
    expect(client.INVITE_ALPHABET).toBe(server.INVITE_ALPHABET)
    expect(client.INVITE_CODE_LENGTH).toBe(server.INVITE_CODE_LENGTH)
    expect([...client.MEET_SPOTS]).toEqual(server.MEET_SPOTS)
    expect(client.MEET_COOLDOWN_MS).toBe(server.MEET_COOLDOWN_MS)
  })

  it('the client decodes every frame the server sends', () => {
    expect(client.decodeFriendFrame(server.encodeInviteCode('23456ab'))).toEqual({ kind: 'code', code: '23456ab' })
    expect(client.decodeFriendFrame(server.encodeFriendsAdded('a1', [['b2', 'Ravi']], true, true))).toEqual({
      kind: 'added',
      selfId: 'a1',
      friends: [{ id: 'b2', name: 'Ravi' }],
      replace: true,
      joined: true,
    })
    expect(client.decodeFriendFrame(server.encodeFriendGone('b2'))).toEqual({ kind: 'gone', id: 'b2' })
    expect(client.decodeFriendFrame(server.encodeFriendPositions([['b2', 4000, -123]]))).toEqual({
      kind: 'positions',
      rows: [{ id: 'b2', x: 400, z: -12.3 }],
    })
    expect(client.decodeFriendFrame(server.encodeMeet('b2', 'tree'))).toEqual({
      kind: 'meet',
      from: 'b2',
      spot: 'tree',
      delivered: null,
    })
    expect(client.decodeFriendFrame(server.encodeMeet('a1', 'tree', 2))).toMatchObject({ delivered: 2 })
    expect(client.decodeFriendFrame(server.encodeFriendError('busy'))).toEqual({ kind: 'error', code: 'busy' })
  })

  it('the client never throws and ignores frames that are not its own', () => {
    for (const junk of ['', 'x', '{"t":"s","p":[]}', '{"t":"fa"}', '{"t":"fm","i":"a","k":"stage"}', '{"t":"fc","c":"ABC"}', '[1]']) {
      expect(client.decodeFriendFrame(junk)).toBeNull()
    }
  })

  it('the server accepts the client\'s requests', () => {
    const friends = server.createFriends()
    expect(friends.handles(JSON.parse(client.encodeInviteRequest()).t)).toBe(true)
    expect(JSON.parse(client.encodeMeetRequest('tree'))).toEqual({ t: 'fm', k: 'tree' })
  })

  it('an invite link carries the code and nothing else', () => {
    const link = client.inviteLinkFor('23456ab', 'https://example.org/world/?room=kochi-3&name=Anu#x')
    expect(link).toBe('https://example.org/world/?join=23456ab')
    expect(client.inviteLinkFor('nope', 'https://example.org/')).toBeNull()
  })
})

describe('client store and channel', () => {
  beforeEach(() => {
    friendStore.reset()
    friendStore.outcome = 'none'
    friendStore.arrivedBy = null
    resetFriendChannelForTests()
  })

  it('a new session forgets friends; a resumed one keeps them', () => {
    const store = createFriendStore()
    store.syncSelf('a1')
    store.apply({ kind: 'added', selfId: 'a1', friends: [{ id: 'b2', name: 'Ravi' }], replace: true, joined: true }, 0)
    expect(store.list.map((f) => f.id)).toEqual(['b2'])
    expect(voiceReachFor('b2')).toBe(FRIEND_VOICE_REACH)
    store.syncSelf('a1')
    expect(store.list.length).toBe(1)
    store.syncSelf('z9')
    expect(store.list.length).toBe(0)
    expect(voiceReachFor('b2')).toBe(1)
  })

  it('only a friend can ask to meet', () => {
    const store = createFriendStore()
    store.apply({ kind: 'added', selfId: 'a1', friends: [{ id: 'b2', name: 'Ravi' }], replace: true, joined: false }, 0)
    store.apply({ kind: 'meet', from: 's9', spot: 'tree', delivered: null }, 0)
    expect(store.meet).toBeNull()
    store.apply({ kind: 'meet', from: 'b2', spot: 'tree', delivered: null }, 0)
    expect(store.meet).toMatchObject({ from: 'b2', name: 'Ravi', self: false })
  })

  it('stops using the invite after a full room, so it does not knock forever', () => {
    // In node there is no address bar, so the arrival code is seeded directly.
    friendStore.arrivedBy = '23456ab'
    expect(friendChannel.inviteQuery(true)).toBe('&join=23456ab')
    expect(friendStore.outcome).toBe('pending')
    friendChannel.noteRoomError('full')
    expect(friendStore.outcome).toBe('full')
    expect(friendChannel.inviteQuery(false)).toBe('')
  })

  it('requests need a live socket', () => {
    expect(friendChannel.sendMeet('tree')).toBe(false)
    const sent: string[] = []
    friendChannel.bind({ readyState: 1, send: (text) => sent.push(text) })
    expect(friendChannel.requestInviteCode()).toBe(true)
    expect(friendChannel.sendMeet('tree')).toBe(true)
    expect(sent).toEqual(['{"t":"fi"}', '{"t":"fm","k":"tree"}'])
    expect(friendChannel.receive('{"t":"fc","c":"23456ab"}')).toBe(true)
    expect(friendStore.code).toBe('23456ab')
    expect(friendChannel.receive('{"t":"s","p":[]}')).toBe(false)
  })
})

describe('screen-edge placement', () => {
  const out = emptyPlacement()

  it('on screen: no edge arrow', () => {
    expect(placeOnEdge(0.2, -0.3, false, 800, 600, 50, out).onScreen).toBe(true)
  })

  it('off to the right: pinned to the right edge, pointing right', () => {
    placeOnEdge(3, 0, false, 800, 600, 50, out)
    expect(out.onScreen).toBe(false)
    expect(out.x).toBeCloseTo(750)
    expect(out.y).toBeCloseTo(300)
    expect(out.angle).toBeCloseTo(0)
  })

  it('behind and to the right still points right; dead behind points down', () => {
    // Behind the camera the projection is mirrored: right appears left.
    placeOnEdge(-0.5, 0, true, 800, 600, 50, out)
    expect(out.onScreen).toBe(false)
    expect(out.x).toBeCloseTo(750)
    placeOnEdge(0, 0, true, 800, 600, 50, out)
    expect(out.y).toBeCloseTo(550)
    expect(out.angle).toBeCloseTo(Math.PI / 2)
  })

  it('stays inside the screen whatever it is given', () => {
    for (const [x, y] of [[1e9, 1e9], [-1e9, 3], [NaN, 2], [0.001, -1e6]]) {
      placeOnEdge(x, y, false, 400, 300, 40, out)
      expect(out.x).toBeGreaterThanOrEqual(40 - 1e-6)
      expect(out.x).toBeLessThanOrEqual(360 + 1e-6)
      expect(out.y).toBeGreaterThanOrEqual(40 - 1e-6)
      expect(out.y).toBeLessThanOrEqual(260 + 1e-6)
    }
  })

  it('formats distances plainly', () => {
    expect(formatDistance(0.2)).toBe('1 m')
    expect(formatDistance(42.4)).toBe('42 m')
    expect(formatDistance(1234)).toBe('1.2 km')
  })
})
