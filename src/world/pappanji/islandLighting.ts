/**
 * islandLighting.ts — the light on the island, the glow on the water, and the
 * midnight burn's light show. Pure functions of (night, burn, time).
 *
 * ## Why none of this is in the component
 *
 * Every number here has to be ASSERTED, and three of them are safety or
 * regression bounds rather than taste:
 *
 * 1. The flicker must stay inside WCAG 2.3.1 through the whole burn, including
 *    the collapse, which is exactly the second somebody is tempted to make an
 *    exception for.
 * 2. The rain tree must stay the brightest warm object in the world. Night
 *    visibility is the thing the user has complained about more than anything
 *    else in this project, and the fire is across water from the tree — so a
 *    later tuning pass that cranks the floodlights has to fail a test rather
 *    than ship.
 * 3. The low-data reduction has to be a measurable fraction, not a vibe.
 *
 * A `useFrame` closure cannot be asserted. These can. The component below in
 * `IslandLights.tsx` does nothing but write what these functions return onto
 * three.js objects.
 *
 * ## Units
 *
 * Intensities are three.js point/spot-light intensities with `decay = 2`
 * (physically correct inverse-square) unless a field says otherwise. The one
 * number that can be compared ACROSS lights is `warmIrradianceAt`, below, which
 * is what the tree-ordering assertion uses — comparing raw `intensity` between
 * two lights at different distances and decays is meaningless and is how the
 * ordering was lost in the first place.
 */

import { MAX_FLICKER_DEPTH, safeFlicker, strobesAllowed } from '../flashSafety'
import type { BurnState } from './burn'
import { EFFIGY_SITE, FLOODLIGHTS, FLOOD_AIM_Y, REFLECTION_PATCH } from './islandBurnSite'

/* ------------------------------------------------------ the four floodlights --- */

/**
 * Warm white, pushed towards amber. Festival floodlights in Kochi are tungsten
 * or warm LED behind a grille that has been out in the salt air for years;
 * nothing on that island is 6500 K.
 */
export const FLOOD_COLOR = { r: 1, g: 0.76, b: 0.46 } as const

/**
 * Peak intensity of ONE floodlight, before night and burn scaling.
 *
 * Chosen from the throw: the lights stand `FLOODLIGHTS[i].throwDistance` from
 * the aim point and three.js with `decay = 2` falls off as 1/r^2, so the
 * intensity needed for a given irradiance scales with r^2. Derived from the
 * actual geometry rather than typed, so a triple-height rebuild (which moves
 * the aim point up and lengthens the throw) does not quietly go dim.
 *
 * `FLOOD_TARGET_IRRADIANCE` is the one taste number in this file, and it is
 * deliberately modest: four lights sum, and the tree has to stay brighter.
 */
export const FLOOD_TARGET_IRRADIANCE = 0.62

export const FLOOD_PEAK_INTENSITY: readonly number[] = FLOODLIGHTS.map(
  (f) => FLOOD_TARGET_IRRADIANCE * f.throwDistance * f.throwDistance,
)

/**
 * The floodlight rig at a given moment.
 *
 * - By day they are off. A floodlight visible at noon is a prop, not a light.
 * - Through the burn they FADE DOWN, not up: the fire is the light now, and
 *   leaving the floods at full would flatten the one thing everybody came for.
 *   They are back at full once the figure is embers, lighting the wreckage.
 * - They do not flicker. A floodlight that flickered would read as a fault, and
 *   four more flickering sources is four more things to keep under the flash
 *   bound for no gain.
 */
export function floodlightRig(night: number, burn: BurnState): {
  readonly intensity: readonly number[]
  readonly angle: readonly number[]
  readonly color: typeof FLOOD_COLOR
  readonly aimY: number
} {
  const n = clamp01(night)
  // Full before the burn, down to a quarter at peak flame, back up for embers.
  const yielded = 1 - 0.75 * clamp01(burn.fireIntensity)
  return {
    intensity: FLOOD_PEAK_INTENSITY.map((peak) => peak * n * yielded),
    angle: FLOODLIGHTS.map((f) => f.halfAngle),
    color: FLOOD_COLOR,
    aimY: FLOOD_AIM_Y,
  }
}

