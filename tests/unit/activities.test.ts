/**
 * Resolution stars and the wish box: the server's text rules, placement caps,
 * rate limit and persistence; the client store's midnight state; slip privacy;
 * and the wire round trip between src/world/activities/protocol.ts and
 * server/activities.mjs.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import * as server from '../../server/activities.mjs'
import { MSG } from '../../src/net/protocol'
import { dropSlip, hangResolution, resetActionClocks } from '../../src/world/activities/actions'
import {
  SLIP_BURN_T,
  crossed,
  lastScheduledBurn,
  reachedMoment,
  slipsInBox,
} from '../../src/world/activities/midnight'
import { bindActivitySocket, routeActivityFrame } from '../../src/world/activities/net'
import * as client from '../../src/world/activities/protocol'
import {
  SLOTS,
  SLOT_COUNT,
  SLOT_RINGS,
  SLOT_SECTORS,
  nearestFreeSlot,
  slotNearest,
} from '../../src/world/activities/slots'
import {
  activityState,
  boxCount,
  burnSlips,
  lightStars,
  placeStar,
  resetActivityState,
} from '../../src/world/activities/store'
import { IDLE_T } from '../../src/world/pappanji/midnightSequence'
import { RAIN_TREE } from '../../src/world/marine/composition'

type Sent = string[]

function fakePlayer(id: string, name = `p-${id}`) {
  const sent: Sent = []
  return { id, name, offline: false, send: (text: string) => sent.push(text), sent }
}

function fakeRoom(id = 'kochi-1') {
  const a = fakePlayer('aaa', 'Anu')
  const b = fakePlayer('bbb', 'Biju')
  const players = new Map([
    [a.id, a],
    [b.id, b],
  ])
  return { room: { id, players }, a, b }
}

describe('activities: text rules (server)', () => {
  it('trims, strips control, bidi and zero-width characters, and caps at 80', () => {
    expect(server.sanitizeActivityText('  hello\u0000\u0007 world  ')).toBe('hello world')
    expect(server.sanitizeActivityText('a\u200b\u202eb')).toBe('ab')
    expect(server.sanitizeActivityText('x'.repeat(200))).toHaveLength(server.MAX_TEXT)
    expect(Array.from(server.sanitizeActivityText('😀'.repeat(100)))).toHaveLength(80)
    expect(server.sanitizeActivityText(42)).toBe('')
    expect(server.prepareResolution('   ')).toBeNull()
  })

  it('catches swear words in English, Manglish and Malayalam, however written', () => {
    for (const bad of [
      'fuck this year',
      'FUUUCK',
      'f.u.c.k',
      'f u c k off',
      'bullshit',
      'you b1tch',
      'myre',
      'thayoli',
      'pundachi mone',
      'തായോളി',
      'മൈര്',
      'nigger',
      'asshole',
    ]) {
      expect(server.isCleanText(bad), bad).toBe(false)
      expect(server.prepareResolution(bad)).toEqual({ text: server.FILTERED_TEXT, filtered: true })
    }
  })

  it('leaves ordinary resolutions alone', () => {
    for (const good of [
      'my resolution is to run 5k',
      'Pass the assessment in Scunthorpe',
      'Visit Kunal in Niger',
      'Help the poor every night',
      'Learn to cook puri and appam',
      'കൂടുതൽ വായിക്കുക',
      'Call amma every Sunday',
    ]) {
      expect(server.isCleanText(good), good).toBe(true)
    }
  })
})

describe('activities: placement (server and client agree)', () => {
  it('slot grid matches on both sides', () => {
    expect(server.SLOT_RINGS).toBe(SLOT_RINGS)
    expect(server.SLOT_SECTORS).toBe(SLOT_SECTORS)
    expect(server.SLOT_COUNT).toBe(SLOT_COUNT)
    expect(SLOTS).toHaveLength(SLOT_COUNT)
    expect(server.ROOM_CAP).toBe(client.ROOM_CAP)
    expect(server.PER_OWNER).toBe(client.PER_OWNER)
    expect(server.ROOM_CAP).toBeLessThan(SLOT_COUNT)
  })

  it('every slot hangs under the crown, above the stalls and people', () => {
    for (const slot of SLOTS) {
      // Measured from the TRUNK, which stands RAIN_TREE_SHIFT west of the
      // frame anchor `TREE`: the stars moved with the tree, not with the frame.
      const r = Math.hypot(slot.x - RAIN_TREE[0], slot.z - RAIN_TREE[1])
      expect(r).toBeGreaterThan(12)
      expect(r).toBeLessThan(26)
      expect(slot.y).toBeGreaterThan(4)
      expect(slot.y).toBeLessThan(8)
      expect(slot.topY).toBeGreaterThan(slot.y)
    }
  })

  it('picks the slot nearest the player', () => {
    for (const index of [0, 59, 61, 200, 359]) {
      const s = SLOTS[index]
      expect(slotNearest(s.x, s.z)).toBe(index)
    }
  })

  it('a taken slot moves to a free one nearby, on both sides', () => {
    const taken = new Set([10, 70, 130])
    const a = server.nearestFreeSlot(10, taken)
    const b = nearestFreeSlot(10, taken)
    expect(a).toBe(b)
    expect(taken.has(a)).toBe(false)
    expect(a % SLOT_SECTORS).toBe(10) // same bearing, another ring
  })

  it('a fourth star from one person replaces their oldest', () => {
    const stars: { i: string; s: number; n: string; m: string; a: number; o: string }[] = []
    for (let k = 0; k < 3; k++) {
      expect(server.placeStar(stars, { i: `s${k}`, s: k, n: 'A', m: 'x', a: k, o: 'me' })).toEqual([])
    }
    server.placeStar(stars, { i: 'other', s: 50, n: 'B', m: 'y', a: 5, o: 'you' })
    const dropped = server.placeStar(stars, { i: 's3', s: 3, n: 'A', m: 'x', a: 6, o: 'me' })
    expect(dropped).toEqual(['s0'])
    expect(stars.map((s) => s.i)).toEqual(['s1', 's2', 'other', 's3'])
  })

  it('the room keeps at most 300 stars, oldest dropping off', () => {
    const stars: { i: string; s: number; n: string; m: string; a: number; o: string }[] = []
    for (let k = 0; k < 305; k++) {
      server.placeStar(stars, { i: `s${k}`, s: k % SLOT_COUNT, n: 'A', m: 'x', a: k, o: `o${k}` })
    }
    expect(stars).toHaveLength(server.ROOM_CAP)
    expect(stars[0].i).toBe('s5')
    expect(new Set(stars.map((s) => s.s)).size).toBe(stars.length) // no two share a slot
  })

  it('the client runs the same rules offline', () => {
    const serverStars: { i: string; s: number; n: string; m: string; a: number; o: string }[] = []
    const clientStars: client.Star[] = []
    const owners = ['me', 'you', 'me', 'me', 'them', 'me']
    owners.forEach((owner, k) => {
      const slot = k % 2 === 0 ? 7 : 8 // keep colliding on purpose
      server.placeStar(serverStars, { i: `s${k}`, s: slot, n: owner, m: 'x', a: k, o: owner })
      placeStar(clientStars, { id: `s${k}`, slot, name: owner, text: 'x', at: k }, (s) => s.name === owner)
    })
    expect(clientStars.map((s) => [s.id, s.slot])).toEqual(serverStars.map((s) => [s.i, s.s]))
  })
})

describe('activities: server handling', () => {
  it('hangs a star, shares it with the room, and marks the writer\'s copy', () => {
    const acts = server.createActivities({ file: null })
    const { room, a, b } = fakeRoom()
    expect(acts.handle({ room, player: a }, { t: 'ah', m: '  Run a marathon ', s: 12, k: 'token1234' }, 1000)).toBe(true)
    const mine = JSON.parse(a.sent[0])
    const theirs = JSON.parse(b.sent[0])
    expect(mine.y).toBe(1)
    expect(theirs.y).toBeUndefined()
    expect(theirs.r[1]).toBe(12)
    expect(theirs.r[2]).toBe('Anu')
    expect(theirs.r[3]).toBe('Run a marathon')
    // The owner token never leaves the server.
    expect(JSON.stringify([...a.sent, ...b.sent])).not.toContain('token1234')
  })

  it('rate-limits to one hang per 10 s per player, and says so', () => {
    const acts = server.createActivities({ file: null })
    const { room, a } = fakeRoom()
    acts.handle({ room, player: a }, { t: 'ah', m: 'one', s: 1 }, 1000)
    acts.handle({ room, player: a }, { t: 'ah', m: 'two', s: 2 }, 5000)
    expect(JSON.parse(a.sent[a.sent.length - 1])).toEqual({ t: 'an', c: 'rate' })
    expect(acts.rooms.get('kochi-1')?.stars).toHaveLength(1)
    acts.handle({ room, player: a }, { t: 'ah', m: 'three', s: 3 }, 11_001)
    expect(acts.rooms.get('kochi-1')?.stars).toHaveLength(2)
  })

  it('rate-limits by owner token too, so a reconnect does not reset it', () => {
    const acts = server.createActivities({ file: null })
    const { room, a, b } = fakeRoom()
    acts.handle({ room, player: a }, { t: 'ah', m: 'one', s: 1, k: 'sametoken1' }, 1000)
    acts.handle({ room, player: b }, { t: 'ah', m: 'two', s: 2, k: 'sametoken1' }, 2000)
    expect(acts.rooms.get('kochi-1')?.stars).toHaveLength(1)
  })

  it('replaces a filtered resolution with a star and tells the writer', () => {
    const acts = server.createActivities({ file: null })
    const { room, a, b } = fakeRoom()
    acts.handle({ room, player: a }, { t: 'ah', m: 'fuck 2026', s: 1 }, 1000)
    expect(JSON.parse(b.sent[0]).r[3]).toBe('★')
    expect(a.sent.map((t) => JSON.parse(t)).some((m) => m.t === 'an' && m.c === 'filtered')).toBe(true)
  })

  it('ignores activity frames before hello, and is not fooled by other frames', () => {
    const acts = server.createActivities({ file: null })
    expect(acts.handle(null, { t: 'ah', m: 'x', s: 1 })).toBe(true)
    expect(acts.handle(null, { t: 'm', x: 1 })).toBe(false)
  })

  it('persists stars across a restart, and caps what it loads', () => {
    const dir = mkdtempSync(join(tmpdir(), 'canary-act-'))
    const file = join(dir, 'resolutions.json')
    try {
      const first = server.createActivities({ file, saveDelayMs: 10 })
      const { room, a } = fakeRoom()
      first.handle({ room, player: a }, { t: 'ah', m: 'Keep this', s: 40 }, 1000)
      first.handle({ room, player: a }, { t: 'as' }, 1000)
      first.flush()
      expect(readFileSync(file, 'utf8')).toContain('Keep this')
      const second = server.createActivities({ file })
      const frame = JSON.parse(second.listFrame('kochi-1'))
      expect(frame.r).toHaveLength(1)
      expect(frame.r[0][3]).toBe('Keep this')
      expect(frame.w).toEqual([1000])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('activities: wire round trip', () => {
  it('tags match, start with "a", and collide with no core message', () => {
    expect(client.ACT).toEqual(server.ACT)
    const core = new Set(Object.values(MSG))
    for (const tag of Object.values(client.ACT)) {
      expect(tag.startsWith('a')).toBe(true)
      expect(core.has(tag as never)).toBe(false)
    }
    expect(client.MAX_TEXT).toBe(server.MAX_TEXT)
    expect(client.RATE_MS).toBe(server.RATE_MS)
  })

  it('a hang encoded by the client comes back to everyone as the same star', () => {
    const acts = server.createActivities({ file: null })
    const { room, a, b } = fakeRoom()
    const frame = JSON.parse(client.encodeHang('  Learn Malayalam  ', 77, 'abcdefgh12'))
    acts.handle({ room, player: a }, frame, 5000)
    const decoded = client.decodeActivityMessage(b.sent[0])
    expect(decoded).toEqual({
      kind: 'hung',
      star: { id: expect.any(String), slot: 77, name: 'Anu', text: 'Learn Malayalam', at: 5000 },
      dropped: [],
      yours: false,
    })
    expect(b.sent[0].startsWith(client.ACTIVITY_FRAME_PREFIX)).toBe(true)
    const list = client.decodeActivityMessage(acts.listFrame('kochi-1'))
    expect(list?.kind === 'list' && list.stars[0].text).toBe('Learn Malayalam')
  })

  it('decoding never throws on junk and drops out-of-range slots', () => {
    expect(client.decodeActivityMessage('not json')).toBeNull()
    expect(client.decodeActivityMessage('{"t":"ar","r":["x",9999,"n","t",1]}')).toBeNull()
    expect(client.decodeActivityMessage('{"t":"zz"}')).toBeNull()
  })
})

describe('activities: slip privacy', () => {
  const sent: string[] = []
  const socket = { readyState: 1, send: (text: string) => sent.push(text) }
  let unbind = () => {}

  beforeEach(() => {
    resetActivityState()
    resetActionClocks()
    sent.length = 0
    unbind = bindActivitySocket(() => socket as unknown as WebSocket)
    // The server's list is what marks the socket as welcomed.
    routeActivityFrame('{"t":"al","r":[],"w":[]}')
  })
  afterEach(() => unbind())

  it('the text never leaves the client: the frame says only "a slip"', () => {
    const secret = 'my ex and that job'
    expect(dropSlip(secret)).toBe('sent')
    expect(sent).toEqual(['{"t":"as"}'])
    expect(sent.join('')).not.toContain('ex')
    expect(client.encodeSlip.length).toBe(0) // no way to pass words in
    expect(activityState.mySlips.map((s) => s.text)).toEqual([secret])
  })

  it('the server stores and relays a time only', () => {
    const acts = server.createActivities({ file: null })
    const { room, a, b } = fakeRoom()
    acts.handle({ room, player: a }, { t: 'as', m: 'sneaky text' }, 4242)
    expect(JSON.parse(b.sent[0])).toEqual({ t: 'aw', w: 4242 })
    expect(JSON.stringify(acts.rooms.get('kochi-1'))).not.toContain('sneaky')
  })

  it('a hang goes out as text with a slot, nothing else', () => {
    expect(hangResolution('Read more', 'Anu', SLOTS[5].x, SLOTS[5].z)).toBe('sent')
    const frame = JSON.parse(sent[0])
    expect(frame.t).toBe('ah')
    expect(frame.m).toBe('Read more')
    expect(frame.s).toBe(5)
  })
})

describe('activities: offline', () => {
  beforeEach(() => {
    resetActivityState()
    resetActionClocks()
  })

  it('hangs locally with the same caps when no server is connected', () => {
    expect(hangResolution('One', 'Anu', SLOTS[0].x, SLOTS[0].z)).toBe('local')
    expect(activityState.stars).toHaveLength(1)
    expect(activityState.mine).toHaveLength(1)
    expect(activityState.stars[0].name).toBe('Anu')
    expect(hangResolution('Two', 'Anu', SLOTS[0].x, SLOTS[0].z)).toBe('wait')
  })

  it('drops a slip locally', () => {
    expect(dropSlip('Let go')).toBe('local')
    expect(activityState.slips).toHaveLength(1)
    expect(activityState.flights).toHaveLength(1)
  })
})

describe('activities: midnight', () => {
  beforeEach(() => resetActivityState())

  it('stars light at T-0 and not before', () => {
    expect(reachedMoment(IDLE_T)).toBe(false)
    expect(reachedMoment(-0.01)).toBe(false)
    expect(reachedMoment(0)).toBe(true)
    expect(reachedMoment(500)).toBe(true)
  })

  it('stay lit once lit', () => {
    lightStars(true)
    expect(activityState.lit).toBe(true)
    const litAt = activityState.litAt
    lightStars(false)
    expect(activityState.litAt).toBe(litAt)
    expect(activityState.lit).toBe(true)
  })

  it('the box burns once as the sequence passes the burn point', () => {
    expect(crossed(SLIP_BURN_T - 0.02, SLIP_BURN_T + 0.01, SLIP_BURN_T)).toBe(true)
    expect(crossed(SLIP_BURN_T + 0.01, SLIP_BURN_T + 0.03, SLIP_BURN_T)).toBe(false)
    // A seek is not a crossing; nor is the idle clock.
    expect(crossed(-70, 55, SLIP_BURN_T)).toBe(false)
    expect(crossed(IDLE_T, SLIP_BURN_T, SLIP_BURN_T)).toBe(false)
  })

  it('counts slips against the scheduled burns, hourly after midnight', () => {
    const target = Date.UTC(2026, 11, 31, 18, 30)
    const burn = target + SLIP_BURN_T * 1000
    expect(lastScheduledBurn(target, target)).toBe(Number.NEGATIVE_INFINITY)
    expect(lastScheduledBurn(burn, target)).toBe(burn)
    expect(lastScheduledBurn(burn + 3_700_000, target)).toBe(burn + 3_600_000)
    expect(slipsInBox([burn - 5, burn + 5, burn + 10], burn)).toBe(2)
  })

  it('a burn empties the box and hands the writer back their own words', () => {
    const now = 1_000_000
    activityState.slips = [now - 5000, now - 4000]
    activityState.mySlips = [{ text: 'old fears', at: now - 4000 }]
    expect(boxCount(now)).toBe(2)
    burnSlips(now)
    expect(activityState.burst?.count).toBe(2)
    expect(activityState.moment?.words).toEqual(['old fears'])
    expect(boxCount(now + 1)).toBe(0)
    expect(activityState.mySlips).toEqual([])
  })
})
