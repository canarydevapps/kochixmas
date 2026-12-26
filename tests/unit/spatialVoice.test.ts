/**
 * LEAVING WHILE THE VOICE GRAPH IS STILL STARTING throws nothing.
 *
 * Reported 2026-12-26: one uncaught error from spatialVoice.ts in a live
 * session, message not recorded. `AudioContext.resume()` can stay pending (no
 * gesture yet, or no output device), and closing the context REJECTS it. Every
 * caller starts the graph with `void start()`, so anything that escapes is an
 * uncaught error in the page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SpatialVoice } from '../../src/voice/spatialVoice'

/** As much of a browser AudioContext as start/dispose touch: resume() hangs until settled. */
class FakeContext {
  static last: FakeContext | null = null
  state: 'suspended' | 'running' | 'closed' = 'suspended'
  destination = {}
  #pending: { resolve: () => void; reject: (e: Error) => void }[] = []
  constructor() {
    FakeContext.last = this
  }
  createGain() {
    return { gain: { value: 1 }, connect() {}, disconnect() {} }
  }
  resume(): Promise<void> {
    if (this.state === 'closed') return Promise.reject(new Error('Cannot resume a closed AudioContext.'))
    return new Promise((resolve, reject) => this.#pending.push({ resolve, reject }))
  }
  /** The browser lets it run (or, `running` false, refuses quietly). */
  settle(running: boolean): void {
    if (running) this.state = 'running'
    for (const p of this.#pending.splice(0)) p.resolve()
  }
  refuse(): void {
    for (const p of this.#pending.splice(0)) p.reject(new Error('InvalidStateError'))
  }
  close(): Promise<void> {
    this.state = 'closed'
    this.refuse()
    return Promise.resolve()
  }
}

const listeners = new Map<string, Set<() => void>>()
const armed = (): number => [...listeners.values()].reduce((n, s) => n + s.size, 0)
const gesture = (): void => {
  for (const f of [...(listeners.get('pointerdown') ?? [])]) f()
}
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
const ctx = (): FakeContext => {
  if (!FakeContext.last) throw new Error('no context was made')
  return FakeContext.last
}

const uncaught: unknown[] = []
const onUncaught = (e: unknown): void => void uncaught.push(e)

beforeEach(() => {
  uncaught.length = 0
  listeners.clear()
  FakeContext.last = null
  process.on('unhandledRejection', onUncaught)
  vi.stubGlobal('window', {
    AudioContext: FakeContext,
    addEventListener: (type: string, f: () => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)?.add(f)
    },
    removeEventListener: (type: string, f: () => void) => listeners.get(type)?.delete(f),
  })
})
afterEach(() => {
  process.off('unhandledRejection', onUncaught)
  vi.unstubAllGlobals()
})

describe('SpatialVoice start and dispose', () => {
  it('starts, and reports it is running', async () => {
    const voice = new SpatialVoice()
    const started = voice.start()
    ctx().settle(true)
    expect(await started).toBe(true)
    expect(voice.running).toBe(true)
    expect(armed()).toBe(0)
  })

  it('resolves false, not an error, when the world is left while start() waits', async () => {
    const voice = new SpatialVoice()
    const started = voice.start()
    voice.dispose()
    expect(await started).toBe(false)
    expect(armed()).toBe(0)
  })

  it('swallows a refused resume on a later gesture, and tries again on the next', async () => {
    const voice = new SpatialVoice()
    const started = voice.start()
    ctx().settle(false)
    expect(await started).toBe(false)
    expect(armed()).toBe(2)
    gesture()
    ctx().refuse()
    await flush()
    expect(uncaught).toEqual([])
    expect(armed()).toBe(2)
    gesture()
    ctx().settle(true)
    await flush()
    expect(voice.running).toBe(true)
    expect(armed()).toBe(0)
  })

  it('takes its gesture listeners with it when disposed, even mid-resume', async () => {
    const voice = new SpatialVoice()
    const started = voice.start()
    ctx().settle(false)
    await started
    gesture()
    voice.dispose()
    await flush()
    expect(uncaught).toEqual([])
    expect(armed()).toBe(0)
  })
})
