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
 * The people a visitor can be.
 *
 * Each one is a REAL figure: a scanned, rigged person from public/people (see
 * src/world/people/assets.ts), named here by the same id the asset index gives
 * it. Choosing a preset is choosing that person, and it is the person everyone
 * else in the room sees too (the id travels on the wire; src/net/protocol.ts).
 *
 * WHY plain data rather than JSX: the picker, the stored profile, the
 * third-person controller and the room socket all need the same answer, and a
 * serialisable record is the only shape that survives a trip through
 * localStorage.
 *
 * THE IDS ARE A STORAGE AND A WIRE CONTRACT. `canarymas.player.profile` holds
 * one of them and so does every hello frame. Add people freely — in step with
 * PERSON_IDS in both protocol halves, which the tests check — but an id that
 * has shipped is never renamed or reused for somebody else.
 *
 * WHAT THE COLOURS ARE FOR. Every preset still carries a full code-built look:
 * skin, hair, shirt and so on. That body is what is drawn for the second or two
 * before the real figures have loaded, and for the whole visit if they fail to
 * (a blocked request, no WebGL2). It is a stand-in of the same sex in roughly
 * the same clothes, not something the visitor chooses — which is why none of it
 * is a control in the picker.
 */

// Re-exported rather than redeclared: the rig owns what a body can look like,
// and two copies of 'slim' | 'average' | 'broad' would drift apart within a day.
export type { AvatarAccessory, AvatarBuild }

/** Hair silhouette. Drawn by the body, so this is load-bearing, not a label. */
export type AvatarHairStyle = HairStyle

export type AvatarSex = 'm' | 'f'

export type AvatarPreset = {
  /** The figure's id in public/people/people.json. Also the stored profile's
   *  `avatarId` and the `f` of a hello frame. */
  readonly id: string
  /** The real person this preset is. Always the same as `id` today; kept as its
   *  own field so the appearance can say "no real figure" by leaving it out. */
  readonly person: string
  readonly sex: AvatarSex
  readonly child: boolean
  /** Shown under the preview. Deliberately not a description of the clothes:
   *  the picture beside it is the description, and the figures' textures are
   *  still being worked on. */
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
  /**
   * Metres: how tall this person stands in the world. The real figure is scaled
   * to it, the code-built body scales itself from it, and it is the height
   * other players are told.
   */
  readonly heightM: number
  readonly accessories: readonly AvatarAccessory[]
}

/** The stand-in body's fixed parts, per sex. Dressed for 28 degrees and humid
 *  at the end of December in Kochi: cotton, sandals, nothing past the elbow. */
const MAN = {
  sex: 'm',
  skin: '#8d5a3b',
  hair: '#17110c',
  hairStyle: 'crop',
  accent: '#8a6a4a',
  shoes: '#4a3526',
  sleeve: 'short',
  hem: 'untucked',
  drape: 'none',
  wrist: 'none',
  footwear: 'sandals',
  build: 'average',
  accessories: [],
} as const

const WOMAN = {
  sex: 'f',
  skin: '#a9704a',
  hair: '#140f0b',
  hairStyle: 'ponytail',
  accent: '#d98a33',
  shoes: '#241c18',
  sleeve: 'short',
  hem: 'kurta',
  drape: 'none',
  wrist: 'none',
  footwear: 'sandals',
  build: 'slim',
  accessories: [],
} as const

function person(
  base: typeof MAN | typeof WOMAN,
  id: string,
  label: string,
  heightM: number,
  shirt: string,
  lower: string,
  child = false,
): AvatarPreset {
  const kind = child
    ? base.sex === 'm'
      ? 'A boy'
      : 'A girl'
    : base.sex === 'm'
      ? 'A man'
      : 'A woman'
  return {
    ...base,
    id,
    person: id,
    child,
    label,
    description: `${kind}, about ${heightM.toFixed(2)} metres tall. ${label} in the picker.`,
    heightM,
    shirt,
    lower,
    // A child is a slighter body whatever the adult default is.
    build: child ? 'slim' : base.build,
  }
}

/*
 * HEIGHTS. The scans stand 1.80-1.83 m (men), 1.72-1.79 m (women) and 1.43 m
 * (children). Adults are brought down to the heights this world was tuned
 * around — the camera, the stride and the name tags all assume roughly 1.6 to
 * 1.75 m — keeping the few centimetres that tell one figure from another. The
 * children keep their own height, lifted two centimetres into the range the
 * controller documents (1.45 m and up).
 *
 * COLOURS are the stand-in body's shirt and trousers, matched by eye to what
 * the figure wears so the swap to the real one is not a change of clothes.
 *
 * ORDER is the order the picker shows: men, women, children. The labels count
 * along it, so a new person is added at the END of their group.
 */
