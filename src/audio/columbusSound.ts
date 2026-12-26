import { serverNow } from '../net/serverClock'
import { COLUMBUS_RIDE, U_DIR, ARM } from '../world/columbus/site'
import {
  OMEGA,
  TURNS_PER_CYCLE,
  cycleOf,
  cycleStartMs,
  swingAt,
  createSwingSample,
  turnAmplitude,
  turnTime,
} from '../world/columbus/motion'
import { MAX_SWING } from '../world/columbus/site'
import type { AudioEngine } from './AudioEngine'
import { createRng } from './dsp'
import { attenuation, clamp, panFor, rampParam, type ListenerPose } from './spatial'

/**
 * THE COLUMBUS RIDE'S SOUND, synthesised, nothing downloaded:
 *
 *   creak   a deep wooden-and-steel groan at each END of every swing, as the
 *           boat stops and turns: a low sawtooth through a resonant band with
 *           a stick-slip flutter, from the axle; louder the higher the swing.
 *   whoosh  wind past the hull at the BOTTOM of every swing: filtered noise
 *           whose level and brightness follow the boat's speed, from the boat.
 *   whoa    a soft crowd "whoa" at the high PEAKS (amplitude past 55 degrees):
 *           a handful of voices gliding up and down through two vowel
 *           formants, from the end of the boat that went up.
 *
 * Every event comes off the shared clock (`world/columbus/motion.ts`), so it
 * lands on the swing everybody sees: the turning points are scheduled a little
 * ahead, at their exact times. Proximity falloff over COLUMBUS_SOUND (full
 * inside `near`, silent at `far`), panned by where the source is. It obeys the
 * same gates as the rest: nothing before the audio unlock, nothing muted, and
 * it rides the effects bus, which follows the ambience slider.
 */

export const COLUMBUS_SOUND = {
  /** Full level within this many metres of the ride. */
  near: 14,
  /** Silent beyond this. */
  far: 95,
  creak: 0.5,
  whoosh: 0.34,
  whoa: 0.2,
} as const

/** Seconds ahead events are scheduled. */
const LOOKAHEAD = 0.35
/** A "whoa" only at peaks past this. */
export const WHOA_FROM = (55 * Math.PI) / 180

export type ColumbusSoundEvent = { kind: 'creak' | 'whoa'; atMs: number; level: number; turn: number; u: number }

/**
 * The ride's creaks and whoas whose time falls in [fromMs, toMs), in order.
 * Pure, for the tests and the scheduler: level 0..1 by the swing's height.
 */
export function columbusSoundEvents(fromMs: number, toMs: number): ColumbusSoundEvent[] {
  const out: ColumbusSoundEvent[] = []
  if (!(toMs > fromMs)) return out
  for (let c = cycleOf(fromMs); cycleStartMs(c) < toMs; c += 1) {
    const start = cycleStartMs(c)
    for (let k = 0; k < TURNS_PER_CYCLE; k += 1) {
      const at = start + turnTime(k) * 1000
      if (at < fromMs || at >= toMs) continue
      const amp = turnAmplitude(k)
      const level = amp / MAX_SWING
      if (level < 0.12) continue
      // Even turns are at +u (the first swing goes toward +u), odd at -u.
      const u = (k % 2 === 0 ? 1 : -1) * ARM * Math.sin(amp)
      out.push({ kind: 'creak', atMs: at, level, turn: k, u })
      if (amp >= WHOA_FROM) out.push({ kind: 'whoa', atMs: at - 150, level, turn: k, u })
    }
  }
  out.sort((a, b) => a.atMs - b.atMs)
  return out
}

/** How loud the wind past the hull is at `nowMs`, 0..1 (before distance): the boat's speed, squared. */
export function whooshLevel(nowMs: number): number {
  swingAt(nowMs, probe)
  const k = clamp(Math.abs(probe.omega) / OMEGA_MAX, 0, 1)
  return k * k
}

/** The boat's fastest turn, rad/s. */
const OMEGA_MAX = MAX_SWING * OMEGA

const probe = createSwingSample()

/** The ride's level at a listener, linear, before the slider. */
export function columbusLevelAt(x: number, z: number): number {
  return attenuation(Math.hypot(x - COLUMBUS_RIDE.x, z - COLUMBUS_RIDE.z), COLUMBUS_SOUND.near, COLUMBUS_SOUND.far)
}

export interface ColumbusSoundStats {
  creaks: number
  whoas: number
  whoosh: number
  silentBecause: string
}

export interface ColumbusSound {
  /** `nowMs` is the caller's clock and unused: the ride runs on `serverNow()`. */
  readonly update: (nowMs: number, listener: ListenerPose) => void
  readonly stop: () => void
  readonly stats: () => ColumbusSoundStats
}

