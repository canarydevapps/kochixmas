/**
 * Kerala food at the stalls: menus per trade, all free, how long an item lasts
 * (7-9 s), and what may cross the wire about it.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { FOOD_IDS, asFoodId, decodeServerMessage, encodeFood } from '../../src/net/protocol'
import {
  FOOD_IDS as SERVER_FOOD_IDS,
  foodField,
  sanitizeFood,
} from '../../server/protocol.mjs'
import { handleFood, FOOD_CHANGES_PER_MINUTE } from '../../server/food.mjs'
import { FOOD, MAX_HOLD_SECONDS, STALL_MENUS, holdSeconds, menuFor, promptLabel } from '../../src/world/food/menu'
import {
  biteAmount,
  bitesTaken,
  finishFood,
  heldFood,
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
  resetFoodNet,
} from '../../src/world/food/foodNet'
import { foodSpots } from '../../src/world/food/stallSpots'
import { stallSites } from '../../src/world/shops/stallLayout'
import { veliToWorld } from '../../src/world/veli/frame'
import { GRIP, buildFoodGeometry } from '../../src/world/food/models'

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
    expect(menuFor('icecream')?.items).toEqual(['icecream', 'kulfi'])
    expect(menuFor('cottoncandy')?.items).toEqual(['cottoncandy'])
    for (const kind of ['balloons', 'toys', 'santa-caps'] as const) expect(menuFor(kind)).toBeNull()
  })

  it('lists every item on some menu, free, lasting 7-9 seconds', () => {
    const onMenu = new Set(Object.values(STALL_MENUS).flatMap((menu) => menu?.items ?? []))
    for (const id of FOOD_IDS) {
      expect(onMenu.has(id)).toBe(true)
      expect(FOOD[id].id).toBe(id)
      expect('price' in FOOD[id]).toBe(false)
      expect(FOOD[id].seconds).toBeGreaterThanOrEqual(7)
      expect(FOOD[id].seconds).toBeLessThanOrEqual(9)
      expect(GRIP[id]).toBeGreaterThan(0)
    }
    expect(FOOD.chai.seconds).toBe(7)
    expect(FOOD.cottoncandy.seconds).toBe(7)
    expect(MAX_HOLD_SECONDS).toBe(9)
  })

  it('words the prompt plainly, with no price', () => {
    expect(promptLabel(menuFor('tea')!)).toBe('Get chai and snacks')
    expect(promptLabel(menuFor('corn')!)).toBe('Get roast corn')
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

  it('builds one merged, coloured geometry per item', () => {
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
    takeFood('chai', 1000)
    expect(heldFood().item).toBe('chai')
  })

  it('finishes after its own seconds, or on Finish', () => {
    takeFood('cottoncandy', 0)
    expect(holdSeconds('cottoncandy')).toBe(7)
    expect(secondsLeft(1000)).toBe(6)
    expect(tickHeld(6900)).toBe(false)
    expect(tickHeld(7000)).toBe(true)
    expect(heldFood().item).toBeNull()
    takeFood('biryani', 0)
    expect(secondsLeft(0)).toBe(9)
    expect(tickHeld(8999)).toBe(false)
    expect(tickHeld(9000)).toBe(true)
    takeFood('corn', 0)
    finishFood()
    expect(heldFood().item).toBeNull()
  })

  it('taking again replaces what is in hand', () => {
    takeFood('chai', 0)
    takeFood('pazham-pori', 5000)
    expect(heldFood()).toEqual({ item: 'pazham-pori', startedAt: 5000 })
  })

  it('takes a quick sip or bite every couple of seconds, not continuously', () => {
    expect(biteAmount(0)).toBe(0)
    expect(biteAmount(0.95)).toBeGreaterThan(0.9)
    expect(biteAmount(1.6)).toBe(0)
    // Four bites in a seven-second snack, the last one done before it is gone.
    expect(bitesTaken('cottoncandy', 7)).toBe(4)
    expect(biteAmount(6.99)).toBe(0)
    expect(bitesTaken('biryani', 9)).toBeGreaterThanOrEqual(5)
  })
})

describe('the wire', () => {
  it('keeps the client and server lists in lockstep', () => {
    expect([...SERVER_FOOD_IDS]).toEqual([...FOOD_IDS])
  })

  it('accepts only known ids, both ways', () => {
    expect(asFoodId('chai')).toBe('chai')
    expect(asFoodId('<script>')).toBeNull()
    expect(sanitizeFood('biryani')).toBe('biryani')
    expect(sanitizeFood({})).toBeNull()
    expect(JSON.parse(encodeFood('nope'))).toEqual({ t: 'fd' })
    expect(decodeServerMessage('{"t":"fd","i":"abc","h":"kulfi"}')).toEqual({ kind: 'food', id: 'abc', item: 'kulfi' })
    expect(decodeServerMessage('{"t":"fd","i":"abc","h":"poison"}')).toEqual({ kind: 'food', id: 'abc', item: null })
    expect(decodeServerMessage('{"t":"fd","h":"chai"}')).toBeNull()
  })

  it('server stores, relays changes once, and rejects junk', () => {
    const sent: string[] = []
    const me = { id: 'a1', send: () => {}, offline: false } as Record<string, unknown>
    const other = { id: 'b2', send: (t: string) => sent.push(t), offline: false }
    const away = { id: 'c3', send: (t: string) => sent.push(`away:${t}`), offline: true }
    const room = { players: new Map<string, unknown>([['a1', me], ['b2', other], ['c3', away]]) }
    expect(handleFood(room, me, { t: 'fd', h: 'chai' }, 0)).toBe(true)
    expect(handleFood(room, me, { t: 'fd', h: 'chai' }, 10)).toBe(true)
    expect(sent).toEqual(['{"t":"fd","i":"a1","h":"chai"}'])
    expect(foodField(me, 1000)).toEqual({ fd: 'chai' })
    expect(foodField(me, 13_000)).toEqual({})
    expect(handleFood(room, me, { t: 'fd', h: 'drop table' }, 20)).toBe(false)
    expect(handleFood(room, me, { t: 'fd' }, 30)).toBe(true)
    expect(sent[1]).toBe('{"t":"fd","i":"a1"}')
    // A buy-button storm is capped.
    for (let i = 0; i < 50; i++) handleFood(room, me, { t: 'fd', h: i % 2 ? 'corn' : 'kulfi' }, 40 + i)
    expect(sent.length).toBeLessThanOrEqual(FOOD_CHANGES_PER_MINUTE)
  })

  it('client tracks who holds what and resends its own on welcome', () => {
    const out: string[] = []
    const socket = { readyState: 1, send: (t: string) => out.push(t) }
    publishHeld('chai')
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
          { id: 'x', name: 'b', appearance: [0, 0, 170], person: null, x: 0, z: 0, yaw: 0, state: 0, food: 'corn' },
        ],
      },
      socket,
    )
    expect(out).toEqual(['{"t":"fd","h":"chai"}'])
    expect(remoteFood('me')).toBeNull()
    expect(remoteFood('x')).toBe('corn')
    foodFromRoom({ kind: 'food', id: 'x', item: null }, socket)
    expect(remoteFood('x')).toBeNull()
    foodFromRoom({ kind: 'food', id: 'y', item: 'biryani' }, socket)
    expect(remoteFood('y', performance.now() + 13_000)).toBeNull()
    foodFromRoom({ kind: 'food', id: 'z', item: 'chai' }, socket)
    foodRoomGone()
    expect(remoteFood('z')).toBeNull()
  })
})
