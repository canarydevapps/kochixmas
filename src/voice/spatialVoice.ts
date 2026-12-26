/**
 * spatialVoice — the Web Audio graph that places remote voices in the world.
 *
 * Per remote peer:
 *
 *   MediaStreamAudioSourceNode → AnalyserNode → PannerNode → GainNode → master → destination
 *
 * WHY the analyser sits before the panner: the speaking indicator should light up
 * for anyone we are connected to, even someone whose voice is currently faded
 * out by distance, muted, or culled by the nearest-8 rule. Tapping the level
 * pre-attenuation gives "is this person talking", not "can I hear this person".
 *
 * WHY the gain node exists at all when the panner already does distance: the
 * panner owns *distance*; the gain owns *policy* — per-player mute, the
 * nearest-8 cull and the DJ-stage attenuation. Keeping them separate means the
 * hook can never accidentally double-attenuate by distance.
 *
 * ── AUDIO CONTEXT AND USER GESTURES ─────────────────────────────────────────
 * Browsers refuse to start an AudioContext outside a user gesture. We therefore
 * never construct one at import or on mount: `start()` is called from the click
 * handler of the consent modal — from BOTH buttons, because "Not now" still means
 * "I want to hear people", which needs a running context even though it needs no
 * microphone. If `resume()` is still refused (Safari sometimes is), we arm a
 * one-shot `pointerdown`/`keydown` listener and resume on the next gesture, so
 * voice heals itself rather than staying silently broken.
 */

/** Full volume at or inside this distance (metres). */
export const VOICE_REF_DISTANCE_M = 2
/** Silent at and beyond this distance (metres). */
export const VOICE_MAX_DISTANCE_M = 10
/** Playback cap: only the nearest this many voices are audible at once. */
export const VOICE_PLAYBACK_LIMIT = 8
/** RMS above which we call it speaking. Low enough for a quiet voice, high enough to ignore room tone. */
const SPEAKING_RMS = 0.0125
/** Gain ramps use this time constant — fast enough to feel instant, slow enough not to click. */
const GAIN_SMOOTHING = 0.08
/** Listener/source position ramps. Short, or fast walkers sound like they teleport. */
const POSITION_SMOOTHING = 0.04

/**
 * The exact curve the PannerNode applies, exposed so the UI (and anyone
 * reasoning about the spec) can predict it: 1.0 up to 2 m, straight line down to
 * 0.0 at 10 m. This is the `linear` distance model with refDistance 2,
 * maxDistance 10 and rolloffFactor 1.
 */
export function voiceGainForDistance(distance: number): number {
  if (distance <= VOICE_REF_DISTANCE_M) return 1
  if (distance >= VOICE_MAX_DISTANCE_M) return 0
  return (
    1 -
    (distance - VOICE_REF_DISTANCE_M) / (VOICE_MAX_DISTANCE_M - VOICE_REF_DISTANCE_M)
  )
}

/** HRTF is convincing but costs roughly an order of magnitude more CPU per voice. */
function pickPanningModel(): PanningModelType {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return 'equalpower'
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false
  const weak = (navigator.hardwareConcurrency ?? 4) <= 4
  return coarse || weak ? 'equalpower' : 'HRTF'
}

/** Older Safari exposes the pre-AudioParam setters only. Structural, so we do
 *  not depend on whether the TS DOM lib still declares the deprecated members. */
type LegacyPositional = {
  setPosition?: (x: number, y: number, z: number) => void
  setOrientation?: (x: number, y: number, z: number, upX: number, upY: number, upZ: number) => void
}

/**
 * `new Uint8Array(n)` and the typed-array parameter of `getByteTimeDomainData`
 * must agree on their buffer type. Inferring it from a helper keeps this working
 * across TypeScript versions without naming the type parameter ourselves.
 */
function byteBuffer(size: number) {
  return new Uint8Array(size)
}
type ByteBuffer = ReturnType<typeof byteBuffer>

function rampParam(param: AudioParam | undefined, value: number, now: number, smoothing: number): void {
  if (!param) return
  param.setTargetAtTime(value, now, smoothing)
}

type RemoteVoice = {
  readonly stream: MediaStream
  readonly source: MediaStreamAudioSourceNode
  readonly analyser: AnalyserNode
  readonly panner: PannerNode
  readonly gain: GainNode
  readonly samples: ByteBuffer
  /**
   * A muted <audio> element holding the same stream. Chromium will not pull
   * media from a WebRTC MediaStream into Web Audio unless the stream is also
   * attached to a media element — a long-standing bug. It is muted, so it
   * produces no sound of its own; everything audible goes through the graph.
   */
  readonly sink: HTMLAudioElement
  /** Smoothed level, so the indicator does not flicker between syllables. */
  level: number
}

export class SpatialVoice {
  #ctx: AudioContext | null = null
  #master: GainNode | null = null
  #localAnalyser: AnalyserNode | null = null
  #localSource: MediaStreamAudioSourceNode | null = null
  #localSamples: ByteBuffer = byteBuffer(1024)
  #localLevel = 0
  /** The armed "resume on the next gesture" listener, or null. */
  #gestureResume: (() => void) | null = null
  readonly #voices = new Map<string, RemoteVoice>()
  readonly #panningModel: PanningModelType = pickPanningModel()
  /** Streams that arrived before the context existed; attached on start(). */
  readonly #queued = new Map<string, MediaStream>()

