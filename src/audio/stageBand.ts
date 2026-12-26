import { STAGE_DEPTH } from '../world/stage/audienceZones'
import { STAGE_SITE_YAW, stageSiteToWorld } from '../world/stage/site'
import { serverNow } from '../net/serverClock'
import type { AudioEngine } from './AudioEngine'
import { createRng } from './dsp'
import { SOURCES } from './sources'
import {
  attenuation,
  clamp,
  dbToGain,
  distanceCutoffHz,
  occlusionCutoffHz,
  occlusionDb,
  panFor,
  rampParam,
  relativeDirection,
  type ListenerPose,
} from './spatial'
import {
  STAGE_BAND_BEATS_PER_BAR,
  STAGE_BAND_BPM,
  STAGE_BAND_STEPS,
  bandPositionAtBar,
  degreeSemitones,
  stageBandBeatsAt,
  type BandPosition,
} from './stageBandScore'

/**
 * THE BAND STAGE'S LIVE BAND — the smaller stage with the singer, drummer,
 * keyboard and guitar (NOT the big DJ stage: that is djMusic.ts). The score,
 * the form and the timing are in stageBandScore.ts; this is the player.
 *
 * STREAMED, NOT PRE-RENDERED. A 150 s stereo buffer is ~53 MB of float PCM at
 * 44.1 kHz, rendered at start-up whether or not anybody walks over to the
 * stage. A lookahead scheduler like the DJ's costs nothing out of range and a
 * few dozen short-lived nodes a second in range. Every note is 2-5 nodes with
 * explicit start/stop times, disconnected from its own `onended`.
 *
 * ONE CHAIN, ONE POINT. Every note is summed, lightly compressed and
 * spatialised once, from the middle of the deck's front edge (between the two
 * flown PA hangs), with `SOURCES.band_stage`'s reach: full inside 15 m, the
 * engine's -6 dB per doubling, silent at 75 m. Behind the deck it is 6 dB down.
 *
 * It obeys the same gates as everything on the music bus: nothing before the
 * audio unlock (`engine.running`), nothing when muted or with the music
 * slider at zero, and the bus itself carries the slider.
 */

/** Seconds of notes scheduled ahead of the clock. */
const LOOKAHEAD = 0.25
/** Steps of slip before the scheduler jumps the grid forward instead. */
const MAX_SLIP = 32

/** Where the band's PA radiates from, world metres: the deck's front edge, centre. */
export const STAGE_BAND_SPEAKER: { readonly x: number; readonly z: number } = (() => {
  const [x, z] = stageSiteToWorld(STAGE_DEPTH / 2, 0)
  return { x, z }
})()

/** The deck's forward (downstage) axis in world x/z. */
export const STAGE_BAND_AXIS: readonly [number, number] = [Math.sin(STAGE_SITE_YAW), Math.cos(STAGE_SITE_YAW)]

/**
 * How loud the band is at a world point, linear, before the music slider.
 * Pure, for the tests: the engine's own distance law over `SOURCES.band_stage`
 * plus directivity (6 dB down behind the deck).
 */
export function stageBandLevelAt(x: number, z: number): number {
  const def = SOURCES.band_stage
  const dx = x - STAGE_BAND_SPEAKER.x
  const dz = z - STAGE_BAND_SPEAKER.z
  const dist = Math.hypot(dx, dz)
  const facing = dist < 1e-3 ? 1 : (dx * STAGE_BAND_AXIS[0] + dz * STAGE_BAND_AXIS[1]) / dist
  // Anywhere in front of the deck's line is in the PA's throw; behind it the
  // level eases down to half (-6 dB) straight behind the stage.
  const behind = facing < 0 ? 1 + 0.5 * clamp(facing, -1, 0) : 1
  return attenuation(dist, def.near, def.far) * def.gain * behind
}

