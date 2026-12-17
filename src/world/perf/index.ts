/**
 * The performance harness. Nothing in here renders, animates or changes the
 * world; it only looks at it.
 *
 * TWO WAYS TO USE IT
 *
 * 1. FROM THE CONSOLE, against a page that is already running. Nothing has to
 *    be mounted and no module has to be edited:
 *
 *        const perf = await import('/src/world/perf/index.ts')
 *        console.log(await perf.measure())
 *
 *    `measure()` waits for the canvas, settles it, takes a calibration
 *    baseline, times ~120 frames on CPU and GPU, attributes GPU cost to each
 *    subtree by hiding it, takes the baseline again, and returns formatted
 *    text. It takes roughly fifteen seconds and leaves the scene untouched.
 *
 * 2. MOUNTED, for a figure on screen while you work -- see `PerfProbe.tsx`.
 *
 * WHAT TO TRUST IN THE OUTPUT, in descending order:
 *
 *   draw calls, triangles, programs   exact, free, portable
 *   CPU ms per system                 exact for this machine; scales with core
 *   GPU ms in BASELINES               portable; the headline figure
 *   GPU ms absolute                   this machine, this minute, this load
 *   `budget.ts` projections           arithmetic, not measurement
 *
 * WHAT IT CANNOT MEASURE, and will not pretend to: a real phone. Nothing here
 * runs on a handset and no frame rate quoted from this harness has been seen
 * on one.
 */

export { GpuTimer, gpuTimingAvailable, type GpuSample } from './gpuTimer.ts'
export { Calibration, CALIBRATION_FRAGMENTS, CALIBRATION_SIZE } from './calibration.ts'
export {
  censusOf,
  hideSubtree,
  hideDrawables,
  hideDrawablesNow,
  drawablesOf,
  type CensusNode,
  type DrawableInfo,
} from './sceneCensus.ts'
export { SystemTimers, type SystemTiming } from './systemTimers.ts'
export { summarise, round, type Summary } from './stats.ts'
export { findRootStore, allRootStores, waitForRoot, rendererName } from './attach.ts'
export { runPerfProbe, type PerfReport, type ProbeOptions } from './probe.ts'
export { withoutPostProcessing, hasPostProcessing } from './bypass.ts'
export { selfTest, type SelfTestResult } from './selfTest.ts'
export { formatReport, formatProjection } from './format.ts'
export { estimateMemory, asMegabytes, type MemoryEstimate } from './memory.ts'
export {
  project,
  postTrafficBytes,
  demandFor,
  NIGHT_BLOOM_BYTES_PER_PIXEL,
  MIDRANGE_ANDROID,
  FLAGSHIP_ANDROID,
  type DeviceClass,
  type FrameDemand,
  type Projection,
} from './budget.ts'

import { waitForRoot } from './attach.ts'
import { formatReport } from './format.ts'
import { runPerfProbe, type PerfReport, type ProbeOptions } from './probe.ts'

/** The whole thing in one call. Returns the formatted text; logs it too. */
export async function measure(options: ProbeOptions = {}): Promise<string> {
  const store = await waitForRoot()
  const report = await runPerfProbe(store, options)
  const text = formatReport(report)
  console.log(text)
  lastReport = report
  return text
}

let lastReport: PerfReport | null = null

/** The raw report from the last `measure()`, for arithmetic on the numbers. */
export function lastMeasurement(): PerfReport | null {
  return lastReport
}