  get running(): boolean {
    return this.#ctx?.state === 'running'
  }

  get panningModel(): PanningModelType {
    return this.#panningModel
  }

  /**
   * Create/resume the AudioContext. MUST be called from a user gesture handler.
   * Safe to call repeatedly. Resolves to whether audio is actually running.
   */
  async start(): Promise<boolean> {
    if (typeof window === 'undefined') return false
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return false

    if (!this.#ctx) {
      const ctx = new Ctor({ latencyHint: 'interactive' })
      const master = ctx.createGain()
      master.gain.value = 1
      master.connect(ctx.destination)
      this.#ctx = ctx
      this.#master = master
      for (const [id, stream] of this.#queued) this.attach(id, stream)
      this.#queued.clear()
    }

    const ctx = this.#ctx
    if (ctx.state !== 'running') {
      try {
        await ctx.resume()
      } catch {
        // Autoplay policy still unhappy — try again on the next real gesture.
      }
      // Left the world while resume() was pending: dispose() closed this one.
      if (this.#ctx !== ctx) return false
    }
    if (ctx.state !== 'running') this.#armGestureResume()
    return ctx.state === 'running'
  }

  #armGestureResume(): void {
    if (this.#gestureResume || typeof window === 'undefined') return
    const resume = () => {
      this.#ctx?.resume().then(
        () => {
          if (this.running) this.#disarmGestureResume()
        },
        () => {
          // Refused, or closed while pending. Still armed: the next gesture retries.
        },
      )
    }
    this.#gestureResume = resume
    window.addEventListener('pointerdown', resume)
    window.addEventListener('keydown', resume)
  }

  #disarmGestureResume(): void {
    const resume = this.#gestureResume
    if (!resume) return
    this.#gestureResume = null
    window.removeEventListener('pointerdown', resume)
    window.removeEventListener('keydown', resume)
  }

