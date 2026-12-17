/**
 * PLACEHOLDER SOUNDS — synthesised, not recorded.
 *
 * We have no licensed audio yet and we may not ship unlicensed files, so every
 * entry in the source manifest points at `url: null` until a real recording is
 * cleared. That would leave the whole world silent and untestable, which is a
 * terrible way to develop a spatial audio engine — you cannot hear a bug.
 *
 * So this module hand-synthesises a deliberately tiny set of stand-ins:
 *
 *   sea_wash       → the surf bed                  (sea_waves, bed_beach)
 *   crowd_murmur   → the density-driven crowd bed  (crowd_murmur, bed_parade)
 *   bell           → clay bells and church bells   (rain_tree_*, church_bells)
 *   firework_boom  → firework reports              (firework_crack/boom)
 *
 * EVERY sound produced here is a placeholder and must be replaced by a real
 * recording before launch. Nothing else gets a stand-in on purpose: a chenda,
 * a vendor's call or a scooter cannot be faked convincingly with noise and
 * oscillators, and a bad fake is worse than silence — it would hide the fact
 * that the recording is still missing. Those sources stay silent until their
 * file lands, which is also the behaviour we need to prove works anyway.
 *
 * Implementation note: these are rendered by writing samples straight into an
 * AudioBuffer rather than by wiring up an OfflineAudioContext graph. It is
 * synchronous (so a sound is ready the instant it is asked for, with no
 * "first firework is silent" race), deterministic, and dependency-free.
 */

/** The four stand-ins. Each one is a placeholder awaiting a real recording. */
export type PlaceholderId = 'sea_wash' | 'crowd_murmur' | 'bell' | 'firework_boom'

/**
 * Deterministic PRNG (mulberry32), mirroring `src/world/layout.ts` so the same
 * trick is used in both halves of the project. Deliberately duplicated rather
 * than imported: the audio engine must be able to boot before the 3D world
 * module graph exists (it is unlocked from a tap on the entry screen).
 */
function createRng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** One-pole low-pass. `cutoff` in Hz. Cheap, stable, good enough for noise beds. */
function onePoleCoefficient(cutoffHz: number, sampleRate: number): number {
  const x = Math.exp((-2 * Math.PI * cutoffHz) / sampleRate)
  return x
}

/**
 * Two-pole resonator — the voice-like formants in the crowd bed. Returns a
 * stateful step function so each resonator keeps its own history.
 */
function createResonator(freqHz: number, q: number, sampleRate: number): (x: number) => number {
  const w = (2 * Math.PI * freqHz) / sampleRate
  const r = Math.exp(-w / (2 * q))
  const a1 = 2 * r * Math.cos(w)
  const a2 = -(r * r)
  let y1 = 0
  let y2 = 0
  return (x: number) => {
    const y = x * (1 - r) + a1 * y1 + a2 * y2
    y2 = y1
    y1 = y
    return y
  }
}

/**
 * Make a looping buffer seamless by crossfading its tail back over its head.
 * Without this every loop point clicks, and a click every 8 seconds is exactly
 * the kind of artefact that gets blamed on the panner instead of the asset.
 * The buffer gets `fade` seconds shorter.
 */
function sealLoop(data: Float32Array, fadeSamples: number): Float32Array {
  const out = new Float32Array(data.length - fadeSamples)
  out.set(data.subarray(0, out.length))
  for (let i = 0; i < fadeSamples; i++) {
    // Equal-power crossfade: constant perceived level across the splice.
    const t = i / fadeSamples
    const a = Math.cos(t * Math.PI * 0.5)
    const b = Math.sin(t * Math.PI * 0.5)
    out[i] = (out[i] ?? 0) * b + (data[out.length + i] ?? 0) * a
  }
  return out
}

/** Peak-normalise to `peak` so placeholders do not blow the mix apart. */
function normalise(channels: Float32Array[], peak: number): void {
  let max = 0
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) max = Math.max(max, Math.abs(ch[i] ?? 0))
  }
  if (max <= 1e-6) return
  const k = peak / max
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) ch[i] = (ch[i] ?? 0) * k
  }
}

/**
 * PLACEHOLDER — sea wash. Awaiting a real recording of the surf at Fort Kochi
 * beach / the breakwater.
 *
 * Brown-ish noise for the body of the water, a band of hiss for the gravel
 * rattle as a wave drains, and a swell envelope built only from LFO periods
 * that divide the loop exactly — so the envelope, like the noise, is seamless.
 */
