/**
 * Kerala food at the stalls: menus per trade, paying with tokens, how long an
 * item lasts, and what may cross the wire about it.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { FOOD_IDS, asFoodId, decodeServerMessage, encodeFood } from '../../src/net/protocol'
import {
  FOOD_IDS as SERVER_FOOD_IDS,
  foodField,
  sanitizeFood,
} from '../../server/protocol.mjs'
import { handleFood, FOOD_CHANGES_PER_MINUTE } from '../../server/food.mjs'
import { FOOD, HOLD_SECONDS, STALL_MENUS, menuFor, promptLabel } from '../../src/world/food/menu'
import {
  biteAmount,
  bitesTaken,
  buyFood,
  finishFood,
  heldFood,
  resetHeld,
  secondsLeft,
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
import { resetWallet, walletState, spendTokens } from '../../src/world/tokens/wallet'
import { GRIP, buildFoodGeometry } from '../../src/world/food/models'

beforeEach(() => {
  resetHeld()
  resetFoodNet()
  resetWallet()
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

  it('lists every item on some menu, priced in whole tokens', () => {
    const onMenu = new Set(Object.values(STALL_MENUS).flatMap((menu) => menu?.items ?? []))
    for (const id of FOOD_IDS) {
      expect(onMenu.has(id)).toBe(true)
      expect(FOOD[id].id).toBe(id)
      expect(Number.isInteger(FOOD[id].price) && FOOD[id].price > 0).toBe(true)
      expect(GRIP[id]).toBeGreaterThan(0)
    }
  })

  it('words the prompt plainly', () => {
    expect(promptLabel(menuFor('tea')!)).toBe('Buy chai and snacks (from 3 tokens)')
    expect(promptLabel(menuFor('corn')!)).toBe('Buy roast corn (3 tokens)')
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

describe('buying and holding', () => {
  it('spends the price and puts the item in hand', () => {
    const before = walletState().balance
    expect(buyFood('chai', 1000)).toBe('bought')
    expect(walletState().balance).toBe(before - FOOD.chai.price)
    expect(heldFood().item).toBe('chai')
  })

  it('refuses when the wallet is short, changing nothing', () => {
    spendTokens(walletState().balance - 2)
    expect(buyFood('biryani', 0)).toBe('short')
    expect(walletState().balance).toBe(2)
    expect(heldFood().item).toBeNull()
  })

  it('finishes after HOLD_SECONDS, or on Finish', () => {
    buyFood('kulfi', 0)
    expect(secondsLeft(1000)).toBe(HOLD_SECONDS - 1)
    expect(tickHeld((HOLD_SECONDS - 0.1) * 1000)).toBe(false)
    expect(tickHeld(HOLD_SECONDS * 1000)).toBe(true)
    expect(heldFood().item).toBeNull()
    buyFood('corn', 0)
    finishFood()
    expect(heldFood().item).toBeNull()
  })

  it('buying again replaces what is in hand', () => {
    buyFood('chai', 0)
    buyFood('pazham-pori', 5000)
    expect(heldFood()).toEqual({ item: 'pazham-pori', startedAt: 5000 })
  })

  it('takes a sip every few seconds, not continuously', () => {
    expect(biteAmount(0)).toBe(0)
    expect(biteAmount(2.55)).toBeGreaterThan(0.9)
    expect(biteAmount(5)).toBe(0)
    expect(bitesTaken(HOLD_SECONDS)).toBeGreaterThanOrEqual(5)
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
    expect(foodField(me, 60_000)).toEqual({})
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
    expect(remoteFood('y', performance.now() + 60_000)).toBeNull()
    foodFromRoom({ kind: 'food', id: 'z', item: 'chai' }, socket)
    foodRoomGone()
    expect(remoteFood('z')).toBeNull()
  })
})
