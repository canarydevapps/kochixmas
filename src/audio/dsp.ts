/**
 * The little DSP kit every synthesised sound in this engine is built from.
 *
 * Its own module, and not part of placeholders.ts, for one structural reason:
 * placeholders.ts owns the registry of renderers, and the renderers
 * (footstepSynth, ambienceSynth) need these helpers. Leaving them in the
 * registry module made the import graph a cycle, which ES modules tolerate
 * right up until someone moves a const to module scope and gets a temporal
 * dead zone instead of a footstep.
 *
 * Deliberately dependency-free: the audio engine has to be able to boot from a
 * tap on the entry screen, before the 3D world's module graph exists.
 */

/**
 * Deterministic PRNG (mulberry32), mirroring `src/world/layout.ts` so the same
 * trick is used in both halves of the project. Deliberately duplicated rather
 * than imported: the audio engine must be able to boot before the 3D world
 * module graph exists (it is unlocked from a tap on the entry screen).
 */
export function createRng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}


/** One-pole low-pass. `cutoff` in Hz. Cheap, stable, good enough for noise beds. */
export function onePoleCoefficient(cutoffHz: number, sampleRate: number): number {
  const x = Math.exp((-2 * Math.PI * cutoffHz) / sampleRate)
  return x
}


/**
 * Two-pole resonator — the voice-like formants in the crowd bed. Returns a
 * stateful step function so each resonator keeps its own history.
 */
export function createResonator(freqHz: number, q: number, sampleRate: number): (x: number) => number {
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
export function sealLoop(data: Float32Array, fadeSamples: number): Float32Array {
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
export function normalise(channels: Float32Array[], peak: number): void {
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

