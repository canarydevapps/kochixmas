/**
 * Kerala food at the stalls: menus per trade (mostly ice cream), all free, held
 * for two minutes and eaten bite by bite, and what may cross the wire about it.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { FOOD_IDS, asFoodAge, asFoodId, decodeServerMessage, encodeFood } from '../../src/net/protocol'
import {
  FOOD_HOLD_MS,
  FOOD_IDS as SERVER_FOOD_IDS,
  encodeFood as serverEncodeFood,
  foodField,
  playerRecord,
  sanitizeFood,
  sanitizeFoodAge,
} from '../../server/protocol.mjs'
import { handleFood, FOOD_CHANGES_PER_MINUTE } from '../../server/food.mjs'
import {
  FOOD,
  HELD_MODELS,
  HOLD_SECONDS,
  ICE_CREAM_KINDS,
  LAST_BITE_SHARE,
  MAX_HOLD_SECONDS,
  STALL_MENUS,
  heldModelOf,
  holdSeconds,
  menuFor,
  promptLabel,
} from '../../src/world/food/menu'
import {
  biteAmount,
  bitesTaken,
  clockLabel,
  finishFood,
  heldFood,
  putFoodAway,
  remainingShare,
  resetHeld,
  secondsLeft,
  takeFood,
  tickHeld,
} from '../../src/world/food/held'
import {
  foodFromRoom,
  foodRoomGone,
  publishHeld,
  remoteFood,
  remoteFoodSince,
  resetFoodNet,
} from '../../src/world/food/foodNet'
import { foodSpots } from '../../src/world/food/stallSpots'
import { isIceCream, stallSites } from '../../src/world/shops/stallLayout'
import { veliToWorld } from '../../src/world/veli/frame'
import { GRIP, MODELS, buildFoodGeometry, buildModelGeometry } from '../../src/world/food/models'

beforeEach(() => {
  resetHeld()
  resetFoodNet()
})

describe('menus', () => {
  it('sells food only where the vendor makes it', () => {
    expect(menuFor('tea')?.items).toEqual(['chai', 'sulaimani', 'parippu-vada'])
    expect(menuFor('snacks')?.items).toContain('pazham-pori')
    expect(menuFor('snacks')?.items).toContain('biryani')
    expect(menuFor('corn')?.items).toEqual(['corn'])
    expect(menuFor('icecream')?.items).toEqual(['icecream', 'choco-scoop', 'kulfi', 'sundae'])
    expect(menuFor('softy')?.items).toEqual(['softy', 'sundae', 'choco-scoop'])
    expect(menuFor('kulfi')?.items).toEqual(['kulfi', 'mango-kulfi', 'falooda'])
    expect(menuFor('cottoncandy')?.items).toEqual(['cottoncandy'])
    for (const kind of ['balloons', 'toys', 'santa-caps'] as const) expect(menuFor(kind)).toBeNull()
  })

  it('lists every item on some menu, free, held for two minutes', () => {
    const onMenu = new Set(Object.values(STALL_MENUS).flatMap((menu) => menu?.items ?? []))
    for (const id of FOOD_IDS) {
      expect(onMenu.has(id)).toBe(true)
      expect(FOOD[id].id).toBe(id)
      expect('price' in FOOD[id]).toBe(false)
      expect(holdSeconds(id)).toBe(120)
      expect(GRIP[id]).toBeGreaterThan(0)
      expect(FOOD[id].icon.length).toBeGreaterThan(0)
    }
    expect(HOLD_SECONDS).toBe(120)
    expect(MAX_HOLD_SECONDS).toBe(120)
  })

  it('words the prompt plainly, with no price', () => {
    expect(promptLabel(menuFor('tea')!)).toBe('Get chai and snacks')
    expect(promptLabel(menuFor('corn')!)).toBe('Get roast corn')
    expect(promptLabel(menuFor('kulfi')!)).toBe('Get kulfi and falooda')
    for (const menu of Object.values(STALL_MENUS)) expect(promptLabel(menu!)).not.toMatch(/token|coin|₹|\d/)
  })

  it('puts one spot on the counter of every food stall, in world metres', () => {
    const sites = stallSites()
    const spots = foodSpots()
    expect(spots.length).toBe(sites.filter((s) => menuFor(s.kind) !== null).length)
    for (const spot of spots) {
      const site = sites[Number(spot.id.split(':')[1])]
      const [cx, cz] = veliToWorld(site.position.x, site.position.z)
      const d = Math.hypot(spot.x - cx, spot.z - cz)
      expect(d).toBeGreaterThan(1)
      expect(d).toBeLessThan(2.2)
    }
  })
})

describe('mostly ice cream', () => {
  it('makes a third or more of the food stalls ice cream, of three kinds', () => {
    const sites = stallSites()
    const food = sites.filter((s) => menuFor(s.kind) !== null)
    const ice = food.filter((s) => isIceCream(s.kind))
    expect(ice.length / food.length).toBeGreaterThanOrEqual(1 / 3)
    expect(ice.length).toBe(13)
    expect(food.length).toBe(31)
    for (const kind of ICE_CREAM_KINDS) {
      expect(isIceCream(kind)).toBe(true)
      expect(sites.some((s) => s.kind === kind)).toBe(true)
      expect(menuFor(kind)!.items.every((id) => ['cone', 'softy', 'stick', 'cup', 'tall-glass'].includes(heldModelOf(id)))).toBe(true)
    }
    // Every ice cream trade scoops from a freezer.
    for (const site of ice) expect(site.craft).toBe('scoop')
  })

  it('keeps every pitch where it was: only trades changed', () => {
    // The same 38 pitches, and the non-food trades untouched.
    const sites = stallSites()
    expect(sites.length).toBe(38)
    expect(sites.filter((s) => menuFor(s.kind) === null).length).toBe(7)
  })
})

describe('held models', () => {
  it('maps every item to one of a few held models, each built of a base and a food part', () => {
    const used = new Set(FOOD_IDS.map(heldModelOf))
    expect(used.size).toBeLessThanOrEqual(HELD_MODELS.length)
    expect(used.size).toBeGreaterThanOrEqual(6)
    for (const id of FOOD_IDS) expect(HELD_MODELS).toContain(heldModelOf(id))
    for (const model of HELD_MODELS) {
      const { base, food } = buildModelGeometry(model)
      for (const g of [base, food]) {
        expect(g.getAttribute('color').count).toBe(g.getAttribute('position').count)
        expect(g.boundingSphere!.radius).toBeLessThan(0.4)
        // Low poly: a few hundred triangles at most.
        expect((g.index?.count ?? g.getAttribute('position').count) / 3).toBeLessThan(800)
        g.dispose()
      }
      expect(['uniform', 'level']).toContain(MODELS[model].shrink)
    }
  })

  it('tints the eaten part per item, so flavours share a model', () => {
    expect(heldModelOf('icecream')).toBe(heldModelOf('choco-scoop'))
    expect(FOOD.icecream.flavour).not.toBe(FOOD['choco-scoop'].flavour)
    expect(heldModelOf('kulfi')).toBe(heldModelOf('mango-kulfi'))
    expect(heldModelOf('chai')).toBe('glass')
    expect(heldModelOf('falooda')).toBe('tall-glass')
    for (const id of FOOD_IDS) expect(FOOD[id].flavour).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('still builds a whole item as one geometry for previews', () => {
    for (const id of FOOD_IDS) {
      const geometry = buildFoodGeometry(id)
      expect(geometry.getAttribute('color').count).toBe(geometry.getAttribute('position').count)
      expect(geometry.boundingSphere!.radius).toBeLessThan(0.4)
      geometry.dispose()
    }
  })
})

describe('taking and holding', () => {
  it('is free and puts the item in hand', () => {
    takeFood('icecream', 1000)
    expect(heldFood().item).toBe('icecream')
  })

  it('lasts two minutes, or until the ✕', () => {
    takeFood('softy', 0)
    expect(secondsLeft(1000)).toBe(119)
    expect(clockLabel(secondsLeft(1000))).toBe('1:59')
    expect(clockLabel(65)).toBe('1:05')
    expect(tickHeld(119_900)).toBe(false)
    expect(heldFood().item).toBe('softy')
    expect(tickHeld(120_000)).toBe(true)
    expect(heldFood().item).toBeNull()
    takeFood('corn', 0)
    finishFood()
    expect(heldFood().item).toBeNull()
    takeFood('kulfi', 0)
    putFoodAway()
    expect(heldFood().item).toBeNull()
  })

  it('taking again replaces what is in hand, and restarts the clock', () => {
    takeFood('chai', 0)
    takeFood('pazham-pori', 5000)
    expect(heldFood()).toEqual({ item: 'pazham-pori', startedAt: 5000 })
    takeFood('pazham-pori', 9000)
    expect(heldFood()).toEqual({ item: 'pazham-pori', startedAt: 9000 })
    expect(secondsLeft(9000)).toBe(120)
  })

  it('shrinks the eaten part over the two minutes, a step per bite', () => {
    expect(remainingShare(0, 120)).toBe(1)
    let last = 1
    for (let t = 0; t <= 120; t += 0.5) {
      const left = remainingShare(t, 120)
      expect(left).toBeLessThanOrEqual(last + 1e-9)
      expect(left).toBeGreaterThanOrEqual(LAST_BITE_SHARE - 1e-9)
      last = left
    }
    expect(remainingShare(60, 120)).toBeGreaterThan(0.5)
    expect(remainingShare(60, 120)).toBeLessThan(0.7)
    expect(remainingShare(119, 120)).toBeLessThan(0.3)
    expect(remainingShare(120, 120)).toBe(LAST_BITE_SHARE)
    // Between bites it holds still; it goes down while a bite closes.
    expect(remainingShare(4, 120)).toBe(remainingShare(6, 120))
    expect(remainingShare(7.5, 120)).toBeLessThan(remainingShare(7.2, 120))
  })

  it('takes a bite or a sip every few seconds, not continuously', () => {
    expect(biteAmount(0)).toBe(0)
    expect(biteAmount(2.0)).toBe(1)
    expect(biteAmount(3.0)).toBe(0)
    expect(biteAmount(5.9)).toBe(0)
    expect(biteAmount(8.0)).toBe(1)
    // Twenty bites in two minutes.
    expect(bitesTaken('softy', 120)).toBe(20)
  })
})

describe('the wire', () => {
  it('keeps the client and server lists in lockstep', () => {
    expect([...SERVER_FOOD_IDS]).toEqual([...FOOD_IDS])
    expect(FOOD_HOLD_MS).toBeGreaterThan(HOLD_SECONDS * 1000)
  })

  it('accepts only known ids and sane ages, both ways', () => {
    expect(asFoodId('chai')).toBe('chai')
    expect(asFoodId('<script>')).toBeNull()
    expect(sanitizeFood('biryani')).toBe('biryani')
    expect(sanitizeFood({})).toBeNull()
    expect(JSON.parse(encodeFood('nope'))).toEqual({ t: 'fd' })
    for (const bad of [-5, 'x', NaN, Infinity, null, {}]) {
      expect(asFoodAge(bad)).toBe(0)
      expect(sanitizeFoodAge(bad)).toBe(0)
    }
    expect(asFoodAge(1e12)).toBe(FOOD_HOLD_MS)
    expect(sanitizeFoodAge(1e12)).toBe(FOOD_HOLD_MS)
    expect(decodeServerMessage('{"t":"fd","i":"abc","h":"kulfi"}')).toEqual({ kind: 'food', id: 'abc', item: 'kulfi', age: 0 })
    expect(decodeServerMessage('{"t":"fd","i":"abc","h":"poison"}')).toEqual({ kind: 'food', id: 'abc', item: null, age: 0 })
    expect(decodeServerMessage('{"t":"fd","h":"chai"}')).toBeNull()
  })

  it('round-trips the item and its age: client -> server -> another client', () => {
    // Client A says it took a softy 30.4 s ago.
    const fromA = JSON.parse(encodeFood('softy', 30_400.4))
    expect(fromA).toEqual({ t: 'fd', h: 'softy', a: 30_400 })
    const sent: string[] = []
    const a = { id: 'a1', send: () => {}, offline: false } as Record<string, unknown>
    const b = { id: 'b2', send: (t: string) => sent.push(t), offline: false }
    const room = { players: new Map<string, unknown>([['a1', a], ['b2', b]]) }
    const t0 = Date.now()
    expect(handleFood(room, a, fromA, t0)).toBe(true)
    // Relayed with the same age, and B decodes it.
    expect(decodeServerMessage(sent[0])).toEqual({ kind: 'food', id: 'a1', item: 'softy', age: 30_400 })
    // A late joiner, 10 s on, gets it in A's record, 40.4 s eaten.
    const record = playerRecord({ ...a, name: 'A', appearance: [0, 0, 170], x: 0, z: 0, yaw: 0, state: 0 })
    expect(record.fd).toBe('softy')
    expect(record.fa).toBeGreaterThanOrEqual(30_400)
    expect(record.fa).toBeLessThan(35_000)
    expect(foodField(a, t0 + 10_000)).toEqual({ fd: 'softy', fa: 40_400 })
    const welcome = decodeServerMessage(
      JSON.stringify({ t: 'w', i: 'c3', r: 'room', c: 50, p: [{ i: 'a1', n: 'A', a: [0, 0, 170], x: 0, z: 0, y: 0, s: 0, fd: 'softy', fa: 40_400 }], k: 'key', d: 0 }),
    )
    expect(welcome?.kind).toBe('welcome')
    if (welcome?.kind === 'welcome') expect(welcome.players[0]).toMatchObject({ food: 'softy', foodAge: 40_400 })
    // And server encode, client decode, directly.
    expect(decodeServerMessage(serverEncodeFood('x', 'falooda', 5))).toEqual({ kind: 'food', id: 'x', item: 'falooda', age: 5 })
  })

  it('server stores, relays changes once, and rejects junk', () => {
    const sent: string[] = []
    const me = { id: 'a1', send: () => {}, offline: false } as Record<string, unknown>
    const other = { id: 'b2', send: (t: string) => sent.push(t), offline: false }
    const away = { id: 'c3', send: (t: string) => sent.push(`away:${t}`), offline: true }
    const room = { players: new Map<string, unknown>([['a1', me], ['b2', other], ['c3', away]]) }
    expect(handleFood(room, me, { t: 'fd', h: 'chai' }, 0)).toBe(true)
    // The same chai resent (a reconnect), 10 ms on and 10 ms old: dropped.
    expect(handleFood(room, me, { t: 'fd', h: 'chai', a: 10 }, 10)).toBe(true)
    expect(sent).toEqual(['{"t":"fd","i":"a1","h":"chai","a":0}'])
    expect(foodField(me, 1000)).toEqual({ fd: 'chai', fa: 1000 })
    expect(foodField(me, 119_000)).toEqual({ fd: 'chai', fa: 119_000 })
    expect(foodField(me, 126_000)).toEqual({})
    // A fresh chai a minute later (age 0) is a change: everyone restarts it.
    expect(handleFood(room, me, { t: 'fd', h: 'chai' }, 60_000)).toBe(true)
    expect(sent[1]).toBe('{"t":"fd","i":"a1","h":"chai","a":0}')
    expect(handleFood(room, me, { t: 'fd', h: 'drop table' }, 60_020)).toBe(false)
    expect(handleFood(room, me, { t: 'fd' }, 60_030)).toBe(true)
    expect(sent[2]).toBe('{"t":"fd","i":"a1"}')
    // A buy-button storm is capped.
    for (let i = 0; i < 50; i++) handleFood(room, me, { t: 'fd', h: i % 2 ? 'corn' : 'kulfi' }, 60_040 + i)
    expect(sent.length).toBeLessThanOrEqual(FOOD_CHANGES_PER_MINUTE + 3)
  })

  it('client tracks who holds what, how far eaten, and resends its own on welcome', () => {
    const out: string[] = []
    const socket = { readyState: 1, send: (t: string) => out.push(t) }
    const now = performance.now()
    publishHeld('chai', now)
    foodFromRoom(
      {
        kind: 'welcome',
        selfId: 'me',
        roomId: 'r',
        capacity: 50,
        resumeKey: null,
        resumed: false,
        players: [
          { id: 'me', name: 'a', appearance: [0, 0, 170], person: null, x: 0, z: 0, yaw: 0, state: 0, food: 'kulfi' },
          { id: 'x', name: 'b', appearance: [0, 0, 170], person: null, x: 0, z: 0, yaw: 0, state: 0, food: 'corn', foodAge: 50_000 },
        ],
      },
      socket,
    )
    expect(out.length).toBe(1)
    expect(JSON.parse(out[0])).toMatchObject({ t: 'fd', h: 'chai' })
    expect(remoteFood('me')).toBeNull()
    expect(remoteFood('x')).toBe('corn')
    // Taken 50 s before it was announced: everyone shrinks it from there.
    expect(performance.now() - remoteFoodSince('x')).toBeGreaterThanOrEqual(50_000)
    expect(performance.now() - remoteFoodSince('x')).toBeLessThan(52_000)
    foodFromRoom({ kind: 'food', id: 'x', item: null, age: 0 }, socket)
    expect(remoteFood('x')).toBeNull()
    foodFromRoom({ kind: 'food', id: 'y', item: 'biryani', age: 0 }, socket)
    expect(remoteFood('y')).toBe('biryani')
    expect(remoteFood('y', performance.now() + 119_000)).toBe('biryani')
    expect(remoteFood('y', performance.now() + 126_000)).toBeNull()
    // A new softy replaces an old softy: the clock restarts.
    foodFromRoom({ kind: 'food', id: 'z', item: 'softy', age: 90_000 }, socket)
    const old = remoteFoodSince('z')
    foodFromRoom({ kind: 'food', id: 'z', item: 'softy', age: 0 }, socket)
    expect(remoteFoodSince('z') - old).toBeGreaterThan(80_000)
    foodRoomGone()
    expect(remoteFood('z')).toBeNull()
  })
})
