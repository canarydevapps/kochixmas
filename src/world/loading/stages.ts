/**
 * The opening screen's progress: what the stages are, how much of the wait
 * each one is, and what the line says. Pure, so it can be tested without a
 * browser; `progress.ts` holds the live state.
 *
 * PROGRESS, NOT SECONDS. An earlier version showed "opens in N s" from the
 * last few load times. It was wrong in exactly the case that matters: the
 * remembered time (~12 s) came from a fast load, the real one took ~46 s, and
 * the stages it blended in barely moved the guess -- the scene build and the
 * first uploads freeze the main thread for 6-10 s at a time, so nothing could
 * update, and the shader count was not reported yet. The countdown ran out
 * early and sat on "Almost there…" for most of the wait. Every number here is
 * now a count of real work done.
 *
 * THE WEIGHTS are the share of a COLD load each stage takes, measured with
 * scripts/measure-load.mts on the dev server, Intel UHD laptop, 2026-12-25,
 * two cold runs (ready at ~46 s and ~66 s; the machine was busy):
 *
 *               run A    run B    weight
 *   scripts      12%      21%      0.14
 *   assets        -        -       0.02
 *   world        25%      32%      0.28
 *   shaders      34%      29%      0.33
 *   firstFrame   29%      17%      0.23
 *
 * They sum to 1.
 */

export type StageName = 'scripts' | 'assets' | 'world' | 'shaders' | 'firstFrame'

export type StageInfo = {
  name: StageName
  weight: number
  /** What the line says while this stage is under way. */
  label: string
}

export const STAGES: readonly StageInfo[] = [
  // The JavaScript: counted as files arrive, against last visit's count.
  { name: 'scripts', weight: 0.14, label: 'Downloading the world' },
  // three's DefaultLoadingManager: textures fetched by loaders. Small.
  { name: 'assets', weight: 0.02, label: 'Loading pictures' },
  // Building the scene graph: one main-thread freeze (10-17 s measured),
  // no inner steps to count.
  { name: 'world', weight: 0.28, label: 'Building Fort Kochi' },
  // The driver compiling every shader program (~100), counted one by one.
  { name: 'shaders', weight: 0.33, label: 'Preparing graphics' },
  // Uploading geometry and textures for the first three frames: more
  // freezes (3-8 s each).
  { name: 'firstFrame', weight: 0.23, label: 'Drawing the first frame' },
]

export type StageState = {
  /** 0..1 */
  fraction: number
  /** Optional count shown beside the label, e.g. 48 of 104 programs. */
  done?: number
  total?: number
}

export type StageStates = Partial<Record<StageName, StageState>>

function clamp01(x: number): number {
  return Number.isFinite(x) ? Math.min(Math.max(x, 0), 1) : 0
}

/** Weighted sum of the stages, 0..1. */
export function overallFraction(states: StageStates): number {
  let sum = 0
  for (const s of STAGES) sum += s.weight * clamp01(states[s.name]?.fraction ?? 0)
  return Math.min(sum, 1)
}

/** Where a stage starts on the bar: the sum of the weights before it. */
export function stageStart(name: StageName): number {
  let sum = 0
  for (const s of STAGES) {
    if (s.name === name) return sum
    sum += s.weight
  }
  return sum
}

/** The first stage not yet done, in order. */
export function currentStage(states: StageStates): StageInfo {
  for (const s of STAGES) {
    // Nothing on this page may ever use a loader: then there is no picture
    // step to name, and the line goes straight on to the world build.
    if (s.name === 'assets' && states.assets === undefined) continue
    if ((states[s.name]?.fraction ?? 0) < 1) return s
  }
  return STAGES[STAGES.length - 1]
}

/** "Preparing graphics (48/104)", or just the label without a count. */
export function stageLine(info: StageInfo, state: StageState | undefined): string {
  const { done, total } = state ?? {}
  if (total !== undefined && total > 0 && done !== undefined) {
    const unit = info.name === 'scripts' ? ' files' : ''
    return `${info.label} (${Math.min(done, total)}/${total}${unit})`
  }
  if (done !== undefined && done > 0 && info.name === 'scripts') return `${info.label} (${done} files)`
  return info.label
}

/** Whole percent, never 100 until the world is actually on screen. */
export function percentText(fraction: number, ready: boolean): string {
  if (ready) return '100%'
  return `${Math.min(Math.floor(clamp01(fraction) * 100), 99)}%`
}

/**
 * How far the JavaScript download is, from files arrived so far and how many
 * the last visit needed. With no count to go on, it still only rises with real
 * files but never claims to be finished.
 */
export function scriptsFraction(loaded: number, expected: number | null): number {
  if (loaded <= 0) return 0
  if (expected !== null && expected > 0) return Math.min(loaded / expected, 0.98)
  return loaded / (loaded + 150)
}
