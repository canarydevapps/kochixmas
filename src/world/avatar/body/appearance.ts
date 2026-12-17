/**
 * `AvatarAppearance` — the shape the rest of the app speaks — and the
 * translation from it to an `Outfit`, which is what the body is built from.
 *
 * WHY two shapes: this one goes through localStorage and over the wire, so a
 * record written by an older build has to keep working. Every field past the
 * original six is optional and has a default, so an old profile still produces
 * a plausible person rather than a half-dressed one.
 */

import { BASE_HEIGHT } from './skeleton'
import { HAIR_COLORS, SKIN_TONES } from './wardrobe'
import type {
  BodyBuild,
  DrapeStyle,
  Footwear,
  HairStyle,
  Headwear,
  HemStyle,
  Outfit,
  SleeveLength,
  WristStyle,
} from './wardrobe'

/** Chest/limb bulk. Scales widths only; the skeleton's lengths never change,
 *  because the gait solution depends on them. */
export type AvatarBuild = BodyBuild

/** Novelty items the body can draw. */
export type AvatarAccessory = 'santaCap' | 'partyGlasses'

export type AvatarAppearance = {
  /** CSS colour strings throughout. */
  skin: string
  hair: string
  shirt: string
  trousers: string
  shoes: string
  build: AvatarBuild
  /** Total height in metres. Sensible range 1.45 - 1.95. */
  height: number
  accessories: AvatarAccessory[]
  /** The one colour allowed to be bright: trim, a dupatta, bangles. */
  accent?: string
  hairStyle?: HairStyle
  sleeve?: SleeveLength
  hem?: HemStyle
  drape?: DrapeStyle
  wrist?: WristStyle
  footwear?: Footwear
  /** Shorthands, honoured as well as `accessories` — presets read better with
   *  them, and the picker UI can use whichever it likes. */
  santaCap?: boolean
  partyGlasses?: boolean
}

/** The height the skeleton is modelled at; `appearance.height` scales from it. */
export const AVATAR_BASE_HEIGHT = BASE_HEIGHT

export const DEFAULT_APPEARANCE: AvatarAppearance = {
  skin: '#a9704a',
  hair: '#1a1210',
  shirt: '#dcd6c4',
  trousers: '#2c3a55',
  shoes: '#3d2c20',
  build: 'average',
  height: AVATAR_BASE_HEIGHT,
  accessories: [],
}

/** Shirt and trouser families for generated people. Muted on purpose: a Kochi
 *  New Year crowd is people in everyday clothes, not a parade. */
export const SHIRT_COLORS = [
  '#e8e2d4',
  '#1f6f6a',
  '#9d3f52',
  '#2f4a7a',
  '#d8c9a3',
  '#4a6b45',
  '#b5643c',
  '#3c3f52',
] as const
export const TROUSER_COLORS = ['#2f3b52', '#3c3c44', '#4a3a2c', '#1f2a3a', '#55505e'] as const

const BUILDS: readonly AvatarBuild[] = ['slim', 'average', 'broad']

/**
 * Turn the stored appearance into the outfit the body is built from.
 *
 * Everything optional defaults to a warm coastal evening: sandals, a short
 * sleeve, a shirt worn out over the trousers.
 */
export function outfitFromAppearance(appearance: AvatarAppearance): Outfit {
  const wearing = (item: AvatarAccessory): boolean => {
    if (appearance.accessories.includes(item)) return true
    if (item === 'santaCap') return appearance.santaCap === true
    return appearance.partyGlasses === true
  }
  const headwear: Headwear = wearing('santaCap') ? 'santaCap' : 'none'
  return {
    skin: appearance.skin,
    hair: appearance.hair,
    shirt: appearance.shirt,
    accent: appearance.accent ?? appearance.shirt,
    lower: appearance.trousers,
    shoes: appearance.shoes,
    build: appearance.build,
    height: appearance.height,
    hairStyle: appearance.hairStyle ?? 'crop',
    sleeve: appearance.sleeve ?? 'short',
    hem: appearance.hem ?? 'untucked',
    drape: appearance.drape ?? 'none',
    wrist: appearance.wrist ?? 'none',
    footwear: appearance.footwear ?? 'sandals',
    headwear,
    glasses: wearing('partyGlasses'),
  }
}

/**
 * Deterministic appearance from a name — needed for remote players, where every
 * client must draw the same person. Deliberately self-contained (its own tiny
 * FNV hash rather than layout.ts's PRNG) so this module has no scene deps.
 */
export function appearanceFromName(name: string): AvatarAppearance {
  let h = 0x811c9dc5
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  const pick = <T,>(list: readonly T[], shift: number): T => list[(h >>> shift) % list.length] as T

  const accessories: AvatarAccessory[] = []
  if (((h >>> 17) & 7) === 0) accessories.push('santaCap')
  if (((h >>> 21) & 7) === 0) accessories.push('partyGlasses')

  const longHair = ((h >>> 5) & 1) === 0
  return {
    skin: pick(SKIN_TONES, 0),
    hair: pick(HAIR_COLORS, 3),
    shirt: pick(SHIRT_COLORS, 7),
    trousers: pick(TROUSER_COLORS, 11),
    shoes: '#3a2c22',
    build: pick(BUILDS, 14),
    // +-7 cm of natural variation.
    height: AVATAR_BASE_HEIGHT - 0.07 + (((h >>> 24) & 15) / 15) * 0.14,
    accessories,
    accent: pick(SHIRT_COLORS, 19),
    hairStyle: longHair ? 'ponytail' : 'crop',
    sleeve: ((h >>> 9) & 3) === 0 ? 'rolled' : 'short',
    hem: longHair ? 'kurta' : 'untucked',
    drape: longHair && ((h >>> 13) & 1) === 0 ? 'stole' : 'none',
    wrist: ((h >>> 15) & 3) === 0 ? (longHair ? 'bangles' : 'watch') : 'none',
    footwear: 'sandals',
  }
}