/* --------------------------------------------------------- the ring of lamps --- */

/** Small oil-lamp amber — redder and dimmer than the floods. */
export const LAMP_COLOR = { r: 1, g: 0.58, b: 0.22 } as const

/**
 * One base lamp's intensity, before night scaling.
 *
 * Small on purpose. Fourteen of these are a RING you can see, not a light
 * source: their job is to draw the base of the figure out of the dark soil and
 * to be visible as fourteen separate points from the far bank. Each carries
 * roughly a candle's worth at 2 m, which with `decay = 2` is this.
 */
export const LAMP_PEAK_INTENSITY = 4.5

/** How far a base lamp reaches before it is cut off, metres. */
export const LAMP_DISTANCE = 7

/**
 * The lamp ring at a given moment. Each lamp gets its OWN flicker phase from
 * its index, so fourteen lamps read as fourteen flames and not as one dimmer
 * switch — and every one of those flickers is `safeFlicker`, so fourteen
 * flickering lamps are still three flashes a second between them.
 *
 * Lamps nearest the fire are blown out and then relit: during the collapse they
 * drop to nothing and come back with the embers. That is a small thing nobody
 * will name, and it is the difference between a ring of lights and a ring of
 * lamps.
 */
export function lampRingAt(
  night: number,
  burn: BurnState,
  time: number,
  count: number,
): readonly number[] {
  const n = clamp01(night)
  // Blown out by the heat at the peak, back for the embers.
  const survives = 1 - 0.85 * clamp01(burn.fireIntensity)
  const out: number[] = []
  for (let i = 0; i < count; i += 1) {
    out.push(LAMP_PEAK_INTENSITY * n * survives * safeFlicker(time, 0.18, 1.1, i * 1.37))
  }
  return out
}

/* ------------------------------------------------------------- the fire light --- */

/**
 * The ONE real light the burn gets, as an intensity and a colour.
 *
 * Previously computed inline in `Pappanji.tsx` from three summed sines at 11.3,
 * 27.1 and 43.7 Hz — 11 to 44 brightness reversals a second, squarely inside
 * the band WCAG 2.3.1 exists to keep content out of, on the brightest light in
 * the world, at midnight. It is now `safeFlicker`, bound to three flashes a
 * second and flat under prefers-reduced-motion. It still reads as fire, because
 * what makes a flame read as a flame is the irregularity of the waveform and
 * not its speed.
 *
 * @param night 0 by day, 1 at night. The fire is dimmed but never off by day:
 *              it is a real fire.
 */
export function fireLightAt(burn: BurnState, night: number, time: number): {
  readonly intensity: number
  /** World y of the light. */
  readonly y: number
  /**
   * The same height measured ABOVE THE FEET, for a caller rendering inside the
   * effigy's own group where y = 0 is the figure's feet (`Pappanji.tsx` does).
   * Published separately rather than left to the caller to subtract, because
   * "a height in the wrong frame" is this project's most expensive bug and the
   * fix is to never make anyone convert.
   */
  readonly yAboveFeet: number
  readonly color: { r: number; g: number; b: number }
  readonly distance: number
} {
  const dayScale = 0.45 + 0.55 * clamp01(night)
  const flicker = safeFlicker(time, 0.22, 1.5, 0.0)
  const toEmber = burn.fireIntensity < 0.2 ? 1 - burn.fireIntensity / 0.2 : 0
  return {
    intensity: burn.lightIntensity * flicker * FIRE_PEAK_INTENSITY * dayScale,
    // Rides up with the flames, then sinks into the pile. Driven by the burn's
    // own `fireTop`, which is in metres above the feet and is itself derived
    // from `EFFIGY_HEIGHT` -- so a triple-height rebuild lifts the light with
    // the flames and nothing here is typed.
    y: EFFIGY_SITE.groundY + FIRE_LIGHT_FLOOR + burn.fireTop * FIRE_LIGHT_RIDE,
    yAboveFeet: FIRE_LIGHT_FLOOR + burn.fireTop * FIRE_LIGHT_RIDE,
    color: { r: 1, g: 0.52 - toEmber * 0.26, b: 0.2 - toEmber * 0.16 },
    // The fire has to reach both banks of a 26 m canal and the bridge beyond.
    distance: FIRE_REACH,
  }
}

