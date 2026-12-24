/**
 * Send a greeting: presets, the wire (both halves), the server's reach and
 * rate limits, the client's mirror of them, block/mute, targeting and the
 * saved Cards list.
 */

import { afterEach, describe, expect, it } from 'vitest'

import * as client from '../../src/net/protocol'
import * as server from '../../server/protocol.mjs'
import { checkGreetLimits, handleGreet } from '../../server/greetings.mjs'
import {
  CARD_KEEP_MS,
  GREETINGS_STORAGE_KEY,
  MAX_SAVED_CARDS,
  SendGuard,
  acceptGreeting,
  parseSavedGreetings,
  pickGreetTarget,
  serializeSavedGreetings,
} from '../../src/world/greetings/logic'
import {
  GREETING_PRESETS,
  MENU_PRESETS,
  WAVE_BACK_CODE,
  greetingFromCode,
} from '../../src/world/greetings/presets'
import { MAX_INBOX, greetingsStore } from '../../src/world/greetings/store'

// ---------------------------------------------------------------------------
// Fake room for the server half
// ---------------------------------------------------------------------------

type FakePlayer = {
  id: string
  x: number
  z: number
  offline: boolean
  inbox: string[]
  send: (text: string) => void
}

function player(id: string, x = 0, z = 0): FakePlayer {
  const p: FakePlayer = {
    id,
    x,
    z,
    offline: false,
    inbox: [],
    send: (text) => p.inbox.push(text),
  }
  return p
}

function room(...players: FakePlayer[]) {
  return { players: new Map(players.map((p) => [p.id, p])) }
}

const last = (p: FakePlayer) => JSON.parse(p.inbox[p.inbox.length - 1] ?? 'null')

// ---------------------------------------------------------------------------

describe('greeting presets', () => {
  it('index is the wire code, and both protocol halves agree on the count', () => {
    GREETING_PRESETS.forEach((preset, index) => expect(preset.code).toBe(index))
    expect(GREETING_PRESETS.length).toBe(client.GREET_PRESET_COUNT)
    expect(server.GREET_PRESET_COUNT).toBe(client.GREET_PRESET_COUNT)
    expect(client.MSG.GREET).toBe(server.MSG.GREET)
  })

  it('offers 6 to 8 options in the menu, with "wave back" kept for the reply button', () => {
    expect(MENU_PRESETS.length).toBeGreaterThanOrEqual(6)
    expect(MENU_PRESETS.length).toBeLessThanOrEqual(8)
    expect(MENU_PRESETS.some((p) => p.code === WAVE_BACK_CODE)).toBe(false)
    expect(MENU_PRESETS.map((p) => p.text)).toEqual(
      expect.arrayContaining([
        'Happy New Year!',
        'Puthuvalsara Aashamsakal!',
        'Merry Christmas!',
        'Nice to meet you',
        "Let's dance!",
        'See you at midnight!',
      ]),
    )
  })

  it('narrows untrusted codes to a preset or null, never a default', () => {
    expect(greetingFromCode(0)?.text).toBe('Happy New Year!')
    for (const bad of [-1, 8, 99, 1.5, NaN, Infinity, '1', null, undefined, {}]) {
      expect(greetingFromCode(bad)).toBeNull()
    }
  })

  it('the server validates frames: string target, integer code in range', () => {
    expect(server.readGreet({ t: 'g', o: 'p-2', c: 3 })).toEqual({ to: 'p-2', code: 3 })
    expect(server.readGreet({ t: 'g', o: 'p-2', c: 8 })).toBeNull()
    expect(server.readGreet({ t: 'g', o: 'p-2', c: -1 })).toBeNull()
    expect(server.readGreet({ t: 'g', o: 'p-2', c: 2.5 })).toBeNull()
    expect(server.readGreet({ t: 'g', o: 'p-2', c: '2' })).toBeNull()
    expect(server.readGreet({ t: 'g', o: '', c: 2 })).toBeNull()
    expect(server.readGreet({ t: 'g', o: 7, c: 2 })).toBeNull()
    expect(server.readGreet({ t: 'g', o: 'x'.repeat(65), c: 2 })).toBeNull()
  })
})

