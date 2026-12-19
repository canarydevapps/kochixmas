/**
 * bankAudio.ts — the soft sound near the banks, and an honest account of which
 * of it is actually audible today.
 *
 * The brief asks for four things round the island: water lapping, rope creak,
 * flag flutter, and fire crackle heard by proximity from both banks. Three of
 * those four map onto sources that exist in `audio/sources.ts` and ONE of those
 * three is audible. The project has 31 declared sources and 13 of them are
 * silent placeholders — `placeholder: null`, no synthesis, no file — which is a
 * source that is wired, positioned, occluded, attenuated, and makes no sound.
 *
 * | the brief asks for | source id              | state today                  |
 * | ------------------ | ---------------------- | ---------------------------- |
 * | water lapping      | `water_lap`            | AUDIBLE (synthesised)        |
 * | rope creak         | `fishing_nets_creak`   | SILENT — `placeholder: null` |
 * | flag flutter       | `flag_flutter`         | stand-in — the breeze bed    |
 * | fire crackle       | `pappanji_fire`        | SILENT — `placeholder: null` |
 *
 * There is also NO water-splash source anywhere in the project. Not a
 * placeholder: simply absent. Nothing here asks for one.
 *
 * This module therefore does the one thing that is honest: it declares the
 * emitters with their real positions and radii, so that the proximity
 * behaviour is correct and testable NOW, and marks exactly which of them will
 * stay silent until a recording or a synthesiser lands. Shipping a wired silent
 * emitter and calling the sound done is how three of these got to be like this.
 *
 * ## What is NOT done here
 *
 * These specs are not fed to the engine from this file. `setEmitters` is called
 * from `audio/useSpatialAudio.ts`, which another agent holds this cycle.
 * `ISLAND_BANK_EMITTERS` is the contract to pass it; see the report.
 */

import { BANKS, BASE_LAMPS, EFFIGY_SITE, ROPE_STAKES } from './islandBurnSite'
import { ISLAND_OUTLINE, WATER_Y } from '../marine/island/islandSite'
import type { BurnState } from './burn'

/** A positioned sound, in world survey metres. */
export type BankEmitter = {
  /** `SourceId` from `audio/sources.ts`. Kept as a string so this module does
   *  not drag the whole audio graph into the world layer's import tree. */
  readonly id: string
  readonly x: number
  readonly y: number
  readonly z: number
  /** Full volume at or inside this radius, metres. */
  readonly near: number
  /** Inaudible at or beyond this radius, metres. */
  readonly far: number
  /**
   * TRUE when this emitter produces no sound today because its source is a
   * silent placeholder. Declared, not hidden: a test asserts the list of silent
   * ones matches what `sources.ts` actually says, so the day a recording lands
   * the flag flips and the test tells you.
   */
  readonly silentToday: boolean
  readonly why: string
}

/**
 * Water lapping, round the island's own waterline.
 *
 * Four emitters at the quarters of the shore rather than one at the centre: a
 * single lapping source in the middle of a 13 m bank is a point you can walk
 * round and hear rotate, which is exactly wrong for a sound that comes from an
 * EDGE. Four of them at the waterline make the island sound like a shore from
 * either bank and from the bridge.
 *
 * `near` is deliberately small and `far` is a little over the canal width, so
 * the lapping is soft from the banks and clear from a boat — "soft sound near
 * the banks", as asked.
 */
export const WATER_LAP_EMITTERS: readonly BankEmitter[] = (() => {
  const out: BankEmitter[] = []
  const n = ISLAND_OUTLINE.length
  for (let q = 0; q < 4; q += 1) {
    const p = ISLAND_OUTLINE[Math.round((q * n) / 4) % n]
    out.push({
      id: 'water_lap',
      x: p[0],
      y: WATER_Y,
      z: p[1],
      near: 4,
      far: 34,
      silentToday: false,
      why: 'AUDIBLE: sources.ts gives water_lap the water_lap placeholder, which is synthesised and loops.',
    })
  }
  return out
})()

/**
 * Rope creak, at the stakes the figure is guyed to.
 *
 * Every third lamp position, which is where `islandBurnSite.ROPE_STAKES` falls
 * back to until the effigy agent publishes the real stake points. Quiet and
 * short-range: a creak you hear from the far bank is a winch, not a rope.
 */
export const ROPE_CREAK_EMITTERS: readonly BankEmitter[] = ROPE_STAKES.map((s) => ({
  id: 'fishing_nets_creak',
  x: s.x,
  y: s.y + 0.4,
  z: s.z,
  near: 2.5,
  far: 18,
  silentToday: true,
  why: 'SILENT: sources.ts declares fishing_nets_creak with url null and placeholder null. Wired, positioned, attenuated, and makes no sound. Needs a recording or a creak synthesiser.',
}))

