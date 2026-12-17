/**
 * One measurement run: where the frame goes, with a calibration baseline so
 * the numbers survive being taken on a contended machine.
 *
 * THE SHAPE OF A RUN
 *
 *   1. settle    -- let programs compile and the shadow map build
 *   2. baseline  -- a fixed GPU workload, timed (see calibration.ts)
 *   3. frame     -- the real frame, timed on CPU and GPU, with per-system CPU
 *   4. attribute -- hide one subsystem at a time, re-time, subtract
 *   5. baseline  -- the fixed workload AGAIN
 *
 * Step 5 is not redundant. Contention drifts: another agent's build starts
 * halfway through and every number after it is inflated. Two baselines
 * bracketing the run let you see that happen, and if they disagree badly the
 * run should be thrown away rather than quoted. `report.calibration.drift`
 * is that check, and `trustworthy` is the verdict.
 *
 * WHAT THE ATTRIBUTION STEP REALLY MEASURES. Setting `visible = false` on a
 * subtree removes it from the colour pass AND the shadow pass, and it does not
 * remove the CPU work of the `useFrame` that animates it -- the simulation
 * still runs, it just writes matrices nobody draws. So the GPU delta is the
 * subsystem's honest draw cost, and the CPU cost of the same subsystem has to
 * be read off the per-system table instead. They are two different tables on
 * purpose.
 *
 * WHAT IT CANNOT MEASURE AT ALL. Anything that is not on this machine: a
 * phone's tiler, its memory bandwidth, its thermal ceiling after ten minutes
 * in a pocket. `budget.ts` projects to those by arithmetic and says so.
 */

import { addAfterEffect, addEffect, type RootStore } from '@react-three/fiber'
import { Vector2 } from 'three'
import type { Object3D, Scene, WebGLRenderer } from 'three'
import { Calibration, CALIBRATION_FRAGMENTS } from './calibration.ts'
import { GpuTimer, type GpuSample } from './gpuTimer.ts'
import { censusOf, hideDrawablesNow, type CensusNode } from './sceneCensus.ts'
import { estimateMemory, type MemoryEstimate } from './memory.ts'
import { SystemTimers, type SystemTiming } from './systemTimers.ts'
import { round, summarise, type Summary } from './stats.ts'
import { rendererName } from './attach.ts'

export type DrawCounts = {
  /** Draw calls in the frame, colour and shadow passes together. */
  calls: number
  triangles: number
  points: number
  lines: number
  /** Compiled programs resident. Each one was a compile stall when it landed. */
  programs: number
  geometries: number
  textures: number
}

export type Attribution = {
  /** The census row this came from: the scene child's index. Join on this. */
  index: number
  label: string
  /** GPU ms the frame loses when this subtree is hidden. */
  gpuMs: number
  /** Same, expressed in calibration baselines -- portable between machines. */
  gpuBaselines: number
  /** Draw calls the subtree is responsible for, colour and shadow. */
  calls: number
  /** Triangles it puts through the vertex stage. */
  triangles: number
}

export type PerfReport = {
  context: {
    gpu: string
    webgl2: boolean
    gpuTimingAvailable: boolean
    /** Drawing-buffer size, which is what fill cost is actually paid at. */
    drawingBuffer: [number, number]
    cssSize: [number, number]
    dpr: number
    megapixels: number
    shadowMap: { enabled: boolean; type: number }
    /** Longest edge of the largest shadow map in the scene, texels. */
    shadowMapSize: number
    hour: number | null
  }
  calibration: {
    before: Summary
    after: Summary
    /** Median of both, ms. The unit everything else is divided by. */
    ms: number
    /** How far the two baselines disagree, as a fraction. */
    drift: number
    /** Fragments shaded per ms. A raw fill-rate yardstick. */
    fragmentsPerMs: number
    /** False when drift says the machine changed under the measurement. */
    trustworthy: boolean
  }
  frame: {
    /** Wall time between frames. Capped by vsync, so this is NOT headroom. */
    interval: Summary
    /** JavaScript time inside the whole r3f loop, ms. */
    cpu: Summary
    /** GPU elapsed time for the whole frame, ms. */
    gpu: Summary
    /** Frame GPU cost in calibration baselines. */
    gpuBaselines: number
  }
  draws: DrawCounts
  /** Estimated graphics memory the scene content holds. See memory.ts. */
  memory: MemoryEstimate
  systems: SystemTiming[]
  census: CensusNode[]
  attribution: Attribution[]
  /** Anything that went wrong but did not stop the run. */
  warnings: string[]
}

