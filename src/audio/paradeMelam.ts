import { serverNow } from '../net/serverClock'
import { melamPositionAt, melamSecondsAt } from '../world/parade/column'
import { MELAM_SOUND } from '../world/parade/config'
import type { AudioEngine } from './AudioEngine'
import { createRng } from './dsp'
import {
  attenuation,
  clamp,
  distanceCutoffHz,
  panFor,
  rampParam,
  relativeDirection,
  type ListenerPose,
} from './spatial'

/**
 * THE CARNIVAL PARADE'S CHENDA MELAM — an original, synthesised rhythm that
 * walks with the drummers (src/world/parade). Nothing recorded, nothing
 * borrowed: every stroke is an oscillator or filtered noise made here.
 *
 *   chenda (valam thala)  the stick on the bright right-hand skin: a hard,
 *                         crackling "ta" — a short band of noise plus a
 *                         tight, high skin ring — in rolling sixteenths with
 *                         the accents of a panchari-like cycle, and a fast
 *                         roll into every fourth bar.
 *   chenda (bass)         the low "dhom" of the bass drummers on the beat.
 *   ilathalam             the heavy bronze cymbals: two inharmonic partials
 *                         over a ringing noise band, open on the beat, closed
 *                         ("chik") on the off-beats.
 *   kuzhal                the double reed: a buzzy sawtooth through a nasal
 *                         band-pass, with a player's vibrato, on a short
 *                         original phrase in a pentatonic mode.
 *
 * MOVING, SPATIAL, AND ONLY WHILE THE PARADE IS ON. The source point is the
 * middle of the drummers (`melamPositionAt`), recomputed every update from the
 * shared clock; the level is the engine's own distance law, full inside
 * `MELAM_SOUND.near` and silent at `far` (70 m). The rhythm is counted from
 * the parade's own start, so every client hears the same stroke at the same
 * moment the drummers' arms come down.
 *
 * Same gates as everything on the music bus: nothing before the audio unlock,
 * nothing muted or with the music slider at zero, and it schedules nothing at
 * all while out of earshot.
 */

/** Seconds of strokes scheduled ahead of the clock. */
const LOOKAHEAD = 0.22
/** Steps of slip before the scheduler jumps forward instead of catching up. */
const MAX_SLIP = 32
/** Sixteenths per bar. */
const STEPS = 16

/** How loud the melam is at `dist` metres from the drummers, linear, before the slider. */
export function melamLevelAt(dist: number): number {
  return attenuation(dist, MELAM_SOUND.near, MELAM_SOUND.far) * MELAM_SOUND.gain
}

/* Accents of the right-hand chenda over one bar of sixteenths (0 = rest). */
const CHENDA = [1, 0.45, 0.7, 0.45, 0.9, 0.45, 0.65, 0.5, 1, 0.45, 0.7, 0.55, 0.85, 0.5, 0.95, 0.6]
/** The bass drums: beats 1, the "and" of 2, 3 and 4. */
const DHOM = [1, 0, 0, 0, 0, 0, 0.7, 0, 0.9, 0, 0, 0, 0.8, 0, 0.6, 0]
/** Kuzhal phrase, four bars: [step in the 64-step phrase, semitones above D, length in steps]. */
const KUZHAL: readonly (readonly [number, number, number])[] = [
  [0, 7, 6], [6, 9, 2], [8, 12, 8],
  [16, 9, 4], [20, 7, 4], [24, 4, 8],
  [32, 7, 4], [36, 9, 4], [40, 12, 4], [44, 14, 4],
  [48, 12, 6], [54, 9, 2], [56, 7, 8],
]
/** D5: the kuzhal's tonic. */
const REED_D = 587.33

export interface MelamStats {
  readonly strokes: number
  readonly nodesLive: number
  readonly level: number
  readonly distance: number
  readonly silentBecause: string
}

export interface ParadeMelam {
  readonly update: (nowMs: number, listener: ListenerPose) => void
  readonly stop: () => void
  readonly stats: () => MelamStats
}