describe('greeting wire: server bytes through the client decoder', () => {
  it('client encodes {t:g, o, c}', () => {
    expect(JSON.parse(client.encodeGreet('p-9', 4))).toEqual({ t: 'g', o: 'p-9', c: 4 })
  })

  it('a card, a bystander sparkle and a refusal all decode', () => {
    expect(client.decodeServerMessage(server.encodeGreet('p-1', 2))).toEqual({
      kind: 'greet',
      from: 'p-1',
      code: 2,
      refused: null,
    })
    expect(client.decodeServerMessage(server.encodeGreetSpark('p-1'))).toEqual({
      kind: 'greet',
      from: 'p-1',
      code: null,
      refused: null,
    })
    expect(client.decodeServerMessage(server.encodeGreetRefused('wait'))).toEqual({
      kind: 'greet',
      from: null,
      code: null,
      refused: 'wait',
    })
  })

  it('a card with a code this build does not know is dropped, not shown as a sparkle', () => {
    expect(client.decodeServerMessage('{"t":"g","f":"p-1","c":42}')).toBeNull()
    expect(client.decodeServerMessage('{"t":"g","f":"p-1","c":"1"}')).toBeNull()
    expect(client.decodeServerMessage('{"t":"g"}')).toBeNull()
  })
})

describe('server: reach, room and rate limits', () => {
  it('delivers to the receiver, sparkles to bystanders within 30 m, nothing to far ones', () => {
    const a = player('a')
    const b = player('b', 3, 0)
    const near = player('near', 10, 10)
    const far = player('far', 60, 0)
    const gone = player('gone', 1, 1)
    gone.offline = true
    const r = room(a, b, near, far, gone)

    expect(handleGreet(r, a, { t: 'g', o: 'b', c: 1 }, 1000)).toBe(true)
    expect(last(b)).toEqual({ t: 'g', f: 'a', c: 1 })
    expect(last(near)).toEqual({ t: 'g', f: 'a' })
    expect(far.inbox).toHaveLength(0)
    expect(gone.inbox).toHaveLength(0)
    expect(a.inbox).toHaveLength(0)
  })

  it('refuses someone not in this room, offline, or yourself', () => {
    const a = player('a')
    const other = player('elsewhere', 1, 0)
    const r = room(a) // `other` is in a different room
    void other
    handleGreet(r, a, { t: 'g', o: 'elsewhere', c: 0 }, 0)
    expect(last(a)).toEqual({ t: 'g', x: 'away' })
    handleGreet(r, a, { t: 'g', o: 'a', c: 0 }, 0)
    expect(last(a)).toEqual({ t: 'g', x: 'away' })
    const off = player('off', 1, 0)
    off.offline = true
    r.players.set('off', off)
    handleGreet(r, a, { t: 'g', o: 'off', c: 0 }, 0)
    expect(last(a)).toEqual({ t: 'g', x: 'away' })
    expect(off.inbox).toHaveLength(0)
  })

  it('refuses a receiver farther than GREET_MAX_DISTANCE_M', () => {
    const a = player('a')
    const b = player('b', server.GREET_MAX_DISTANCE_M + 0.5, 0)
    handleGreet(room(a, b), a, { t: 'g', o: 'b', c: 0 }, 0)
    expect(last(a)).toEqual({ t: 'g', x: 'far' })
    expect(b.inbox).toHaveLength(0)
  })

  it('malformed frames return false (a strike) and send nothing', () => {
    const a = player('a')
    const b = player('b', 1, 0)
    expect(handleGreet(room(a, b), a, { t: 'g', o: 'b', c: 99 }, 0)).toBe(false)
    expect(a.inbox).toHaveLength(0)
    expect(b.inbox).toHaveLength(0)
  })

  it('one greeting per 5 s per sender, to anyone', () => {
    const a = player('a')
    const b = player('b', 1, 0)
    const c = player('c', 0, 1)
    const r = room(a, b, c)
    handleGreet(r, a, { t: 'g', o: 'b', c: 0 }, 10_000)
    handleGreet(r, a, { t: 'g', o: 'c', c: 0 }, 14_999)
    expect(last(a)).toEqual({ t: 'g', x: 'wait' })
    expect(c.inbox.filter((t) => t.includes('"c"'))).toHaveLength(0)
    handleGreet(r, a, { t: 'g', o: 'c', c: 0 }, 15_000)
    expect(last(c)).toEqual({ t: 'g', f: 'a', c: 0 })
  })

  it('three per minute to the same receiver', () => {
    const a = player('a')
    const b = player('b', 1, 0)
    const r = room(a, b)
    for (let i = 0; i < 3; i++) handleGreet(r, a, { t: 'g', o: 'b', c: 0 }, i * 6000)
    expect(b.inbox).toHaveLength(3)
    handleGreet(r, a, { t: 'g', o: 'b', c: 0 }, 18_000)
    expect(last(a)).toEqual({ t: 'g', x: 'wait' })
    expect(b.inbox).toHaveLength(3)
    // The first one leaves the window at 60 s.
    handleGreet(r, a, { t: 'g', o: 'b', c: 0 }, 60_001)
    expect(b.inbox).toHaveLength(4)
  })

  it('caps one receiver at GREET_INBOX_LIMIT a minute from everyone together', () => {
    const target = player('t')
    const senders = Array.from({ length: server.GREET_INBOX_LIMIT + 2 }, (_, i) => player(`s${i}`, 1, 0))
    const r = room(target, ...senders)
    for (const s of senders) handleGreet(r, s, { t: 'g', o: 't', c: 0 }, 1000)
    expect(target.inbox).toHaveLength(server.GREET_INBOX_LIMIT)
    expect(checkGreetLimits(senders[senders.length - 1], target, 1000)).toBe('wait')
  })
})

