import { createBeatClock, DJ_SEED, type BeatClock } from '../world/veli/dj/beat'
import { currentPlayback, markTrackFailed } from '../world/veli/dj/djMedia'
import { PLAYLIST_CROSSFADE, trackBeats, type DjTrack } from '../world/veli/dj/djPlaylist'
import { createOnsetFollower, writeSongPulse } from '../world/veli/dj/djPulse'
import { setBeatInfo, SET_TRACKS, type SectionKind, type SetTrack } from '../world/veli/dj/djSet'
import { serverNow } from '../net/serverClock'
import type { AudioEngine } from './AudioEngine'
import { createRng } from './dsp'
import { PA_AXIS, PLACES, acrossWaterTilt } from './site'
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
  smoothstep,
  type ListenerPose,
} from './spatial'

/**
 * THE PA — the big stage's sound: an original, synthesised festival DJ set
 * with a Kerala flavour, or the owner's own licensed songs from
 * public/media/dj/playlist.json, through one spatial chain.
 *
 * THE SET (world/veli/dj/djSet.ts). Six original tracks, ~2.7 minutes each,
 * every one intro / groove / build / DROP / break / build / DROP / outro, laid
 * on the WORLD clock (`serverNow`) so the whole room hears the same drop. The
 * instruments are all made here, from oscillators and one buffer of noise:
 *
 *   kick        a pitch-dropping sine and a click, four on the floor
 *   bass        a filtered saw: offbeat in the groove, rolling 16ths on drops
 *   chenda      the Kerala temple drum's stick crack: band-passed noise and a
 *               ringing skin tone, in 3+3+2 groupings, rolling into the drops
 *   thavil      the barrel drum's deep "dhom" and its stick
 *   ilathalam   bronze hand cymbals: three inharmonic squares, high-passed
 *   clap, snare roll, riser, crash, sub boom, a raga-flavoured lead riff
 *   (Mayamalavagowla, Mohanam, Kharaharapriya, Hanumatodi), a pad in the break,
 *   and a crowd cheer (noise and "woo" glides) on every drop.
 *   On some drops the MC shouts "Kochi! Happy New Year!" through the browser's
 *   own speech synthesiser, only when you are close to the stage.
 *
 * NOTHING IS A RECORDING, and nothing imitates any real song.
 *
 * ONE CHAIN. Every note is summed, glued by a compressor and spatialised once
 * (distance, directivity, occlusion, the water), so walking in feels like
 * arriving at a PA rather than at a set of sources.
 *
 * NODE BUDGET. Every note is 2-5 nodes with explicit start/stop times,
 * disconnected from its own `onended`. Nothing is created while the PA is
 * inaudible (out of range, slider at zero, muted).
 */

/** Seconds of notes scheduled ahead of the clock. */
const LOOKAHEAD = 0.25
/** Beats of slip before we give up catching the grid up and jump it forward. */
const MAX_SLIP = 8
/** Seconds a playlist song crossfades into the next. */
const CROSSFADE = PLAYLIST_CROSSFADE
/** Seconds a song may drift off the world clock before it is re-seeked. */
const MAX_DRIFT = 0.35
/** The MC only shouts to people this close to the PA, metres. */
const MC_RANGE = 75

export interface MusicBeat {
  readonly beats: number
  readonly bpm: number
  readonly beatIndex: number
  readonly energy: number
  readonly drop: boolean
  readonly build: boolean
  readonly section?: string
}

export interface MusicStats {
  /** Notes scheduled since the page loaded. */
  readonly notes: number
  /** AudioNodes currently alive inside the PA. */
  readonly nodesLive: number
  /** Linear gain the PA is being heard at, 0 when it is not scheduling. */
  readonly level: number
  /** Low-pass cutoff in Hz: this is the "muffled from behind the tree" number. */
  readonly cutoffHz: number
  readonly bpm: number
  /** What is playing: a set track's title, a playlist song's, or ''. */
  readonly playing: string
  /** The set's section, 'song' for a playlist song, '' when silent. */
  readonly section: string
  /** Distance from the listener to the PA, metres. */
  readonly distance: number
  /** Why it is silent, when it is: '' when playing. */
  readonly silentBecause: string
}

