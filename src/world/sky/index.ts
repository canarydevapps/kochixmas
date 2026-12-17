/**
 * The sky over Marine Drive: the firework show, its reflection in the
 * backwaters, and the smoke it leaves behind.
 *
 * ```tsx
 * import Fireworks from './world/sky'
 *
 * // Inside a group at the rain tree. `origin` is that group's world position:
 * // the barges are declared in surveyed world metres because they sit on real
 * // water, so the component has to know where its own local origin is.
 * <group position={[TREE[0], 0, TREE[1]]}>
 *   <Fireworks intensity={intensity} origin={TREE} waterLevel={0.06} />
 * </group>
 * ```
 *
 * The component needs no time prop. It samples `liveSequenceSeconds()` from
 * the midnight sequence, which is anchored on the SERVER clock, so the show is
 * at the same instant for every visitor. `intensity` drives only the ordinary
 * festival sky on every other hour.
 *
 * ## Rehearsing
 *
 * The whole show is a pure function of (seed, time). Drive the sequence from
 * the URL and you can watch any second of it at any hour:
 *
 *     http://localhost:5173/?hour=23.9&seq=-70
 *     http://localhost:5173/?hour=23.9&seq=520&rate=4
 *
 * See `pappanji/rehearsal.ts`.
 */

export { default, default as Fireworks, defaultParticleBudget } from './Fireworks'
export type { FireworksProps } from './Fireworks'

export { FireworksEngine } from './engine'
export type { FireworksEngineOptions, FireworksFrame } from './engine'

export {
  AMBIENT_LOOP,
  FIREWORK_BARGES,
  SHELL_COLORS,
  SHOW_FIRST_CUE,
  SHOW_LAST_CUE,
  SHOW_WAVES,
  SKY_GRAVITY,
  TAIL_COLOR,
  flightTime,
  muzzleSpeed,
  peakConcurrentStars,
  planAmbientLoop,
  planMidnightShow,
  pointInPolygon,
} from './show'
export type { AmbientCue, Cue } from './show'

export {
  BURST_KINDS,
  MAX_BURST_STARS,
  burstSpec,
  burstStarCount,
} from './bursts'
export type { BurstKind, BurstSpec } from './bursts'