export function createParadeMelam(engine: AudioEngine): ParadeMelam {
  let ctx: AudioContext | null = null
  let input: GainNode | null = null
  let lowpass: BiquadFilterNode | null = null
  let level: GainNode | null = null
  let panner: StereoPannerNode | null = null
  let noise: AudioBuffer | null = null

  let nextStep = 0
  let scheduling = false
  let strokes = 0
  let nodesLive = 0
  let lastLevel = 0
  let lastDist = Infinity
  let silentBecause = 'not started'
  const where = { x: 0, z: 0 }

  function ensureChain(): boolean {
    if (input) return true
    const c = engine.context
    const bus = engine.busNode('music')
    if (!c || !bus) return false
    ctx = c
    const sum = c.createGain()
    sum.gain.value = 0.75
    // Drums in the open are loud and peaky; a little glue keeps the cymbals
    // from poking through the master limiter.
    const glue = c.createDynamicsCompressor()
    glue.threshold.value = -16
    glue.knee.value = 8
    glue.ratio.value = 3
    glue.attack.value = 0.004
    glue.release.value = 0.18
    const lp = c.createBiquadFilter()
    lp.type = 'lowpass'
    lp.Q.value = 0.7071
    lp.frequency.value = 18000
    const lv = c.createGain()
    lv.gain.value = 0
    const pan = c.createStereoPanner()
    sum.connect(glue)
    glue.connect(lp)
    lp.connect(lv)
    lv.connect(pan)
    pan.connect(bus)
    input = sum
    lowpass = lp
    level = lv
    panner = pan
    const n = c.createBuffer(1, Math.floor(c.sampleRate), c.sampleRate)
    const data = n.getChannelData(0)
    const rng = createRng(0xc4e7da)
    for (let i = 0; i < data.length; i++) data[i] = rng() * 2 - 1
    noise = n
    return true
  }

  function dispose(nodes: readonly AudioNode[]): void {
    for (const node of nodes) {
      try {
        node.disconnect()
      } catch {
        // Already gone.
      }
    }
    nodesLive -= nodes.length
  }

  /** A pitched skin or partial: sine/triangle/saw with a decay. */
  function tone(when: number, dur: number, freq: number, peak: number, type: OscillatorType, endHz?: number, bandHz?: number, q = 1): void {
    const c = ctx
    const dest = input
    if (!c || !dest || !(peak > 0)) return
    const osc = c.createOscillator()
    osc.type = type
    osc.frequency.setValueAtTime(freq, when)
    if (endHz !== undefined) osc.frequency.exponentialRampToValueAtTime(endHz, when + dur * 0.7)
    const g = c.createGain()
    g.gain.setValueAtTime(0.0001, when)
    g.gain.linearRampToValueAtTime(peak, when + 0.003)
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur)
    const nodes: AudioNode[] = [osc, g]
    let head: AudioNode = osc
    if (bandHz !== undefined) {
      const f = c.createBiquadFilter()
      f.type = 'bandpass'
      f.frequency.value = bandHz
      f.Q.value = q
      head.connect(f)
      head = f
      nodes.push(f)
    }
    head.connect(g)
    g.connect(dest)
    osc.start(when)
    osc.stop(when + dur + 0.02)
    nodesLive += nodes.length
    strokes++
    osc.onended = () => dispose(nodes)
  }

  /** A noise burst through one filter. */
  function hit(when: number, dur: number, freq: number, peak: number, kind: BiquadFilterType, q = 1): void {
    const c = ctx
    const dest = input
    const buffer = noise
    if (!c || !dest || !buffer || !(peak > 0)) return
    const len = Math.min(dur + 0.05, buffer.duration - 0.01)
    const src = c.createBufferSource()
    src.buffer = buffer
    const f = c.createBiquadFilter()
    f.type = kind
    f.frequency.value = freq
    f.Q.value = q
    const g = c.createGain()
    g.gain.setValueAtTime(0.0001, when)
    g.gain.linearRampToValueAtTime(peak, when + 0.0015)
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur)
    src.connect(f)
    f.connect(g)
    g.connect(dest)
    src.start(when, Math.random() * Math.max(0, buffer.duration - len - 0.01), len)
    nodesLive += 3
    strokes++
    src.onended = () => dispose([src, f, g])
  }

  /* ------------------------------------------------------ instruments --- */

  /** The stick on the right-hand chenda skin: crack plus a tight high ring. */
  const ta = (when: number, v: number) => {
    hit(when, 0.07 + 0.03 * v, 2600, 0.5 * v, 'bandpass', 1.4)
    hit(when, 0.025, 6500, 0.22 * v, 'highpass', 0.8)
    tone(when, 0.09, 720 + 60 * v, 0.12 * v, 'triangle', 610)
  }
  /** The bass chenda: a deep thump with a short skin buzz. */
  const dhom = (when: number, v: number) => {
    tone(when, 0.38, 118, 0.75 * v, 'sine', 62)
    hit(when, 0.06, 420, 0.16 * v, 'bandpass', 1.2)
  }
  /** Ilathalam: two inharmonic bronze partials over a noise band. */
  const thalam = (when: number, open: boolean, v: number) => {
    const d = open ? 0.55 : 0.08
    tone(when, d, 3150, 0.05 * v, 'sine')
    tone(when, d * 0.8, 4730, 0.035 * v, 'sine')
    hit(when, d, 7200, (open ? 0.2 : 0.12) * v, 'bandpass', 0.9)
  }
  /** Kuzhal: nasal buzz with vibrato. */
  const kuzhal = (when: number, freq: number, dur: number) => {
    const c = ctx
    const dest = input
    if (!c || !dest) return
    const osc = c.createOscillator()
    osc.type = 'sawtooth'
    osc.frequency.setValueAtTime(freq * 0.985, when)
    osc.frequency.linearRampToValueAtTime(freq, when + 0.06)
    const lfo = c.createOscillator()
    lfo.frequency.value = 5.8
    const depth = c.createGain()
    depth.gain.setValueAtTime(0, when)
    depth.gain.linearRampToValueAtTime(freq * 0.012, when + Math.min(0.3, dur))
    lfo.connect(depth)
    depth.connect(osc.frequency)
    const f = c.createBiquadFilter()
    f.type = 'bandpass'
    f.frequency.value = freq * 2.2
    f.Q.value = 2.2
    const g = c.createGain()
    g.gain.setValueAtTime(0.0001, when)
    g.gain.linearRampToValueAtTime(0.13, when + 0.04)
    g.gain.setValueAtTime(0.13, when + Math.max(0.05, dur - 0.06))
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur + 0.1)
    osc.connect(f)
    f.connect(g)
    g.connect(dest)
    osc.start(when)
    lfo.start(when)
    osc.stop(when + dur + 0.14)
    lfo.stop(when + dur + 0.14)
    const nodes: AudioNode[] = [osc, lfo, depth, f, g]
    nodesLive += nodes.length
    strokes++
    osc.onended = () => dispose(nodes)
  }

  function scheduleStep(step: number, when: number, secondsPerStep: number): void {
    const s = ((step % STEPS) + STEPS) % STEPS
    const bar = Math.floor(step / STEPS)
    // Every fourth bar the right hands roll: thirty-seconds into the next "1".
    const roll = bar % 4 === 3 && s >= 8
    const swell = 0.85 + 0.15 * Math.sin(bar * 0.7)
    const v = CHENDA[s] * swell
    ta(when, v)
    if (roll) ta(when + secondsPerStep / 2, 0.55 + 0.04 * (s - 8))
    const d = DHOM[s]
    if (d > 0) dhom(when, d)
    if (s % 4 === 0) thalam(when, true, s === 0 ? 1 : 0.8)
    else if (s % 4 === 2) thalam(when, false, 0.8)
    // The reed plays its four-bar phrase, rests for four, and comes back.
    const phrase = step % (STEPS * 8)
    if (phrase < STEPS * 4) {
      for (const [at, semis, len] of KUZHAL) {
        if (at === phrase) kuzhal(when, REED_D * Math.pow(2, semis / 12) / 2, len * secondsPerStep)
      }
    }
  }

  function silence(reason: string): void {
    silentBecause = reason
    scheduling = false
    lastLevel = 0
    if (ctx && level) rampParam(level.gain, 0, ctx.currentTime, 0.15)
  }

  return {
    update(_nowMs, listener) {
      const serverMs = serverNow()
      if (!engine.running) return silence('sound is off')
      const mix = engine.getMix()
      if (mix.muted) return silence('muted')
      if (mix.music <= 0.0005) return silence('the music slider is at zero')
      const at = melamPositionAt(serverMs, where)
      const elapsed = melamSecondsAt(serverMs)
      if (at === null || elapsed === null) return silence('no parade on')
      const rel = relativeDirection(listener, at.x, at.z)
      lastDist = rel.dist
      const gain = melamLevelAt(rel.dist)
      if (!(gain > 0.0008)) return silence('too far from the parade')
      if (!ensureChain() || !ctx || !level || !lowpass || !panner) return
      silentBecause = ''

      const now = ctx.currentTime
      const cutoff = clamp(
        distanceCutoffHz(rel.dist, MELAM_SOUND.far, {
          bassOnlyBeyond: MELAM_SOUND.bassOnlyBeyond,
          bassHz: MELAM_SOUND.bassHz,
          forward: rel.forward,
        }),
        120,
        20000,
      )
      rampParam(level.gain, gain, now, 0.12)
      rampParam(lowpass.frequency, cutoff, now, 0.12)
      rampParam(panner.pan, panFor(listener, at.x, at.z, MELAM_SOUND.near), now, 0.1)
      lastLevel = gain

      const secondsPerStep = 60 / MELAM_SOUND.bpm / 4
      const steps = elapsed / secondsPerStep
      if (!scheduling || nextStep < steps - MAX_SLIP || nextStep > steps + MAX_SLIP) {
        nextStep = Math.ceil(steps)
        scheduling = true
      }
      const horizon = now + LOOKAHEAD
      let guard = 0
      while (guard++ < 64) {
        const when = now + (nextStep - steps) * secondsPerStep
        if (when > horizon) break
        scheduleStep(nextStep, Math.max(when, now + 0.005), secondsPerStep)
        nextStep++
      }
    },
    stop() {
      silence('stopped')
    },
    stats: () => ({ strokes, nodesLive, level: lastLevel, distance: lastDist, silentBecause }),
  }
}