export type ProbeOptions = {
  /** Frames per measured phase. 120 is ~2 s at 60 Hz and is usually plenty. */
  frames?: number
  /** Frames per hidden-subtree attribution phase. */
  attributionFrames?: number
  /** Skip the hide-and-diff step -- it is the slow part. */
  attribute?: boolean
  /** Only attribute subtrees with at least this many triangles. */
  minTrianglesToAttribute?: number
}

/** Guards against two concurrent runs -- see the note in `runPerfProbe`. */
let probeRunning = false

type PhaseResult = {
  gpu: number[]
  cpu: number[]
  interval: number[]
  draws: DrawCounts
}

/**
 * Run the probe against a live root. Takes a few seconds and leaves the scene
 * exactly as it found it.
 */
export async function runPerfProbe(
  store: RootStore,
  options: ProbeOptions = {},
): Promise<PerfReport> {
  /*
   * ONE RUN AT A TIME, and this is not politeness. `addEffect` is global and a
   * run that is abandoned -- a console evaluation that timed out, a hot reload
   * part-way through -- leaves its effects registered. A second run then has
   * two sets of hooks opening GPU queries on one context, which is illegal,
   * which means the queries never resolve, which means the page slowly dies.
   * Refusing is a far better failure than that.
   */
  if (probeRunning) {
    throw new Error(
      'perf: a measurement is already running. Wait for it, or reload the page ' +
        'if a previous run was abandoned.',
    )
  }
  probeRunning = true
  const frames = options.frames ?? 120
  const attributionFrames = options.attributionFrames ?? 40
  const attribute = options.attribute ?? true
  const minTriangles = options.minTrianglesToAttribute ?? 1

  const state = store.getState()
  const renderer = state.gl as WebGLRenderer
  const scene = state.scene as Scene
  const gl = renderer.getContext()
  const warnings: string[] = []

  const webgl2 =
    typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext
  const timer = webgl2 ? new GpuTimer(gl as WebGL2RenderingContext) : null
  if (!timer?.available) {
    warnings.push(
      'EXT_disjoint_timer_query_webgl2 unavailable: GPU milliseconds are absent. ' +
        'Draw calls, triangles and CPU timings below are still exact.',
    )
  }

  /*
   * three resets `info.render` on every `render()` call, and the bloom chain
   * calls `render()` five times a frame -- so read naively, `info.render.calls`
   * reports the last composite draw and nothing else. Taking ownership of the
   * reset is the only way to get a per-FRAME total.
   */
  const previousAutoReset = renderer.info.autoReset

  /*
   * Everything from here is inside the try: constructing the calibration scene
   * compiles a shader and can fail on a context that has just been lost, and a
   * throw outside the try would leave `probeRunning` stuck at true and every
   * later run refused for the life of the page.
   */
  let calibration: Calibration | null = null
  let systems: SystemTimers | null = null

  try {
    renderer.info.autoReset = false
    calibration = new Calibration(renderer)
    calibration.warm()
    systems = new SystemTimers(store)
    systems.install()

    const buffer = renderer.getDrawingBufferSize(new Vector2())

    const baselineBefore = await measureCalibration(timer, calibration, 24)
    const frame = await measurePhase(timer, renderer, frames, systems)
    systems.reset()
    const framed = await measurePhase(timer, renderer, frames, systems)
    const systemReport = systems.report()

    const census = censusOf(scene)
    const attribution: Attribution[] = []
    if (attribute && timer?.available) {
      for (const node of census) {
        if (node.triangles < minTriangles && node.drawables === 0) continue
        const paired = await measureAlternating(
          timer,
          renderer,
          attributionFrames * 2,
          node.object,
          systems,
        )
        attribution.push({
          index: node.index,
          label: node.label,
          gpuMs: Number.isNaN(paired.gpuMs) ? Number.NaN : round(paired.gpuMs, 3),
          gpuBaselines: 0, // filled in below, once the baseline ms is known
          calls: paired.calls,
          triangles: paired.triangles,
        })
      }
    } else if (attribute) {
      warnings.push('Attribution skipped: it needs GPU timing to mean anything.')
    }

    const baselineAfter = await measureCalibration(timer, calibration, 24)

    const beforeSummary = summarise(baselineBefore)
    const afterSummary = summarise(baselineAfter)
    const baselineMs = median2(beforeSummary.median, afterSummary.median)
    const drift =
      baselineMs > 0
        ? Math.abs(beforeSummary.median - afterSummary.median) / baselineMs
        : 0
    if (drift > 0.25) {
      warnings.push(
        `Calibration drifted ${(drift * 100).toFixed(0)}% between the start and end ` +
          'of the run: the machine\'s load changed under the measurement. Treat the ' +
          'absolute milliseconds as indicative only; the ratios are still usable.',
      )
    }
    if (timer && timer.disjointCount > 0) {
      warnings.push(
        `${timer.disjointCount} GPU samples discarded as disjoint (driver or power-state ` +
          'switch mid-query).',
      )
    }
    if (timer && timer.droppedCount > 0) {
      warnings.push(
        `${timer.droppedCount} GPU spans refused because the query backlog was full: ` +
          'results stopped coming back, which usually means a second timer is open on ' +
          'this context or the context was lost. Reload before trusting this run.',
      )
    }
    if (systems.refreshCount > 0) {
      warnings.push(
        `React replaced a wrapped useFrame callback ${systems.refreshCount} times during ` +
          'the run. That is the scene subtree re-rendering (the countdown is a prop on ' +
          '<Scene>), and it is itself a CPU cost worth looking at.',
      )
    }
    if (timer && timer.skippedCount > frames / 4) {
      warnings.push(
        `${timer.skippedCount} GPU spans skipped because a query was already open on the ` +
          'context. Another measurement is probably running in this page.',
      )
    }

    for (const entry of attribution) {
      entry.gpuBaselines =
        baselineMs > 0 && !Number.isNaN(entry.gpuMs) ? round(entry.gpuMs / baselineMs, 3) : Number.NaN
    }
    // NaN compares false against everything, so sort it to the end explicitly
    // rather than letting the comparator leave it wherever it happened to be.
    attribution.sort((a, b) => {
      if (Number.isNaN(a.gpuMs)) return 1
      if (Number.isNaN(b.gpuMs)) return -1
      return b.gpuMs - a.gpuMs
    })
    const unusable = attribution.filter((entry) => Number.isNaN(entry.gpuMs)).length
    if (unusable > 0) {
      warnings.push(
        `${unusable} of ${attribution.length} subtrees did not collect enough GPU samples in ` +
          'both the shown and hidden halves. Their draw-call and triangle deltas are still ' +
          'good; their milliseconds are not, and are printed as n/a.',
      )
    }

    const size = state.size
    const frameGpu = summarise(framed.gpu)

    return {
      context: {
        gpu: rendererName(gl),
        webgl2,
        gpuTimingAvailable: timer?.available ?? false,
        drawingBuffer: [buffer.x, buffer.y],
        cssSize: [size.width, size.height],
        dpr: state.viewport.dpr,
        megapixels: round((buffer.x * buffer.y) / 1e6, 3),
        shadowMap: {
          enabled: renderer.shadowMap.enabled,
          type: renderer.shadowMap.type,
        },
        shadowMapSize: largestShadowMap(scene),
        hour: readHourParam(),
      },
      calibration: {
        before: roundSummary(beforeSummary),
        after: roundSummary(afterSummary),
        ms: round(baselineMs, 3),
        drift: round(drift, 3),
        fragmentsPerMs: baselineMs > 0 ? Math.round(CALIBRATION_FRAGMENTS / baselineMs) : 0,
        trustworthy: drift <= 0.25,
      },
      frame: {
        interval: roundSummary(summarise(framed.interval)),
        cpu: roundSummary(summarise(framed.cpu)),
        gpu: roundSummary(frameGpu),
        gpuBaselines: baselineMs > 0 ? round(frameGpu.median / baselineMs, 3) : 0,
      },
      draws: framed.draws,
      memory: estimateMemory(scene),
      systems: systemReport.map((entry) => ({
        ...entry,
        cpu: roundSummary(entry.cpu),
      })),
      census,
      attribution,
      warnings: warnings.concat(
        frame.gpu.length === 0 && (timer?.available ?? false)
          ? ['First phase returned no GPU samples; the extension may be present but inert.']
          : [],
      ),
    }
  } finally {
    systems?.uninstall()
    calibration?.dispose()
    timer?.dispose()
    renderer.info.autoReset = previousAutoReset
    probeRunning = false
  }
}