export const AVATAR_PRESETS: readonly AvatarPreset[] = [
  person(MAN, 'male-06', 'Man 1', 1.75, '#a3282f', '#23262e'),
  person(MAN, 'male-07', 'Man 2', 1.74, '#4a4f48', '#34425a'),
  person(MAN, 'male-08', 'Man 3', 1.74, '#a9bfd6', '#20242f'),
  person(MAN, 'male-09', 'Man 4', 1.74, '#1d1d21', '#6c86a2'),
  person(MAN, 'male-12', 'Man 5', 1.73, '#4a5f7e', '#8fa5bd'),
  person(MAN, 'male-17', 'Man 6', 1.73, '#2438a0', '#2a3344'),
  person(MAN, 'male-20', 'Man 7', 1.72, '#3a2a22', '#23262e'),
  person(WOMAN, 'female-03', 'Woman 1', 1.63, '#8a3aa0', '#17171b'),
  person(WOMAN, 'female-05', 'Woman 2', 1.62, '#e2b4b4', '#3f5f85'),
  person(WOMAN, 'female-06', 'Woman 3', 1.62, '#8a7a45', '#7d6f3f'),
  person(WOMAN, 'female-07', 'Woman 4', 1.61, '#2e211c', '#5d6470'),
  person(WOMAN, 'female-08', 'Woman 5', 1.62, '#8f8f8a', '#3f5f85'),
  person(WOMAN, 'female-party-02', 'Woman 6', 1.66, '#6a5a5e', '#17171b'),
  person(MAN, 'male-child-01', 'Boy', 1.45, '#1f5fae', '#6c86a2', true),
  person(WOMAN, 'female-child-02', 'Girl', 1.45, '#4f7a4a', '#4a7046', true),
] as const

/**
 * Who a visitor is until they choose. A fixed adult, so it is the same on every
 * load; the picker is the first thing a new visitor sees, with this person
 * already highlighted in it, so it is a starting point and never a silent pick.
 */
export const DEFAULT_AVATAR_ID: string = 'male-08'

/**
 * Ids that were once stored and no longer ship. Each still says something true
 * about the visitor — at the least which SEX they chose, and whether they were
 * a child — and that is honoured: a returning visitor is never handed a body of
 * the other one. Each maps to the nearest person who does ship.
 *
 *   kochi-man, kochi-woman   the two code-built looks, from before the people
 *                            were real
 *   male-11, male-16,        real figures withdrawn from the set (fair and red
 *   female-child-01          hair: wrong for a Kochi crowd)
 *
 * When a figure is withdrawn, its id goes HERE as well as out of the list
 * above. Without an entry it still loads, as the default person.
 */
const RETIRED_AVATAR_IDS: Readonly<Record<string, string>> = {
  'kochi-man': 'male-08',
  'kochi-woman': 'female-05',
  'male-11': 'male-12',
  'male-16': 'male-07',
  'female-child-01': 'female-child-02',
}

/** Null rather than a throw: a stored id from an older build is data, not a bug. */
export function findAvatarPreset(id: string): AvatarPreset | null {
  return AVATAR_PRESETS.find((preset) => preset.id === id) ?? null
}

export type ResolvedAvatar = {
  /** Always the id of a preset that ships. */
  id: string
  /**
   * True only when `id` is what was asked for. False when it was filled in:
   * from an id that no longer ships (same sex), or from nothing at all (the
   * default). The entry panel shows the picker instead of the one-button card
   * in that case, so nobody is walked into the world as a person they never
   * saw.
   */
  chosen: boolean
}

/** Turn whatever was stored or sent into a person who exists. Total. */
export function resolveAvatarId(id: unknown): ResolvedAvatar {
  if (typeof id === 'string') {
    if (findAvatarPreset(id) !== null) return { id, chosen: true }
    // `Object.hasOwn`, not `in`: the key came from storage, and 'constructor'
    // must not resolve to a function.
    if (Object.hasOwn(RETIRED_AVATAR_IDS, id)) {
      return { id: RETIRED_AVATAR_IDS[id] as string, chosen: false }
    }
  }
  return { id: DEFAULT_AVATAR_ID, chosen: false }
}

/** Never null — the entry UI always has something to draw. */
export function avatarPresetOrDefault(id: string | null | undefined): AvatarPreset {
  return findAvatarPreset(resolveAvatarId(id).id) ?? AVATAR_PRESETS[0]!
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
    // The real figure. This is the field the controller draws from; everything
    // above it is the stand-in body.
    person: preset.person,
  }
}
