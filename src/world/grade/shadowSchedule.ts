/**
 * When the static shadow map is redrawn. Kept apart from StaticShadows.tsx so
 * it can be tested without a renderer; see that file for why.
 */

/** How often the map is refreshed when nothing asked for it, ms. */
export const SHADOW_REFRESH_MS = 2000

/**
 * Frames to redraw on unconditionally after mount. The first world frame is
 * held back while shaders compile (shaderWarmup.ts) and things keep mounting
 * for a moment after it, so the first few draws are allowed to re-shoot.
 */
export const SHADOW_SETTLE_FRAMES = 8

/**
 * Decides, frame by frame, whether the shadow map should be redrawn. Pure and
 * clock-injected so it can be tested without a renderer.
 */
export class ShadowSchedule {
  private frames = 0
  private last = Number.NEGATIVE_INFINITY
  private key: unknown = undefined
  private readonly refreshMs: number
  private readonly settleFrames: number

  constructor(refreshMs = SHADOW_REFRESH_MS, settleFrames = SHADOW_SETTLE_FRAMES) {
    this.refreshMs = refreshMs
    this.settleFrames = settleFrames
  }

  /** True when the map should be redrawn this frame. */
  due(now: number, key: unknown): boolean {
    this.frames++
    const changed = key !== this.key
    this.key = key
    if (changed || this.frames <= this.settleFrames || now - this.last >= this.refreshMs) {
      this.last = now
      return true
    }
    return false
  }
}