/**
 * Flag flutter, on the island.
 *
 * One emitter on the figure's own axis, up where a flag on the frame would be.
 * `flag_flutter` is declared in `sources.ts` by this change with the BREEZE
 * placeholder as a stand-in — it is wind over cloth, which is the right family
 * of sound and plainly not the real thing. Marked as a stand-in rather than as
 * audible so nobody signs it off.
 */
export const FLAG_FLUTTER_EMITTERS: readonly BankEmitter[] = [
  {
    id: 'flag_flutter',
    x: EFFIGY_SITE.x,
    y: EFFIGY_SITE.groundY + EFFIGY_SITE.height * 0.5,
    z: EFFIGY_SITE.z,
    near: 3,
    far: 26,
    silentToday: false,
    why: 'STAND-IN: flag_flutter is new and uses the breeze placeholder. Audible, but it is wind, not cloth. Replace with a recording.',
  },
]

/**
 * Fire crackle, heard by proximity from BOTH banks.
 *
 * One emitter at the fire itself, with `far` set from the real geometry: it has
 * to carry to whichever bank is further, plus a margin, or the brief's "from
 * both banks" is false on one side. Derived from `BANKS`, so a canal that gets
 * wider does not silently cut one bank out.
 */
export const FIRE_CRACKLE_FAR = (() => {
  const toNorth = Math.abs(EFFIGY_SITE.z - BANKS.northZ)
  const toSouth = Math.abs(EFFIGY_SITE.z - BANKS.southZ)
  // 1.6x the further bank: a fire is still faintly audible well past the point
  // it is loud, and the attenuation curve wants room to do that.
  return Math.max(toNorth, toSouth) * 1.6
})()

export const FIRE_CRACKLE_EMITTERS: readonly BankEmitter[] = [
  {
    id: 'pappanji_fire',
    x: EFFIGY_SITE.x,
    // At the middle of the flame column, not at the feet: the crackle comes
    // from where the fire is, and through the burn that is most of the figure.
    y: EFFIGY_SITE.groundY + EFFIGY_SITE.height * 0.4,
    z: EFFIGY_SITE.z,
    near: 8,
    far: FIRE_CRACKLE_FAR,
    silentToday: true,
    why: 'SILENT: sources.ts declares pappanji_fire with url null and placeholder null. The burn makes no sound at all today. This is the single most visible gap in the midnight moment and is NOT fixed by this change.',
  },
]

/** Everything round the island, in one list to hand to `setEmitters`. */
export const ISLAND_BANK_EMITTERS: readonly BankEmitter[] = [
  ...WATER_LAP_EMITTERS,
  ...ROPE_CREAK_EMITTERS,
  ...FLAG_FLUTTER_EMITTERS,
  ...FIRE_CRACKLE_EMITTERS,
]

/**
 * 0..1 gain for the fire crackle at `t` seconds into the burn.
 *
 * Follows the burn's own `fireIntensity` so it cannot drift from the flames,
 * with the collapse punching above it: the fold is the loudest second of the
 * whole thing and the fire is already dying by then, so intensity alone would
 * have it fading at the moment it should bang.
 */
export function fireCrackleGain(burn: BurnState): number {
  const fold = burn.phase === 'collapse' ? Math.sin(Math.PI * burn.collapse) * 0.45 : 0
  return Math.min(1, burn.fireIntensity + burn.emberGlow * 0.18 + fold)
}

/**
 * Is the crackle audible at a point on a bank, ignoring occlusion?
 *
 * The honest proximity test for "heard from both banks". Returns the 0..1
 * distance gain the engine's own law would give, so a test can assert both
 * banks get something and the far side of the maidan gets nothing.
 */
export function crackleProximityAt(x: number, z: number): number {
  const spec = FIRE_CRACKLE_EMITTERS[0]
  const d = Math.hypot(x - spec.x, z - spec.z)
  if (d <= spec.near) return 1
  if (d >= spec.far) return 0
  return 1 - (d - spec.near) / (spec.far - spec.near)
}

/** The sources this module needs that produce no sound today. For the report. */
export const SILENT_SOURCES: readonly string[] = Array.from(
  new Set(ISLAND_BANK_EMITTERS.filter((e) => e.silentToday).map((e) => e.id)),
)

export const BANK_AUDIO_REPORT = {
  emitters: ISLAND_BANK_EMITTERS.length,
  waterLap: WATER_LAP_EMITTERS.length,
  ropeCreak: ROPE_CREAK_EMITTERS.length,
  flagFlutter: FLAG_FLUTTER_EMITTERS.length,
  fireCrackle: FIRE_CRACKLE_EMITTERS.length,
  crackleFar: FIRE_CRACKLE_FAR,
  silent: SILENT_SOURCES,
  lampCount: BASE_LAMPS.length,
} as const