function renderSeaWash(sampleRate: number): Float32Array[] {
  const loopSeconds = 9
  const fade = Math.floor(sampleRate * 1.2)
  const n = Math.floor(sampleRate * loopSeconds) + fade
  const out: Float32Array[] = [new Float32Array(n), new Float32Array(n)]
  const period = sampleRate * loopSeconds

  for (let c = 0; c < 2; c++) {
    // Decorrelated noise per channel gives the bed real stereo width.
    const rng = createRng(0x5ea + c * 977)
    const lowA = onePoleCoefficient(320, sampleRate)
    const hissA = onePoleCoefficient(1400, sampleRate)
    let low = 0
    let hiss = 0
    const ch = out[c] as Float32Array
    for (let i = 0; i < n; i++) {
      const white = rng() * 2 - 1
      low = low * lowA + white * (1 - lowA)
      hiss = hiss * hissA + white * (1 - hissA)
      const high = white - hiss // crude high-pass: the drain rattle
      const p = (i % period) / period
      // Three commensurate swells: 1, 2 and 3 waves per loop, offset per side.
      const swell =
        0.45 * Math.sin(2 * Math.PI * p + c * 0.6) +
        0.33 * Math.sin(4 * Math.PI * p + 1.7 + c * 0.4) +
        0.22 * Math.sin(6 * Math.PI * p + 3.1)
      const s = (swell + 1) * 0.5
      const breaking = s * s * s
      ch[i] = low * (0.35 + 0.65 * s) * 3.2 + high * breaking * 0.5
    }
  }
  const sealed = out.map((ch) => sealLoop(ch, fade))
  normalise(sealed, 0.7)
  return sealed
}

/**
 * PLACEHOLDER — crowd murmur bed. Awaiting a real recording of a packed Parade
 * Ground. One voice-shaped layer only: the engine stacks and pans several
 * instances of this at the actual cluster centroids, so the "crowd" is made of
 * many quiet beds rather than one loud loop (see useSpatialAudio).
 */
function renderCrowdMurmur(sampleRate: number): Float32Array[] {
  const loopSeconds = 7
  const fade = Math.floor(sampleRate * 1.0)
  const n = Math.floor(sampleRate * loopSeconds) + fade
  const out: Float32Array[] = [new Float32Array(n), new Float32Array(n)]

  for (let c = 0; c < 2; c++) {
    const rng = createRng(0xc0ffee + c * 7919)
    // Formant-ish resonances: a mouth-shaped band rather than flat hiss.
    const formants = [
      { res: createResonator(430, 7, sampleRate), amp: 1.0 },
      { res: createResonator(820, 9, sampleRate), amp: 0.7 },
      { res: createResonator(1320, 11, sampleRate), amp: 0.45 },
      { res: createResonator(2100, 13, sampleRate), amp: 0.22 },
    ]
    const rumbleA = onePoleCoefficient(180, sampleRate)
    let rumble = 0
    // Slow flutter so the bed breathes like a room full of people, not a fan.
    let flutter = 0
    const flutterA = onePoleCoefficient(3.5, sampleRate)
    const ch = out[c] as Float32Array
    for (let i = 0; i < n; i++) {
      const white = rng() * 2 - 1
      rumble = rumble * rumbleA + white * (1 - rumbleA)
      flutter = flutter * flutterA + white * (1 - flutterA)
      let v = 0
      for (const f of formants) v += f.res(white) * f.amp
      ch[i] = (v * 2.4 + rumble * 1.6) * (0.75 + flutter * 9)
    }
  }
  const sealed = out.map((ch) => sealLoop(ch, fade))
  normalise(sealed, 0.55)
  return sealed
}

/**
 * PLACEHOLDER — bell. Stands in for the rain tree's clay bells and, pitched
 * down by the engine, the Santa Cruz Basilica bells at midnight. Awaiting real
 * recordings of both (they sound nothing alike; one stand-in is a stopgap).
 *
 * Additive inharmonic partials with per-partial decay, which is what makes a
 * struck body sound struck rather than plucked, plus a short noise strike.
 */