describe('client send guard mirrors the server', () => {
  it('agrees with the server on every step of a burst', () => {
    const guard = new SendGuard()
    const a = player('a')
    const b = player('b', 1, 0)
    const c = player('c', 1, 1)
    const r = room(a, b, c)
    const steps: [string, number][] = [
      ['b', 0], ['b', 2000], ['c', 5000], ['b', 10_000], ['b', 15_000], ['b', 21_000], ['c', 27_000], ['b', 61_000],
    ]
    for (const [to, now] of steps) {
      const clientOk = guard.waitMs(to, now) === 0
      const before = a.inbox.length
      handleGreet(r, a, { t: 'g', o: to, c: 0 }, now)
      const serverOk = a.inbox.length === before // a refusal is a frame back to the sender
      expect(clientOk, `${to} at ${now}`).toBe(serverOk)
      if (clientOk) guard.record(to, now)
    }
  })

  it('reports how long to wait', () => {
    const guard = new SendGuard()
    guard.record('b', 1000)
    expect(guard.waitMs('c', 2000)).toBe(4000)
    expect(guard.waitMs('c', 6000)).toBe(0)
  })
})

describe('incoming: mute and block', () => {
  afterEach(() => greetingsStore.resetAll())

  it('drops when muted, blocked, from yourself, or with no sender', () => {
    const none = () => false
    expect(acceptGreeting('b', 'a', false, none)).toBe(true)
    expect(acceptGreeting('b', 'a', true, none)).toBe(false)
    expect(acceptGreeting('b', 'a', false, (id) => id === 'b')).toBe(false)
    expect(acceptGreeting('a', 'a', false, none)).toBe(false)
    expect(acceptGreeting('', 'a', false, none)).toBe(false)
  })

  it('blocking clears that sender off the screen and from then on', () => {
    greetingsStore.receive('b', 'Bindu', 0, 1)
    greetingsStore.receive('c', 'Chacko', 1, 2)
    greetingsStore.block('b', 'Bindu')
    expect(greetingsStore.state.inbox.map((c) => c.fromId)).toEqual(['c'])
    expect(greetingsStore.isBlocked('b')).toBe(true)
    expect(acceptGreeting('b', 'a', false, (id) => greetingsStore.isBlocked(id))).toBe(false)
    greetingsStore.unblock('b')
    expect(greetingsStore.isBlocked('b')).toBe(false)
  })

  it('muting clears what is on screen; cards already collected stay', () => {
    greetingsStore.receive('b', 'Bindu', 0, Date.now())
    greetingsStore.setMuted(true)
    expect(greetingsStore.state.inbox).toHaveLength(0)
    expect(greetingsStore.state.cards).toHaveLength(1)
  })

  it(`keeps at most ${MAX_INBOX} cards on screen, newest last`, () => {
    for (let i = 0; i < 5; i++) greetingsStore.receive(`p${i}`, `P${i}`, 0, Date.now())
    expect(greetingsStore.state.inbox.map((c) => c.fromId)).toEqual(['p2', 'p3', 'p4'])
    expect(greetingsStore.state.cards[0].from).toBe('P4')
  })

  it('the sparkle queue drains without growing past its capacity', () => {
    for (let i = 0; i < 20; i++) greetingsStore.queueSparkle(`p${i}`, i)
    const out: { id: string | null; at: number }[] = []
    const n = greetingsStore.drainSparkles(out)
    expect(n).toBe(8)
    expect(out[n - 1].id).toBe('p19')
    expect(greetingsStore.drainSparkles(out)).toBe(0)
  })
})

