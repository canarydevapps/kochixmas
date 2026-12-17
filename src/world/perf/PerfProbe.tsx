/**
 * The mounted form of the harness: a live readout, and a `measure()` you can
 * call from the console without having to find the renderer first.
 *
 * MOUNT IT INSIDE THE `<Canvas>`, anywhere:
 *
 *     import PerfProbe from './perf/PerfProbe'
 *     ...
 *     <PerfProbe />
 *
 * It renders no geometry, adds no draw call and claims no render priority, so
 * it cannot change what it is measuring except by the fraction of a millisecond
 * of its own bookkeeping.
 *
 * THE READOUT IS A PLAIN DOM OVERLAY, not `drei/Html` and not a canvas
 * texture. Both of those would add real cost to the frame -- `Html` reprojects
 * every frame, a texture is an upload -- and a performance tool that costs
 * performance tells you about itself instead of about the scene. A fixed
 * `<div>` outside the canvas costs the compositor nothing we care about.
 *
 * It is off unless you ask for it: add `?perf=1` to the URL, or pass `show`.
 * Nothing about it should ever reach a visitor at the festival.
 */

import { useStore } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import type { WebGLRenderer } from 'three'
import { GpuTimer, type GpuSample } from './gpuTimer.ts'
import { runPerfProbe, type PerfReport, type ProbeOptions } from './probe.ts'
import { formatReport } from './format.ts'
import { summarise } from './stats.ts'

export type PerfProbeProps = {
  /** Force the readout on or off. Defaults to whether `?perf=1` is present. */
  show?: boolean
  /** How often the readout refreshes, ms. Cheap, but 60 Hz would be pointless. */
  intervalMs?: number
}

/** What `window.__perf` offers once this is mounted. */
export type PerfConsoleApi = {
  /** Run a full measurement. Logs and returns the formatted text. */
  measure: (options?: ProbeOptions) => Promise<string>
  /** The last run's raw numbers, for arithmetic. */
  last: () => PerfReport | null
}

declare global {
  interface Window {
    __perf?: PerfConsoleApi
  }
}

export default function PerfProbe({ show, intervalMs = 500 }: PerfProbeProps): null {
  const store = useStore()
  const lastReport = useRef<PerfReport | null>(null)

  // The console handle goes in whether or not the readout is visible: `?perf=1`
  // controls the overlay, not the ability to measure.
  useEffect(() => {
    const api: PerfConsoleApi = {
      measure: async (options?: ProbeOptions) => {
        const report = await runPerfProbe(store, options)
        lastReport.current = report
        const text = formatReport(report)
        console.log(text)
        return text
      },
      last: () => lastReport.current,
    }
    window.__perf = api
    return () => {
      if (window.__perf === api) delete window.__perf
    }
  }, [store])

  const visible = show ?? new URLSearchParams(window.location.search).has('perf')

  useEffect(() => {
    if (!visible) return
    const renderer = store.getState().gl as WebGLRenderer
    const gl = renderer.getContext()
    const timer =
      typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext
        ? new GpuTimer(gl)
        : null

    const element = document.createElement('div')
    element.style.cssText = [
      'position:fixed',
      'top:8px',
      'left:8px',
      'z-index:9999',
      'font:11px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace',
      'color:#d8f3ff',
      'background:rgba(4,9,18,0.82)',
      'padding:6px 9px',
      'border-radius:6px',
      'white-space:pre',
      'pointer-events:none',
    ].join(';')
    document.body.appendChild(element)

    /*
     * `info.render` is reset by three on every `render()` call and the bloom
     * chain renders five times a frame, so owning the reset is the only way
     * the count below is a frame total rather than the last composite draw.
     */
    const previousAutoReset = renderer.info.autoReset
    renderer.info.autoReset = false

    const gpuSamples: number[] = []
    const cpuSamples: number[] = []
    const intervals: number[] = []
    const scratch: GpuSample[] = []
    let frameStart = 0
    let last = performance.now()
    let calls = 0
    let triangles = 0
    let running = true

    const openFrame = (): void => {
      if (!running) return
      frameStart = performance.now()
      renderer.info.reset()
      timer?.begin()
      requestAnimationFrame(closeFrame)
    }

    /*
     * A second `requestAnimationFrame` rather than `addAfterEffect`: the probe
     * in `probe.ts` owns the global effect list while it runs, and two
     * consumers of it would interleave their GPU queries. Our own rAF is
     * registered after react-three-fiber's loop callback, so it lands after
     * the frame has been submitted, which is what we need.
     */
    const closeFrame = (): void => {
      if (!running) return
      timer?.end()
      const now = performance.now()
      cpuSamples.push(now - frameStart)
      intervals.push(now - last)
      last = now
      calls = renderer.info.render.calls
      triangles = renderer.info.render.triangles
      if (timer) {
        timer.poll(scratch)
        for (const sample of scratch) gpuSamples.push(sample.ms)
      }
      trim(gpuSamples)
      trim(cpuSamples)
      trim(intervals)
      requestAnimationFrame(openFrame)
    }

    requestAnimationFrame(openFrame)

    const paint = window.setInterval(() => {
      const gpu = summarise(gpuSamples)
      const cpu = summarise(cpuSamples)
      const interval = summarise(intervals)
      element.textContent = [
        `gpu   ${fixed(gpu.median)} ms  p95 ${fixed(gpu.p95)}${
          timer?.available === true ? '' : '   (no timer ext)'
        }`,
        `cpu   ${fixed(cpu.median)} ms  p95 ${fixed(cpu.p95)}`,
        `frame ${fixed(interval.median)} ms  vsync-capped`,
        `${calls} calls  ${triangles.toLocaleString()} tris`,
        '__perf.measure() for the full run',
      ].join('\n')
    }, intervalMs)

    return () => {
      running = false
      window.clearInterval(paint)
      timer?.dispose()
      renderer.info.autoReset = previousAutoReset
      element.remove()
    }
  }, [store, visible, intervalMs])

  return null
}

/** Keep the rolling window to four seconds of frames. */
function trim(samples: number[]): void {
  if (samples.length > 240) samples.splice(0, samples.length - 240)
}

function fixed(value: number): string {
  return value.toFixed(2).padStart(6)
}
