import type {
  AvatarAccessory,
  AvatarAppearance,
  AvatarBuild,
} from '../world/avatar/AvatarRig'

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
 * The colours are deliberately muted — cloth, denim, leather, black hair. A
 * Kochi New Year crowd is people in everyday clothes, not mascots, so nothing
 * here is a primary colour and both festive accessories are left off.
 */

// Re-exported rather than redeclared: the rig owns what a body can look like,
// and two copies of 'slim' | 'average' | 'broad' would drift apart within a day.
export type { AvatarAccessory, AvatarBuild }

/**
 * Hair silhouette. The rig currently draws one cap shape for every style, so
 * this is carried but not yet consumed; it is here so the avatar agent can key
 * off it without another migration of the stored profile.
 */
export type AvatarHairStyle = 'short-crop' | 'long-tied-back'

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
  /** Trousers, jeans, churidar — whatever the lower garment is. */
  readonly lower: string
  readonly shoes: string
  readonly build: AvatarBuild
  /** Metres. The rig is authored at 1.70 m and scales itself from this. */
  readonly heightM: number
  readonly accessories: readonly AvatarAccessory[]
}

export const AVATAR_PRESETS: readonly AvatarPreset[] = [
  {
    id: 'kochi-man',
    label: 'Linen shirt',
    description:
      'A man in a cream linen shirt and indigo jeans, short cropped black hair, brown leather sandals.',
    skin: '#8d5a3b',
    hair: '#17110c',
    hairStyle: 'short-crop',
    shirt: '#e4ddcb',
    lower: '#2c3a55',
    shoes: '#4a3526',
    build: 'average',
    heightM: 1.74,
    accessories: [],
  },
  {
    id: 'kochi-woman',
    label: 'Teal kurta',
    description:
      'A woman in a deep teal kurta over charcoal churidar, long black hair tied back, dark flat sandals.',
    skin: '#a9704a',
    hair: '#140f0b',
    hairStyle: 'long-tied-back',
    shirt: '#1f6f6a',
    lower: '#33333c',
    shoes: '#241c18',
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
    trousers: preset.lower,
    shoes: preset.shoes,
    build: preset.build,
    height: preset.heightM,
    // Copied, not aliased: AvatarAppearance.accessories is mutable, and the
    // preset's array is shared by every avatar wearing that preset.
    accessories: [...preset.accessories],
  }
}
