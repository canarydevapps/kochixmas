import type {
  AvatarAccessory,
  AvatarAppearance,
  AvatarBuild,
} from '../world/avatar/AvatarRig'
import type {
  DrapeStyle,
  Footwear,
  HairStyle,
  HemStyle,
  SleeveLength,
  WristStyle,
} from '../world/avatar/body/wardrobe'

/**
 * The two people a visitor can be.
 *
 * WHY only two: the client asked for exactly two, and two side-by-side 3D
 * previews is the most a phone screen can show legibly without a carousel.
 *
 * WHY plain data rather than JSX: the picker, the stored profile and the
 * third-person controller all need the same appearance, and a serialisable
 * record is the only shape that survives a trip through localStorage.
 *
 * THE IDS ARE A STORAGE CONTRACT. `canarymas.player.profile` holds one of them,
 * and an unknown id silently falls back to the first preset — so renaming
 * `kochi-woman` would quietly turn every returning visitor who chose her into
 * the other avatar. Change the look freely; never the id.
 *
 * Both are dressed for 28 degrees and humid at the end of December in Kochi:
 * cotton and linen, sandals, nothing with a sleeve past the elbow, and the only
 * saturated colour on either of them is one accent. No costumes, no mascots.
 */

// Re-exported rather than redeclared: the rig owns what a body can look like,
// and two copies of 'slim' | 'average' | 'broad' would drift apart within a day.
export type { AvatarAccessory, AvatarBuild }

/** Hair silhouette. Drawn by the body, so this is load-bearing, not a label. */
export type AvatarHairStyle = HairStyle

export type AvatarPreset = {
  readonly id: string
  /** Shown under the preview. A look, not a name — the visitor brings the name. */
  readonly label: string
  /** One line for screen readers and the title attribute. */
  readonly description: string
  readonly skin: string
  readonly hair: string
  readonly hairStyle: AvatarHairStyle
  readonly shirt: string
  /** The one colour allowed to be bright: trim, a dupatta, bangles. */
  readonly accent: string
  /** Trousers, jeans, churidar — whatever the lower garment is. */
  readonly lower: string
  readonly shoes: string
  readonly sleeve: SleeveLength
  readonly hem: HemStyle
  readonly drape: DrapeStyle
  readonly wrist: WristStyle
  readonly footwear: Footwear
  readonly build: AvatarBuild
  /** Metres. The body is authored at 1.70 m and scales itself from this. */
  readonly heightM: number
  readonly accessories: readonly AvatarAccessory[]
}

export const AVATAR_PRESETS: readonly AvatarPreset[] = [
  {
    id: 'kochi-man',
    label: 'Linen shirt',
    description:
      'A man in a cream half-sleeve linen shirt worn out over indigo jeans, short cropped black' +
      ' hair, a steel watch, and brown leather sandals.',
    skin: '#8d5a3b',
    hair: '#17110c',
    hairStyle: 'crop',
    shirt: '#e4ddcb',
    accent: '#8a6a4a',
    lower: '#2c3a55',
    shoes: '#4a3526',
    sleeve: 'short',
    hem: 'untucked',
    drape: 'none',
    wrist: 'watch',
    footwear: 'sandals',
    build: 'average',
    heightM: 1.74,
    accessories: [],
  },
  {
    id: 'kochi-woman',
    label: 'Teal kurta',
    description:
      'A woman in a deep teal kurta over charcoal churidar, a saffron dupatta over one shoulder,' +
      ' long black hair tied back, glass bangles, and dark flat sandals.',
    skin: '#a9704a',
    hair: '#140f0b',
    hairStyle: 'ponytail',
    shirt: '#1f6f6a',
    accent: '#d98a33',
    lower: '#33333c',
    shoes: '#241c18',
    sleeve: 'short',
    hem: 'kurta',
    drape: 'stole',
    wrist: 'bangles',
    footwear: 'sandals',
    build: 'slim',
    heightM: 1.62,
    accessories: [],
  },
] as const

export const DEFAULT_AVATAR_ID: string = AVATAR_PRESETS[0]!.id

/** Null rather than a throw: a stored id from an older build is data, not a bug. */
export function findAvatarPreset(id: string): AvatarPreset | null {
  return AVATAR_PRESETS.find((preset) => preset.id === id) ?? null
}

/** Never null — the entry UI always has something to draw. */
export function avatarPresetOrDefault(id: string | null | undefined): AvatarPreset {
  return (id ? findAvatarPreset(id) : null) ?? AVATAR_PRESETS[0]!
}

/**
 * Preset -> the rig's own appearance shape. Kept as a function, not a stored
 * field, so the preset stays readable data and the rig stays free to add or
 * rename appearance keys without the presets being rewritten.
 *
 * NOTE: the rig scales itself from `height` and `build`, so nothing that
 * renders a preset should apply a scale of its own.
 */
export function appearanceOf(preset: AvatarPreset): AvatarAppearance {
  return {
    skin: preset.skin,
    hair: preset.hair,
    shirt: preset.shirt,
    accent: preset.accent,
    trousers: preset.lower,
    shoes: preset.shoes,
    build: preset.build,
    height: preset.heightM,
    hairStyle: preset.hairStyle,
    sleeve: preset.sleeve,
    hem: preset.hem,
    drape: preset.drape,
    wrist: preset.wrist,
    footwear: preset.footwear,
    // Copied, not aliased: AvatarAppearance.accessories is mutable, and the
    // preset's array is shared by every avatar wearing that preset.
    accessories: [...preset.accessories],
  }
}
