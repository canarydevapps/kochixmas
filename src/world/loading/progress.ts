/**
 * How far the world is from opening, for the loading line on the opening
 * screen (src/components/WorldLoading.tsx) and the "Entering as …" card.
 *
 * THE API, callable from anywhere -- no three.js, no R3F, so a loader, a
 * worker callback or a module that runs before the scene chunk can report:
 *
 *   reportStage(name, fraction, [done, total]?)
 *                      a stage is `fraction` (0..1) done; the optional count
 *                      is shown beside its label, "(48/104)"
 *   markDone(name)     the same as reportStage(name, 1)
 *   markWorldReady()   the world is on screen; the loader fades out
 *   useLoadProgress()  { fraction, percent, stage, line, ready }, re-rendering
 *                      at most 5 times a second
 *
 * The stages, their weights and the wording are in stages.ts. Progress counts
 * real work -- files arrived, textures loaded, shader programs the driver has
 * finished -- and only ever moves forward. There is no time estimate: the
 * previous one, built from past load times, was badly wrong on a cold load
 * (see stages.ts).
 *
 * `world`, `shaders` and `firstFrame` are also driven from the User Timing
 * marks the renderer already leaves (`world:shaders-start`, `-ready`,
 * `world:first-frame`), so neither renderer file needs to know about this one
 * beyond the shader count it reports.
 */

import { useSyncExternalStore } from 'react'
import {
  STAGES,
  currentStage,
  overallFraction,
  percentText,
  stageLine,
  type StageName,
  type StageStates,
} from './stages'

export type LoadProgress = {
  /** 0..1, never goes backwards. */
  fraction: number
  /** "46%" */
  percent: string
  /** The stage under way. */
  stage: StageName | 'ready'
  /** "Preparing graphics (48/104)" */
  line: string
  /** "Preparing graphics": the same without the count, for announcing. */
  label: string
  ready: boolean
}

/** How many script files the last visit needed, so this one can count to it. */
export const SCRIPT_COUNT_KEY = 'canarymas.loadFiles.v1'

const TICK_MS = 200
const KNOWN = new Set<string>(STAGES.map((s) => s.name))

const states: StageStates = {}
let ready = false
let maxFraction = 0
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | null = null

function compute(): LoadProgress {
  if (ready) {
    return { fraction: 1, percent: percentText(1, true), stage: 'ready', line: 'Ready', label: 'Ready', ready: true }
  }
  maxFraction = Math.max(maxFraction, overallFraction(states))
  const info = currentStage(states)
  return {
    fraction: maxFraction,
    percent: percentText(maxFraction, false),
    stage: info.name,
    line: stageLine(info, states[info.name]),
    label: info.label,
    ready: false,
  }
}

let snapshot: LoadProgress = compute()

function publish(): void {
  const next = compute()
  if (
    next.ready === snapshot.ready &&
    next.percent === snapshot.percent &&
    next.line === snapshot.line &&
    Math.abs(next.fraction - snapshot.fraction) < 0.002
  ) {
    return
  }
  snapshot = next
  for (const listener of listeners) listener()
}

/**
 * A stage is `fraction` (0..1) done. Never moves a stage backwards. Unknown
 * names are ignored. No publish here: a loader may call this hundreds of
 * times a second; the 5 Hz tick picks it up.
 */
export function reportStage(name: string, fraction: number, count?: readonly [number, number]): void {
  if (ready || !KNOWN.has(name)) return
  const key = name as StageName
  const prev = states[key]
  const f = Number.isFinite(fraction) ? Math.min(Math.max(fraction, 0), 1) : 0
  states[key] = {
    fraction: Math.max(prev?.fraction ?? 0, f),
    done: count ? count[0] : prev?.done,
    total: count ? count[1] : prev?.total,
  }
}

/** A stage has finished. */
export function markDone(name: string): void {
  reportStage(name, 1)
}

/** The world is on screen. */
export function markWorldReady(): void {
  if (ready) return
  ready = true
  if (timer !== null) {
    clearInterval(timer)
    timer = null
  }
  snapshot = compute()
  for (const listener of listeners) listener()
}

export function getLoadProgress(): LoadProgress {
  return snapshot
}

/** Called at most 5 times a second while loading, and once when ready. */
export function subscribeLoadProgress(listener: () => void): () => void {
  listeners.add(listener)
  if (timer === null && !ready) timer = setInterval(publish, TICK_MS)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer)
      timer = null
    }
  }
}

export function useLoadProgress(): LoadProgress {
  return useSyncExternalStore(subscribeLoadProgress, getLoadProgress, getLoadProgress)
}

/* ---------------- wiring that needs no one's help ---------------- */

/** Script files fetched so far; the boot shell in index.html counts the same way. */
export function countScriptFiles(entries: readonly { name: string; initiatorType: string }[]): number {
  let n = 0
  for (const e of entries) {
    if (e.initiatorType === 'script' || /\.(m?js|jsx|tsx?)(\?|$)/.test(e.name)) n++
  }
  return n
}

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

// This module runs inside the bundle, so the bundle has arrived. Remember how
// many files that took, for the next visit's boot shell to count against.
{
  let files = 0
  try {
    files = countScriptFiles(performance.getEntriesByType('resource') as PerformanceResourceTiming[])
  } catch {
    // No resource timing: the count is just not shown.
  }
  const saved = Number(storage()?.getItem(SCRIPT_COUNT_KEY) ?? Number.NaN)
  reportStage('scripts', 1, files > 0 ? [files, Math.max(files, Number.isFinite(saved) ? saved : files)] : undefined)
  // Overwritten, not averaged: a dev server and a production build differ by
  // hundreds of files, and the latest load is the best guess for the next.
  try {
    if (files > 0) storage()?.setItem(SCRIPT_COUNT_KEY, String(files))
    // The old time-based estimate's history; nothing reads it any more.
    storage()?.removeItem('canarymas.loadTimes.v1')
  } catch {
    // Private mode or full storage: the next boot shell counts without a total.
  }
  // Next on the bar: the world build, one long freeze with no inner steps.
  reportStage('world', 0)
  snapshot = compute()
}

/*
 * The renderer's own User Timing marks (grade/shaderWarmup.ts, NightGrade.tsx),
 * read through an observer so neither file has to call in.
 */
const MARKS: Record<string, () => void> = {
  // Not the end of the world build any more: the build is mounted in parts
  // and the first programs start compiling after the first part
  // (StagedMount.tsx); loading/staging.ts reports the build itself.
  'world:shaders-start': () => {
    markDone('assets')
  },
  'world:shaders-ready': () => {
    markDone('assets')
    markDone('world')
    markDone('shaders')
    reportStage('firstFrame', 0)
  },
  // Frame one is drawn; frames two and three (and their uploads) still to go
  // before the world counts as ready -- measured, the longer half.
  'world:first-frame': () => {
    markDone('assets')
    markDone('world')
    markDone('shaders')
    reportStage('firstFrame', 0.45)
  },
}
try {
  if (typeof PerformanceObserver !== 'undefined') {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) MARKS[entry.name]?.()
    }).observe({ type: 'mark', buffered: true })
  }
} catch {
  // No observer for marks: the stages still move by their own reports.
}