/**
 * Time `frames` real frames. The GPU span brackets the ENTIRE r3f loop -- every
 * `useFrame`, the scene render and the bloom chain -- because one
 * `TIME_ELAPSED_EXT` query may be open at a time and so finer grain is simply
 * not available. Finer grain comes from differences, not from nesting.
 */
function measurePhase(
  timer: GpuTimer | null,
  renderer: WebGLRenderer,
  frames: number,
  systems?: SystemTimers | null,
): Promise<PhaseResult> {
  return new Promise((resolve, reject) => {
    const gpu: number[] = []
    const cpu: number[] = []
    const interval: number[] = []
    const samples: GpuSample[] = []
    let counted = 0
    let last = performance.now()
    let cpuStart = 0
    const draws: DrawCounts = {
      calls: 0,
      triangles: 0,
      points: 0,
      lines: 0,
      programs: 0,
      geometries: 0,
      textures: 0,
    }
    let drawFrames = 0

    const stopBefore = addEffect(() => {
      // React re-renders the scene once a second (the countdown is a prop), and
      // every such render puts the original useFrame callbacks back. Without
      // this the per-system table is all zeroes -- see systemTimers.ts.
      systems?.refresh()
      cpuStart = performance.now()
      renderer.info.reset()
      timer?.begin()
      return true
    })

    /*
     * A watchdog, because a phase that never finishes is the worst outcome
     * here: its global effects stay registered and poison every later run.
     *
     * The allowance is deliberately enormous -- half a second a frame, so two
     * frames a second. That is not a frame rate anyone would ship, but it is
     * the frame rate this page actually runs at when several other WebGL
     * contexts are live on one integrated GPU, and a watchdog that fires on a
     * merely very slow page destroys the measurement you were trying to take.
     * It is here to catch a loop that has STOPPED, not one that is struggling.
     */
    const deadline = window.setTimeout(
      () => {
        stopBefore()
        stopAfter()
        reject(new Error(`perf: phase of ${frames} frames did not complete in time`))
      },
      frames * 500 + 5000,
    )

    const stopAfter = addAfterEffect(() => {
      timer?.end()
      const now = performance.now()
      cpu.push(now - cpuStart)
      interval.push(now - last)
      last = now

      const render = renderer.info.render
      draws.calls += render.calls
      draws.triangles += render.triangles
      draws.points += render.points
      draws.lines += render.lines
      drawFrames++

      if (timer) {
        timer.poll(samples)
        for (const sample of samples) gpu.push(sample.ms)
      }

      counted++
      if (counted >= frames) {
        window.clearTimeout(deadline)
        stopBefore()
        stopAfter()
        // Drain whatever queries are still in flight: they are the last few
        // frames and dropping them biases the sample toward early frames.
        void drain(timer, gpu).then(() => {
          draws.calls = Math.round(draws.calls / Math.max(drawFrames, 1))
          draws.triangles = Math.round(draws.triangles / Math.max(drawFrames, 1))
          draws.points = Math.round(draws.points / Math.max(drawFrames, 1))
          draws.lines = Math.round(draws.lines / Math.max(drawFrames, 1))
          draws.programs = renderer.info.programs?.length ?? 0
          draws.geometries = renderer.info.memory.geometries
          draws.textures = renderer.info.memory.textures
          resolve({ gpu, cpu, interval, draws })
        })
      }
      return true
    })
  })
}

