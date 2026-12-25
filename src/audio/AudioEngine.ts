import { PLACEHOLDER_LOOPS, placeholderVariants, renderPlaceholder, type PlaceholderId } from './placeholders'
import { SOURCES, type BusId, type SourceId } from './sources'
import {
  approach,
  attenuation,
  clamp,
  dbToGain,
  distanceCutoffHz,
  dopplerRate,
  occlusionCutoffHz,
  occlusionDb,
  panFor,
  rampParam,
  relativeDirection,
  OCCLUSION_TAU,
  type ListenerPose,
} from './spatial'

/**
 * The audio engine: context lifecycle, the four buses, a pooled set of voices
 * with nearest-and-loudest culling, and the unlock-on-gesture dance.
 *
 * THE RULE THAT SHAPES EVERYTHING HERE: we have no licensed recordings yet, so
 * every source file is allowed to be missing. A missing file is not an error,
 * not a warning, not a retry storm — it is silence. Nothing in this file may
 * throw because a sound did not load, and nothing may log on every frame.
 *
 * The listener is the AVATAR (see spatial.ts for why we do the panning by hand
 * instead of using PannerNode), so the camera can do what it likes.
 */

export interface MixState {
  /** 0..1 slider positions. `sfx` deliberately follows `ambience`. */
  readonly music: number
  readonly ambience: number
  readonly voice: number
  readonly muted: boolean
}

/*
 * MUTED BY DEFAULT, on purpose. A visitor arrives with no idea what this page
 * is; a world that starts shouting a DJ set at them is a world they close. The
 * slider positions are where they want to be the moment sound is wanted, so
 * unmuting is one tap and lands at a sensible mix rather than at zero.
 *
 * The only thing that clears this is the visitor asking for sound: the "Turn on
 * sound" button or the mute toggle. See `autoUnlock` in App.tsx — nothing else
 * may start audio, which is why there is no gesture listener on the window.
 */
const DEFAULT_MIX: MixState = { music: 0.8, ambience: 0.85, voice: 0.9, muted: true }
const MIX_STORAGE_KEY = 'canarymas.audio.mix'

export interface EmitterSpec {
  /** Stable identity across frames: the engine diffs on this. */
  readonly key: string
  readonly sourceId: SourceId
  readonly x: number
  readonly z: number
  /** Extra 0..1 trim — crowd density, stall business, fire intensity. */
  readonly gain?: number
  /** Velocity in m/s, for Doppler on movers. */
  readonly vx?: number
  readonly vz?: number
  /** Position-less bed: skip distance, use `gain` straight (zone beds). */
  readonly global?: boolean
}

export interface OneShotOptions {
  readonly x?: number
  readonly z?: number
  readonly gain?: number
  readonly rate?: number
  /** Seconds to wait before it sounds — the speed of sound for fireworks. */
  readonly delay?: number
  /** Force a cutoff, e.g. the soft far-firework boom. */
  readonly cutoffHz?: number
  /** 0..1 send into the shared echo tank (distant reports over the water). */
  readonly echo?: number
  /** Heard everywhere, no distance attenuation (its gain is given). */
  readonly global?: boolean
  /**
   * Override the computed stereo position, -1..1. For sounds that are not
   * really "over there" at all: your own feet are half a metre apart, which
   * the distance panner correctly rounds to dead centre, and which is not what
   * walking sounds like on headphones.
   */
  readonly pan?: number
  /**
   * Which rendering of a multi-variant placeholder to use, instead of letting
   * the engine roll for one. Taken modulo the variant count, so a caller may
   * pass a rolling counter.
   *
   * Exists for the FEET. A random pick repeats itself one time in six, and two
   * identical footsteps in a row is the machine-gun artefact the whole variant
   * mechanism was built to remove — at a sprint it happens about every two
   * seconds. The caller is the only one that knows what it played last, so the
   * caller is the only one that can guarantee not playing it twice.
   */
  readonly variant?: number
}

export interface EngineStats {
  readonly running: boolean
  readonly loopVoices: number
  readonly oneShots: number
  readonly maxVoices: number
  readonly emitters: number
  readonly loadedBuffers: number
  readonly silentSources: number
  /**
   * AudioNodes this engine has created and not yet disconnected. The number
   * that matters for the "do footsteps leak?" question: it must plateau, not
   * climb. Sources, filters, gains and panners all count; the four permanent
   * bus gains, the master and the echo tank do not.
   */
  readonly nodesLive: number
  /** Total ever created, so a leak shows up as live/created not plateauing. */
  readonly nodesCreated: number
}

