/**
 * What the food stalls sell, and for how much.
 *
 * One small menu per stall TRADE (`StallKind` in shops/stallLayout.ts), chosen
 * to match what that stall's vendor is visibly making: the chaya kada pulls tea
 * between two glasses, the snacks stall fries pazham pori in a kadai, the corn
 * cart turns cobs over coals, the ice cream stall scoops from a freezer, the
 * cotton candy stall spins a drum. Balloons, toys and Santa caps sell no food,
 * so they have no menu and no prompt.
 *
 * Prices are festival tokens (tokens/wallet.ts). A first visit starts with 50,
 * enough for a few things and not everything, which is the point of a price.
 *
 * Pure data: no three.js, no React.
 */

import type { FoodId } from '../../net/protocol'
import type { StallKind } from '../shops/stallLayout'

export type FoodItem = {
  id: FoodId
  /** Short, lower case where it reads in a sentence: "Buy chai". */
  name: string
  /** One line under the name in the menu. */
  note: string
  price: number
  /** A drink is sipped, anything else is bitten. */
  drink: boolean
}

export const FOOD: Readonly<Record<FoodId, FoodItem>> = {
  chai: { id: 'chai', name: 'chai', note: 'Sweet milky tea, pulled, in a small glass', price: 3, drink: true },
  sulaimani: { id: 'sulaimani', name: 'sulaimani', note: 'Black tea with lemon and spice', price: 3, drink: true },
  'parippu-vada': { id: 'parippu-vada', name: 'parippu vada', note: 'Crunchy lentil fritters, two in paper', price: 4, drink: false },
  'pazham-pori': { id: 'pazham-pori', name: 'pazham pori', note: 'Ripe banana fritters, hot from the kadai', price: 4, drink: false },
  unniyappam: { id: 'unniyappam', name: 'unniyappam', note: 'Little sweet rice and jaggery balls', price: 4, drink: false },
  'kappa-meen': { id: 'kappa-meen', name: 'kappa and fish curry', note: 'Tapioca with red fish curry', price: 7, drink: false },
  biryani: { id: 'biryani', name: 'biryani', note: 'Chicken biryani on a banana leaf', price: 8, drink: false },
  corn: { id: 'corn', name: 'roast corn', note: 'Charred on coals, lime and chilli', price: 3, drink: false },
  icecream: { id: 'icecream', name: 'ice cream', note: 'Strawberry scoop in a cone', price: 4, drink: false },
  kulfi: { id: 'kulfi', name: 'kulfi', note: 'Pistachio kulfi on a stick', price: 4, drink: false },
  cottoncandy: { id: 'cottoncandy', name: 'cotton candy', note: 'Pink and spun while you wait', price: 3, drink: false },
}

export type StallMenu = {
  /** The stall's name, for the menu heading. */
  title: string
  /** What the prompt says it sells: "Buy chai (from 3 tokens)". */
  sells: string
  items: readonly FoodId[]
}

/** Menus by trade. A trade not listed sells no food. */
export const STALL_MENUS: Readonly<Partial<Record<StallKind, StallMenu>>> = {
  tea: { title: 'Chaya kada', sells: 'chai and snacks', items: ['chai', 'sulaimani', 'parippu-vada'] },
  snacks: {
    title: 'Snacks and meals',
    sells: 'pazham pori and meals',
    items: ['pazham-pori', 'unniyappam', 'kappa-meen', 'biryani'],
  },
  corn: { title: 'Roast corn', sells: 'roast corn', items: ['corn'] },
  icecream: { title: 'Ice cream', sells: 'ice cream', items: ['icecream', 'kulfi'] },
  cottoncandy: { title: 'Cotton candy', sells: 'cotton candy', items: ['cottoncandy'] },
}

/** The menu a stall of this trade offers, or null if it sells no food. */
export function menuFor(kind: StallKind): StallMenu | null {
  return STALL_MENUS[kind] ?? null
}

/** The cheapest thing on a menu, in tokens. */
export function cheapest(menu: StallMenu): number {
  let low = Infinity
  for (const id of menu.items) low = Math.min(low, FOOD[id].price)
  return low
}

/**
 * The words on the shared "press E" pill. One item: "Buy roast corn (3 tokens)".
 * Several: "Buy chai and snacks (from 3 tokens)".
 */
export function promptLabel(menu: StallMenu): string {
  if (menu.items.length === 1) {
    const only = FOOD[menu.items[0]]
    return `Buy ${only.name} (${only.price} tokens)`
  }
  return `Buy ${menu.sells} (from ${cheapest(menu)} tokens)`
}

/** "Chai", for the start of a line. */
export function capitalised(name: string): string {
  return name.length === 0 ? name : name[0].toUpperCase() + name.slice(1)
}

/* --------------------------------------------------------------- holding */

/** Seconds something bought is held before it is finished. */
export const HOLD_SECONDS = 40
/** A sip or a bite every this many seconds. */
export const BITE_EVERY = 6
/** How long a sip or a bite takes, seconds. */
export const BITE_SECONDS = 1.1