/**
 * The difference one subtree makes, measured by turning it on and off ON
 * ALTERNATE FRAMES.
 *
 * WHY NOT TWO PHASES. The obvious design -- measure the frame, hide the
 * subtree, measure again, subtract -- works on a quiet machine and fails
 * completely on this one. Nine other agents are building, benchmarking and
 * rendering; the GPU's throughput drifts by tens of percent over the few
 * seconds a pair of phases takes, and the drift lands entirely in the
 * difference. The two-phase version of this function produced a table in which
 * subtrees had NEGATIVE costs down to -12 ms, and a subtree whose census said
 * 745,000 triangles came out cheaper than nothing. None of that was the scene.
 *
 * Alternating cancels it. Odd frames draw the subtree, even frames do not, and
 * the two samples are never more than one frame -- tens of milliseconds --
 * apart, so whatever the machine is doing it is doing to both halves equally.
 * The median of each half is then a fair comparison and the difference is the
 * subtree.
 *
 * THE ONE SUBTLETY. GPU timing results arrive several frames after the frame
 * they describe, so a sample cannot be attributed to a state by when it is
 * COLLECTED. `GpuSample.frame` carries the frame the span was opened on, and
 * `states[]` records what each frame was, so every sample is attributed to the
 * state it actually measured.
 *
 * Hiding costs the renderer a little work of its own -- it rebuilds its render
 * list when visibility changes -- and that cost falls on the hidden frames, so
 * if anything this UNDERSTATES the subtree slightly. Better that way round.
 */