export interface DjMusic {
  /**
   * Advance the set. `nowMs` is the same `performance.now()` the engine's own
   * tick is given. `phase` is 0 early in the evening and 1 at the peak.
   * `occlusion` is 0..1 from the engine's probe. Cheap when inaudible.
   */
  readonly update: (nowMs: number, listener: ListenerPose, phase: number, occlusion: number) => void
  /** Hand over the DJ rig's own clock so the kick lands on the light flash. */
  readonly useClock: (clock: BeatClock | null) => void
  readonly stop: () => void
  readonly stats: () => MusicStats
}

/**
 * How loud the PA is at a spot, linear, before the mix's music slider: the
 * distance law (full inside `near`, 1/r out to `far`), directivity (the stacks
 * throw at the dance floor) and the water. `facing` is the cosine between the
 * PA's axis and the direction to the listener. Pure, for the tests.
 *
 * The evening adds a little (0.85 -> 1.0) but the stage is LOUD all day: the
 * set runs whenever anybody is there to hear it.
 */
export function paLevel(dist: number, facing: number, waterDb: number, phase: number): number {
  const def = SOURCES.dj_stage
  const reach = attenuation(dist, def.near, def.far)
  const front = 0.5 + 0.5 * clamp(facing, -1, 1)
  const directGain = 0.45 + 0.55 * front
  return reach * def.gain * directGain * dbToGain(waterDb) * (0.85 + 0.15 * clamp(phase, 0, 1))
}

/** Bass lift as you walk in, dB: +9 at the barricade, nothing past 70 m. */
export function paShelfDb(dist: number): number {
  return 9 * smoothstep(70, SOURCES.dj_stage.near, dist)
}

/** A tiny integer hash -> 0..1, so every pattern is the same in every browser. */
function hash01(n: number): number {
  let x = (n | 0) ^ 0x9e3779b9
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b)
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35)
  x ^= x >>> 16
  return (x >>> 0) / 4294967296
}

/** Chenda strokes in a bar of 16ths: a 3+3+2 / 3+3+2 grouping. */
const CHENDA_ACCENTS = [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0]
/** Thavil: deep strokes on 1 and the "and" of 2, stick on the 4-and. */
const THAVIL_DHOM = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0]
const THAVIL_STICK = [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1]

function noteHz(track: SetTrack, degree: number, octave: number): number {
  const n = track.scale.length
  const d = ((degree % n) + n) % n
  const oct = Math.floor(degree / n) + octave
  return track.rootHz * Math.pow(2, ((track.scale[d] ?? 0) + 12 * oct) / 12)
}

export type DjMusicOptions = {
  /** The world clock, ms; serverNow() unless a test drives it. */
  readonly worldNow?: () => number
}

