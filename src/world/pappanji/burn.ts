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

/** Total height the char front has to travel to clear the hat. See Pappanji.tsx. */
export const EFFIGY_HEIGHT = 16.4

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
  /** Top of the timber platform the feet rest on. */
  platformTop: 0.8,
  bootTop: 2.4,
  legTop: 7.4,
  /** Widest part of the belly. */
  bellyY: 9.4,
  shoulderY: 12.0,
  neckTop: 12.9,
  headY: 13.95,
  headRadius: 1.35,
  hatBrimY: 15.0,
  hatTop: EFFIGY_HEIGHT,
  /** Half-span of the outstretched arms, shoulder centre to fingertip. */
  armSpan: 8.1,
  radius: {
    boots: 1.1,
    legs: 2.3,
    belly: 2.7,
    chest: 2.5,
    head: 1.5,
    hat: 2.5,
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
  charSoftness: 0.6,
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
      burnFront: lerp(0, 2.2, ease(p)),
      charSoftness: 0.55,
      consumed: 0,
      fireIntensity: ease(p) * 0.4,
      fireBase: 0,
      fireTop: lerp(0.8, 3.6, p),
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
    const front = lerp(2.2, EFFIGY_HEIGHT + 0.6, clamp01(climb))
    return {
      t,
      phase: 'climbing',
      burnFront: front,
      charSoftness: lerp(0.55, 1.1, p),
      consumed: clamp01(p * 0.55),
      fireIntensity: lerp(0.4, 1, ease(p)),
      // The flame band trails the front: cloth keeps burning for a few metres
      // below the line, which is what gives the figure a lit skirt of fire.
      fireBase: Math.max(0, front - lerp(3.5, 9, p)),
      fireTop: front + lerp(2.2, 4.5, p),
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
      burnFront: EFFIGY_HEIGHT + 2,
      charSoftness: 1.4,
      consumed: lerp(0.55, 0.9, p),
      // Holds near full, with a slow sag as there is less left to burn.
      fireIntensity: 1 - p * 0.18,
      fireBase: 0,
      fireTop: EFFIGY_HEIGHT + lerp(6, 3.5, p),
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
      burnFront: EFFIGY_HEIGHT + 2,
      charSoftness: 1.4,
      consumed: lerp(0.9, 0.99, p),
      fireIntensity: lerp(0.82, 0.3, ease(p)),
      fireBase: 0,
      // The flame drops with the figure instead of hanging in the air.
      fireTop: lerp(EFFIGY_HEIGHT + 3.5, 5, ease(p)),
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
      burnFront: EFFIGY_HEIGHT + 2,
      charSoftness: 1.4,
      consumed: 1,
      fireIntensity: lerp(0.3, 0.04, ease(p)),
      fireBase: 0,
      fireTop: lerp(5, 1.8, ease(p)),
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
    burnFront: EFFIGY_HEIGHT + 2,
    charSoftness: 1.4,
    consumed: 1,
    fireIntensity: lerp(0.04, 0, p),
    fireBase: 0,
    fireTop: 1.5,
    collapse: 1,
    emberGlow: lerp(0.3, 0.015, ease(p)),
    smokeRate: lerp(0.35, 0, ease(p)),
    lightIntensity: lerp(0.14, 0.004, ease(p)),
  }
}