type OcclusionProbe = (ax: number, az: number, bx: number, bz: number) => number

interface LoopVoice {
  readonly key: string
  readonly sourceId: SourceId
  readonly src: AudioBufferSourceNode
  readonly filter: BiquadFilterNode
  readonly gain: GainNode
  readonly pan: StereoPannerNode
  /** Smoothed occlusion, 0..1 — this is what gives the ~0.5 s corner reveal. */
  occlusion: number
  level: number
  stopping: boolean
  /** Guards the node accounting: `disposeVoice` can be reached twice. */
  disposed: boolean
}

/** Mobiles get a hard voice cap; the spec's number, and a real GC/CPU limit. */
function voiceBudget(): number {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 24
  const coarse = window.matchMedia('(pointer: coarse)').matches
  return coarse ? 24 : 48
}

/**
 * How long to wait for `AudioContext.resume()` before calling the unlock
 * failed. See the note in `unlock`: the promise can stay pending forever.
 */
const RESUME_TIMEOUT_MS = 2000

export class AudioEngine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private buses: Map<BusId, GainNode> = new Map()
  private echoSend: GainNode | null = null

  /** Keyed `sourceId` or `sourceId#variant` — see `bufferFor`. */
  private readonly buffers = new Map<string, AudioBuffer | null>()
  private readonly placeholders = new Map<string, AudioBuffer>()
  private readonly loading = new Set<SourceId>()

  private nodesLive = 0
  private nodesCreated = 0

  /** Buffers still to be rendered, drained from idle time. See `prewarm`. */
  private readonly prewarmQueue: { id: SourceId; variant: number }[] = []
  private prewarmScheduled = false

  private readonly voices = new Map<string, LoopVoice>()
  private oneShotCount = 0

  private emitters: EmitterSpec[] = []
  private listener: ListenerPose = { x: 0, z: 0, yaw: 0, vx: 0, vz: 0 }

  private occlusionProbe: OcclusionProbe | null = null
  private duckProbe: (() => number) | null = null

  private mix: MixState = DEFAULT_MIX
  private readonly mixListeners = new Set<() => void>()

  private lastUpdateMs = 0
  private detachGesture: (() => void) | null = null
  readonly maxVoices = voiceBudget()

  constructor() {
    this.mix = readStoredMix()
  }

  // -- lifecycle -----------------------------------------------------------

  /** True once a gesture has created and resumed a context. */
  get running(): boolean {
    return this.ctx !== null && this.ctx.state === 'running'
  }

  get context(): AudioContext | null {
    return this.ctx
  }

  /**
   * The unlock dance. Browsers will not let us make a sound until a gesture,
   * and iOS in particular wants the context CREATED inside the gesture and a
   * buffer actually played before it believes us. Must be called from a real
   * click/tap/keypress handler. Never throws; returns whether we have sound.
   */
  async unlock(): Promise<boolean> {
    if (typeof window === 'undefined') return false
    try {
      if (!this.ctx) {
        const Ctor: typeof AudioContext | undefined =
          window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!Ctor) return false // ancient browser: run the world silently
        const ctx = new Ctor({ latencyHint: 'interactive' })
        this.ctx = ctx

        // Master chain. The compressor is a safety limiter, not an effect:
        // fireworks, bells and a crowd can all land on the same frame and we
        // would otherwise clip. Soft knee off, high ratio, fast attack.
        const master = ctx.createGain()
        master.gain.value = 1
        const limiter = ctx.createDynamicsCompressor()
        limiter.threshold.value = -6
        limiter.knee.value = 0
        limiter.ratio.value = 20
        limiter.attack.value = 0.003
        limiter.release.value = 0.25
        master.connect(limiter)
        limiter.connect(ctx.destination)
        this.master = master

        for (const bus of ['music', 'ambience', 'voice', 'sfx'] as BusId[]) {
          const node = ctx.createGain()
          node.gain.value = 0
          node.connect(master)
          this.buses.set(bus, node)
        }
        this.applyMix(0)
      }
      if (this.ctx.state === 'suspended') {
        /*
         * MEASURED, Chrome 2026: resume() on a context that the browser does
         * not consider gesture-authorised NEVER SETTLES. Not a rejection, not
         * a slow resolve — the promise simply stays pending for the life of
         * the page. Await it bare and the "Turn on sound" button is left
         * spinning with nothing to report, on the one interaction the whole
         * soundtrack depends on. So the wait is bounded, and a context that
         * has not started in two seconds is reported as a failure the caller
         * can show and the visitor can retry with another tap. If the resume
         * lands later anyway, `running` simply becomes true and the next tap,
         * or the next `unlock()`, succeeds immediately.
         */
        await Promise.race([
          this.ctx.resume(),
          new Promise<void>((resolve) => setTimeout(resolve, RESUME_TIMEOUT_MS)),
        ])
        if (this.ctx.state === 'suspended') return false
      }
      // The silent one-sample buffer that convinces iOS the gesture was real.
      const warm = this.ctx.createBufferSource()
      warm.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate)
      warm.connect(this.ctx.destination)
      warm.start(0)
      return this.running
    } catch {
      // No audio available. The world keeps running, silently.
      return false
    }
  }

  /**
   * Arm one-shot listeners so the FIRST tap anywhere unlocks audio, in case the
   * visitor never touches our own "enable sound" button. Returns a detach fn.
   */
  attachGestureUnlock(): () => void {
    if (typeof window === 'undefined') return () => {}
    if (this.detachGesture) return this.detachGesture
    const handler = () => {
      void this.unlock()
      if (this.running) detach()
    }
    const events: (keyof WindowEventMap)[] = ['pointerdown', 'touchend', 'keydown']
    for (const e of events) window.addEventListener(e, handler, { passive: true })
    const detach = () => {
      for (const e of events) window.removeEventListener(e, handler)
      this.detachGesture = null
    }
    this.detachGesture = detach
    return detach
  }

  /** Park the context when the tab is hidden: battery, and politeness. */
  async setAwake(awake: boolean): Promise<void> {
    const ctx = this.ctx
    if (!ctx) return
    try {
      if (awake && ctx.state === 'suspended') await ctx.resume()
      else if (!awake && ctx.state === 'running') await ctx.suspend()
    } catch {
      /* ignore: suspend/resume races are harmless */
    }
  }

  // -- mix -----------------------------------------------------------------

  getMix = (): MixState => this.mix

  subscribe = (fn: () => void): (() => void) => {
    this.mixListeners.add(fn)
    return () => this.mixListeners.delete(fn)
  }

  setVolume(bus: 'music' | 'ambience' | 'voice', value: number): void {
    const v = clamp(value, 0, 1)
    this.mix = {
      music: bus === 'music' ? v : this.mix.music,
      ambience: bus === 'ambience' ? v : this.mix.ambience,
      voice: bus === 'voice' ? v : this.mix.voice,
      muted: this.mix.muted,
    }
    this.commitMix()
  }

  setMuted(muted: boolean): void {
    this.mix = { music: this.mix.music, ambience: this.mix.ambience, voice: this.mix.voice, muted }
    this.commitMix()
  }

  private commitMix(): void {
    writeStoredMix(this.mix)
    this.applyMix(0.08)
    for (const fn of this.mixListeners) fn()
  }

  /** Slider position for a bus, with sfx riding the ambience slider. */
  private sliderFor(bus: BusId): number {
    if (this.mix.muted) return 0
    if (bus === 'sfx') return this.mix.ambience
    return this.mix[bus]
  }

  private applyMix(tau: number): void {
    const ctx = this.ctx
    if (!ctx) return
    // Ducking is owned by the voice-chat agent (src/voice/*): it may install a
    // probe returning 0..1 "someone near me is talking". We only read it.
    const duck = clamp(this.duckProbe?.() ?? 0, 0, 1)
    const now = ctx.currentTime
    for (const [bus, node] of this.buses) {
      let g = this.sliderFor(bus)
      if (bus === 'music') g *= 1 - 0.7 * duck
      else if (bus !== 'voice') g *= 1 - 0.45 * duck
      rampParam(node.gain, g, now, tau)
    }
  }

  /**
   * OPTIONAL DUCKING HOOK — for src/voice/*, which this agent does not own.
   *
   * Install a probe that returns 0 (nobody talking) to 1 (someone right next to
   * the avatar is talking). While it is above 0 we pull music down by up to
   * 70 % and ambience/sfx by up to 45 %, leaving the voice bus untouched. Pass
   * `null` to remove it. If nothing installs a probe, nothing ducks.
   *
   * We pull rather than letting voice push, so that the voice layer never has
   * to know this engine exists and neither side can leak a subscription into
   * the other. Against the voice agent's own bus (src/voice/voiceBus.ts) the
   * wiring is three lines, and belongs on their side of the fence:
   *
   *   let ducking = false
   *   voiceBus.on('state', (s) => { ducking = s.ducking })
   *   getAudioEngine().setVoiceDuckProbe(() => (ducking ? 1 : 0))
   *
   * Voice chat that wants to sit inside this mix (so the "Voices" slider moves
   * it too) can connect its output to `busNode('voice')` instead of to
   * `ctx.destination`.
   */
  setVoiceDuckProbe(probe: (() => number) | null): void {
    this.duckProbe = probe
  }

  /** The voice bus, so voice chat can route its own output through our mix. */
  busNode(bus: BusId): GainNode | null {
    return this.buses.get(bus) ?? null
  }

  // -- buffers -------------------------------------------------------------

  /**
   * Buffer for a source, or null if we have nothing to play yet.
   *
   * Three outcomes, all normal: a real recording (when one exists), a
   * synthesised placeholder, or null → silence. The fetch is fired once and
   * never retried: a 404 for a file we know is not licensed yet must not turn
   * into a request per frame.
   */
  private bufferFor(id: SourceId, variant = 0): AudioBuffer | null {
    const def = SOURCES[id]
    // A real recording is one file; variants only exist for synthesis, where
    // several independent renderings keep a repeated sound (a footstep) from
    // being heard as a repeat.
    const v = def.url ? 0 : variant
    const key = v === 0 ? id : `${id}#${v}`
    const cached = this.buffers.get(key)
    if (cached !== undefined) return cached
    const ctx = this.ctx
    if (!ctx) return null

    if (def.url) {
      if (!this.loading.has(id)) {
        this.loading.add(id)
        void (async () => {
          try {
            const res = await fetch(def.url as string)
            if (!res.ok) throw new Error(String(res.status))
            const bytes = await res.arrayBuffer()
            const decoded = await ctx.decodeAudioData(bytes)
            this.buffers.set(key, decoded)
          } catch {
            // Missing or broken file: fall back to a placeholder if the
            // manifest offers one, otherwise this source stays silent forever.
            this.buffers.set(key, def.placeholder ? this.placeholderBuffer(ctx, def.placeholder, v) : null)
          } finally {
            this.loading.delete(id)
          }
        })()
      }
      // Until it lands, use the placeholder so development is audible. Not
      // cached under the key, or the real file would never replace it.
      return def.placeholder ? this.placeholderBuffer(ctx, def.placeholder, v) : null
    }

    const buffer = def.placeholder ? this.placeholderBuffer(ctx, def.placeholder, v) : null
    this.buffers.set(key, buffer)
    return buffer
  }

  /** Placeholders are rendered once and shared by every source that uses them. */
  private placeholderBuffer(ctx: AudioContext, id: PlaceholderId, variant = 0): AudioBuffer {
    const key = variant === 0 ? id : `${id}#${variant}`
    const cached = this.placeholders.get(key)
    if (cached) return cached
    const rendered = renderPlaceholder(ctx, id, variant)
    this.placeholders.set(key, rendered)
    return rendered
  }

  /** Which rendering of this source to play next. Uniform over the variants. */
  private pickVariant(id: SourceId, requested?: number): number {
    const def = SOURCES[id]
    if (def.url || !def.placeholder) return 0
    const count = placeholderVariants(def.placeholder)
    if (count <= 1) return 0
    if (requested !== undefined && Number.isFinite(requested)) {
      // Double modulo: a negative or over-large request wraps into range
      // rather than indexing off the end of the cache and rendering nothing.
      return ((Math.floor(requested) % count) + count) % count
    }
    return Math.floor(Math.random() * count)
  }

  /**
   * Render/fetch ahead of time so the first bell is not late. Every variant,
   * or the fourth footstep of the evening is the one that stutters.
   *
   * INCREMENTAL, and measured. Rendering the whole set costs roughly a second
   * of main-thread work (in Chrome at 48 kHz: breeze ~250 ms, canopy ~190 ms,
   * sea wash ~165 ms, crowd ~150 ms, all 36 footstep variants ~160 ms), and
   * doing that inside the "Turn on sound" click handler freezes the page on
   * the one tap the visitor is watching. So the work is queued and drained
   * from idle time instead, one buffer per callback, and anything asked for
   * before its turn still renders lazily on demand. The remaining floor is a
   * single renderer, which cannot be preempted part way.
   */
  prewarm(ids: readonly SourceId[]): void {
    for (const id of ids) {
      const def = SOURCES[id]
      const count = def.url || !def.placeholder ? 1 : placeholderVariants(def.placeholder)
      for (let v = 0; v < count; v++) {
        const key = v === 0 ? id : `${id}#${v}`
        if (!this.buffers.has(key)) this.prewarmQueue.push({ id, variant: v })
      }
    }
    this.drainPrewarm()
  }

  /** Render everything queued, right now. For tests; never call it on a tap. */
  prewarmNow(ids: readonly SourceId[]): void {
    for (const id of ids) {
      const def = SOURCES[id]
      const count = def.url || !def.placeholder ? 1 : placeholderVariants(def.placeholder)
      for (let v = 0; v < count; v++) this.bufferFor(id, v)
    }
  }

  private drainPrewarm(): void {
    if (this.prewarmScheduled || this.prewarmQueue.length === 0) return
    this.prewarmScheduled = true
    const run = (): void => {
      this.prewarmScheduled = false
      if (!this.ctx) {
        this.prewarmQueue.length = 0
        return
      }
      // One render per callback. A single renderer cannot be preempted part
      // way, so the budget can only decide whether to start another; the
      // longest one is the floor on how much a single frame can lose.
      const job = this.prewarmQueue.shift()
      if (job) this.bufferFor(job.id, job.variant)
      this.drainPrewarm()
    }
    const idle = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void })
      .requestIdleCallback
    if (typeof idle === 'function') idle(run, { timeout: 500 })
    else setTimeout(run, 0)
  }

  // -- per-frame input -----------------------------------------------------

  setListener(pose: ListenerPose): void {
    this.listener = pose
  }

  /** Where the avatar is, as the engine last heard it. The engine is the one
   * source of truth for the listener, so nothing else has to keep a copy. */
  get pose(): ListenerPose {
    return this.listener
  }

  /** Declarative: hand over the full emitter list, the engine diffs it. */
  setEmitters(emitters: EmitterSpec[]): void {
    this.emitters = emitters
  }

  /**
   * The gain every live loop voice was last set to, by emitter key (before
   * the bus sliders). Allocates; for the dev console and tests, not per frame.
   */
  voiceLevels(): Record<string, number> {
    const out: Record<string, number> = {}
    for (const [key, voice] of this.voices) if (!voice.stopping) out[key] = voice.level
    return out
  }

  /** Line-of-sight probe, installed once the survey geometry has loaded. */
  setOcclusionProbe(probe: OcclusionProbe | null): void {
    this.occlusionProbe = probe
  }

  // -- the update tick -----------------------------------------------------

  /**
   * Advance the mix. Call every animation frame; the heavy work self-throttles
   * to ~22 Hz, which is plenty — AudioParam ramps smooth everything in between,
   * and doing this per frame on a phone is wasted battery.
   */
  update(nowMs: number): void {
    const ctx = this.ctx
    if (!ctx || ctx.state !== 'running') return
    const dt = this.lastUpdateMs === 0 ? 0.045 : (nowMs - this.lastUpdateMs) / 1000
    if (dt < 0.045) return
    this.lastUpdateMs = nowMs
    this.applyMix(0.12)

    const listener = this.listener
    const now = ctx.currentTime

    // 1. Score every emitter by how loud it would actually be.
    type Scored = { spec: EmitterSpec; level: number; dist: number; forward: number }
    const scored: Scored[] = []
    for (const spec of this.emitters) {
      const def = SOURCES[spec.sourceId]
      const trim = spec.gain ?? 1
      if (trim <= 0.0005) continue
      const slider = this.sliderFor(def.bus)
      if (spec.global || def.global) {
        const level = def.gain * trim
        if (level * Math.max(slider, 0.2) < 0.0008) continue
        scored.push({ spec, level, dist: 0, forward: 1 })
        continue
      }
      const rel = relativeDirection(listener, spec.x, spec.z)
      if (rel.dist >= def.far) continue
      const level = attenuation(rel.dist, def.near, def.far) * def.gain * trim
      // Score against a floor, not the live slider: a source the player has
      // turned down must still hold its place in the pool, or re-raising the
      // slider would reveal a pool that had been filled with other things.
      if (level * Math.max(slider, 0.2) < 0.0008) continue
      scored.push({ spec, level, dist: rel.dist, forward: rel.forward })
    }

    // 2. Nearest and loudest win. One-shots are already playing and have
    //    already spent their share of the budget, so they come off the top.
    scored.sort((a, b) => b.level - a.level)
    const budget = Math.max(4, this.maxVoices - this.oneShotCount)
    const keep = new Map<string, Scored>()
    const perSource = new Map<SourceId, number>()
    for (const s of scored) {
      if (keep.size >= budget) break
      const cap = SOURCES[s.spec.sourceId].maxVoices
      if (cap !== undefined) {
        const used = perSource.get(s.spec.sourceId) ?? 0
        if (used >= cap) continue
        perSource.set(s.spec.sourceId, used + 1)
      }
      keep.set(s.spec.key, s)
    }

    // 3. Retire voices that lost their place, with a fade so culling is silent.
    for (const [key, voice] of this.voices) {
      if (keep.has(key) || voice.stopping) continue
      this.stopVoice(voice, 0.25)
    }

    // 4. Start and update the ones that won.
    for (const [key, s] of keep) {
      let voice = this.voices.get(key)
      if (voice && voice.stopping) voice = undefined
      if (!voice) {
        const started = this.startVoice(key, s.spec)
        if (!started) continue
        voice = started
      }
      this.applyVoice(voice, s.spec, s.level, s.dist, s.forward, dt, now)
    }
  }

  private startVoice(key: string, spec: EmitterSpec): LoopVoice | null {
    const ctx = this.ctx
    const def = SOURCES[spec.sourceId]
    const bus = this.buses.get(def.bus)
    if (!ctx || !bus) return null
    const buffer = this.bufferFor(spec.sourceId)
    if (!buffer) return null // no recording, no placeholder: silence, no error

    const src = ctx.createBufferSource()
    src.buffer = buffer
    // A non-looping placeholder (the bell) must not be forced to loop just
    // because the source it stands in for is a loop.
    src.loop = def.loop && (def.url !== null || (def.placeholder !== null && PLACEHOLDER_LOOPS[def.placeholder]))
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.Q.value = 0.7071 // flat 12 dB/oct, no resonant peak
    filter.frequency.value = 18000
    const gain = ctx.createGain()
    gain.gain.value = 0
    const pan = ctx.createStereoPanner()
    src.connect(filter)
    filter.connect(gain)
    gain.connect(pan)
    pan.connect(bus)
    // Random start offset: twenty surf emitters all starting at sample 0 comb
    // filter into a metallic whoosh. Offsetting them makes a shoreline.
    const offset = src.loop && buffer.duration > 0.5 ? Math.random() * buffer.duration : 0
    try {
      src.start(0, offset)
    } catch {
      // Nothing was started, so nothing will ever fire `ended` to clean it up.
      try {
        src.disconnect()
        filter.disconnect()
        gain.disconnect()
        pan.disconnect()
      } catch {
        /* already torn down */
      }
      return null
    }
    const voice: LoopVoice = {
      key,
      sourceId: spec.sourceId,
      src,
      filter,
      gain,
      pan,
      occlusion: this.probeOcclusion(spec),
      level: 0,
      stopping: false,
      disposed: false,
    }
    this.countNodes(4)
    if (!src.loop) {
      // A one-shot that got pooled as an emitter (a struck bell held in the
      // list): let it clean itself up when it ends.
      src.onended = () => {
        this.disposeVoice(voice)
      }
    }
    this.voices.set(key, voice)
    return voice
  }

  private probeOcclusion(spec: EmitterSpec): number {
    if (!this.occlusionProbe || spec.global || SOURCES[spec.sourceId].global) return 0
    return this.occlusionProbe(this.listener.x, this.listener.z, spec.x, spec.z)
  }

  private applyVoice(
    voice: LoopVoice,
    spec: EmitterSpec,
    level: number,
    dist: number,
    forward: number,
    dt: number,
    now: number,
  ): void {
    const def = SOURCES[spec.sourceId]
    const global = spec.global === true || def.global === true

    // Occlusion is sampled fresh but applied through an exponential approach,
    // so stepping round a corner swells back over ~0.5 s instead of popping.
    const target = this.probeOcclusion(spec)
    voice.occlusion = approach(voice.occlusion, target, dt, OCCLUSION_TAU)
    const occluded = voice.occlusion

    const gain = level * dbToGain(occlusionDb(occluded))
    voice.level = gain
    rampParam(voice.gain.gain, gain, now, 0.08)

    if (global) {
      rampParam(voice.pan.pan, 0, now, 0.2)
      rampParam(voice.filter.frequency, occlusionCutoffHz(occluded, 18000), now, 0.1)
      return
    }

    const open = distanceCutoffHz(dist, def.far, {
      bassOnlyBeyond: def.bassOnlyBeyond,
      bassHz: def.bassHz,
      forward,
    })
    rampParam(voice.filter.frequency, occlusionCutoffHz(occluded, open), now, 0.1)
    rampParam(voice.pan.pan, panFor(this.listener, spec.x, spec.z, def.near), now, 0.06)

    if (def.doppler) {
      const rate = dopplerRate(this.listener, spec.x, spec.z, spec.vx ?? 0, spec.vz ?? 0)
      rampParam(voice.src.playbackRate, rate, now, 0.05)
    }
  }

  private stopVoice(voice: LoopVoice, fade: number): void {
    const ctx = this.ctx
    if (!ctx) return
    voice.stopping = true
    const now = ctx.currentTime
    voice.gain.gain.cancelScheduledValues(now)
    voice.gain.gain.setValueAtTime(Math.max(voice.gain.gain.value, 0.0001), now)
    voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + fade)
    try {
      voice.src.stop(now + fade + 0.02)
    } catch {
      /* already stopped */
    }
    voice.src.onended = () => {
      this.disposeVoice(voice)
    }
  }

  private disposeVoice(voice: LoopVoice): void {
    if (this.voices.get(voice.key) === voice) this.voices.delete(voice.key)
    if (voice.disposed) return
    voice.disposed = true
    this.nodesLive -= 4
    try {
      voice.src.disconnect()
      voice.filter.disconnect()
      voice.gain.disconnect()
      voice.pan.disconnect()
    } catch {
      /* already torn down */
    }
  }

  // -- one-shots -----------------------------------------------------------

  /**
   * Fire a transient: a footstep, a bell, a cheer, a firework report.
   *
   * Returns false when there is nothing to play (no context yet, no file, no
   * placeholder, or the budget is full) — callers treat that as "fine".
   */
  playOneShot(id: SourceId, opts: OneShotOptions = {}): boolean {
    const ctx = this.ctx
    if (!ctx || ctx.state !== 'running') return false
    const def = SOURCES[id]
    const bus = this.buses.get(def.bus)
    if (!bus) return false
    if (this.oneShotCount >= Math.max(6, Math.floor(this.maxVoices / 2))) return false
    const buffer = this.bufferFor(id, this.pickVariant(id, opts.variant))
    if (!buffer) return false

    const x = opts.x ?? this.listener.x
    const z = opts.z ?? this.listener.z
    const global = opts.global === true || def.omnipresent === true
    const rel = relativeDirection(this.listener, x, z)
    const level = global
      ? def.gain * (opts.gain ?? 1)
      : attenuation(rel.dist, def.near, def.far) * def.gain * (opts.gain ?? 1)
    if (level < 0.0008) return false

    const occluded = this.occlusionProbe && !global ? this.occlusionProbe(this.listener.x, this.listener.z, x, z) : 0
    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.playbackRate.value = opts.rate ?? 1
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.Q.value = 0.7071 // flat 12 dB/oct, no resonant peak
    const open =
      opts.cutoffHz ??
      distanceCutoffHz(global ? 0 : rel.dist, def.far, {
        bassOnlyBeyond: def.bassOnlyBeyond,
        bassHz: def.bassHz,
        forward: rel.forward,
      })
    filter.frequency.value = occlusionCutoffHz(occluded, open)
    const gain = ctx.createGain()
    gain.gain.value = level * dbToGain(occlusionDb(occluded))
    const pan = ctx.createStereoPanner()
    pan.pan.value =
      opts.pan !== undefined
        ? clamp(opts.pan, -1, 1)
        : global
          ? 0
          : panFor(this.listener, x, z, def.near)

    src.connect(filter)
    filter.connect(gain)
    gain.connect(pan)
    pan.connect(bus)
    if (opts.echo && opts.echo > 0) {
      const send = this.ensureEcho()
      if (send) {
        const wet = ctx.createGain()
        wet.gain.value = clamp(opts.echo, 0, 1)
        pan.connect(wet)
        wet.connect(send)
        this.countNodes(1)
        src.addEventListener('ended', () => {
          this.nodesLive -= 1
          wet.disconnect()
        })
      }
    }

    const when = ctx.currentTime + Math.max(0, opts.delay ?? 0)
    this.oneShotCount++
    this.countNodes(4)
    src.onended = () => {
      this.oneShotCount = Math.max(0, this.oneShotCount - 1)
      this.nodesLive -= 4
      try {
        src.disconnect()
        filter.disconnect()
        gain.disconnect()
        pan.disconnect()
      } catch {
        /* already torn down */
      }
    }
    try {
      src.start(when)
    } catch {
      this.oneShotCount = Math.max(0, this.oneShotCount - 1)
      this.nodesLive -= 4
      src.onended = null
      try {
        src.disconnect()
        filter.disconnect()
        gain.disconnect()
        pan.disconnect()
      } catch {
        /* already torn down */
      }
      return false
    }
    return true
  }

  /**
   * One shared echo tank for distant reports. Fort Kochi's fireworks come back
   * off the water and the godown walls as a slap a few hundred milliseconds
   * later; a single feedback delay sells that for every firework at once,
   * which is the only affordable way to do it inside a 24-voice budget.
   */
  private ensureEcho(): GainNode | null {
    const ctx = this.ctx
    if (!ctx) return null
    if (this.echoSend) return this.echoSend
    const bus = this.buses.get('sfx')
    if (!bus) return null
    const send = ctx.createGain()
    send.gain.value = 1
    const delay = ctx.createDelay(1.5)
    delay.delayTime.value = 0.34
    const feedback = ctx.createGain()
    feedback.gain.value = 0.38
    const damp = ctx.createBiquadFilter()
    damp.type = 'lowpass'
    damp.frequency.value = 900 // each bounce loses its treble
    send.connect(delay)
    delay.connect(damp)
    damp.connect(feedback)
    feedback.connect(delay)
    damp.connect(bus)
    this.echoSend = send
    return send
  }

  // -- diagnostics ---------------------------------------------------------

  /**
   * Every node this engine makes passes through here, and every node it tears
   * down subtracts. It exists to make "a footstep per step at a sprint for an
   * hour" an answerable question rather than a hope: if `nodesLive` plateaus,
   * nothing is leaking, and if it climbs, something forgot its `onended`.
   */
  private countNodes(n: number): void {
    this.nodesLive += n
    this.nodesCreated += n
  }


  stats(): EngineStats {
    let silent = 0
    for (const [, buffer] of this.buffers) if (buffer === null) silent++
    return {
      running: this.running,
      loopVoices: this.voices.size,
      oneShots: this.oneShotCount,
      maxVoices: this.maxVoices,
      emitters: this.emitters.length,
      loadedBuffers: this.buffers.size - silent,
      silentSources: silent,
      nodesLive: this.nodesLive,
      nodesCreated: this.nodesCreated,
    }
  }

  /** Stop everything and release the context. Used on teardown/HMR. */
  async dispose(): Promise<void> {
    for (const [, voice] of this.voices) this.disposeVoice(voice)
    this.voices.clear()
    // Closing the context drops every node with it, including the ones still
    // inside scheduled one-shots that will now never fire `ended`.
    this.nodesLive = 0
    this.oneShotCount = 0
    this.prewarmQueue.length = 0
    this.detachGesture?.()
    const ctx = this.ctx
    this.ctx = null
    this.buses.clear()
    this.echoSend = null
    this.buffers.clear()
    this.placeholders.clear()
    try {
      this.master?.disconnect()
    } catch {
      /* ignore */
    }
    this.master = null
    try {
      await ctx?.close()
    } catch {
      /* ignore */
    }
  }
}

