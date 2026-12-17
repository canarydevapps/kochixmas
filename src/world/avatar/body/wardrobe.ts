/**
 * What the player is wearing, as plain data.
 *
 * Separate from the mesh builder so the entry panel, the stored profile and the
 * world all pass around one serialisable record, and separate from the skeleton
 * so that changing a shirt can never change a bone length — the gait solution
 * depends on those lengths.
 *
 * The two people here are a Kochi crowd on the last evening of December: about
 * 28 degrees, humid, everyone in cotton and linen, nobody in a costume. Nothing
 * is a primary colour, no mascots, no capes.
 */

/** Chest and limb bulk. Scales WIDTHS only; lengths never change. */
export type BodyBuild = 'slim' | 'average' | 'broad'

export type HairStyle = 'crop' | 'ponytail' | 'bun'
export type SleeveLength = 'short' | 'rolled' | 'long'
/** What happens at the waist. `kurta` is a long tunic down to mid-thigh. */
export type HemStyle = 'tucked' | 'untucked' | 'kurta'
/** A dupatta or stole worn over one shoulder. */
export type DrapeStyle = 'none' | 'stole'
export type WristStyle = 'none' | 'watch' | 'bangles'
export type Footwear = 'sandals' | 'shoes'
/** Party hats. Kept because the New Year crowd generator hands them out. */
export type Headwear = 'none' | 'santaCap'

export type Outfit = {
  skin: string
  hair: string
  /** Shirt, kurta — whatever is on the chest. */
  shirt: string
  /** Trim, dupatta, bangles: the one colour that is allowed to be bright. */
  accent: string
  /** Jeans, churidar — whatever is on the legs. */
  lower: string
  shoes: string
  build: BodyBuild
  /** Total height in metres. Sensible range 1.45 - 1.95. */
  height: number
  hairStyle: HairStyle
  sleeve: SleeveLength
  hem: HemStyle
  drape: DrapeStyle
  wrist: WristStyle
  footwear: Footwear
  headwear: Headwear
  /** Novelty light-up glasses. */
  glasses: boolean
}

/** Width multipliers per build. */
export const BUILD_WIDTH: Readonly<Record<BodyBuild, number>> = {
  slim: 0.88,
  average: 1,
  broad: 1.14,
}

/** How far down the upper arm a sleeve reaches, metres. */
export const SLEEVE_LENGTH: Readonly<Record<SleeveLength, number>> = {
  short: 0.13,
  rolled: 0.19,
  long: 0.3,
}

export const DEFAULT_OUTFIT: Outfit = {
  skin: '#a9704a',
  hair: '#1a1210',
  shirt: '#dcd6c4',
  accent: '#9a6b3f',
  lower: '#2c3a55',
  shoes: '#3d2c20',
  build: 'average',
  height: 1.7,
  hairStyle: 'crop',
  sleeve: 'short',
  hem: 'untucked',
  drape: 'none',
  wrist: 'none',
  footwear: 'sandals',
  headwear: 'none',
  glasses: false,
}

/** Same families the crowd draws from, so the player is not a different
 *  species standing among them. */
export const SKIN_TONES = ['#8d5a3b', '#a9704a', '#6f4429', '#c08b5e', '#5c3a22'] as const
export const HAIR_COLORS = ['#20160f', '#120d0a', '#3a2418', '#4b3b2a'] as const