export function createDjMusic(engine: AudioEngine, options: DjMusicOptions = {}): DjMusic {
  const def = SOURCES.dj_stage
  const worldNow = options.worldNow ?? serverNow

  let ctx: AudioContext | null = null
  let input: GainNode | null = null
  let shelf: BiquadFilterNode | null = null
  let lowpass: BiquadFilterNode | null = null
  let level: GainNode | null = null
  let panner: StereoPannerNode | null = null
  let noise: AudioBuffer | null = null

  let ownClock: BeatClock | null = null
  let clock: BeatClock | null = null
  let nextBeat = 0
  let scheduling = false
  let notes = 0
  let nodesLive = 0
  let lastLevel = 0
  let lastCutoff = 18000
  let lastBpm = 0
  let lastDist = Infinity
  let playing = ''
  let section = ''
  let silentBecause = 'not started'
  let lastMs = 0
  let ownElapsed = 0
  /** The cycle beat the MC last shouted on, so he says it once a drop. */
  let mcBeat = -1

  /* ------------------------------------------------------ the playlist --- */

  /*
   * Two players, so one song can crossfade into the next. Each has its own
   * MediaElementSource and fade gain into the same chain, so distance,
   * occlusion, the water, the music slider and mute all apply. An analyser on
   * the pair measures the kick for songs without a `bpm` (djPulse.ts).
   */
  type Deck = { el: HTMLAudioElement; fade: GainNode; track: DjTrack | null; slot: number }
  const decks: Deck[] = []
  let liveDeck = -1
  let songBus: GainNode | null = null
  let analyser: AnalyserNode | null = null
  let spectrum: Uint8Array<ArrayBuffer> | null = null
  const onsets = createOnsetFollower()

  function makeDeck(): Deck | null {
    if (!ctx || !songBus || typeof Audio === 'undefined') return null
    const el = new Audio()
    el.crossOrigin = 'anonymous'
    el.preload = 'auto'
    const fade = ctx.createGain()
    fade.gain.value = 0
    try {
      const src = ctx.createMediaElementSource(el)
      src.connect(fade)
      fade.connect(songBus)
    } catch {
      return null
    }
    const deck: Deck = { el, fade, track: null, slot: -1 }
    // No `onended` hand-over: the world clock moves the list on (djMedia).
    el.onerror = () => {
      if (deck.track && decks[liveDeck] === deck) markTrackFailed(deck.track)
    }
    return deck
  }

  function stopSong(): void {
    for (const d of decks) if (!d.el.paused) d.el.pause()
    clock?.setTempo(null)
  }

  /** True while a playlist song is the PA's programme this frame. */
  function driveSong(nowMs: number, dt: number): boolean {
    // WHAT and WHERE come from the world clock, the same for every visitor.
    const at = currentPlayback(worldNow())
    const track = at?.track ?? null
    if (!at || !track || !ctx || !input) {
      if (liveDeck >= 0) {
        stopSong()
        for (const d of decks) {
          d.track = null
          d.slot = -1
        }
        liveDeck = -1
      }
      return false
    }
    if (!songBus) {
      songBus = ctx.createGain()
      songBus.connect(input)
      analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      analyser.smoothingTimeConstant = 0.2
      songBus.connect(analyser)
      spectrum = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount))
    }
    while (decks.length < 2) {
      const d = makeDeck()
      if (!d) return false
      decks.push(d)
    }
    const now = ctx.currentTime
    const live = decks[liveDeck]
    if (!live || live.track !== track || live.slot !== at.slot) {
      // A new turn: load it on the idle deck, at the world's second, and
      // crossfade (a one-song list crossfades into its own start).
      const nextIndex = liveDeck === 0 ? 1 : 0
      const next = decks[nextIndex]
      if (!next) return false
      next.track = track
      next.slot = at.slot
      if (!next.el.paused) next.el.pause()
      next.el.src = track.audio
      next.el.currentTime = at.seconds
      next.fade.gain.cancelScheduledValues(now)
      next.fade.gain.setValueAtTime(0.0001, now)
      next.fade.gain.linearRampToValueAtTime(1, now + (live ? CROSSFADE : 0.05))
      if (live) {
        const old = live
        old.fade.gain.cancelScheduledValues(now)
        old.fade.gain.setValueAtTime(old.fade.gain.value, now)
        old.fade.gain.linearRampToValueAtTime(0.0001, now + CROSSFADE)
        window.setTimeout(() => {
          if (decks[liveDeck] !== old) old.el.pause()
        }, CROSSFADE * 1000 + 100)
      }
      liveDeck = nextIndex
    }
    const deck = decks[liveDeck]
    if (!deck) return false
    if (deck.el.paused) {
      // Starting, or back in earshot after a pause: rejoin the world's second.
      if (Math.abs(deck.el.currentTime - at.seconds) > MAX_DRIFT) deck.el.currentTime = at.seconds
      void deck.el.play().catch(() => {})
    } else if (deck.el.readyState >= 1 && !deck.el.seeking && Math.abs(deck.el.currentTime - at.seconds) > MAX_DRIFT) {
      // Drifted (a stall, a backgrounded tab, a clock correction): re-seek.
      deck.el.currentTime = at.seconds
    }
    playing = track.title
    section = 'song'

    // The song's own kick, for the lights when it has no bpm.
    if (analyser && spectrum) {
      analyser.getByteFrequencyData(spectrum)
      // Bins below ~150 Hz.
      const top = Math.max(2, Math.round((150 / (ctx.sampleRate / 2)) * spectrum.length))
      let sum = 0
      for (let i = 1; i < top; i++) sum += spectrum[i] ?? 0
      const energy = sum / (top - 1) / 255
      const o = onsets(energy, dt)
      if (!deck.el.paused) writeSongPulse(o.punch, o.level, nowMs)
    }

    if (clock) {
      clock.setTempo(track.bpm)
      const at = trackBeats(track, deck.el.currentTime)
      if (at !== null && !deck.el.paused) clock.follow(at)
    }
    return true
  }

  /* --------------------------------------------------------- the chain --- */

  function ensureChain(): boolean {
    if (input) return true
    const c = engine.context
    const bus = engine.busNode('music')
    if (!c || !bus) return false
    ctx = c

    const sum = c.createGain()
    sum.gain.value = 0.8

    // Glue: a festival PA is compressed hard. Makes it loud and punchy
    // without the master limiter having to grab every kick.
    const glue = c.createDynamicsCompressor()
    glue.threshold.value = -16
    glue.knee.value = 8
    glue.ratio.value = 4
    glue.attack.value = 0.006
    glue.release.value = 0.14
    const makeup = c.createGain()
    makeup.gain.value = 1.6

    const sh = c.createBiquadFilter()
    sh.type = 'lowshelf'
    sh.frequency.value = 110
    sh.gain.value = 0

    const lp = c.createBiquadFilter()
    lp.type = 'lowpass'
    lp.Q.value = 0.7071
    lp.frequency.value = 18000

    const lv = c.createGain()
    lv.gain.value = 0

    const pan = c.createStereoPanner()

    sum.connect(glue)
    glue.connect(makeup)
    makeup.connect(sh)
    sh.connect(lp)
    lp.connect(lv)
    lv.connect(pan)
    pan.connect(bus)

    input = sum
    shelf = sh
    lowpass = lp
    level = lv
    panner = pan

    // Two seconds of white noise, shared by every hit for the life of the page.
    const n = c.createBuffer(1, Math.floor(c.sampleRate * 2), c.sampleRate)
    const data = n.getChannelData(0)
    const nrng = createRng(0x9a75)
    for (let i = 0; i < data.length; i++) data[i] = nrng() * 2 - 1
    noise = n
    return true
  }

  function dispose(nodes: AudioNode[], count: number): void {
    nodesLive -= count
    for (const node of nodes) {
      try {
        node.disconnect()
      } catch {
        /* already torn down */
      }
    }
  }

  /**
   * One oscillator voice: osc -> (filter) -> gain. Pitch can glide from `hz`
   * to `endHz` over `glide` seconds; the filter can sweep from `cutoff` down
   * to `cutoffEnd`.
   */
  function voice(
    when: number,
    duration: number,
    hz: number,
    type: OscillatorType,
    peak: number,
    attack: number,
    opts: { endHz?: number; glide?: number; cutoff?: number; cutoffEnd?: number; q?: number; filter?: BiquadFilterType } = {},
  ): void {
    const c = ctx
    const dest = input
    if (!c || !dest || !(peak > 0) || !(hz > 0)) return
    const osc = c.createOscillator()
    osc.type = type
    osc.frequency.setValueAtTime(hz, when)
    if (opts.endHz !== undefined && opts.endHz > 0) {
      osc.frequency.exponentialRampToValueAtTime(opts.endHz, when + (opts.glide ?? duration * 0.85))
    }
    const g = c.createGain()
    g.gain.setValueAtTime(0.0001, when)
    g.gain.linearRampToValueAtTime(peak, when + Math.max(0.001, attack))
    g.gain.exponentialRampToValueAtTime(0.0001, when + duration)
    const nodes: AudioNode[] = [osc, g]
    if (opts.cutoff !== undefined) {
      const f = c.createBiquadFilter()
      f.type = opts.filter ?? 'lowpass'
      f.Q.value = opts.q ?? 1
      f.frequency.setValueAtTime(opts.cutoff, when)
      if (opts.cutoffEnd !== undefined) f.frequency.exponentialRampToValueAtTime(opts.cutoffEnd, when + duration)
      osc.connect(f)
      f.connect(g)
      nodes.push(f)
    } else {
      osc.connect(g)
    }
    g.connect(dest)
    osc.start(when)
    osc.stop(when + duration + 0.02)
    nodesLive += nodes.length
    notes++
    osc.onended = () => dispose(nodes, nodes.length)
  }

  /** A noise hit through one filter. Three nodes, self-disposing. */
  function hit(
    when: number,
    duration: number,
    hz: number,
    peak: number,
    kind: BiquadFilterType,
    opts: { sweepTo?: number; q?: number; attack?: number } = {},
  ): void {
    const c = ctx
    const dest = input
    const buffer = noise
    if (!c || !dest || !buffer || !(peak > 0)) return
    const len = Math.min(duration + 0.05, buffer.duration - 0.01)
    const src = c.createBufferSource()
    src.buffer = buffer
    const offset = Math.random() * Math.max(0, buffer.duration - len - 0.01)
    const filter = c.createBiquadFilter()
    filter.type = kind
    filter.frequency.setValueAtTime(hz, when)
    if (opts.sweepTo !== undefined) filter.frequency.exponentialRampToValueAtTime(opts.sweepTo, when + duration)
    filter.Q.value = opts.q ?? (kind === 'bandpass' ? 1.2 : 0.7071)
    const g = c.createGain()
    g.gain.setValueAtTime(0.0001, when)
    g.gain.linearRampToValueAtTime(peak, when + (opts.attack ?? 0.002))
    g.gain.exponentialRampToValueAtTime(0.0001, when + duration)
    src.connect(filter)
    filter.connect(g)
    g.connect(dest)
    src.start(when, offset, len)
    nodesLive += 3
    notes++
    src.onended = () => dispose([src, filter, g], 3)
  }

  /* ------------------------------------------------------- instruments --- */

  function kick(when: number, hard: number): void {
    voice(when, 0.38, 165, 'sine', 1.0 * hard, 0.001, { endHz: 43, glide: 0.09 })
    hit(when, 0.012, 3200, 0.22 * hard, 'highpass')
  }

  function bass(when: number, hz: number, dur: number, peak: number, bright: number): void {
    voice(when, dur, hz, 'sawtooth', peak, 0.004, {
      cutoff: 260 + 1500 * bright,
      cutoffEnd: 140 + 200 * bright,
      q: 4,
    })
    // A sine sub an octave down, for weight on the big stacks.
    voice(when, dur, hz / 2, 'sine', peak * 0.8, 0.004)
  }

  /** Chenda: the stick crack and the ringing skin. */
  function chenda(when: number, accent: number): void {
    hit(when, 0.06 + 0.05 * accent, 1250 + 300 * accent, 0.16 + 0.22 * accent, 'bandpass', { q: 2.6 })
    voice(when, 0.09 + 0.06 * accent, 520 + 60 * accent, 'triangle', 0.05 + 0.09 * accent, 0.001, {
      endHz: 430,
      glide: 0.08,
    })
  }

  /** Thavil: "dhom" (the deep side) or the stick on the other head. */
  function thavil(when: number, deep: boolean, peak: number): void {
    if (deep) {
      voice(when, 0.24, 125, 'sine', 0.45 * peak, 0.002, { endHz: 72, glide: 0.16 })
      hit(when, 0.05, 260, 0.1 * peak, 'bandpass', { q: 1.5 })
    } else {
      hit(when, 0.045, 2100, 0.2 * peak, 'bandpass', { q: 5 })
    }
  }

  /** Ilathalam: two bronze discs. Three inharmonic squares, high-passed. */
  function ilathalam(when: number, open: boolean, peak: number): void {
    const c = ctx
    const dest = input
    if (!c || !dest || !(peak > 0)) return
    const dur = open ? 0.42 : 0.09
    const f = c.createBiquadFilter()
    f.type = 'highpass'
    f.frequency.value = 5200
    const g = c.createGain()
    g.gain.setValueAtTime(0.0001, when)
    g.gain.linearRampToValueAtTime(peak, when + 0.002)
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur)
    f.connect(g)
    g.connect(dest)
    const oscs: OscillatorNode[] = []
    for (const hz of [2873, 4061, 5310]) {
      const o = c.createOscillator()
      o.type = 'square'
      o.frequency.value = hz
      o.connect(f)
      o.start(when)
      o.stop(when + dur + 0.02)
      oscs.push(o)
    }
    nodesLive += 5
    notes++
    oscs[0].onended = () => dispose([...oscs, f, g], 5)
    hit(when, dur * 0.8, 9000, peak * 0.6, 'highpass')
  }

  function clap(when: number, peak: number): void {
    for (let i = 0; i < 3; i++) {
      hit(when + i * 0.009, 0.11 - i * 0.025, 1500, (0.24 - i * 0.06) * peak, 'bandpass')
    }
  }

  /** A crowd going up: a roar of band-passed noise and some "woo"s. */
  function crowdCheer(when: number, strength: number): void {
    for (let i = 0; i < 5; i++) {
      hit(when + Math.random() * 0.25, 2.2 + Math.random() * 0.8, 700 + Math.random() * 1800, 0.07 * strength, 'bandpass', {
        q: 0.9,
        attack: 0.25,
      })
    }
    for (let i = 0; i < 4; i++) {
      const start = 320 + Math.random() * 220
      voice(when + 0.1 + Math.random() * 0.6, 0.7 + Math.random() * 0.4, start, 'sawtooth', 0.035 * strength, 0.08, {
        endHz: start * (1.5 + Math.random() * 0.4),
        glide: 0.4,
        cutoff: 1100,
        filter: 'bandpass',
        q: 3,
      })
    }
  }

  function mcShout(when: number, track: SetTrack, closeness: number): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !ctx) return
    const lines = ['Kochi! Happy New Year!', 'Make some noise, Kochi!', 'Puthuvalsaram! Happy New Year, Kochi!']
    const text = lines[(SET_TRACKS.indexOf(track) + Math.floor(Date.now() / 600000)) % lines.length] ?? lines[0]
    const delayMs = Math.max(0, (when - ctx.currentTime) * 1000 - 250)
    const mix = engine.getMix()
    const volume = clamp(closeness * mix.music * 1.2, 0, 1)
    if (volume < 0.05) return
    window.setTimeout(() => {
      try {
        const u = new SpeechSynthesisUtterance(text)
        u.lang = 'en-IN'
        u.rate = 1.05
        u.pitch = 0.8
        u.volume = volume
        const voices = window.speechSynthesis.getVoices()
        const indian = voices.find((v) => v.lang === 'en-IN') ?? voices.find((v) => v.lang.startsWith('en'))
        if (indian) u.voice = indian
        window.speechSynthesis.speak(u)
      } catch {
        /* no speech: the drop still lands */
      }
    }, delayMs)
  }

  /* --------------------------------------------------------- sequencer --- */

  /** What one beat of the set plays. `beat` is the absolute cycle beat. */
  function scheduleBeat(beat: number, when: number, spb: number, state: MusicBeat, closeness: number): void {
    const info = setBeatInfo(beat)
    const track = info.track
    const kind: SectionKind = info.section
    const sBeat = info.sectionBeat
    const sLen = info.sectionBeats
    const inBar = ((beat % 4) + 4) % 4
    const barInSection = Math.floor(sBeat / 4)
    const progress = sBeat / sLen
    const sixteenth = spb / 4
    const drop = kind === 'drop'
    const hard = drop ? 1 : kind === 'build' ? 0.85 : 0.75
    const energy = clamp(state.energy, 0.3, 1)

    // --- the kick ----------------------------------------------------------
    const lastBarOfBuild = kind === 'build' && barInSection === 7
    const kickOn =
      kind === 'drop' ||
      kind === 'groove' ||
      kind === 'outro' ||
      (kind === 'intro' && (barInSection >= 2 || inBar === 0)) ||
      (kind === 'build' && !lastBarOfBuild)
    if (kickOn) kick(when, hard)

    // --- bass -------------------------------------------------------------
    const bassBar = Math.floor(beat / 4) % 4
    const bassDegree = [0, 0, 3, 4][bassBar] ?? 0
    const root = noteHz(track, bassDegree, 0)
    if (drop) {
      // Rolling 16ths, ducking under the kick: the step on the beat is a rest.
      for (let s = 1; s < 4; s++) {
        const oct = s === 2 ? 2 : 1
        bass(when + s * sixteenth, root * oct, sixteenth * 0.9, 0.17, 0.6 + 0.4 * (s === 2 ? 1 : 0))
      }
    } else if (kind === 'groove' || kind === 'outro' || (kind === 'intro' && barInSection >= 4) || (kind === 'build' && barInSection < 6)) {
      bass(when + spb / 2, root, spb * 0.42, 0.2, kind === 'build' ? 0.3 + 0.7 * progress : 0.35)
    }

    // --- ilathalam ---------------------------------------------------------
    if (kind !== 'break') {
      const p = (0.1 + 0.05 * energy) * (drop ? 1 : 0.8)
      ilathalam(when + spb / 2, inBar === 3 || drop, p)
      if (drop || kind === 'build') ilathalam(when, false, p * 0.55)
    } else if (inBar === 0) {
      ilathalam(when, true, 0.06)
    }

    // --- clap / snare -----------------------------------------------------
    if ((drop || kind === 'groove' || kind === 'outro') && (inBar === 1 || inBar === 3)) {
      clap(when, drop ? 1 : 0.8)
    }
    if (kind === 'build') {
      // The snare roll: quarters, then eighths, then sixteenths, getting louder.
      const per = barInSection < 4 ? 1 : barInSection < 6 ? 2 : 4
      for (let s = 0; s < per; s++) {
        hit(when + (s * spb) / per, 0.07, 1900, 0.06 + 0.16 * progress, 'bandpass', { q: 1.4 })
      }
    }

    // --- chenda -----------------------------------------------------------
    const density =
      track.chenda *
      (drop ? 1 : kind === 'build' ? 0.6 + 0.4 * progress : kind === 'groove' ? 0.55 : kind === 'break' ? 0.35 : 0.3)
    for (let s = 0; s < 4; s++) {
      const step = inBar * 4 + s
      const accent = CHENDA_ACCENTS[step] ?? 0
      // In a build the chenda melam rolls: every 16th by the last two bars.
      const roll = kind === 'build' && barInSection >= 6
      const play = accent === 1 || roll || hash01(beat * 4 + s + track.bpm * 977) < density * 0.55
      if (!play || density < 0.15) continue
      const a = accent === 1 ? 1 : roll ? 0.4 + 0.5 * progress : 0.35
      chenda(when + s * sixteenth, a * Math.min(1, density + 0.2))
    }

    // --- thavil -----------------------------------------------------------
    if (track.thavil > 0.2 && kind !== 'intro') {
      for (let s = 0; s < 4; s++) {
        const step = inBar * 4 + s
        const peak = track.thavil * (drop ? 1 : 0.7)
        if (THAVIL_DHOM[step]) thavil(when + s * sixteenth, true, peak)
        if (THAVIL_STICK[step]) thavil(when + s * sixteenth, false, peak)
      }
    }

    // --- the lead riff ------------------------------------------------------
    const leadOn = drop || (kind === 'groove' && barInSection >= 8) || kind === 'break'
    if (leadOn) {
      for (let s = 0; s < 4; s++) {
        const deg = track.riff[(inBar * 4 + s) % 16] ?? -1
        if (deg < 0) continue
        if (kind === 'break' && s % 2 === 1) continue
        const hz = noteHz(track, deg, 3)
        const len = kind === 'break' ? spb * 0.9 : sixteenth * 0.85
        const peak = drop ? 0.085 : kind === 'break' ? 0.06 : 0.05
        voice(when + s * sixteenth, len, hz, 'square', peak, 0.003, { cutoff: 3200, cutoffEnd: 1200, q: 2 })
        // The reedy double an octave up: nadaswaram-ish.
        if (drop) voice(when + s * sixteenth, len, hz * 2, 'sawtooth', peak * 0.35, 0.003, { cutoff: 4000, q: 1 })
      }
    }

    // --- pad in the break ------------------------------------------------
    if (kind === 'break' && sBeat % 8 === 0) {
      for (const deg of [0, 2, 4]) {
        voice(when, spb * 8, noteHz(track, deg, 2), 'sawtooth', 0.035, spb * 2, { cutoff: 1400, q: 0.7 })
      }
    }

    // --- the build's riser, once at its start -----------------------------
    if (kind === 'build' && sBeat === 0) {
      const len = sLen * spb
      hit(when, len, 300, 0.2, 'bandpass', { sweepTo: 9000, attack: len * 0.92, q: 1.6 })
      voice(when, len, noteHz(track, 0, 1), 'sawtooth', 0.06, len * 0.95, {
        endHz: noteHz(track, 0, 4),
        glide: len,
        cutoff: 500,
        cutoffEnd: 6000,
        q: 3,
      })
    }

    // --- the DROP lands ---------------------------------------------------
    if (drop && sBeat === 0) {
      hit(when, 2.0, 4500, 0.32, 'highpass')
      voice(when, 1.8, 95, 'sine', 0.75, 0.002, { endHz: 30, glide: 1.6 })
      crowdCheer(when + 0.05, 1)
      if (track.mc && info.sectionIndex === 3 && closeness > 0 && mcBeat !== beat) {
        mcBeat = beat
        mcShout(when, track, closeness)
      }
    }
    // And the end of the break's last bar: a little cheer as the build starts.
    if (kind === 'break' && sBeat === sLen - 4) crowdCheer(when, 0.5)
  }

  function silence(reason: string): void {
    silentBecause = reason
    section = ''
    if (!ctx || !level) {
      scheduling = false
      return
    }
    rampParam(level.gain, 0, ctx.currentTime, 0.12)
    scheduling = false
    lastLevel = 0
  }

  return {
    useClock(next) {
      clock = next
      scheduling = false
    },

    update(nowMs, listener, phase, occlusion) {
      const dt = lastMs === 0 ? 0 : clamp((nowMs - lastMs) / 1000, 0, 0.1)
      lastMs = nowMs

      if (!engine.running) {
        silence('sound is off: press "Turn on sound"')
        stopSong()
        return
      }

      const pa = PLACES.pa
      const rel = relativeDirection(listener, pa.x, pa.z)
      lastDist = rel.dist
      const facingCos =
        rel.dist < 1e-3 ? 1 : ((listener.x - pa.x) * PA_AXIS[0] + (listener.z - pa.z) * PA_AXIS[1]) / rel.dist
      const directTone = 0.3 + 0.7 * (0.5 + 0.5 * facingCos)
      const water = acrossWaterTilt(listener.x, listener.z, pa.x, pa.z)
      const gain = paLevel(rel.dist, facingCos, water.db, phase)

      const mix = engine.getMix()
      if (mix.muted) {
        silence('muted: press the speaker button')
        stopSong()
        return
      }
      if (mix.music <= 0.0005) {
        silence('the music slider is at zero')
        stopSong()
        return
      }
      if (!(gain > 0.0008)) {
        silence('too far from the stage')
        stopSong()
        return
      }
      if (!ensureChain() || !ctx || !level || !lowpass || !shelf || !panner) return
      silentBecause = ''

      // --- the grid ---------------------------------------------------------
      let beat: MusicBeat
      if (clock) {
        beat = clock.state
      } else {
        if (!ownClock) ownClock = createBeatClock(DJ_SEED, { timeline: worldNow })
        ownElapsed += dt
        beat = ownClock.advance(ownElapsed, phase)
      }
      const bpm = beat.bpm > 1 ? beat.bpm : 120
      const secondsPerBeat = 60 / bpm
      lastBpm = bpm

      // --- the spatial chain ------------------------------------------------
      const now = ctx.currentTime
      const occluded = clamp(occlusion, 0, 1)
      const wet = gain * dbToGain(occlusionDb(occluded))
      const open = distanceCutoffHz(rel.dist, def.far, {
        bassOnlyBeyond: def.bassOnlyBeyond,
        bassHz: def.bassHz,
        forward: rel.forward,
      })
      const cutoff = clamp(Math.min(occlusionCutoffHz(occluded, open) * directTone, water.cutoffHz), 60, 20000)

      rampParam(level.gain, wet, now, 0.12)
      rampParam(lowpass.frequency, cutoff, now, 0.12)
      rampParam(shelf.gain, paShelfDb(rel.dist), now, 0.2)
      rampParam(panner.pan, panFor(listener, pa.x, pa.z, def.near), now, 0.1)
      lastLevel = wet
      lastCutoff = cutoff

      // --- the programme ----------------------------------------------------
      if (driveSong(nowMs, dt)) {
        scheduling = false
        return
      }
      const info = setBeatInfo(beat.beats)
      playing = info.track.title
      section = info.section
      if (!scheduling) {
        nextBeat = Math.ceil(beat.beats)
        scheduling = true
      }
      if (nextBeat < beat.beats - MAX_SLIP || nextBeat > beat.beats + MAX_SLIP) nextBeat = Math.ceil(beat.beats)

      const closeness = smoothstep(MC_RANGE, def.near, rel.dist)
      const horizon = now + LOOKAHEAD
      let guard = 0
      while (guard++ < 32) {
        const when = now + (nextBeat - beat.beats) * secondsPerBeat
        if (when > horizon) break
        scheduleBeat(nextBeat, Math.max(when, now + 0.005), secondsPerBeat, beat, closeness)
        nextBeat++
      }
    },

    stop() {
      silence('the DJ is off')
      stopSong()
    },

    stats: () => ({
      notes,
      nodesLive,
      level: lastLevel,
      cutoffHz: lastCutoff,
      bpm: lastBpm,
      playing: silentBecause ? '' : playing,
      section: silentBecause ? '' : section,
      distance: lastDist,
      silentBecause,
    }),
  }
}
