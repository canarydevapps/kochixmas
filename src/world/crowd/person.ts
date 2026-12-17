/**
 * The body model for the Fort Kochi crowd.
 *
 * WHY THIS EXISTS: the old crowd was a capsule plus a sphere. A capsule has no
 * waist, no shoulder line and no limbs, so at any distance it reads as a
 * bottle — the client's word was "cans". The silhouette, not the shading, is
 * what makes a shape read as a person, so everything here is about getting the
 * outline right:
 *
 *   - a chest that is WIDE and SHALLOW (0.40 m across, 0.21 m deep) and tapers
 *     to a narrower waist, rather than a circular tube;
 *   - a separate pelvis block below the waist, so there is a visible break in
 *     the outline at the middle of the body;
 *   - rounded deltoid caps at the ends of the shoulder line, which is the
 *     single most recognisable human feature in a silhouette;
 *   - four limbs with tapered segments and joint bulges, so arms and legs read
 *     as arms and legs rather than as surface detail;
 *   - a head that is an ellipsoid (0.156 wide x 0.23 tall x 0.195 deep) sitting
 *     on a neck, not a ball balanced on a tube.
 *
 * All dimensions are metres, measured from the soles. A person's own origin is
 * at their feet (y = 0); the world y of the ground they stand on is carried by
 * the agent, because the Fort Kochi promenade slab is at y = 1.6.
 *
 * Every random choice goes through an `Rng` from `createRng`, so the crowd is
 * byte-identical on every reload.
 */

import { Color } from 'three'

export type Rng = () => number

export type Archetype = 'man' | 'woman' | 'teen' | 'child' | 'elder'

export type Garment =
  | 'trousers'
  | 'jeans'
  | 'shorts'
  | 'mundu'
  | 'saree'
  | 'churidar'
  | 'frock'

export type PropKind = 'none' | 'phone' | 'snack' | 'sparkler'

export type HairStyle = 'short' | 'long' | 'bun' | 'bald'

/**
 * Reference limb dimensions, for a 1.70 m adult. Limb geometry is built ONCE at
 * these sizes and then scaled per person; because human proportions are close
 * to a fixed canon scaled by stature, the scale factors all sit near 1.0 and
 * the baked joint spheres stay very nearly round.
 */
export const REF = {
  upperArmLength: 0.32,
  upperArmTop: 0.058,
  upperArmBottom: 0.042,
  forearmLength: 0.247,
  forearmTop: 0.048,
  forearmBottom: 0.032,
  handRadius: 0.043,
  thighLength: 0.4,
  thighTop: 0.095,
  thighBottom: 0.068,
  shinLength: 0.408,
  shinTop: 0.062,
  shinBottom: 0.036,
  footLength: 0.255,
  footWidth: 0.095,
  footHeight: 0.072,
} as const

/** Stature the reference limbs were built for. */
export const REF_HEIGHT = 1.7

/**
 * Landmark heights as a fraction of total stature. The adult column is the
 * classical 7.5-head canon cross-checked against anthropometric tables; the
 * child column is a ~5.8-head canon, which is why children read as children
 * even at a glance: the head is proportionally huge and the legs are short.
 */
type Canon = {
  chin: number
  shoulder: number
  waist: number
  hipJoint: number
  knee: number
  ankle: number
  elbow: number
  wrist: number
}

const ADULT_CANON: Canon = {
  chin: 0.867,
  shoulder: 0.818,
  waist: 0.62,
  hipJoint: 0.52,
  knee: 0.285,
  ankle: 0.045,
  elbow: 0.63,
  wrist: 0.485,
}

const CHILD_CANON: Canon = {
  chin: 0.828,
  shoulder: 0.79,
  waist: 0.615,
  hipJoint: 0.49,
  knee: 0.265,
  ankle: 0.045,
  elbow: 0.6,
  wrist: 0.45,
}

/**
 * Per-archetype stature range and breadth multipliers. Shoulder vs hip breadth
 * is the thing that separates a man's outline from a woman's: men are roughly
 * 0.40 m across the shoulders against 0.33 m across the hips, women about
 * 0.36 against 0.34. Getting that ratio right matters far more than any
 * amount of surface detail.
 */