function renderBell(sampleRate: number): Float32Array[] {
  const seconds = 3.2
  const n = Math.floor(sampleRate * seconds)
  const out: Float32Array[] = [new Float32Array(n), new Float32Array(n)]
  const f0 = 1180 // small clay bell
  const partials = [
    { ratio: 1.0, amp: 1.0, decay: 1.9 },
    { ratio: 2.76, amp: 0.62, decay: 1.1 },
    { ratio: 5.4, amp: 0.34, decay: 0.6 },
    { ratio: 8.93, amp: 0.18, decay: 0.33 },
    { ratio: 13.34, amp: 0.08, decay: 0.19 },
  ]
  const rng = createRng(0xbe11)
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate
    let v = 0
    for (const p of partials) {
      v += Math.sin(2 * Math.PI * f0 * p.ratio * t) * p.amp * Math.exp(-t / p.decay)
    }
    // The strike: a few milliseconds of noise, or it has no "clink".
    const strike = (rng() * 2 - 1) * Math.exp(-t / 0.006) * 0.8
    const s = v * 0.3 + strike
    // Tiny inter-channel delay for air, not a true stereo recording.
    const a = out[0] as Float32Array
    const b = out[1] as Float32Array
    a[i] = s
    if (i > 7) b[i] = (a[i - 7] ?? 0) * 0.95
  }
  normalise(out, 0.8)
  return out
}

/**
 * PLACEHOLDER — firework report. Awaiting real recordings (ideally two: a close
 * crack and a distant boom). The engine shapes this one buffer by distance:
 * close plays it dry and bright, far plays it low-passed with an echo tail, so
 * even a single stand-in exercises the distance-colour path properly.
 */
function renderFireworkBoom(sampleRate: number): Float32Array[] {
  const seconds = 2.4
  const n = Math.floor(sampleRate * seconds)
  const out: Float32Array[] = [new Float32Array(n), new Float32Array(n)]
  for (let c = 0; c < 2; c++) {
    const rng = createRng(0xf1be + c * 331)
    const bodyA = onePoleCoefficient(140, sampleRate)
    const rumbleA = onePoleCoefficient(650, sampleRate)
    let body = 0
    let rumble = 0
    const ch = out[c] as Float32Array
    for (let i = 0; i < n; i++) {
      const t = i / sampleRate
      const white = rng() * 2 - 1
      body = body * bodyA + white * (1 - bodyA)
      rumble = rumble * rumbleA + white * (1 - rumbleA)
      // 2 ms attack so it reads as an impact, not a fade-in.
      const attack = Math.min(1, t / 0.002)
      const crack = white * Math.exp(-t / 0.035) * 0.9
      const thump = body * Math.exp(-t / 0.28) * 7
      const sweep = Math.sin(2 * Math.PI * (52 - 26 * Math.min(1, t / 0.5)) * t) * Math.exp(-t / 0.22) * 0.6
      const tail = rumble * Math.exp(-t / 1.1) * 1.1
      ch[i] = attack * (crack + thump + sweep + tail)
    }
  }
  normalise(out, 0.92)
  return out
}

const RENDERERS: Record<PlaceholderId, (sampleRate: number) => Float32Array[]> = {
  sea_wash: renderSeaWash,
  crowd_murmur: renderCrowdMurmur,
  bell: renderBell,
  firework_boom: renderFireworkBoom,
}

/** Which placeholders are safe to loop (the two beds); the hits are one-shots. */
export const PLACEHOLDER_LOOPS: Readonly<Record<PlaceholderId, boolean>> = {
  sea_wash: true,
  crowd_murmur: true,
  bell: false,
  firework_boom: false,
}

/**
 * Render a placeholder into a buffer for `ctx`. Synchronous and pure given the
 * sample rate; the engine caches the result, since rendering nine seconds of
 * noise is a few milliseconds of work we only want to do once.
 */
export function renderPlaceholder(ctx: BaseAudioContext, id: PlaceholderId): AudioBuffer {
  const channels = RENDERERS[id](ctx.sampleRate)
  const length = channels[0]?.length ?? 1
  const buffer = ctx.createBuffer(channels.length, length, ctx.sampleRate)
  for (let c = 0; c < channels.length; c++) {
    const data = channels[c]
    // getChannelData().set() rather than copyToChannel(): no second copy of a
    // megabyte of noise, and no typed-array variance bickering.
    if (data) buffer.getChannelData(c).set(data)
  }
  return buffer
}
