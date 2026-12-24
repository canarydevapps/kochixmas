/**
 * burn.ts — the Pappanji burn, as a pure function of time.
 *
 * WHY pure: the brief wants the whole midnight moment replayed at the top of
 * every hour for latecomers. Anything that accumulates state across frames
 * (a timer that counts up, a `phase` variable that advances) cannot be rewound,
 * so re-triggering would need a reset path that is impossible to keep honest as
 * the sequence grows. `burnStateAt(t)` has no memory at all: feed it t = 12 and
 * you get second 12 of the burn, whether that is the first burn of the night or
 * the fourth replay. Scrubbing, pausing and re-triggering all come free.
 *
 * WHY a burn FRONT instead of per-phase switching: a 16 m effigy that flipped
 * from "clean" to "charred" in one frame would look like a texture swap. Real
 * cloth over a bamboo frame chars upward from the fire — so the single most
 * important number here is `burnFront`, the height in metres above the
 * effigy's feet that the char line has reached. Every material reads it and
 * decides, per fragment, whether that patch of cloth is still suit-blue, is
 * glowing at the edge, or has already gone to ash. One number, continuous,
 * and the whole figure chars from the boots up.
 *
 * All heights are metres above the effigy base (its feet), NOT world y.
 */

/**
 * The figure this one replaces: 16.4 m, the ~50 ft the real Fort Kochi Pappanji
 * stands at Parade Ground. Kept as a FACT so the new multiple is provable
 * rather than asserted — `EFFIGY_HEIGHT / LEGACY_EFFIGY_HEIGHT` is the answer to
 * "how much taller is it?", and `tests/unit/pappanji.test.ts` asks it.
 */
export const LEGACY_EFFIGY_HEIGHT = 16.4

/**
 * How many times taller the effigy now stands.
 *
 * The brief asked for "about three times the current height, so it towers over
 * the bridge railings and is readable from anywhere on either side", and it was
 * built at three. The user then looked at the rendered world and asked for the
 * height to come down ("pappanji height reduce some"), and there is a
 * measurable reason to agree: the opening camera's vertical half-angle is 19
 * degrees, and past 2.315x the top of the hat leaves the frame, so the
 * establishing shot showed a decapitated effigy. Two leaves real headroom
 * rather than grazing that edge, and still clears the bridge railings by 30.6 m.
 * See the framing test in `tests/unit/pappanji.test.ts`.
 *
 * Kept as ONE number rather than 140 retyped literals: everything
 * below is `base * EFFIGY_SCALE`, and `Pappanji.tsx` builds the mesh in the old
 * UNIT space and scales the merged geometry by this same factor. So the mesh,
 * the burn front, the flame shader and the smoke cannot disagree about how big
 * he is — which they would within a week if the scale lived in two places.
 *
 * Changing this one line changes the figure. Nothing else needs touching.
 */
export const EFFIGY_SCALE = 2

/** Total height the char front has to travel to clear the hat. 32.8 m. */
export const EFFIGY_HEIGHT = LEGACY_EFFIGY_HEIGHT * EFFIGY_SCALE

/** Metres in the figure's own UNIT space, as metres in the world. */
const up = (unitMetres: number) => unitMetres * EFFIGY_SCALE

/**
 * The body in UNIT space — metres on a 16.4 m figure.
 *
 * RE-MEASURED on 2026-12-24 off a photograph of the real 2027 Fort Kochi
 * Pappanji, unveiled that day: a tall robed figure about eight heads high, not
 * the stocky stuffed suit these numbers used to describe. The head is smaller
 * and sits higher, the shoulders are higher, and where there were trousers and
 * boots there is one long robe flaring to a hem 3.45 unit-m out. `BODY` below is this table scaled, and is what everything
 * outside the mesh builder reads. `Pappanji.tsx` builds against THIS one,
 * because it hands the builder a uniform scale instead of pre-multiplied
 * coordinates.
 *
 * NOTE `platformTop`: the figure still stands 0.8 unit-m (2.4 m) clear of the
 * soil, but on a lashed bamboo trestle now, not on the 3.4 m timber disc that
 * used to be here — scaled, that disc is 7.6 m in radius, 15.2 m across, wider
 * than the 13.0 m soil island. See the footing block in `Pappanji.tsx`.
 */