type Build = {
  canon: Canon
  minHeight: number
  maxHeight: number
  shoulder: number
  chestDepth: number
  waist: number
  hip: number
  hipDepth: number
  girth: number
}

const BUILDS: Record<Archetype, Build> = {
  man: {
    canon: ADULT_CANON,
    minHeight: 1.6,
    maxHeight: 1.79,
    shoulder: 0.235,
    chestDepth: 0.124,
    waist: 0.176,
    hip: 0.192,
    hipDepth: 0.122,
    girth: 1,
  },
  woman: {
    canon: ADULT_CANON,
    minHeight: 1.47,
    maxHeight: 1.65,
    shoulder: 0.212,
    chestDepth: 0.118,
    waist: 0.164,
    hip: 0.204,
    hipDepth: 0.126,
    girth: 0.9,
  },
  teen: {
    canon: ADULT_CANON,
    minHeight: 1.42,
    maxHeight: 1.64,
    shoulder: 0.216,
    chestDepth: 0.108,
    waist: 0.158,
    hip: 0.182,
    hipDepth: 0.112,
    girth: 0.82,
  },
  child: {
    canon: CHILD_CANON,
    minHeight: 0.98,
    maxHeight: 1.32,
    shoulder: 0.215,
    chestDepth: 0.127,
    waist: 0.189,
    hip: 0.196,
    hipDepth: 0.128,
    girth: 0.95,
  },
  elder: {
    canon: ADULT_CANON,
    minHeight: 1.48,
    maxHeight: 1.66,
    shoulder: 0.222,
    chestDepth: 0.126,
    waist: 0.184,
    hip: 0.192,
    hipDepth: 0.126,
    girth: 0.95,
  },
}

export type PersonBody = {
  archetype: Archetype
  height: number
  /** Chin-to-crown. The head ellipsoid is derived from this. */
  headHeight: number
  chinY: number
  shoulderY: number
  waistY: number
  /** Standing hip-joint height. */
  hipJointY: number
  /**
   * Hip joint to ANKLE — the length of the pendulum the leg actually swings
   * on. This, not the hip height, is what sets the stride: the ankle traces
   * the arc, and the 4 cm of foot below it does not add to the swing. Using
   * hipJointY here instead made every step about 8% too long, which is a
   * visible forward creep of the planted foot.
   */
  legLength: number
  kneeY: number
  ankleY: number
  /** Waist to shoulder line — the chest block. */
  chestLength: number
  /** Hip joint (minus a little) up to the waist — the pelvis block. */
  pelvisLength: number
  shoulderWidth: number
  chestDepth: number
  waistWidth: number
  hipWidth: number
  hipDepth: number
  thighLength: number
  shinLength: number
  upperArmLength: number
  forearmLength: number
  /** Scale factors applied to the shared reference limb geometry. */
  thighScale: number
  shinScale: number
  upperArmScale: number
  forearmScale: number
  /** Cross-section multiplier for every limb, from stature and build. */
  girth: number
  /** Permanent forward lean, in radians. Non-zero only for the elderly. */
  stoop: number
}

export type PersonAppearance = {
  skin: Color
  hair: Color
  /** Shirt / kurta / blouse — the chest block and any sleeve. */
  shirt: Color
  /** Trousers, mundu, saree, leggings — hips and covered legs. */
  lower: Color
  garment: Garment
  /** 'long' puts cloth on the forearm too; 'none' is a vest or bare chest. */
  sleeve: 'long' | 'short' | 'none'
  hairStyle: HairStyle
  hasCap: boolean
  hasGlasses: boolean
  glasses: Color
  prop: PropKind
  propColor: Color
  /** 0 = left hand, 1 = right hand. */
  propSide: number
  /** Skirt / mundu / tunic cone, in metres relative to the waist. */
  skirt: { top: number; length: number; width: number; depth: number } | null
}

export type Person = {
  body: PersonBody
  look: PersonAppearance
  /** Stable 0..1 value used to de-phase every procedural cycle. */
  seed: number
}

