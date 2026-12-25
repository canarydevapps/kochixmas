/**
 * What the food stalls hand out, and how long each lasts.
 *
 * One small menu per stall TRADE (`StallKind` in shops/stallLayout.ts), chosen
 * to match what that stall's vendor is visibly making: the chaya kada pulls tea
 * between two glasses, the snacks stall fries pazham pori in a kadai, the corn
 * cart turns cobs over coals, the ice cream stall scoops from a freezer, the
 * cotton candy stall spins a drum. Balloons, toys and Santa caps sell no food,
 * so they have no menu and no prompt.
 *
 * Everything is free: walk up, pick, and it is in your hand. Nothing lasts long
 * either: a drink or a snack is done in about seven seconds, a meal in nine.
 *
 * Pure data: no three.js, no React.
 */

import type { FoodId } from '../../net/protocol'
import type { StallKind } from '../shops/stallLayout'

export type FoodItem = {
  id: FoodId
  /** Short, lower case where it reads in a sentence: "Get chai". */
  name: string
  /** One line under the name in the menu. */
  note: string
  /** Seconds it lasts in hand before it is finished. */
  seconds: number
  /** A drink is sipped, anything else is bitten. */
  drink: boolean
}

export const FOOD: Readonly<Record<FoodId, FoodItem>> = {
  chai: { id: 'chai', name: 'chai', note: 'Sweet milky tea, pulled, in a small glass', seconds: 7, drink: true },
  sulaimani: { id: 'sulaimani', name: 'sulaimani', note: 'Black tea with lemon and spice', seconds: 7, drink: true },
  'parippu-vada': { id: 'parippu-vada', name: 'parippu vada', note: 'Crunchy lentil fritters, two in paper', seconds: 7, drink: false },
  'pazham-pori': { id: 'pazham-pori', name: 'pazham pori', note: 'Ripe banana fritters, hot from the kadai', seconds: 7, drink: false },
  unniyappam: { id: 'unniyappam', name: 'unniyappam', note: 'Little sweet rice and jaggery balls', seconds: 7, drink: false },
  'kappa-meen': { id: 'kappa-meen', name: 'kappa and fish curry', note: 'Tapioca with red fish curry', seconds: 9, drink: false },
  biryani: { id: 'biryani', name: 'biryani', note: 'Chicken biryani on a banana leaf', seconds: 9, drink: false },
  corn: { id: 'corn', name: 'roast corn', note: 'Charred on coals, lime and chilli', seconds: 8, drink: false },
  icecream: { id: 'icecream', name: 'ice cream', note: 'Strawberry scoop in a cone', seconds: 7, drink: false },
  kulfi: { id: 'kulfi', name: 'kulfi', note: 'Pistachio kulfi on a stick', seconds: 7, drink: false },
  cottoncandy: { id: 'cottoncandy', name: 'cotton candy', note: 'Pink and spun while you wait', seconds: 7, drink: false },
}

export type StallMenu = {
  /** The stall's name, for the menu heading. */
  title: string
  /** What the prompt says it offers: "Get chai and snacks". */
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

/**
 * The words on the shared "press E" pill: "Get roast corn", "Get chai and
 * snacks". Free, so no price.
 */
export function promptLabel(menu: StallMenu): string {
  return menu.items.length === 1 ? `Get ${FOOD[menu.items[0]].name}` : `Get ${menu.sells}`
}

/** "Chai", for the start of a line. */
export function capitalised(name: string): string {
  return name.length === 0 ? name : name[0].toUpperCase() + name.slice(1)
}

/* --------------------------------------------------------------- holding */

/** Seconds `item` lasts in hand. */
export function holdSeconds(item: FoodId): number {
  return FOOD[item].seconds
}
/** The longest anything lasts, seconds. */
export const MAX_HOLD_SECONDS = Math.max(...Object.values(FOOD).map((item) => item.seconds))
/** The first sip or bite comes this many seconds after taking it. */
export const FIRST_BITE = 0.5
/** Then a sip or a bite every this many seconds: four in a seven-second snack. */
export const BITE_EVERY = 1.8
/** How long a sip or a bite takes, seconds. */
export const BITE_SECONDS = 0.9
