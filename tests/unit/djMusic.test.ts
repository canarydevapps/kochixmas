import { describe, expect, it } from 'vitest'
import { createDjMusic } from '../../src/audio/djMusic'
import type { AudioEngine } from '../../src/audio/AudioEngine'
import { PA_AXIS, PLACES } from '../../src/audio/site'
import { createBeatClock, DJ_SEED } from '../../src/world/veli/dj/beat'
import { CYCLE_MS, dropTimesBetween, setPositionAt } from '../../src/world/veli/dj/djSet'

/*
 * A Web Audio stand-in that counts what the PA builds, so the scheduler can be
 * run for real in Node: "is anything actually being played, and how loud?"
 */
class Param {
  value: number
  constructor(v = 0) {
    this.value = v
  }
  setValueAtTime(v: number) {
    this.value = v
    return this
  }
  linearRampToValueAtTime(v: number) {
    this.value = v
    return this
  }
  exponentialRampToValueAtTime(v: number) {
    this.value = v
    return this
  }
  setTargetAtTime(v: number) {
    this.value = v
    return this
  }
  cancelScheduledValues() {
    return this
  }
}

class Node {
  connect(n: unknown) {
    return n
  }
  disconnect() {}
}

function fakeContext() {
  const made: Record<string, number> = {}
  const count = (k: string) => (made[k] = (made[k] ?? 0) + 1)
  const ctx = {
    currentTime: 0,
    sampleRate: 48000,
    state: 'running',
    createGain: () => (count('gain'), Object.assign(new Node(), { gain: new Param(1) })),
    createBiquadFilter: () =>
      (count('filter'), Object.assign(new Node(), { type: 'lowpass', frequency: new Param(1000), Q: new Param(1), gain: new Param(0) })),
    createOscillator: () =>
      (count('osc'),
      Object.assign(new Node(), { type: 'sine', frequency: new Param(440), start() {}, stop() {}, onended: null })),
    createBufferSource: () => (count('noise'), Object.assign(new Node(), { buffer: null, start() {}, onended: null })),
    createBuffer: (_c: number, n: number) => ({ duration: n / 48000, getChannelData: () => new Float32Array(n) }),
    createDynamicsCompressor: () =>
      Object.assign(new Node(), { threshold: new Param(), knee: new Param(), ratio: new Param(), attack: new Param(), release: new Param() }),
    createStereoPanner: () => Object.assign(new Node(), { pan: new Param(0) }),
  }
  return { ctx, made }
}

function fakeEngine(ctx: unknown, mix = { music: 0.8, ambience: 0.8, voice: 0.8, muted: false }): AudioEngine {
  return {
    running: true,
    context: ctx,
    busNode: () => new Node(),
    getMix: () => mix,
  } as unknown as AudioEngine
}

/** A listener `d` metres out in front of the PA, facing it. */
function inFront(d: number) {
  return { x: PLACES.pa.x + PA_AXIS[0] * d, z: PLACES.pa.z + PA_AXIS[1] * d, yaw: 0, vx: 0, vz: 0 }
}

function run(d: number, startMs: number, seconds: number, mix?: { music: number; ambience: number; voice: number; muted: boolean }) {
  const { ctx, made } = fakeContext()
  const music = createDjMusic(fakeEngine(ctx, mix))
  let now = startMs
  const clock = createBeatClock(DJ_SEED, { timeline: () => now })
  music.useClock(clock)
  for (let t = 0; t < seconds; t += 1 / 60) {
    now = startMs + t * 1000
    ctx.currentTime = t
    clock.advance(t, 0.2)
    music.update(t * 1000 + 1, inFront(d), 0.2, 0)
  }
  return { stats: music.stats(), made }
}

describe('the PA actually plays', () => {
  const NYE = Date.UTC(2026, 11, 31, 18, 30)

  it('at the barrier: notes are scheduled at a loud, bright level', () => {
    const { stats, made } = run(4, NYE, 10)
    expect(stats.silentBecause).toBe('')
    expect(stats.notes).toBeGreaterThan(100)
    expect(stats.level).toBeGreaterThan(0.7)
    expect(stats.cutoffHz).toBeGreaterThan(8000)
    expect(stats.playing).toBe(setPositionAt(NYE + 10_000).track.title)
    expect(made.osc).toBeGreaterThan(50)
  })

  it('gets quieter walking away, and is silent (and builds nothing) out of range', () => {
    const near = run(10, NYE, 4).stats.level
    const mid = run(60, NYE, 4).stats.level
    const far = run(400, NYE, 4)
    expect(near).toBeGreaterThan(mid)
    expect(mid).toBeGreaterThan(0)
    expect(far.stats.level).toBe(0)
    expect(far.stats.notes).toBe(0)
    expect(far.stats.silentBecause).toMatch(/far/)
  })

  it('says why it is silent when muted', () => {
    const muted = run(4, NYE, 2, { music: 0.8, ambience: 0.8, voice: 0.8, muted: true })
    expect(muted.stats.notes).toBe(0)
    expect(muted.stats.silentBecause).toMatch(/muted/)
  })

  it('a drop is busier than a breakdown', () => {
    const drop = dropTimesBetween(NYE, NYE + CYCLE_MS).find((at) => setPositionAt(at + 1).sectionIndex === 3)!
    const bar = (4 * 60_000) / setPositionAt(drop + 1).bpm
    const onDrop = run(4, drop + 1000, 6).stats.notes
    const inBreak = run(4, drop + 16 * bar + 1000, 6).stats.notes
    expect(onDrop).toBeGreaterThan(inBreak * 1.3)
  })
})