function measureAlternating(
  timer: GpuTimer | null,
  renderer: WebGLRenderer,
  frames: number,
  subtree: Object3D,
  systems?: SystemTimers | null,
): Promise<{ gpuMs: number; calls: number; triangles: number }> {
  return new Promise((resolve, reject) => {
    if (!timer?.available) {
      resolve({ gpuMs: 0, calls: 0, triangles: 0 })
      return
    }
    // Keyed by the timer's ABSOLUTE frame index, not a phase-local counter --
    // `GpuTimer.frameIndex` explains why.
    const states = new Map<number, boolean>()
    const shownGpu: number[] = []
    const hiddenGpu: number[] = []
    const scratch: GpuSample[] = []
    let shownCalls = 0
    let shownTriangles = 0
    let shownFrames = 0
    let hiddenCalls = 0
    let hiddenTriangles = 0
    let hiddenFrames = 0
    let counted = 0
    let restore: (() => void) | null = null
    let hiddenThisFrame = false

    const finish = (): void => {
      restore?.()
      restore = null
    }

    const stopBefore = addEffect(() => {
      systems?.refresh()
      // Hide on every other frame. The subtree is restored at the top of the
      // next frame, so it is never left hidden between measurements.
      restore?.()
      restore = null
      hiddenThisFrame = counted % 2 === 1
      if (hiddenThisFrame) restore = hideDrawablesNow(subtree)
      states.set(timer.frameIndex, hiddenThisFrame)
      renderer.info.reset()
      timer.begin()
      return true
    })

    const stopAfter = addAfterEffect(() => {
      timer.end()
      const render = renderer.info.render
      if (hiddenThisFrame) {
        hiddenCalls += render.calls
        hiddenTriangles += render.triangles
        hiddenFrames++
      } else {
        shownCalls += render.calls
        shownTriangles += render.triangles
        shownFrames++
      }
      timer.poll(scratch)
      for (const sample of scratch) {
        const wasHidden = states.get(sample.frame)
        if (wasHidden === undefined) continue // not one of ours
        ;(wasHidden ? hiddenGpu : shownGpu).push(sample.ms)
      }
      counted++
      if (counted >= frames) {
        window.clearTimeout(deadline)
        stopBefore()
        stopAfter()
        finish()
        void drainInto(timer, states, shownGpu, hiddenGpu).then(() => {
          /*
           * Both buckets must have samples or the difference is not a
           * difference. An empty bucket summarises to a median of zero, which
           * looks exactly like "this subtree costs the whole frame" and is the
           * shape of the bug that keying samples by the wrong frame index
           * produced. NaN here so it prints as `n/a` and raises a warning,
           * rather than as a number someone might believe.
           */
          const usable = shownGpu.length >= 3 && hiddenGpu.length >= 3
          resolve({
            gpuMs: usable
              ? summarise(shownGpu).median - summarise(hiddenGpu).median
              : Number.NaN,
            calls: Math.round(
              shownCalls / Math.max(shownFrames, 1) - hiddenCalls / Math.max(hiddenFrames, 1),
            ),
            triangles: Math.round(
              shownTriangles / Math.max(shownFrames, 1) -
                hiddenTriangles / Math.max(hiddenFrames, 1),
            ),
          })
        })
      }
      return true
    })

    const deadline = window.setTimeout(
      () => {
        stopBefore()
        stopAfter()
        finish()
        reject(new Error(`perf: alternating phase of ${frames} frames did not complete`))
      },
      frames * 500 + 5000,
    )
  })
}