function readStoredMix(): MixState {
  if (typeof localStorage === 'undefined') return DEFAULT_MIX
  try {
    const raw = localStorage.getItem(MIX_STORAGE_KEY)
    if (!raw) return DEFAULT_MIX
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return DEFAULT_MIX
    const rec = parsed as Record<string, unknown>
    const num = (k: string, fallback: number) => (typeof rec[k] === 'number' ? clamp(rec[k], 0, 1) : fallback)
    return {
      music: num('music', DEFAULT_MIX.music),
      ambience: num('ambience', DEFAULT_MIX.ambience),
      voice: num('voice', DEFAULT_MIX.voice),
      /*
       * `=== true` would read a stored mix with no `muted` key as UNMUTED,
       * silently overriding the default above. A stored mix only exists once
       * the visitor has touched a control, so an explicit boolean is a real
       * choice and is honoured in both directions; anything else is not.
       */
      muted: typeof rec['muted'] === 'boolean' ? rec['muted'] : DEFAULT_MIX.muted,
    }
  } catch {
    return DEFAULT_MIX
  }
}

function writeStoredMix(mix: MixState): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(MIX_STORAGE_KEY, JSON.stringify(mix))
  } catch {
    /* private mode, quota: not worth caring about */
  }
}

let engine: AudioEngine | null = null

/**
 * One engine per page. A module singleton rather than React context because the
 * UI (sliders), the world (emitters) and the net layer (remote events) all need
 * it, and threading a context through three unrelated trees buys nothing.
 */
export function getAudioEngine(): AudioEngine {
  if (!engine) engine = new AudioEngine()
  return engine
}