export const BODY_UNIT = {
  platformTop: 0.8,
  /** Top of the boots, which is all of them the robe's hem leaves showing. */
  bootTop: 1.5,
  /** Hip height. Nothing is cut here any more: it is where the back frame stops. */
  legTop: 7.4,
  /** The belt. */
  bellyY: 9.9,
  shoulderY: 13.4,
  neckTop: 14.3,
  headY: 15.05,
  headRadius: 0.8,
  /** Where the red cap's fur band sits on the brow. */
  hatBrimY: 15.5,
  hatTop: LEGACY_EFFIGY_HEIGHT,
  /**
   * How far the shoulders and upper arms carry fire out from the body, past
   * the 1.4 unit-m the body lane already covers. It was 8.1 when the arms were
   * held straight out; they hang at his sides now, so the "arm" lanes in
   * `Fire.tsx` burn along the shoulder cape instead of along empty air.
   */
  armSpan: 1.5,
  radius: {
    /**
     * The footing: the trestle and the pyre under the hem. This is the fire's
     * base ring AND what `islandBurnSite` keeps the floodlights outside of, so
     * it is the footprint on the SOIL — not the hem, which hangs 2.4 m up and
     * reaches further out than the floodlights stand.
     */
    boots: 1.8,
    /** The skirt of the robe. */
    legs: 2.9,
    /** The waist, at the belt. */
    belly: 2.0,
    /** Shoulders, cape included. */
    chest: 2.3,
    head: 1.0,
    hat: 0.95,
  },
} as const

/**
 * Where the body is, in metres above the effigy's base.
 *
 * WHY this lives next to the burn and not in Pappanji.tsx: the mesh, the flames
 * and the smoke all have to agree about the figure's silhouette, and the flames
 * have to agree in GLSL where there are no imports. One set of numbers that the
 * mesh is built from and the shaders approximate keeps them honest. If you move
 * the shoulders in Pappanji.tsx, move them here, and the fire follows.
 *
 * `radius` is the half-width of the stuffed body at that height — how far out
 * from the central mast the cloth sits, and therefore where flames lick.
 */
export const BODY = {
  /** Top of the bamboo trestle the feet rest on. */
  platformTop: up(BODY_UNIT.platformTop),
  bootTop: up(BODY_UNIT.bootTop),
  legTop: up(BODY_UNIT.legTop),
  /** Widest part of the belly. */
  bellyY: up(BODY_UNIT.bellyY),
  shoulderY: up(BODY_UNIT.shoulderY),
  neckTop: up(BODY_UNIT.neckTop),
  headY: up(BODY_UNIT.headY),
  headRadius: up(BODY_UNIT.headRadius),
  hatBrimY: up(BODY_UNIT.hatBrimY),
  hatTop: EFFIGY_HEIGHT,
  /** Half-span of the arms, shoulder centre to fingertip. */
  armSpan: up(BODY_UNIT.armSpan),
  radius: {
    boots: up(BODY_UNIT.radius.boots),
    legs: up(BODY_UNIT.radius.legs),
    belly: up(BODY_UNIT.radius.belly),
    chest: up(BODY_UNIT.radius.chest),
    head: up(BODY_UNIT.radius.head),
    hat: up(BODY_UNIT.radius.hat),
  },
} as const

export type BurnPhase =
  /** Not lit. The effigy stands clean on its frame. */
  | 'intact'
  /** Kerosene rag at the boots catches; a low fire, lots of smoke, no spread yet. */
  | 'ignition'
  /** Fire runs up the trousers and into the jacket. The dramatic part. */
  | 'climbing'
  /** Everything from boots to hat is alight. Peak fire, peak light, peak noise. */
  | 'engulfed'
  /** Cloth is gone, the frame buckles and the figure folds in on itself. */
  | 'collapse'
  /** No flame left, a heap of glowing bamboo that pulses in the dark. */
  | 'embers'
  /** Barely a glow. Smoke still hanging over the ground and drifting inland. */
  | 'smouldering'

/**
 * Phase boundaries in seconds since ignition. Paced off how the real thing
 * goes: it takes a surprisingly long time to catch, then the whole upper body
 * goes in well under a minute once the jacket is alight.
 */