describe('targeting: nearest player in front', () => {
  const none = () => false
  // heading 0 faces -z.
  it('prefers someone in front over someone nearer behind', () => {
    const views = [
      { id: 'behind', x: 0, z: 1.5 },
      { id: 'front', x: 0, z: -2.5 },
    ]
    expect(views[pickGreetTarget(0, 0, 0, views, 2, none)].id).toBe('front')
  })

  it('falls back to someone behind when nobody is in front', () => {
    const views = [{ id: 'behind', x: 0, z: 2 }]
    expect(pickGreetTarget(0, 0, 0, views, 1, none)).toBe(0)
  })

  it('ignores anyone out of reach, excluded, or past `count`', () => {
    const views = [
      { id: 'far', x: 0, z: -6 },
      { id: 'blocked', x: 0, z: -1 },
      { id: 'stale', x: 0, z: -0.5 },
    ]
    expect(pickGreetTarget(0, 0, 0, views, 2, (id) => id === 'blocked')).toBe(-1)
  })

  it('turning around changes who is in front', () => {
    const views = [
      { id: 'north', x: 0, z: -3 },
      { id: 'south', x: 0, z: 3 },
    ]
    expect(views[pickGreetTarget(0, 0, 0, views, 2, none)].id).toBe('north')
    expect(views[pickGreetTarget(0, 0, Math.PI, views, 2, none)].id).toBe('south')
  })

  it('keeps the current target unless someone is clearly nearer', () => {
    const views = [
      { id: 'a', x: 0.3, z: -2.0 },
      { id: 'b', x: -0.3, z: -2.2 },
    ]
    expect(views[pickGreetTarget(0, 0, 0, views, 2, none, 'b')].id).toBe('b')
    views[0].z = -0.8
    expect(views[pickGreetTarget(0, 0, 0, views, 2, none, 'b')].id).toBe('a')
  })
})

describe('saved cards', () => {
  const now = 1_767_200_000_000

  it('uses one key under the canarymas namespace', () => {
    expect(GREETINGS_STORAGE_KEY.startsWith('canarymas.')).toBe(true)
  })

  it('round-trips cards and the mute flag', () => {
    const saved = { muted: true, cards: [{ from: 'Asha', code: 1, at: now - 1000 }] }
    expect(parseSavedGreetings(serializeSavedGreetings(saved), now)).toEqual(saved)
  })

  it('treats junk as empty and skips bad, unknown or expired cards', () => {
    expect(parseSavedGreetings('not json', now)).toEqual({ muted: false, cards: [] })
    expect(parseSavedGreetings('[1,2]', now)).toEqual({ muted: false, cards: [] })
    const raw = JSON.stringify({
      muted: 'yes',
      cards: [
        { f: 'Ok', c: 0, t: now },
        { f: 'Bad code', c: 99, t: now },
        { f: 'Old', c: 0, t: now - CARD_KEEP_MS - 1 },
        { f: 'Future', c: 0, t: now + 3_600_000 },
        { f: 'a\u202Eb<script>', c: 2, t: now },
        { f: 42, c: 3, t: now },
        null,
      ],
    })
    const parsed = parseSavedGreetings(raw, now)
    expect(parsed.muted).toBe(false)
    expect(parsed.cards.map((c) => c.from)).toEqual(['Ok', 'abscript', 'Someone'])
  })

  it(`keeps at most ${MAX_SAVED_CARDS}`, () => {
    const cards = Array.from({ length: 100 }, (_, i) => ({ f: `P${i}`, c: 0, t: now - i }))
    expect(parseSavedGreetings(JSON.stringify({ cards }), now).cards).toHaveLength(MAX_SAVED_CARDS)
  })
})
