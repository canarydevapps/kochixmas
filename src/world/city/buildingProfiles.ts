/**
 * What each surveyed building kind looks like above its footprint.
 *
 * The survey gives a footprint and an OSM `building=*` tag for all 447
 * buildings but a storey count for only 18 of them, so everything else — how
 * tall, what colour, pitched or flat, balconies or not — is resolved from the
 * kind and the footprint area here, in one table, rather than guessed at the
 * geometry site. Nothing invents a building: every entry only describes a
 * footprint that is already in the survey.
 */
import { FACADE, type FacadeCode } from './facade'

export type RoofStyle = 'pitched' | 'flat'

export type BuildingProfile = {
  facade: FacadeCode
  /** 'pitched' forces tile even on a large footprint (churches, palaces). */
  roof: RoofStyle | 'auto'
  /** Storeys before the footprint-area and seed adjustments. */
  levels: number
  /** How many storeys of seeded spread sit on top of `levels`. */
  spread: number
  palette: readonly string[]
  balconies: boolean
}

/**
 * Kochi's Marine Drive frontage as it is actually painted: cream and chalk on
 * the towers, ochre and terracotta on the older blocks, the pale washed green
 * and blue that the municipal and institutional buildings wear.
 */
const CREAM = ['#efe6d2', '#f3ecdb', '#e8dfc8', '#f5f0e2'] as const
const OCHRE = ['#e3c48f', '#d9b67e', '#e8cfa2', '#d8bb86'] as const
const TERRACOTTA = ['#cf9472', '#c48461', '#d9a183', '#c78e6b'] as const
const PALE_GREEN = ['#cfd8c2', '#c3cfb6', '#dbe2cd'] as const
const PALE_BLUE = ['#ccd7e1', '#c0cddb', '#d9e2e9'] as const
const CONCRETE = ['#d8d4c9', '#cdc9bd', '#e0dcd1'] as const

/** Mangalore pantile, ageing from fresh clay to weathered brown. */
export const ROOF_COLORS = ['#a9553c', '#b6603f', '#95472f', '#c06d46', '#8d5138'] as const

/** Parapet copings, slab edges, balcony rails: grey concrete, not wash. */
export const TRIM_COLOR = '#b9b4a8'
export const RAIL_COLOR = '#6f6a62'
/** Tanks and stairwell heads: weathered render and black poly tanks. */
export const CLUTTER_COLORS = ['#c4bfb3', '#9a958b', '#3a3c40', '#b0aa9c'] as const

const RESIDENTIAL_PALETTE = [...CREAM, ...OCHRE, ...TERRACOTTA, ...PALE_GREEN] as const
const INSTITUTIONAL_PALETTE = [...CREAM, ...PALE_BLUE, ...PALE_GREEN, ...CONCRETE] as const
const LOW_PALETTE = [...OCHRE, ...TERRACOTTA, ...CREAM, ...PALE_BLUE] as const

const TOWER: BuildingProfile = {
  facade: FACADE.RESIDENTIAL,
  roof: 'flat',
  levels: 7,
  spread: 5,
  palette: RESIDENTIAL_PALETTE,
  balconies: true,
}

const HOTEL: BuildingProfile = {
  facade: FACADE.RESIDENTIAL,
  roof: 'flat',
  levels: 6,
  spread: 4,
  palette: [...CREAM, ...OCHRE] as const,
  balconies: true,
}

const OFFICE_BLOCK: BuildingProfile = {
  facade: FACADE.OFFICE,
  roof: 'flat',
  levels: 4,
  spread: 3,
  palette: INSTITUTIONAL_PALETTE,
  balconies: false,
}

const INSTITUTION: BuildingProfile = {
  facade: FACADE.OFFICE,
  roof: 'auto',
  levels: 3,
  spread: 2,
  palette: INSTITUTIONAL_PALETTE,
  balconies: false,
}

const SHOPHOUSE: BuildingProfile = {
  facade: FACADE.LOW,
  roof: 'auto',
  levels: 2,
  spread: 1,
  palette: LOW_PALETTE,
  balconies: false,
}

const HOUSE: BuildingProfile = {
  facade: FACADE.LOW,
  roof: 'pitched',
  levels: 2,
  spread: 1,
  palette: LOW_PALETTE,
  balconies: false,
}

const UTILITY: BuildingProfile = {
  facade: FACADE.PLAIN,
  roof: 'auto',
  levels: 1,
  spread: 1,
  palette: CONCRETE,
  balconies: false,
}

