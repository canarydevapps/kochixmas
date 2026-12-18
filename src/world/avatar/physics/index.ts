/**
 * The player body's own physics. Vertical only, for now: gravity, falling,
 * landing and the step thresholds.
 *
 *   gravity  GRAVITY — the one copy — plus `BodyVertical`, the per-frame step,
 *            and the impact contract other systems consume. See its header.
 *
 * Horizontal motion is NOT here. `navigation/playerNav` owns XZ — substeps,
 * depenetration, sliding, the no-penetration guarantee — and `avatar/speed`
 * owns how holding a direction becomes ground speed. This module owns y.
 */
export {
  BODY_GRAVITY,
  GRAVITY,
  IMPACT_REFERENCE_SPEED,
  contactTime,
  createBodyVertical,
  impactEnergyScale,
  resetBodyVertical,
  stepBodyVertical,
} from './gravity'
export type { BodyVertical } from './gravity'
