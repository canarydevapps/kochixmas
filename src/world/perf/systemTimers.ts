/**
 * CPU milliseconds per `useFrame` callback, without asking any module to
 * instrument itself.
 *
 * HOW. react-three-fiber keeps every `useFrame` subscription in
 * `store.getState().internal.subscribers`, each one a `{ ref, priority }` whose
 * `ref.current` is the callback the loop will invoke. We swap each `ref.current`
 * for a wrapper that times the original. The loop reads `ref.current` fresh on
 * every frame, so the swap takes effect immediately and unwinding is just
 * putting the originals back.
 *
 * WHY THIS AND NOT A BROWSER PROFILE. A performance profile gives you a flame
 * graph of minified-ish arrow functions under one `requestAnimationFrame` and
 * leaves you to work out which of eleven systems the 1.1 ms belongs to. This
 * gives a named number per system, every frame, for as long as you want, with
 * about 200 ns of overhead per call -- cheap enough to leave running.
 *
 * NAMING. A `useFrame` callback is nearly always an anonymous arrow, so
 * `fn.name` is empty. The fallback is a snippet of `fn.toString()`, which in a
 * dev build is the module's own source and is instantly recognisable
 * (`stepCrowd(sim, delta)` tells you everything). In a production build it is
 * minified and much less useful -- run attribution against the dev server.
 *
 * WHAT IT MEASURES AND WHAT IT DOES NOT. This is CPU time spent in JavaScript:
 * simulation, matrix writes, uniform updates, `instanceMatrix.needsUpdate`.
 * The GPU work those uniform updates *cause* is not here and cannot be -- see
 * `gpuTimer.ts`. A system can be 0.05 ms of CPU and 4 ms of GPU. Read the two
 * tables together or you will optimise the wrong half.
 *
 * The priority-1 subscriber is special: in this app that is `NightGrade`, and
 * its CPU time therefore includes `renderer.render()` -- the cost of *issuing*
 * every draw call in the frame. That number is the draw-call submission cost,
 * which is a real and important figure, but it is not "the bloom".
 *
 * WHY `refresh()` EXISTS, which is the subtle part. `useFrame` stores the
 * callback through react-three-fiber's `useMutableCallback`, whose effect
 * reassigns `ref.current` whenever the callback's identity changes -- and an
 * inline arrow has a new identity on every render. So ANY React render of a
 * component that calls `useFrame` silently puts the original callback back and
 * the wrapper stops being called.
 *
 * That is not hypothetical here. `App` passes `secondsToMidnight` into
 * `Scene`, and the countdown that produces it ticks once a second, so the
 * whole scene subtree re-renders every second and every wrapper installed by
 * this class is discarded within a second of being installed. The first run of
 * this harness reported 0.00 ms and zero calls for all thirty-five systems,
 * which looked like a measurement and was an artefact.
 *
 * `refresh()` re-wraps anything that has been unwrapped. Calling it once a
 * frame costs a reference comparison per system and makes the table real.
 */

import type { RootStore } from '@react-three/fiber'
import { summarise, type Summary } from './stats.ts'

export type SystemTiming = {
  /** Best-effort name -- see the header. */
  label: string
  /** The `useFrame` priority. 0 is a normal system; >0 owns the render loop. */
  priority: number
  /** Milliseconds spent in this callback, summarised over the run. */
  cpu: Summary
  /** How many frames it was called on. Below the run length means it bailed. */
  calls: number
}

type Slot = {
  label: string
  priority: number
  /** The callback we are timing. Re-read whenever React swaps it out. */
  original: (...args: never[]) => unknown
  /** Our wrapper, kept so `refresh()` can tell whether it is still installed. */
  wrapper: (...args: never[]) => unknown
  ref: { current: unknown }
  samples: number[]
}

/**
 * Wraps every current `useFrame` subscriber. Subscriptions added AFTER this is
 * created are not wrapped -- call it once the scene has settled, which in
 * practice means a second or two after the canvas appears.
 */
export class SystemTimers {
  private readonly slots: Slot[] = []
  private readonly store: RootStore
  private installed = false

  constructor(store: RootStore) {
    this.store = store
  }

  install(): void {
    if (this.installed) return
    this.installed = true
    const { subscribers } = this.store.getState().internal
    subscribers.forEach((subscription, index) => {
      const ref = subscription.ref as { current: unknown }
      const original = ref.current
      if (typeof original !== 'function') return
      const slot: Slot = {
        label: labelOf(original as (...args: never[]) => unknown, subscription.priority, index),
        priority: subscription.priority,
        original: original as (...args: never[]) => unknown,
        wrapper: noop,
        ref: ref as { current: unknown },
        samples: [],
      }
      slot.wrapper = (...args: never[]): unknown => {
        const start = performance.now()
        try {
          return slot.original(...args)
        } finally {
          slot.samples.push(performance.now() - start)
        }
      }
      this.slots.push(slot)
      ref.current = slot.wrapper
    })
  }

  /**
   * Re-wrap anything React has unwrapped since the last call. Cheap: one
   * identity comparison per system. Call it once a frame -- see the header for
   * why not doing so produced a table of zeroes.
   */
  refresh(): void {
    if (!this.installed) return
    for (const slot of this.slots) {
      const current = slot.ref.current
      if (current === slot.wrapper) continue
      if (typeof current !== 'function') continue
      this.refreshCount++
      // React has put a NEW callback in place, which may be a new closure over
      // new props. Time that one from now on, not the stale one we captured.
      slot.original = current as (...args: never[]) => unknown
      slot.ref.current = slot.wrapper
    }
  }

  /** Throw away collected samples without unwrapping. */
  reset(): void {
    for (const slot of this.slots) slot.samples.length = 0
  }

  report(): SystemTiming[] {
    return this.slots
      .map((slot) => ({
        label: slot.label,
        priority: slot.priority,
        cpu: summarise(slot.samples),
        calls: slot.samples.length,
      }))
      .sort((a, b) => b.cpu.median - a.cpu.median)
  }

  /** Total median CPU across every system, ms. */
  totalMedian(): number {
    let total = 0
    for (const slot of this.slots) total += summarise(slot.samples).median
    return total
  }

  /** How many times React has replaced a wrapped callback. */
  refreshCount = 0

  /** Put the original callbacks back. Always do this when you are done. */
  uninstall(): void {
    if (!this.installed) return
    for (const slot of this.slots) slot.ref.current = slot.original
    this.slots.length = 0
    this.installed = false
  }
}

/** Placeholder until the real wrapper closes over its own slot. */
function noop(): void {}

function labelOf(fn: (...args: never[]) => unknown, priority: number, index: number): string {
  if (fn.name.length > 0 && fn.name !== 'anonymous') {
    return `${fn.name} (p${priority})`
  }
  // The body of a dev-build arrow is the module's own source. Strip the
  // parameter list and the braces, collapse whitespace, keep the first clause:
  // enough to recognise, short enough for a table.
  const source = fn
    .toString()
    .replace(/^[^=]*=>\s*\{?/, '')
    .replace(/^\s*function[^{]*\{/, '')
    .replace(/\s+/g, ' ')
    .trim()
  const snippet = source.slice(0, 72)
  return snippet.length > 0 ? `#${index} p${priority}: ${snippet}` : `#${index} (p${priority})`
}
