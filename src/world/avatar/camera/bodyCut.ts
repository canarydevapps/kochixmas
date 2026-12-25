/**
 * THE LENS INSIDE YOUR OWN HEAD.
 *
 * A follow camera that is backed into a wall has nowhere to go but in, and the
 * last metre of "in" is the player's own body. Seen from inside, a skinned
 * figure is a black screen with a sliver of neck in it — which is exactly what
 * the owner saw in the gaps between the stalls under the rain tree.
 *
 * Collision cannot fix that on its own: when the wall really is 0.3 m behind
 * you, the only legal places for the lens are inside you or in front of you.
 * So this does what every third-person game does instead: when the lens is in
 * (or brushing) the body, the body is not drawn. You see the world from where
 * you stand for the second it takes to step out of the corner, and then the
 * figure comes back.
 *
 * HYSTERESIS, so it cannot flicker: hidden below `hideAt`, shown again only
 * above `showAt`. Pure numbers, so it is asserted in Node.
 */

export type BodyCutConfig = {
  /** Body capsule radius, metres: shoulders, hair and a hand's width. */
  radius: number
  /** Capsule spine from this far above the feet... */
  bottom: number
  /** ...to this far below the top of the head (as a fraction of height). */
  topFraction: number
  /** Hide when the lens is closer than this to the capsule's skin. */
  hideAt: number
  /** Show again only once it is this far out. */
  showAt: number
}

export const BODY_CUT: BodyCutConfig = {
  radius: 0.3,
  bottom: 0.3,
  topFraction: 0.93,
  hideAt: 0.12,
  showAt: 0.3,
}

/**
 * Distance from the lens to the body capsule's SKIN, metres; negative inside.
 * The capsule is a vertical spine from `feet + bottom` to `feet + height *
 * topFraction`, grown by `radius`.
 */
export function lensBodyClearance(
  lensX: number,
  lensY: number,
  lensZ: number,
  feetX: number,
  feetY: number,
  feetZ: number,
  height: number,
  cfg: BodyCutConfig = BODY_CUT,
): number {
  const lo = feetY + cfg.bottom
  const hi = feetY + Math.max(cfg.bottom, height * cfg.topFraction)
  const y = lensY < lo ? lo : lensY > hi ? hi : lensY
  const dx = lensX - feetX
  const dy = lensY - y
  const dz = lensZ - feetZ
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - cfg.radius
}

/** Next hidden state, given the current one and this frame's clearance. */
export function nextBodyHidden(
  hidden: boolean,
  clearance: number,
  cfg: BodyCutConfig = BODY_CUT,
): boolean {
  if (!Number.isFinite(clearance)) return hidden
  return hidden ? clearance < cfg.showAt : clearance < cfg.hideAt
}