/**
 * South Indian skin tones. A single colour was one of the reasons the old
 * crowd looked synthetic; a real Kerala crowd spans wheatish to deep brown.
 */
const SKIN_TONES = [
  '#d8b48c',
  '#c89f7b',
  '#b78a62',
  '#a9744f',
  '#96603f',
  '#7f4e33',
  '#6b4028',
  '#59331f',
]

const HAIR_DARK = ['#120f0d', '#1d1714', '#2a211b', '#3a2a20']
const HAIR_GREY = ['#8e8880', '#b4aea6', '#5e5953']

/** Cotton shirt colours: pale, chalky, the way cotton actually photographs. */
const SHIRT_COTTON = [
  '#f0ece1',
  '#e3ddcd',
  '#cfd9e2',
  '#b8cbd8',
  '#c7d8c6',
  '#e6d7bd',
  '#dcc3c3',
  '#aec4cf',
]
/** Deeper shirts and tees, for contrast in the crowd. */
const SHIRT_DEEP = [
  '#3d4a5c',
  '#2f3a46',
  '#6b3b3b',
  '#43584a',
  '#5a4a6b',
  '#7a5230',
  '#243447',
  '#8c3f4a',
]
const JEANS = ['#38485f', '#2b3849', '#49597a', '#5a6a85', '#223049']
const TROUSERS = ['#3a3936', '#4a463f', '#6a6256', '#2d3238', '#56514a', '#1f232a']
/** Mundu is unbleached or bright white cotton; the kasavu border is implied. */
const MUNDU = ['#f6f3e8', '#efe9d8', '#fbf8ef']
/** Saree and churidar colours — festival-bright, as Kerala New Year actually is. */
const SAREE = [
  '#c0392b',
  '#d4573a',
  '#b5338a',
  '#8e3fb0',
  '#2f6fb5',
  '#17857a',
  '#1f8a4c',
  '#d79a21',
  '#c2185b',
  '#5b3fa8',
]
const FROCK = ['#e8698f', '#f0a63c', '#64c2e8', '#9b7ce8', '#5fd49a', '#f2e05c']
/** Party glasses — these are LED novelties, so they are drawn unlit and hot. */
const GLASSES = ['#ff3d6e', '#39e6ff', '#ffe14d', '#7cff5a', '#c06bff']

function pick<T>(rng: Rng, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length) % list.length]
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/** Builds the metric skeleton for one person from an archetype and a stature. */
export function createBody(rng: Rng, archetype: Archetype): PersonBody {
  const build = BUILDS[archetype]
  const height = lerp(build.minHeight, build.maxHeight, rng())
  const canon = build.canon

  // Breadth varies person to person as well as by archetype, otherwise every
  // man in the crowd is the same cardboard cut-out.
  const stoutness = 0.88 + rng() * 0.3

  const chinY = height * canon.chin
  const shoulderY = height * canon.shoulder
  const waistY = height * canon.waist
  const hipJointY = height * canon.hipJoint
  const kneeY = height * canon.knee
  const ankleY = height * canon.ankle

  const thighLength = hipJointY - kneeY
  const shinLength = kneeY - ankleY
  const upperArmLength = (canon.shoulder - canon.elbow) * height
  const forearmLength = (canon.elbow - canon.wrist) * height

  return {
    archetype,
    height,
    headHeight: height - chinY,
    chinY,
    shoulderY,
    waistY,
    hipJointY,
    kneeY,
    ankleY,
    legLength: thighLength + shinLength,
    chestLength: shoulderY - waistY,
    // 0.055 m of overlap below the hip joint so the pelvis meets the thighs
    // instead of leaving a gap at the crotch.
    pelvisLength: waistY - hipJointY + 0.055,
    shoulderWidth: height * build.shoulder * stoutness,
    chestDepth: height * build.chestDepth * stoutness,
    waistWidth: height * build.waist * stoutness,
    hipWidth: height * build.hip * lerp(1, stoutness, 0.7),
    hipDepth: height * build.hipDepth * stoutness,
    thighLength,
    shinLength,
    upperArmLength,
    forearmLength,
    thighScale: thighLength / REF.thighLength,
    shinScale: shinLength / REF.shinLength,
    upperArmScale: upperArmLength / REF.upperArmLength,
    forearmScale: forearmLength / REF.forearmLength,
    girth:
      (height / REF_HEIGHT) * build.girth * lerp(0.9, 1.14, (stoutness - 0.88) / 0.3),
    // A stoop is the clearest read on an elderly figure at a distance — the
    // head comes forward of the hips and the outline loses its vertical line.
    stoop: archetype === 'elder' ? 0.1 + rng() * 0.16 : 0,
  }
}