export interface StageBandStats {
  readonly notes: number
  readonly nodesLive: number
  /** Linear gain it is heard at, 0 when not scheduling. */
  readonly level: number
  readonly cutoffHz: number
  readonly distance: number
  /** 'verse 3/16' and the like, '' when silent. */
  readonly section: string
  readonly silentBecause: string
}

export interface StageBand {
  readonly update: (nowMs: number, listener: ListenerPose, occlusion: number) => void
  readonly stop: () => void
  readonly stats: () => StageBandStats
}

/** D2, the bass's D. */
const BASS_D = 73.42
/** D3, the keys' D. */
const KEYS_D = 146.83
/** D5, the flute's D. */
const LEAD_D = 587.33

const hz = (base: number, semis: number): number => base * Math.pow(2, semis / 12)

/* Sixteenth-step patterns, 16 per bar. */
const KICK = [1, 0, 0, 0, 0, 0, 0, 0.7, 0, 0, 0.85, 0, 0, 0, 0, 0]
const KICK_CHORUS = [1, 0, 0, 0, 0, 0, 0, 0.7, 0.8, 0, 0.85, 0, 0, 0, 0, 0]
const SNARE = [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0.25]
/** The hand drum's strokes: 0 none, 1 open "na", 2 bass "ge". */
const TABLA = [2, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0]
/** Bass: [step, semitones above the chord root, length in steps]. */
const BASS_LINE: readonly (readonly [number, number, number])[] = [
  [0, 0, 3],
  [3, 0, 1],
  [6, 12, 2],
  [10, 0, 2],
  [12, 7, 2],
  [14, 5, 2],
]