export function createColumbusSound(engine: AudioEngine): ColumbusSound {
  let ctx: AudioContext | null = null
  let out: GainNode | null = null
  let noise: AudioBuffer | null = null
  let wind: AudioBufferSourceNode | null = null
  let windBand: BiquadFilterNode | null = null
  let windGain: GainNode | null = null
  let windPan: StereoPannerNode | null = null
  /** Scheduled up to this shared-clock ms. */
  let scheduledTo = Number.NaN
  let creaks = 0
  let whoas = 0
  let whoosh = 0
  let silentBecause = 'not started'
  const rng = createRng(0xc01b)

  function ensure(): boolean {
    if (out) return true
    const c = engine.context
    const bus = engine.busNode('sfx')
    if (!c || !bus) return false
    ctx = c
    const g = c.createGain()
    g.gain.value = 1
    g.connect(bus)
    out = g
    const n = c.createBuffer(1, Math.floor(c.sampleRate * 2), c.sampleRate)
    const d = n.getChannelData(0)
    // Pinkish noise: a running average takes the hiss off the top.
    let last = 0
    for (let i = 0; i < d.length; i++) {
      last = last * 0.82 + (rng() * 2 - 1) * 0.18
      d[i] = last * 2.6
    }
    noise = n
    return true
  }

  function startWind(): void {
    if (!ctx || !out || !noise || wind) return
    const src = ctx.createBufferSource()
    src.buffer = noise
    src.loop = true
    const band = ctx.createBiquadFilter()
    band.type = 'bandpass'
    band.Q.value = 0.8
    band.frequency.value = 400
    const g = ctx.createGain()
    g.gain.value = 0
    const pan = ctx.createStereoPanner()
    src.connect(band)
    band.connect(g)
    g.connect(pan)
    pan.connect(out)
    src.start()
    wind = src
    windBand = band
    windGain = g
    windPan = pan
  }

  function stopWind(): void {
    if (!wind) return
    try {
      wind.stop()
    } catch {
      // Already stopped.
    }
    for (const node of [wind, windBand, windGain, windPan]) {
      try {
        node?.disconnect()
      } catch {
        // Already gone.
      }
    }
    wind = null
    windBand = null
    windGain = null
    windPan = null
  }

  function sourceXZ(u: number): [number, number] {
    return [COLUMBUS_RIDE.x + u * U_DIR[0], COLUMBUS_RIDE.z + u * U_DIR[1]]
  }

  function playCreak(when: number, level: number, pan: number): void {
    if (!ctx || !out) return
    const c = ctx
    const osc = c.createOscillator()
    osc.type = 'sawtooth'
    const f0 = 46 + rng() * 14
    osc.frequency.setValueAtTime(f0, when)
    osc.frequency.linearRampToValueAtTime(f0 * 0.82, when + 0.75)
    const band = c.createBiquadFilter()
    band.type = 'bandpass'
    band.Q.value = 7
    band.frequency.setValueAtTime(520 + rng() * 120, when)
    band.frequency.exponentialRampToValueAtTime(260, when + 0.8)
    // Stick-slip: the groan stutters at 18-28 Hz.
    const flutter = c.createGain()
    flutter.gain.value = 0.55
    const lfo = c.createOscillator()
    lfo.type = 'square'
    lfo.frequency.value = 18 + rng() * 10
    const depth = c.createGain()
    depth.gain.value = 0.45
    lfo.connect(depth)
    depth.connect(flutter.gain)
    const env = c.createGain()
    env.gain.setValueAtTime(0, when)
    env.gain.linearRampToValueAtTime(level, when + 0.09)
    env.gain.setTargetAtTime(0, when + 0.35, 0.18)
    const p = c.createStereoPanner()
    p.pan.value = pan
    osc.connect(band)
    band.connect(flutter)
    flutter.connect(env)
    env.connect(p)
    p.connect(out)
    const end = when + 1.3
    osc.start(when)
    lfo.start(when)
    osc.stop(end)
    lfo.stop(end)
    osc.onended = () => {
      for (const node of [osc, band, flutter, lfo, depth, env, p]) {
        try {
          node.disconnect()
        } catch {
          // Already gone.
        }
      }
    }
    creaks++
  }

  function playWhoa(when: number, level: number, pan: number): void {
    if (!ctx || !out) return
    const c = ctx
    const sum = c.createGain()
    sum.gain.value = 1
    // Two vowel formants, "oh" opening toward "ah".
    const f1 = c.createBiquadFilter()
    f1.type = 'bandpass'
    f1.Q.value = 5
    f1.frequency.setValueAtTime(520, when)
    f1.frequency.linearRampToValueAtTime(720, when + 0.55)
    const f2 = c.createBiquadFilter()
    f2.type = 'bandpass'
    f2.Q.value = 6
    f2.frequency.setValueAtTime(900, when)
    f2.frequency.linearRampToValueAtTime(1150, when + 0.55)
    const env = c.createGain()
    env.gain.setValueAtTime(0, when)
    env.gain.linearRampToValueAtTime(level, when + 0.22)
    env.gain.setTargetAtTime(0, when + 0.6, 0.22)
    const p = c.createStereoPanner()
    p.pan.value = pan
    sum.connect(f1)
    sum.connect(f2)
    f1.connect(env)
    f2.connect(env)
    env.connect(p)
    p.connect(out)
    const voices: OscillatorNode[] = []
    const end = when + 1.6
    for (let v = 0; v < 5; v++) {
      const o = c.createOscillator()
      o.type = 'sawtooth'
      const base = 150 + rng() * 170
      // Up as the boat stops at the top, down as it falls away.
      o.frequency.setValueAtTime(base, when)
      o.frequency.linearRampToValueAtTime(base * 1.22, when + 0.35)
      o.frequency.linearRampToValueAtTime(base * 0.86, when + 1.0)
      const g = c.createGain()
      g.gain.value = 0.16
      o.connect(g)
      g.connect(sum)
      o.start(when + rng() * 0.08)
      o.stop(end)
      voices.push(o)
      o.onended = () => {
        try {
          o.disconnect()
          g.disconnect()
        } catch {
          // Already gone.
        }
      }
    }
    voices[0].addEventListener('ended', () => {
      for (const node of [sum, f1, f2, env, p]) {
        try {
          node.disconnect()
        } catch {
          // Already gone.
        }
      }
    })
    whoas++
  }

  function silence(reason: string): void {
    silentBecause = reason
    whoosh = 0
    scheduledTo = Number.NaN
    if (ctx && windGain) rampParam(windGain.gain, 0, ctx.currentTime, 0.15)
  }

  return {
    update(_nowMs, listener) {
      if (!engine.running) return silence('sound is off')
      const mix = engine.getMix()
      if (mix.muted) return silence('muted')
      if (mix.ambience <= 0.0005) return silence('the ambience slider is at zero')
      const near = columbusLevelAt(listener.x, listener.z)
      if (!(near > 0.002)) {
        silence('too far from the Columbus')
        stopWind()
        return
      }
      if (!ensure() || !ctx) return
      silentBecause = ''
      startWind()
      const now = ctx.currentTime
      // The shared clock, not the caller's: the swing everybody sees.
      const clockNow = serverNow()

      // The wind past the hull, from the boat's middle.
      whoosh = whooshLevel(clockNow)
      const speed = Math.sqrt(whoosh)
      const boatU = (ARM - 0.5) * Math.sin(probe.angle)
      const [bx, bz] = sourceXZ(boatU)
      if (windGain && windBand && windPan) {
        const lvl = attenuation(Math.hypot(listener.x - bx, listener.z - bz), COLUMBUS_SOUND.near, COLUMBUS_SOUND.far)
        rampParam(windGain.gain, COLUMBUS_SOUND.whoosh * whoosh * lvl, now, 0.06)
        rampParam(windBand.frequency, 260 + 1100 * speed, now, 0.08)
        rampParam(windPan.pan, panFor(listener, bx, bz, COLUMBUS_SOUND.near), now, 0.1)
      }

      // The creaks and whoas, scheduled a little ahead at their exact times.
      const from = Number.isFinite(scheduledTo) && scheduledTo > clockNow - 500 ? scheduledTo : clockNow
      const to = clockNow + LOOKAHEAD * 1000
      if (to > from) {
        for (const e of columbusSoundEvents(from, to)) {
          const when = now + Math.max(0.005, (e.atMs - clockNow) / 1000)
          if (e.kind === 'creak') {
            // From the axle, high on the A-frame.
            const [ax, az] = sourceXZ(0)
            const lvl = attenuation(Math.hypot(listener.x - ax, listener.z - az), COLUMBUS_SOUND.near, COLUMBUS_SOUND.far)
            playCreak(when, COLUMBUS_SOUND.creak * (0.35 + 0.65 * e.level) * lvl, panFor(listener, ax, az, COLUMBUS_SOUND.near))
          } else {
            const [wx, wz] = sourceXZ(e.u)
            const lvl = attenuation(Math.hypot(listener.x - wx, listener.z - wz), COLUMBUS_SOUND.near, COLUMBUS_SOUND.far)
            playWhoa(when, COLUMBUS_SOUND.whoa * e.level * lvl, panFor(listener, wx, wz, COLUMBUS_SOUND.near))
          }
        }
        scheduledTo = to
      }
    },

    stop() {
      silence('stopped')
      stopWind()
    },

    stats: () => ({ creaks, whoas, whoosh, silentBecause }),
  }
}