/** Chooses clothing, skin, hair and accessories appropriate to the archetype. */
export function createAppearance(
  rng: Rng,
  body: PersonBody,
  options: { night: number; festive: number },
): PersonAppearance {
  const { archetype } = body
  const skin = new Color(pick(rng, SKIN_TONES))

  const greying = archetype === 'elder' ? 0.75 : archetype === 'man' ? 0.08 : 0.04
  const hair = new Color(rng() < greying ? pick(rng, HAIR_GREY) : pick(rng, HAIR_DARK))

  let garment: Garment
  if (archetype === 'child') {
    garment = rng() < 0.35 ? 'frock' : rng() < 0.6 ? 'shorts' : 'trousers'
  } else if (archetype === 'woman') {
    // Roughly the real split on a Fort Kochi evening: sarees on the older half,
    // churidars on the younger, jeans on a decent minority.
    const roll = rng()
    garment = roll < 0.34 ? 'saree' : roll < 0.68 ? 'churidar' : roll < 0.86 ? 'jeans' : 'trousers'
  } else if (archetype === 'elder') {
    garment = rng() < 0.55 ? 'mundu' : rng() < 0.7 ? 'saree' : 'trousers'
  } else if (archetype === 'man') {
    const roll = rng()
    garment = roll < 0.22 ? 'mundu' : roll < 0.62 ? 'jeans' : 'trousers'
  } else {
    garment = rng() < 0.7 ? 'jeans' : 'trousers'
  }

  let lower: Color
  switch (garment) {
    case 'mundu':
      lower = new Color(pick(rng, MUNDU))
      break
    case 'saree':
    case 'churidar':
      lower = new Color(pick(rng, SAREE))
      break
    case 'frock':
      lower = new Color(pick(rng, FROCK))
      break
    case 'jeans':
      lower = new Color(pick(rng, JEANS))
      break
    default:
      lower = new Color(pick(rng, TROUSERS))
  }

  // A churidar or a saree blouse is cut from the same cloth as the lower half,
  // so matching them is what makes the outfit read as one garment.
  let shirt: Color
  if (garment === 'churidar') {
    shirt = lower.clone()
  } else if (garment === 'saree') {
    shirt = lower.clone().offsetHSL(0.03, -0.1, -0.08)
  } else if (garment === 'frock') {
    shirt = lower.clone()
  } else {
    shirt = new Color(rng() < 0.6 ? pick(rng, SHIRT_COTTON) : pick(rng, SHIRT_DEEP))
  }

  let sleeve: PersonAppearance['sleeve']
  if (garment === 'saree') sleeve = 'short'
  else if (archetype === 'child') sleeve = rng() < 0.75 ? 'short' : 'long'
  else if (garment === 'mundu') sleeve = rng() < 0.3 ? 'none' : rng() < 0.7 ? 'short' : 'long'
  else sleeve = rng() < 0.6 ? 'short' : 'long'

  let hairStyle: HairStyle
  if (archetype === 'woman' || garment === 'saree' || garment === 'churidar' || garment === 'frock') {
    hairStyle = rng() < 0.45 ? 'bun' : 'long'
  } else if (archetype === 'elder' && rng() < 0.35) {
    hairStyle = 'bald'
  } else {
    hairStyle = rng() < 0.85 ? 'short' : 'long'
  }

  // Festive extras scale with how close it is to midnight — the caps and the
  // glasses only come out once the party has started.
  const party = Math.min(1, options.night * 0.6 + options.festive * 0.7)
  const hasCap = hairStyle !== 'bald' && rng() < 0.16 * party + (archetype === 'child' ? 0.14 : 0)
  const hasGlasses = rng() < 0.09 * party

  let prop: PropKind = 'none'
  const propRoll = rng()
  if (propRoll < 0.2 + 0.14 * party) prop = 'phone'
  else if (propRoll < 0.3 + 0.16 * party) prop = 'sparkler'
  else if (propRoll < 0.38) prop = 'snack'

  const propColor =
    prop === 'phone'
      ? new Color('#ffffff')
      : prop === 'snack'
        ? new Color('#e8a43c')
        : new Color('#8a6a4a')

  // The skirt cone replaces the trouser silhouette: a mundu falls straight to
  // mid-calf, a saree to the ankle, a churidar kameez is a tunic to the knee.
  let skirt: PersonAppearance['skirt'] = null
  if (garment === 'mundu') {
    skirt = {
      top: 0.01,
      length: body.waistY - body.ankleY - 0.1,
      width: body.hipWidth * 1.1,
      depth: body.hipDepth * 1.22,
    }
  } else if (garment === 'saree') {
    skirt = {
      top: -0.02,
      length: body.waistY - body.ankleY - 0.02,
      width: body.hipWidth * 1.06,
      depth: body.hipDepth * 1.14,
    }
  } else if (garment === 'churidar') {
    skirt = {
      top: body.chestLength * 0.52,
      length: body.chestLength * 0.52 + (body.waistY - body.kneeY) * 0.95,
      // Wide enough at the top to clear the ribcage it hangs over.
      width: body.shoulderWidth * 0.92,
      depth: body.chestDepth * 1.3,
    }
  } else if (garment === 'frock') {
    skirt = {
      top: 0.02,
      length: (body.waistY - body.kneeY) * 1.15,
      width: body.hipWidth * 1.15,
      depth: body.hipDepth * 1.3,
    }
  }

  return {
    skin,
    hair,
    shirt,
    lower,
    garment,
    sleeve,
    hairStyle,
    hasCap,
    hasGlasses,
    glasses: new Color(pick(rng, GLASSES)),
    prop,
    propColor,
    propSide: rng() < 0.72 ? 1 : 0,
    skirt,
  }
}