/** Poll out the late samples and file each one under the state it measured. */
async function drainInto(
  timer: GpuTimer,
  states: ReadonlyMap<number, boolean>,
  shown: number[],
  hidden: number[],
): Promise<void> {
  const scratch: GpuSample[] = []
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => requestAnimationFrame(resolve))
    timer.poll(scratch)
    for (const sample of scratch) {
      const wasHidden = states.get(sample.frame)
      if (wasHidden === undefined) continue
      ;(wasHidden ? hidden : shown).push(sample.ms)
    }
    if (scratch.length === 0 && i > 3) return
  }
}

/** Same loop, but the fixed calibration workload is what is inside the span. */
function measureCalibration(
  timer: GpuTimer | null,
  calibration: Calibration,
  frames: number,
): Promise<number[]> {
  return new Promise((resolve, reject) => {
    if (!timer?.available) {
      resolve([])
      return
    }
    const gpu: number[] = []
    const samples: GpuSample[] = []
    let counted = 0

    /*
     * The calibration runs in `addAfterEffect`, i.e. after the app's own frame
     * has been submitted, and gets its own query. Putting it in the same span
     * as the frame would make the two indistinguishable; putting it in a
     * separate rAF would let the browser schedule it somewhere else entirely.
     */
    const stop = addAfterEffect(() => {
      timer.begin()
      calibration.issue()
      timer.end()
      timer.poll(samples)
      for (const sample of samples) gpu.push(sample.ms)
      counted++
      if (counted >= frames) {
        window.clearTimeout(deadline)
        stop()
        void drain(timer, gpu).then(() => resolve(gpu))
      }
      return true
    })

    const deadline = window.setTimeout(
      () => {
        stop()
        reject(new Error('perf: calibration phase did not complete in time'))
      },
      frames * 500 + 5000,
    )
  })
}

/** Poll until the queue is empty or we give up, so late samples are not lost. */
async function drain(timer: GpuTimer | null, into: number[]): Promise<void> {
  if (!timer) return
  const samples: GpuSample[] = []
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => requestAnimationFrame(resolve))
    timer.poll(samples)
    for (const sample of samples) into.push(sample.ms)
    if (samples.length === 0 && i > 3) return
  }
}

function roundSummary(summary: Summary): Summary {
  return {
    n: summary.n,
    p05: round(summary.p05, 3),
    median: round(summary.median, 3),
    p95: round(summary.p95, 3),
    mean: round(summary.mean, 3),
  }
}

function median2(a: number, b: number): number {
  return (a + b) / 2
}

/**
 * The biggest shadow map any light in the scene asks for.
 *
 * Read off the scene rather than hard-coded: the key light's `shadow.mapSize`
 * is a prop in `Scene.tsx` and will change without telling this module. The
 * largest is the one that matters -- it is rendered every frame that
 * `shadowMap.autoUpdate` is true, which is three's default.
 */
function largestShadowMap(scene: Scene): number {
  let largest = 0
  scene.traverse((object) => {
    const light = object as { castShadow?: boolean; shadow?: { mapSize?: { x: number; y: number } } }
    if (light.castShadow !== true || !light.shadow?.mapSize) return
    largest = Math.max(largest, light.shadow.mapSize.x, light.shadow.mapSize.y)
  })
  return largest
}

function readHourParam(): number | null {
  const raw = new URLSearchParams(window.location.search).get('hour')
  if (raw === null) return null
  const value = Number(raw)
  return Number.isFinite(value) ? value : null
}