export function createStageBand(engine: AudioEngine): StageBand {
  const def = SOURCES.band_stage

  let ctx: AudioContext | null = null
  let input: GainNode | null = null
  let lowpass: BiquadFilterNode | null = null
  let level: GainNode | null = null
  let panner: StereoPannerNode | null = null
  let noise: AudioBuffer | null = null

  let nextStep = 0
  let scheduling = false
  let notes = 0
  let nodesLive = 0
  let lastLevel = 0
  let lastCutoff = 18000
  let lastDist = Infinity
  let section = ''
  let silentBecause = 'not started'

  function ensureChain(): boolean {
    if (input) return true
    const c = engine.context
    const bus = engine.busNode('music')
    if (!c || !bus) return false
    ctx = c

    const sum = c.createGain()
    sum.gain.value = 0.7
    // A live band is compressed far less than a DJ set: just enough to glue.
    const glue = c.createDynamicsCompressor()
    glue.threshold.value = -18
    glue.knee.value = 10
    glue.ratio.value = 2.5
    glue.attack.value = 0.01
    glue.release.value = 0.2
    const makeup = c.createGain()
    makeup.gain.value = 1.3
    const lp = c.createBiquadFilter()
    lp.type = 'lowpass'
    lp.Q.value = 0.7071
    lp.frequency.value = 18000
    const lv = c.createGain()
    lv.gain.value = 0
    const pan = c.createStereoPanner()

    sum.connect(glue)
    glue.connect(makeup)
    makeup.connect(lp)
    lp.connect(lv)
    lv.connect(pan)
    pan.connect(bus)

    input = sum
    lowpass = lp
    level = lv
    panner = pan

    const n = c.createBuffer(1, Math.floor(c.sampleRate), c.sampleRate)
    const data = n.getChannelData(0)
    const rng = createRng(0xba4d)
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

  /** One oscillator note with an envelope; optional filter; optional vibrato. */
  function tone(
    when: number,
    duration: number,
    freq: number,
    peak: number,
    type: OscillatorType,
    opts: {
      attack?: number
      release?: number
      endHz?: number
      cutoff?: number
      q?: number
      filter?: BiquadFilterType
      vibratoHz?: number
      vibratoCents?: number
      sustain?: boolean
    } = {},
  ): void {
    const c = ctx
    const dest = input
    if (!c || !dest || !(peak > 0) || !(freq > 0)) return
    const attack = Math.max(0.002, opts.attack ?? 0.004)
    const release = opts.release ?? duration
    const osc = c.createOscillator()
    osc.type = type
    osc.frequency.setValueAtTime(freq, when)
    if (opts.endHz !== undefined) osc.frequency.exponentialRampToValueAtTime(opts.endHz, when + duration * 0.8)
    const g = c.createGain()
    g.gain.setValueAtTime(0.0001, when)
    g.gain.linearRampToValueAtTime(peak, when + attack)
    if (opts.sustain) {
      // Held notes (flute, voice, pads): level, then a short tail.
      g.gain.setValueAtTime(peak, when + Math.max(attack, duration - 0.08))
      g.gain.exponentialRampToValueAtTime(0.0001, when + duration + 0.12)
    } else {
      g.gain.exponentialRampToValueAtTime(0.0001, when + release)
    }
    const nodes: AudioNode[] = [osc, g]
    let head: AudioNode = osc
    if (opts.cutoff !== undefined) {
      const f = c.createBiquadFilter()
      f.type = opts.filter ?? 'lowpass'
      f.Q.value = opts.q ?? 0.8
      f.frequency.value = opts.cutoff
      head.connect(f)
      head = f
      nodes.push(f)
    }
    head.connect(g)
    if (opts.vibratoHz !== undefined) {
      // A slow LFO on the pitch, coming in after the attack, like a player's.
      const lfo = c.createOscillator()
      lfo.frequency.value = opts.vibratoHz
      const depth = c.createGain()
      const cents = opts.vibratoCents ?? 18
      depth.gain.setValueAtTime(0, when)
      depth.gain.linearRampToValueAtTime(freq * (Math.pow(2, cents / 1200) - 1), when + Math.min(0.35, duration))
      lfo.connect(depth)
      depth.connect(osc.frequency)
      lfo.start(when)
      lfo.stop(when + duration + 0.2)
      nodes.push(lfo, depth)
    }
    g.connect(dest)
    const end = when + (opts.sustain ? duration + 0.14 : release + 0.02)
    osc.start(when)
    osc.stop(end)
    nodesLive += nodes.length
    notes++
    osc.onended = () => dispose(nodes)
  }

  /** A noise hit through one filter. Three nodes, self-disposing. */
  function hit(when: number, duration: number, freq: number, peak: number, kind: BiquadFilterType, q = 0.9): void {
    const c = ctx
    const dest = input
    const buffer = noise
    if (!c || !dest || !buffer || !(peak > 0)) return
    const len = Math.min(duration + 0.05, buffer.duration - 0.01)
    const src = c.createBufferSource()
    src.buffer = buffer
    const f = c.createBiquadFilter()
    f.type = kind
    f.frequency.value = freq
    f.Q.value = q
    const g = c.createGain()
    g.gain.setValueAtTime(0.0001, when)
    g.gain.linearRampToValueAtTime(peak, when + 0.002)
    g.gain.exponentialRampToValueAtTime(0.0001, when + duration)
    src.connect(f)
    f.connect(g)
    g.connect(dest)
    src.start(when, Math.random() * Math.max(0, buffer.duration - len - 0.01), len)
    nodesLive += 3
    notes++
    src.onended = () => dispose([src, f, g])
  }

  /* ---------------------------------------------------- the instruments --- */

  const kick = (when: number, v: number) => tone(when, 0.32, 120, 0.9 * v, 'sine', { endHz: 48 })
  const snare = (when: number, v: number) => {
    hit(when, 0.16 + 0.06 * v, 2200, 0.45 * v, 'bandpass', 0.7)
    tone(when, 0.1, 190, 0.3 * v, 'triangle', { endHz: 160 })
  }
  const hat = (when: number, v: number, open: boolean) =>
    hit(when, open ? 0.28 : 0.045, 8500, 0.16 * v, 'highpass', 0.7)
  const tom = (when: number, freq: number, v: number) => tone(when, 0.3, freq, 0.55 * v, 'sine', { endHz: freq * 0.7 })
  const crash = (when: number) => hit(when, 1.6, 6000, 0.22, 'highpass', 0.5)
  /** The hand drum: a ringing skin with a pitch bend ("ge"), or a bright rim ("na"). */
  const tabla = (when: number, stroke: number, v: number) => {
    if (stroke === 2) tone(when, 0.35, 110, 0.4 * v, 'sine', { endHz: 140 })
    else {
      tone(when, 0.16, 620, 0.16 * v, 'sine', { endHz: 600 })
      hit(when, 0.03, 3500, 0.12 * v, 'bandpass', 2)
    }
  }
  const bass = (when: number, freq: number, len: number) =>
    tone(when, len, freq, 0.5, 'sawtooth', { attack: 0.006, release: len * 0.95, cutoff: 520, q: 1.2 })
  /** Electric piano: a sine with a little bell on top. */
  const keys = (when: number, freq: number, len: number, v: number) => {
    tone(when, len, freq, 0.12 * v, 'sine', { attack: 0.004, release: len * 1.1 })
    tone(when, Math.min(len, 0.4), freq * 2, 0.03 * v, 'triangle', { attack: 0.002, release: 0.35 })
  }
  /** Bamboo flute: a near-sine, breathy attack, vibrato. */
  const flute = (when: number, freq: number, len: number) => {
    tone(when, len, freq, 0.18, 'triangle', {
      attack: 0.06,
      sustain: true,
      cutoff: 2400,
      vibratoHz: 5.2,
      vibratoCents: 22,
    })
    hit(when, Math.min(0.18, len), freq * 2, 0.05, 'bandpass', 3)
  }
  /** A sung "aah": a buzz through the vowel's two formants. */
  const voice = (when: number, freq: number, len: number) => {
    tone(when, len, freq, 0.15, 'sawtooth', {
      attack: 0.05,
      sustain: true,
      cutoff: 800,
      q: 4,
      filter: 'bandpass',
      vibratoHz: 5.6,
      vibratoCents: 30,
    })
    tone(when, len, freq, 0.07, 'sawtooth', {
      attack: 0.05,
      sustain: true,
      cutoff: 1250,
      q: 5,
      filter: 'bandpass',
      vibratoHz: 5.6,
      vibratoCents: 30,
    })
  }

  /* ------------------------------------------------------- the arranger --- */

  function scheduleStep(step: number, when: number, secondsPerStep: number): void {
    const bar = Math.floor(step / STAGE_BAND_STEPS)
    const s = ((step % STAGE_BAND_STEPS) + STAGE_BAND_STEPS) % STAGE_BAND_STEPS
    const pos: BandPosition = bandPositionAtBar(bar)
    const kind = pos.section.kind
    const fill = pos.lastBar && kind !== 'intro' && s >= 12
    if (s === 0) section = `${kind} ${pos.bar + 1}/${pos.section.bars}`

    // --- drums --------------------------------------------------------------
    if (kind !== 'intro') {
      if (s === 0 && pos.bar === 0) crash(when)
      if (fill) {
        // Four toms down the kit into the next section.
        tom(when, [220, 180, 140, 110][s - 12] ?? 110, 0.9)
      } else {
        const kickPat = kind === 'chorus' ? KICK_CHORUS : KICK
        const k = kickPat[s] ?? 0
        if (k > 0) kick(when, k)
        const sn = SNARE[s] ?? 0
        if (sn > 0) snare(when, sn)
        const sixteenths = kind === 'chorus' || kind === 'break'
        if (s % 2 === 0 || sixteenths) hat(when, s % 4 === 0 ? 1 : s % 2 === 0 ? 0.7 : 0.4, kind === 'chorus' && s === 14)
      }
    }
    const t = TABLA[s] ?? 0
    if (t > 0) tabla(when, t, kind === 'intro' ? 0.6 : kind === 'break' ? 1.1 : 0.75)

    // --- bass ----------------------------------------------------------------
    if (kind !== 'intro') {
      for (const [at, semis, len] of BASS_LINE) {
        if (at !== s) continue
        if (fill && at >= 12) continue
        const root = pos.chord.root > 7 ? pos.chord.root - 12 : pos.chord.root
        bass(when, hz(BASS_D, root + semis), len * secondsPerStep)
      }
    }

    // --- keys ----------------------------------------------------------------
    const third = pos.chord.minor ? 3 : 4
    const voicing = [0, third, 7]
    const keysRoot = pos.chord.root
    if (kind === 'intro' || kind === 'chorus' || kind === 'outro') {
      // Held chords, struck on the bar.
      if (s === 0) for (const v of voicing) keys(when, hz(KEYS_D, keysRoot + v), secondsPerStep * 16, kind === 'chorus' ? 1 : 0.8)
      if (kind === 'chorus' && s === 8) for (const v of voicing) keys(when, hz(KEYS_D, keysRoot + v + 12), secondsPerStep * 6, 0.5)
    } else if (s === 0 || s === 6 || s === 10) {
      // Off-beat stabs, the verse's push.
      for (const v of voicing) keys(when, hz(KEYS_D, keysRoot + v), secondsPerStep * (s === 0 ? 5 : 3), 0.85)
    }

    // --- lead ----------------------------------------------------------------
    let eighth = 0
    for (const [degree, length] of pos.lead) {
      if (eighth * 2 === s && degree !== null) {
        const freq = hz(LEAD_D, degreeSemitones(degree))
        const len = length * 2 * secondsPerStep
        if (kind === 'chorus') voice(when, freq / 2, len)
        else flute(when, freq, len)
      }
      eighth += length
    }
  }

  function silence(reason: string): void {
    silentBecause = reason
    section = ''
    scheduling = false
    lastLevel = 0
    if (ctx && level) rampParam(level.gain, 0, ctx.currentTime, 0.12)
  }

  return {
    update(_nowMs, listener, occlusion) {
      if (!engine.running) return silence('sound is off: press "Turn on sound"')
      const mix = engine.getMix()
      if (mix.muted) return silence('muted: press the speaker button')
      if (mix.music <= 0.0005) return silence('the music slider is at zero')

      const sp = STAGE_BAND_SPEAKER
      const rel = relativeDirection(listener, sp.x, sp.z)
      lastDist = rel.dist
      const gain = stageBandLevelAt(listener.x, listener.z)
      if (!(gain > 0.0008)) return silence('too far from the band stage')
      if (!ensureChain() || !ctx || !level || !lowpass || !panner) return
      silentBecause = ''

      const now = ctx.currentTime
      const occluded = clamp(occlusion, 0, 1)
      const wet = gain * dbToGain(occlusionDb(occluded))
      const open = distanceCutoffHz(rel.dist, def.far, {
        bassOnlyBeyond: def.bassOnlyBeyond,
        bassHz: def.bassHz,
        forward: rel.forward,
      })
      const cutoff = clamp(occlusionCutoffHz(occluded, open), 80, 20000)
      rampParam(level.gain, wet, now, 0.12)
      rampParam(lowpass.frequency, cutoff, now, 0.12)
      rampParam(panner.pan, panFor(listener, sp.x, sp.z, def.near), now, 0.1)
      lastLevel = wet
      lastCutoff = cutoff

      // --- the grid, on the world clock ----------------------------------
      const stepsPerBeat = STAGE_BAND_STEPS / STAGE_BAND_BEATS_PER_BAR
      const secondsPerStep = 60 / STAGE_BAND_BPM / stepsPerBeat
      const steps = stageBandBeatsAt(serverNow()) * stepsPerBeat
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
      silence('the band is off')
    },

    stats: () => ({
      notes,
      nodesLive,
      level: lastLevel,
      cutoffHz: lastCutoff,
      distance: lastDist,
      section: silentBecause ? '' : section,
      silentBecause,
    }),
  }
}