  /** Wire a remote peer's stream into the graph. No-op if already attached. */
  attach(peerId: string, stream: MediaStream): void {
    const ctx = this.#ctx
    const master = this.#master
    if (!ctx || !master) {
      // Media can beat the first gesture. Hold it and attach on start().
      this.#queued.set(peerId, stream)
      return
    }
    if (this.#voices.has(peerId)) return

    const sink = new Audio()
    sink.srcObject = stream
    sink.muted = true
    sink.autoplay = true
    void sink.play().catch(() => {
      // Muted autoplay is allowed everywhere we care about; if it is refused the
      // graph still works in Firefox/Safari, which do not need this workaround.
    })

    const source = ctx.createMediaStreamSource(stream)

    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    analyser.smoothingTimeConstant = 0.2

    const panner = ctx.createPanner()
    panner.panningModel = this.#panningModel
    panner.distanceModel = 'linear'
    panner.refDistance = VOICE_REF_DISTANCE_M
    panner.maxDistance = VOICE_MAX_DISTANCE_M
    panner.rolloffFactor = 1
    // Omnidirectional: a voice carries in every direction, and we do not want
    // loudness to depend on which way the *speaker* happens to be facing.
    panner.coneInnerAngle = 360
    panner.coneOuterAngle = 360
    panner.coneOuterGain = 1

    const gain = ctx.createGain()
    gain.gain.value = 0 // fade in from silence once the first position arrives

    source.connect(analyser)
    analyser.connect(panner)
    panner.connect(gain)
    gain.connect(master)

    this.#voices.set(peerId, {
      stream,
      source,
      analyser,
      panner,
      gain,
      samples: byteBuffer(analyser.fftSize),
      sink,
      level: 0,
    })
  }

  detach(peerId: string): void {
    this.#queued.delete(peerId)
    const voice = this.#voices.get(peerId)
    if (!voice) return
    this.#voices.delete(peerId)
    try {
      voice.source.disconnect()
      voice.analyser.disconnect()
      voice.panner.disconnect()
      voice.gain.disconnect()
    } catch {
      // Already torn down.
    }
    voice.sink.srcObject = null
    voice.sink.pause()
  }

  has(peerId: string): boolean {
    return this.#voices.has(peerId)
  }

  /**
   * Analyser-only tap on our own microphone, for the local speaking indicator.
   * Deliberately NOT connected to the destination — routing your own mic to your
   * own speakers is a feedback loop.
   */
  attachLocal(stream: MediaStream | null): void {
    const ctx = this.#ctx
    if (this.#localSource) {
      try {
        this.#localSource.disconnect()
      } catch {
        // already gone
      }
      this.#localSource = null
    }
    this.#localLevel = 0
    if (!ctx || !stream) return
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    analyser.smoothingTimeConstant = 0.2
    const source = ctx.createMediaStreamSource(stream)
    source.connect(analyser)
    this.#localSource = source
    this.#localAnalyser = analyser
    this.#localSamples = byteBuffer(analyser.fftSize)
  }

  /**
   * Move the listener.
   *
   * Pass the AVATAR's position, never the camera's: in first person they
   * coincide, but a cinematic or orbit camera must not change who you can hear.
   * `heading` is the avatar's yaw in radians, matching the world's convention
   * that forward is (-sin yaw, 0, -cos yaw) — i.e. yaw 0 faces -Z.
   *
   * Heading only decides which ear a voice lands in. Loudness comes from the
   * distance model alone, so turning on the spot can never change a volume.
   */
  setListener(x: number, z: number, heading: number): void {
    const ctx = this.#ctx
    if (!ctx) return
    const { listener } = ctx
    const now = ctx.currentTime
    const fx = -Math.sin(heading)
    const fz = -Math.cos(heading)

    if (listener.positionX) {
      rampParam(listener.positionX, x, now, POSITION_SMOOTHING)
      rampParam(listener.positionY, 0, now, POSITION_SMOOTHING)
      rampParam(listener.positionZ, z, now, POSITION_SMOOTHING)
      rampParam(listener.forwardX, fx, now, POSITION_SMOOTHING)
      rampParam(listener.forwardY, 0, now, POSITION_SMOOTHING)
      rampParam(listener.forwardZ, fz, now, POSITION_SMOOTHING)
      rampParam(listener.upX, 0, now, POSITION_SMOOTHING)
      rampParam(listener.upY, 1, now, POSITION_SMOOTHING)
      rampParam(listener.upZ, 0, now, POSITION_SMOOTHING)
    } else {
      const legacy = listener as unknown as LegacyPositional
      legacy.setPosition?.(x, 0, z)
      legacy.setOrientation?.(fx, 0, fz, 0, 1, 0)
    }
  }

  /**
   * Move one voice and set its policy gain.
   *
   * @param gain mute × nearest-8 cull × stage attenuation — NOT distance. The
   *        panner already applies the 2 m/10 m curve; multiplying by distance
   *        here would attenuate twice.
   */
  setVoice(peerId: string, x: number, z: number, gain: number): void {
    const ctx = this.#ctx
    const voice = this.#voices.get(peerId)
    if (!ctx || !voice) return
    const now = ctx.currentTime
    if (voice.panner.positionX) {
      rampParam(voice.panner.positionX, x, now, POSITION_SMOOTHING)
      rampParam(voice.panner.positionY, 0, now, POSITION_SMOOTHING)
      rampParam(voice.panner.positionZ, z, now, POSITION_SMOOTHING)
    } else {
      const legacy = voice.panner as unknown as LegacyPositional
      legacy.setPosition?.(x, 0, z)
    }
    rampParam(voice.gain.gain, Math.max(0, Math.min(1, gain)), now, GAIN_SMOOTHING)
  }

  /** Overall voice loudness, e.g. a global voice volume slider. */
  setMasterGain(value: number): void {
    const ctx = this.#ctx
    if (!ctx || !this.#master) return
    rampParam(this.#master.gain, Math.max(0, Math.min(1, value)), ctx.currentTime, GAIN_SMOOTHING)
  }

  /**
   * Read every analyser and return the ids that are currently speaking.
   * Call on the voice tick (~10 Hz); cheap, it is one pass over 1 KB per peer.
   * `'self'` is reported through the separate `localSpeaking` flag.
   */
  sampleSpeaking(): { remote: string[]; localSpeaking: boolean; levels: Map<string, number> } {
    const levels = new Map<string, number>()
    const remote: string[] = []
    for (const [id, voice] of this.#voices) {
      voice.analyser.getByteTimeDomainData(voice.samples)
      const rms = computeRms(voice.samples)
      // Fast attack, slow release: a brief gap between words should not blink
      // the indicator off.
      voice.level = rms > voice.level ? rms : voice.level * 0.72 + rms * 0.28
      levels.set(id, voice.level)
      if (voice.level > SPEAKING_RMS) remote.push(id)
    }
    if (this.#localAnalyser) {
      this.#localAnalyser.getByteTimeDomainData(this.#localSamples)
      const rms = computeRms(this.#localSamples)
      this.#localLevel = rms > this.#localLevel ? rms : this.#localLevel * 0.72 + rms * 0.28
    } else {
      this.#localLevel = 0
    }
    return { remote, localSpeaking: this.#localLevel > SPEAKING_RMS, levels }
  }

  get localLevel(): number {
    return this.#localLevel
  }

  dispose(): void {
    this.#disarmGestureResume()
    for (const id of [...this.#voices.keys()]) this.detach(id)
    this.attachLocal(null)
    this.#localAnalyser = null
    this.#queued.clear()
    const ctx = this.#ctx
    this.#ctx = null
    this.#master = null
    // Closing frees the audio hardware; a new one is created on the next start().
    void ctx?.close().catch(() => {
      // Already closed.
    })
  }
}

function computeRms(samples: ByteBuffer): number {
  let sum = 0
  for (let i = 0; i < samples.length; i += 1) {
    const centred = (samples[i] - 128) / 128
    sum += centred * centred
  }
  return Math.sqrt(sum / samples.length)
}