const SHED: BuildingProfile = {
  facade: FACADE.PLAIN,
  roof: 'pitched',
  levels: 1,
  spread: 0,
  palette: CONCRETE,
  balconies: false,
}

const WORSHIP: BuildingProfile = {
  facade: FACADE.LOW,
  roof: 'pitched',
  levels: 2,
  spread: 0,
  palette: [...CREAM, ...PALE_BLUE] as const,
  balconies: false,
}

/**
 * The survey's generic `building=yes`, 225 of the 447. On a city waterfront
 * these are mixed-use blocks, so they get split by seed between flats over
 * shops and small offices rather than all reading the same.
 */
const MIXED: BuildingProfile = {
  facade: FACADE.LOW,
  roof: 'auto',
  levels: 3,
  spread: 3,
  palette: LOW_PALETTE,
  balconies: false,
}

const PROFILES: Record<string, BuildingProfile> = {
  apartments: TOWER,
  residential: TOWER,
  dormitory: TOWER,
  hall_of_residence: TOWER,
  hotel: HOTEL,
  guest_house: HOTEL,
  office: OFFICE_BLOCK,
  commercial: OFFICE_BLOCK,
  civic: OFFICE_BLOCK,
  courthouse: OFFICE_BLOCK,
  conference_centre: OFFICE_BLOCK,
  research_institute: INSTITUTION,
  college: INSTITUTION,
  school: INSTITUTION,
  hospital: INSTITUTION,
  gallery: INSTITUTION,
  theatre: INSTITUTION,
  fire_station: INSTITUTION,
  ferry_terminal: INSTITUTION,
  retail: SHOPHOUSE,
  fast_food: SHOPHOUSE,
  club: SHOPHOUSE,
  attraction: SHOPHOUSE,
  house: HOUSE,
  detached: HOUSE,
  semidetached_house: HOUSE,
  hut: HOUSE,
  warehouse: UTILITY,
  industrial: UTILITY,
  service: UTILITY,
  parking: UTILITY,
  roof: SHED,
  shed: SHED,
  shelter: SHED,
  temple: WORSHIP,
  church: WORSHIP,
  chapel: WORSHIP,
  mosque: WORSHIP,
  place_of_worship: WORSHIP,
  building: MIXED,
}

export function profileFor(kind: string): BuildingProfile {
  return PROFILES[kind] ?? MIXED
}

/**
 * Storeys for a footprint. A surveyed count always wins; otherwise the kind
 * sets a base and the footprint lifts it, because a 2000 m² plate on a city
 * waterfront is not a bungalow however OSM tagged it.
 */
export function resolveLevels(
  surveyed: number | null,
  profile: BuildingProfile,
  area: number,
  rng: () => number,
): number {
  if (surveyed !== null) return Math.max(1, Math.min(40, Math.round(surveyed)))
  let levels = profile.levels + Math.floor(rng() * (profile.spread + 1))
  if (profile.levels > 1) {
    if (area > 700) levels += 1
    if (area > 1800) levels += 2
  }
  return Math.max(1, Math.min(40, levels))
}

/**
 * Generic blocks alternate between flats-over-shops and small offices so the
 * lit-window pattern is not one rhythm across half the city.
 */
export function resolveFacade(
  profile: BuildingProfile,
  levels: number,
  seed: number,
): FacadeCode {
  if (profile.facade === FACADE.PLAIN) return FACADE.PLAIN
  if (profile === MIXED) {
    if (levels >= 5) return seed < 0.55 ? FACADE.RESIDENTIAL : FACADE.OFFICE
    return seed < 0.35 ? FACADE.OFFICE : FACADE.LOW
  }
  // A nominal house that turned out to be six storeys is a block of flats.
  if (profile.facade === FACADE.LOW && levels >= 5) return FACADE.RESIDENTIAL
  return profile.facade
}

/** Pitched tile only where a pitch would actually be built: low and compact. */
export function resolveRoof(
  profile: BuildingProfile,
  levels: number,
  area: number,
  convex: boolean,
): RoofStyle {
  if (!convex) return 'flat'
  if (profile.roof === 'pitched') return 'pitched'
  if (profile.roof === 'flat') return 'flat'
  return levels <= 3 && area <= 900 ? 'pitched' : 'flat'
}

/** Balconies read as balconies only on a block with storeys to hang them on. */
export function hasBalconies(profile: BuildingProfile, facade: FacadeCode, levels: number) {
  return profile.balconies && facade === FACADE.RESIDENTIAL && levels >= 3
}
