/**
 * What the food stalls hand out, and how long each lasts.
 *
 * One small menu per stall TRADE (`StallKind` in shops/stallLayout.ts), chosen
 * to match what that stall's vendor is visibly making: the chaya kada pulls tea
 * between two glasses, the snacks stall fries pazham pori in a kadai, the corn
 * cart turns cobs over coals, the ice cream stalls scoop from a freezer, the
 * cotton candy stall spins a drum. Balloons, toys and Santa caps sell no food,
 * so they have no menu and no prompt.
 *
 * Mostly ice cream: three ice cream trades (scoops, softy and sundaes, kulfi
 * and falooda) make up over a third of the food stalls.
 *
 * Everything is free: walk up, pick, and it is in your hand. It STAYS in your
 * hand for two minutes (HOLD_SECONDS) while you walk, run, sit and do anything
 * else, with a bite or a sip every few seconds, getting smaller as you go.
 *
 * Every item is drawn with one of a few small HELD MODELS (models.ts), tinted
 * with its own flavour colour: a strawberry and a chocolate scoop are the same
 * cone with a different scoop.
 *
 * Pure data: no three.js, no React.
 */

import type { FoodId } from '../../net/protocol'
import type { StallKind } from '../shops/stallLayout'

/** The small things people hold. Each is one instanced mesh pair (models.ts). */
export const HELD_MODELS = [
  'glass',
  'tall-glass',
  'paper',
  'plate',
  'corn',
  'cone',
  'softy',
  'stick',
  'cup',
  'candy',
] as const
export type HeldModel = (typeof HELD_MODELS)[number]

export type FoodItem = {
  id: FoodId
  /** Short, lower case where it reads in a sentence: "Get chai". */
  name: string
  /** One line under the name in the menu. */
  note: string
  /** A drink is sipped, anything else is bitten. */
  drink: boolean
  /** Which held model it is drawn with. */
  model: HeldModel
  /** Colour of the part that gets eaten (the scoop, the tea), as #rrggbb. */
  flavour: string
  /** A picture for the HUD chip and the menu. */
  icon: string
}

/** Every item stays in hand this long, seconds: two minutes. */
export const HOLD_SECONDS = 120

/** Neutral tint, for a model whose edible part carries its own colours. */
const AS_MODELLED = '#ffffff'

export const FOOD: Readonly<Record<FoodId, FoodItem>> = {
  chai: { id: 'chai', name: 'chai', note: 'Sweet milky tea, pulled, in a small glass', drink: true, model: 'glass', flavour: '#c08a55', icon: '☕' },
  sulaimani: { id: 'sulaimani', name: 'sulaimani', note: 'Black tea with lemon and spice', drink: true, model: 'glass', flavour: '#8a3b10', icon: '🍵' },
  'parippu-vada': { id: 'parippu-vada', name: 'parippu vada', note: 'Crunchy lentil fritters, two in paper', drink: false, model: 'paper', flavour: '#b0702e', icon: '🧆' },
  'pazham-pori': { id: 'pazham-pori', name: 'pazham pori', note: 'Ripe banana fritters, hot from the kadai', drink: false, model: 'paper', flavour: '#d99a32', icon: '🍌' },
  unniyappam: { id: 'unniyappam', name: 'unniyappam', note: 'Little sweet rice and jaggery balls', drink: false, model: 'paper', flavour: '#6e3a17', icon: '🍡' },
  'kappa-meen': { id: 'kappa-meen', name: 'kappa and fish curry', note: 'Tapioca with red fish curry', drink: false, model: 'plate', flavour: '#ecd06a', icon: '🍛' },
  biryani: { id: 'biryani', name: 'biryani', note: 'Chicken biryani on a banana leaf', drink: false, model: 'plate', flavour: '#f2dd94', icon: '🍛' },
  corn: { id: 'corn', name: 'roast corn', note: 'Charred on coals, lime and chilli', drink: false, model: 'corn', flavour: AS_MODELLED, icon: '🌽' },
  icecream: { id: 'icecream', name: 'strawberry scoop', note: 'A strawberry scoop in a crisp cone', drink: false, model: 'cone', flavour: '#f2a7bd', icon: '🍦' },
  'choco-scoop': { id: 'choco-scoop', name: 'chocolate scoop', note: 'A chocolate scoop in a crisp cone', drink: false, model: 'cone', flavour: '#7a4a2c', icon: '🍦' },
  softy: { id: 'softy', name: 'softy', note: 'Vanilla soft serve, swirled tall', drink: false, model: 'softy', flavour: '#fbf4e4', icon: '🍦' },
  sundae: { id: 'sundae', name: 'sundae', note: 'Two scoops, chocolate sauce and a cherry', drink: false, model: 'cup', flavour: '#f6e7c8', icon: '🍨' },
  kulfi: { id: 'kulfi', name: 'pista kulfi', note: 'Pistachio kulfi on a stick', drink: false, model: 'stick', flavour: '#eadcab', icon: '🍡' },
  'mango-kulfi': { id: 'mango-kulfi', name: 'mango kulfi', note: 'Alphonso mango kulfi on a stick', drink: false, model: 'stick', flavour: '#f6b64a', icon: '🥭' },
  falooda: { id: 'falooda', name: 'falooda', note: 'Rose milk, vermicelli and a scoop, tall glass', drink: true, model: 'tall-glass', flavour: '#ef9fb4', icon: '🥤' },
  cottoncandy: { id: 'cottoncandy', name: 'cotton candy', note: 'Pink and spun while you wait', drink: false, model: 'candy', flavour: '#f6a5c9', icon: '🍭' },
}

/** The held model `item` is drawn with. */
export function heldModelOf(item: FoodId): HeldModel {
  return FOOD[item].model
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
  icecream: { title: 'Ice cream', sells: 'ice cream', items: ['icecream', 'choco-scoop', 'kulfi', 'sundae'] },
  softy: { title: 'Softy and sundae', sells: 'softy and sundaes', items: ['softy', 'sundae', 'choco-scoop'] },
  kulfi: { title: 'Kulfi and falooda', sells: 'kulfi and falooda', items: ['kulfi', 'mango-kulfi', 'falooda'] },
  cottoncandy: { title: 'Cotton candy', sells: 'cotton candy', items: ['cottoncandy'] },
}

/** The trades that sell ice cream. */
export const ICE_CREAM_KINDS: readonly StallKind[] = ['icecream', 'softy', 'kulfi']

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

/** Seconds `item` lasts in hand: everything lasts HOLD_SECONDS. */
export function holdSeconds(_item: FoodId): number {
  return HOLD_SECONDS
}
/** The longest anything lasts, seconds. */
export const MAX_HOLD_SECONDS = HOLD_SECONDS
/** The first sip or bite comes this many seconds after taking it. */
export const FIRST_BITE = 1.2
/** Then a sip or a bite every this many seconds: twenty in two minutes. */
export const BITE_EVERY = 6
/** How long a sip or a bite takes, seconds: hand up, a moment, hand down. */
export const BITE_SECONDS = 1.6
/**
 * How much of the edible part is left at the very end: the last bite of a
 * cone, the dregs of a glass. The item then goes in a short fade.
 */
export const LAST_BITE_SHARE = 0.22