/** Colour of the thigh segment — cloth, or skin where the garment stops. */
export function thighColor(look: PersonAppearance): Color {
  if (look.garment === 'frock') return look.skin
  return look.lower
}

/** Colour of the shin segment. Shorts, frocks and mundus leave it bare. */
export function shinColor(look: PersonAppearance): Color {
  if (look.garment === 'shorts' || look.garment === 'frock' || look.garment === 'mundu') {
    return look.skin
  }
  return look.lower
}

export function upperArmColor(look: PersonAppearance): Color {
  return look.sleeve === 'none' ? look.skin : look.shirt
}

export function forearmColor(look: PersonAppearance): Color {
  return look.sleeve === 'long' ? look.shirt : look.skin
}

/** Colour of the pelvis block — the saree and churidar cover it. */
export function hipColor(look: PersonAppearance): Color {
  if (look.garment === 'frock') return look.shirt
  return look.lower
}

/**
 * Archetype mix for a Kerala New Year crowd. Families are heavy on children,
 * and the promenade skews young, but there are always elders out watching.
 */
export function pickArchetype(rng: Rng): Archetype {
  const roll = rng()
  if (roll < 0.33) return 'man'
  if (roll < 0.62) return 'woman'
  if (roll < 0.77) return 'teen'
  if (roll < 0.92) return 'child'
  return 'elder'
}

export function createPerson(
  rng: Rng,
  archetype: Archetype,
  options: { night: number; festive: number },
): Person {
  const body = createBody(rng, archetype)
  const look = createAppearance(rng, body, options)
  // The gait module decides which hand goes up for a selfie or a sparkler from
  // the low bit of the seed, so the seed is biased into the matching half —
  // otherwise people raise an empty hand and hold the phone in the other one.
  const raw = rng()
  const seed = look.propSide === 0 ? raw * 0.5 : 0.5 + raw * 0.5
  return { body, look, seed }
}
