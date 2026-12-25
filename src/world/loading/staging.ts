/**
 * Whether the world is still being mounted in stages (StagedMount.tsx), for
 * the two modules that must not act on a half-built scene: the shader warmup
 * (which would otherwise call the first batch "done" as soon as the first
 * stage's programs were ready, and draw a world with half its parts missing)
 * and the opening screen's progress.
 *
 * Plain module state, no React and no three.js, so a unit test can drive it.
 */

import { reportStage } from './progress'

let total = 0
let mounted = 0
let staging = false

/** A staged mount has started with `units` parts still to mount. */
export function stagingBegin(units: number): void {
  total = Math.max(units, 0)
  mounted = 0
  staging = total > 0
  report()
}

/** `count` of the parts are now mounted. */
export function stagingProgress(count: number): void {
  mounted = Math.min(Math.max(count, mounted), total)
  report()
}

/** Everything is mounted. */
export function stagingEnd(): void {
  mounted = total
  staging = false
  report()
}

/** True while parts of the world are still waiting to mount. */
export function isStaging(): boolean {
  return staging
}

/** 0..1: how much of the world is mounted. 1 when nothing is staged. */
export function stagedFraction(): number {
  return staging && total > 0 ? mounted / total : 1
}

function report(): void {
  // Counted in parts mounted, the same "real work" rule as every other stage.
  if (total > 0) reportStage('world', mounted / total, [mounted, total])
  else reportStage('world', 1)
}