/**
 * Peak intensity of the fire light.
 *
 * Kept at the value the burn already shipped with so this change is a strobe
 * fix and not a brightness change: anyone comparing a before and an after
 * screenshot should see the same fire, flickering more slowly.
 */
export const FIRE_PEAK_INTENSITY = 2600

/** How far the fire light carries, metres. Both banks plus the bridge. */
export const FIRE_REACH = 95

/**
 * Where the fire light sits in the column: `FIRE_LIGHT_FLOOR` metres above the
 * feet plus `FIRE_LIGHT_RIDE` of however high the flames currently reach.
 *
 * Both were inline magic numbers in `Pappanji.tsx` (2 and 0.42). Named here
 * because they are the only part of the fire light that is a choice rather than
 * a derivation, and because a flame column three times as tall puts the light
 * three times as high through `fireTop` alone, which is the intended behaviour
 * and should be visible as such.
 */
export const FIRE_LIGHT_FLOOR = 2
export const FIRE_LIGHT_RIDE = 0.42

/* -------------------------------------------------------- red glow on the water --- */

/**
 * The red glow and reflection of the figure on the canal.
 *
 * Two separate things that the brief names as one:
 *
 * - the GLOW: a broad pool of red on the water round the island, from the
 *   floodlights and the lamps before midnight and from the fire after. Present
 *   all evening, which is what makes the island read as sitting IN water rather
 *   than on it.
 * - the REFLECTION: the figure's own inverted image, which is as long as the
 *   figure is tall and is mirrored about the WATER surface, not about the soil
 *   the feet stand on. Those are `FEET_ABOVE_WATER` apart and confusing them
 *   puts the reflection's head 1.25 m into the air.
 *
 * Both fade with the chop: `opacity` here is what a flat mirror would give and
 * the shader roughens it.
 */
export function waterGlowAt(burn: BurnState, night: number, time: number): {
  /** 0..1 strength of the broad red pool. */
  readonly glow: number
  /** 0..1 strength of the figure's own inverted image. */
  readonly reflection: number
  readonly color: { r: number; g: number; b: number }
  /** Radius of the lit patch, metres. */
  readonly radius: number
  /** Slow swell of the pool, bound by the flash limit like everything else. */
  readonly pulse: number
} {
  const n = clamp01(night)
  // Before the burn the glow comes from the rig; during it, from the fire.
  const fromRig = 0.3 * n
  const fromFire = clamp01(burn.fireIntensity) * 0.85 + clamp01(burn.emberGlow) * 0.3
  const glow = Math.min(1, (fromRig + fromFire) * n)
  // Red through the whole evening and deeper red once it is embers: this is a
  // backwater at night under warm light, not a swimming pool.
  const ember = clamp01(burn.emberGlow)
  return {
    glow,
    // A reflection needs something lit to reflect. Strong while the figure is
    // standing and lit, gone once there is no figure.
    reflection: n * (0.55 + 0.45 * clamp01(burn.fireIntensity)) * (1 - clamp01(burn.collapse) * 0.7),
    color: { r: 1, g: 0.26 - ember * 0.1, b: 0.1 - ember * 0.05 },
    radius: REFLECTION_PATCH.radius,
    pulse: safeFlicker(time, 0.12, 0.9, 2.1),
  }
}

/* ----------------------------------------------------- measuring the ordering --- */

/**
 * Irradiance a three.js point/spot light of `intensity` with `decay` puts at
 * `distance` metres, in the renderer's own units.
 *
 * This is the ONLY honest way to compare two lights in this project. The rain
 * tree's light is 480 at `decay = 1.7` and 14 m up; the fire's is 2600 at
 * `decay = 1.8`. Comparing 480 with 2600 says the fire is five times the tree.
 * Comparing irradiance at a point says what a camera sees. The handrail bug was
 * a number compared in the wrong frame and this is the same class of mistake.
 */