export const IGNITION_END = 4
export const CLIMB_END = 26
export const ENGULFED_END = 58
export const COLLAPSE_END = 82
export const EMBERS_END = 170
/**
 * The blackened frame stays standing for half an hour.
 *
 * WHY so long: the sequence can be replayed at the top of each hour, and a
 * replay needs a Pappanji to burn — so at some point the charred frame has to
 * become a fresh effigy again. Holding the wreckage for thirty minutes puts
 * that swap at the quietest point in the hour, well after everyone has stopped
 * looking at it, rather than ten minutes after the burn while the fireworks are
 * still going. The conceit is that a new one has been put up for the next show.
 */
export const SMOULDER_END = 1800
/** Smoke stops being produced here; the rest of the smoulder is just a glow. */
export const SMOKE_EMISSION_END = EMBERS_END
/** How fast the last of the heat fades once the embers phase ends. */
const SMOULDER_FADE = 260

export type BurnState = {
  /** Seconds since ignition. Negative before it is lit. */
  t: number
  phase: BurnPhase
  /**
   * Height in metres above the effigy's feet that the char line has reached.
   * Below this the cloth is black; above it the cloth is still clean. -1 while
   * intact so no material accidentally chars the boots before ignition.
   */
  burnFront: number
  /**
   * Metres over which the char line fades from black to clean. Narrow at the
   * start (a crisp advancing edge) and wider later, when the whole figure is
   * cooking rather than burning along a line.
   */
  charSoftness: number
  /**
   * 0..1 — how much of the already-charred cloth has burned away entirely, so
   * materials can punch holes and leave shreds on the frame instead of a
   * suspiciously intact black suit.
   */
  consumed: number
  /** 0..1 overall fire strength. Drives particle alpha, light and audio. */
  fireIntensity: number
  /** Bottom of the flame band, metres above the feet. */
  fireBase: number
  /** Top of the flame band, metres above the feet. Flames lick above the char. */
  fireTop: number
  /** 0..1 structural collapse. The cloth group sags and folds by this much. */
  collapse: number
  /** 0..1 glow left in the frame once the flames are out. */
  emberGlow: number
  /** 0..1+ smoke production. Peaks during ignition and again at collapse. */
  smokeRate: number
  /** Intensity multiplier for the single real fire light, before flicker. */
  lightIntensity: number
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** Progress through [from, to], clamped to 0..1. */
const span = (t: number, from: number, to: number) => clamp01((t - from) / (to - from))

/** Smoothstep easing — used wherever a value must not start or stop with a jerk. */
const ease = (t: number) => t * t * (3 - 2 * t)

/** The state before anybody strikes a match. */
const INTACT: BurnState = {
  t: -1,
  phase: 'intact',
  burnFront: -1,
  charSoftness: up(0.6),
  consumed: 0,
  fireIntensity: 0,
  fireBase: 0,
  fireTop: 0,
  collapse: 0,
  emberGlow: 0,
  smokeRate: 0,
  lightIntensity: 0,
}

/**
 * The burn at `t` seconds after ignition. Pass a negative t for "not lit yet".
 *
 * Deliberately allocates a fresh object: it is called once per frame from one
 * component, and sharing a mutable instance across the fire, the smoke and the
 * effigy would make a stale read impossible to debug for the sake of one
 * allocation a frame.
 */
export function burnStateAt(t: number): BurnState {
  if (!Number.isFinite(t) || t < 0) return { ...INTACT, t }

  if (t < IGNITION_END) {
    // Ignition: a rag at the boots. The front barely moves, but it smokes hard
    // — the first thing the crowd sees is white smoke, not flame.
    const p = span(t, 0, IGNITION_END)
    return {
      t,
      phase: 'ignition',
      burnFront: lerp(0, up(2.2), ease(p)),
      charSoftness: up(0.55),
      consumed: 0,
      fireIntensity: ease(p) * 0.4,
      fireBase: 0,
      fireTop: lerp(up(0.8), up(3.6), p),
      collapse: 0,
      emberGlow: 0,
      // Damp cloth and kerosene: the smokiest moment of the whole burn.
      smokeRate: 0.5 + ease(p) * 0.7,
      lightIntensity: ease(p) * 0.35,
    }
  }

  if (t < CLIMB_END) {
    const p = span(t, IGNITION_END, CLIMB_END)
    // Accelerating: fire crawls up the trousers, then takes the jacket in a rush
    // as the draught through the hollow body starts pulling.
    const climb = p * p * (2 - p * 0.6)
    const front = lerp(up(2.2), EFFIGY_HEIGHT + up(0.6), clamp01(climb))
    return {
      t,
      phase: 'climbing',
      burnFront: front,
      charSoftness: lerp(up(0.55), up(1.1), p),
      consumed: clamp01(p * 0.55),
      fireIntensity: lerp(0.4, 1, ease(p)),
      // The flame band trails the front: cloth keeps burning for a few metres
      // below the line, which is what gives the figure a lit skirt of fire.
      fireBase: Math.max(0, front - lerp(up(3.5), up(9), p)),
      fireTop: front + lerp(up(2.2), up(4.5), p),
      collapse: 0,
      emberGlow: 0,
      smokeRate: lerp(1.2, 0.95, p),
      lightIntensity: lerp(0.35, 1, ease(p)),
    }
  }

  if (t < ENGULFED_END) {
    const p = span(t, CLIMB_END, ENGULFED_END)
    return {
      t,
      phase: 'engulfed',
      burnFront: EFFIGY_HEIGHT + up(2),
      charSoftness: up(1.4),
      consumed: lerp(0.55, 0.9, p),
      // Holds near full, with a slow sag as there is less left to burn.
      fireIntensity: 1 - p * 0.18,
      fireBase: 0,
      fireTop: EFFIGY_HEIGHT + lerp(up(6), up(3.5), p),
      collapse: 0,
      emberGlow: p * 0.3,
      smokeRate: 0.9,
      lightIntensity: 1 - p * 0.15,
    }
  }

  if (t < COLLAPSE_END) {
    const p = span(t, ENGULFED_END, COLLAPSE_END)
    return {
      t,
      phase: 'collapse',
      burnFront: EFFIGY_HEIGHT + up(2),
      charSoftness: up(1.4),
      consumed: lerp(0.9, 0.99, p),
      fireIntensity: lerp(0.82, 0.3, ease(p)),
      fireBase: 0,
      // The flame drops with the figure instead of hanging in the air.
      fireTop: lerp(EFFIGY_HEIGHT + up(3.5), up(5), ease(p)),
      collapse: ease(p),
      emberGlow: lerp(0.3, 0.85, p),
      // The fold punches a cloud of sparks and smoke out of the pile.
      smokeRate: 0.9 + Math.sin(p * Math.PI) * 0.8,
      lightIntensity: lerp(0.85, 0.45, p),
    }
  }

  if (t < EMBERS_END) {
    const p = span(t, COLLAPSE_END, EMBERS_END)
    return {
      t,
      phase: 'embers',
      burnFront: EFFIGY_HEIGHT + up(2),
      charSoftness: up(1.4),
      consumed: 1,
      fireIntensity: lerp(0.3, 0.04, ease(p)),
      fireBase: 0,
      fireTop: lerp(up(5), up(1.8), ease(p)),
      collapse: 1,
      emberGlow: lerp(0.85, 0.3, p),
      smokeRate: lerp(0.8, 0.35, p),
      lightIntensity: lerp(0.45, 0.14, p),
    }
  }

  // Smouldering: a dull red frame and smoke that keeps drifting inland for
  // minutes, which is the part of the real night people always describe.
  //
  // The heat fades over SMOULDER_FADE; the blackened frame then just stands
  // there for the rest of the window (see SMOULDER_END).
  const p = span(t, EMBERS_END, EMBERS_END + SMOULDER_FADE)
  return {
    t,
    phase: 'smouldering',
    burnFront: EFFIGY_HEIGHT + up(2),
    charSoftness: up(1.4),
    consumed: 1,
    fireIntensity: lerp(0.04, 0, p),
    fireBase: 0,
    fireTop: up(1.5),
    collapse: 1,
    emberGlow: lerp(0.3, 0.015, ease(p)),
    smokeRate: lerp(0.35, 0, ease(p)),
    lightIntensity: lerp(0.14, 0.004, ease(p)),
  }
}