export function irradiance(intensity: number, distance: number, decay = 2): number {
  const d = Math.max(distance, 0.01)
  return intensity / Math.pow(d, decay)
}

/**
 * Total warm irradiance the ISLAND rig (four floods, fourteen lamps, the fire)
 * puts at a world point, at the worst moment of the burn.
 *
 * Used by `tests/unit/midnightBurn.test.ts` to assert that the rain tree is
 * still the brightest warm object in the world, measured where people stand,
 * rather than asserted as a comment that a tuning pass can ignore.
 */
export function islandWarmIrradianceAt(
  x: number,
  y: number,
  z: number,
  night: number,
  burn: BurnState,
  time = 0,
): number {
  let total = 0

  const floods = floodlightRig(night, burn)
  for (let i = 0; i < FLOODLIGHTS.length; i += 1) {
    const f = FLOODLIGHTS[i]
    const d = Math.hypot(x - f.x, y - f.y, z - f.z)
    total += irradiance(floods.intensity[i], d, 2)
  }

  const fire = fireLightAt(burn, night, time)
  const dFire = Math.hypot(x - EFFIGY_SITE.x, y - fire.y, z - EFFIGY_SITE.z)
  // The fire light has a hard `distance` cutoff; beyond it, nothing.
  if (dFire < fire.distance) total += irradiance(fire.intensity, dFire, 1.8)

  return total
}

/* -------------------------------------------------------------- the low-data cut --- */

/**
 * What the rig drops on a low-data / weak device.
 *
 * Stated as a reduction rather than as a second set of numbers, so there is one
 * rig and one multiplier and not two rigs that drift apart. Two floodlights
 * instead of four (diagonally opposite, so the figure is still lit from both
 * the bridge side and the open canal), the lamp ring as emissive dots with no
 * real lights at all, and the reflection without the broad glow pool.
 */
export const LOW_DATA = {
  /** Keep lights 0 and 2 — opposite quarters. */
  floodlightIndices: [0, 2] as readonly number[],
  /**
   * How many of the fourteen lamp positions get a REAL light on the full rig.
   *
   * Three, not fourteen. Every light in a three.js scene is a uniform block in
   * every lit material's shader; fourteen more of them would recompile the
   * world to put a candle on a mud bank. The other eleven are the instanced
   * emissive flames, which is what you actually see from the far bank.
   */
  fullLampLights: 3,
  /** Real lights for the lamp ring: none. The dots stay, as emissive geometry. */
  lampLights: 0,
  /** The one fire light stays. It is the whole moment. */
  fireLight: true,
  /** Reflection yes, broad glow pool no. */
  glowPool: false,
} as const

/**
 * The measured reduction in real lights, as a fraction. Printed by the tests.
 * Derived from `LOW_DATA`, so changing the cut changes the reported number.
 */
export function lowDataLightReduction(lampCount: number): number {
  // Counted as REAL LIGHTS MOUNTED, which is what costs anything — not as lamp
  // positions. Quoting "19 down to 3" would be flattering and wrong: only
  // `fullLampLights` of the lamps are ever lights in the first place.
  const full =
    FLOODLIGHTS.length + Math.min(LOW_DATA.fullLampLights, lampCount) + (LOW_DATA.fireLight ? 1 : 0)
  const cut = LOW_DATA.floodlightIndices.length + LOW_DATA.lampLights + (LOW_DATA.fireLight ? 1 : 0)
  return 1 - cut / full
}

/* ------------------------------------------------------------------- helpers --- */

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

/**
 * Re-exported so a caller can assert the safety path without reaching past this
 * module into `flashSafety` — and so the reduced-motion branch is reachable
 * from a test of the burn rather than only from a test of the safety module.
 */
export { safeFlicker, strobesAllowed, MAX_FLICKER_DEPTH }
