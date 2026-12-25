import { createBiquad, createRng, normalise, type BiquadKind } from './dsp'
import type { StepSurface } from './sources'

/**
 * FOOTSTEPS, SYNTHESISED — FROM SHAPED NOISE, NEVER FROM TONES.
 *
 * WHY THIS WAS REWRITTEN. The owner's verdict on the old footsteps was "it
 * sounds like walking on metal", and the old renderer earned it. Three things in
 * it were tones:
 *
 *   1. Every surface's "thump" carried a pure SINE with a pitch drop — a
 *      kick-drum, not a heel.
 *   2. Stone, wood, pontoon and the bridge had sine "modes" with long decays:
 *      880 Hz on paving, 184/327/521 Hz on the jetty (an inharmonic set, which
 *      is precisely what a struck bar or a bell is), 88/139 Hz for 0.3 s plus a
 *      1840 Hz ping on the bridge. An inharmonic set of decaying sines IS the
 *      sound of metal.
 *   3. The texture band was a two-pole resonator driven by a cloud of 4-9 ms
 *      clicks at 2.6-5.2 kHz — a bright ticking that read as a shoe on a plate.
 *
 * So the tones are not tamed here, they are gone. Every layer below is WHITE
 * NOISE through BROAD, LOW-Q filters (Q <= 4, and almost all at or under 1),
 * shaped by an envelope. Nothing in this file calls `Math.sin`. A struck
 * structure's "hollowness" is a broad band (a formant), not a pitch.
 *
 * THE MODEL. A real step is a few short noise events, in order:
 *
 *   heel     the body's weight arriving: low-passed noise, energy 80-200 Hz,
 *            a few ms of attack and a few tens of ms of decay.
 *   body     the surface answering: a broad band — earth, a slab, a plank, a
 *            hollow deck — at the surface's own centre.
 *   texture  what lies on it: grass rustling, sand crunching, grit on paving,
 *            spray off the water. A cloud of tiny soft grains through a band.
 *   toe      the roll onto the ball of the foot tens of ms later: a softer,
 *            shorter scuff. On SCUFFED variants it slides longer.
 *   tail     what keeps going: sand settling, water sloshing.
 *
 * VARIATION. Each surface renders `FOOTSTEP_VARIANTS` independent takes from
 * different seeds, and every take also jitters its own recipe — each band's
 * centre by ~±10 %, each layer's level by ~±18 %, the heel-to-toe roll by ~±20 %
 * — so no two takes are the same step played back, and the engine then varies
 * level, rate and timing again per step (`footsteps.ts`). They are rendered
 * ONCE, ahead of time (`AudioEngine.prewarm`), and a step is only ever a buffer
 * playback: nothing is synthesised or wired up per step.
 */

/** Takes rendered per surface. */
export const FOOTSTEP_VARIANTS = 8

/**
 * The first take that is rendered SCUFFED — a longer, louder toe slide, which
 * is what a foot that is being pushed off rather than placed does. Baked into
 * the takes rather than layered at playback so it never costs a second voice.
 *
 * `footsteps.ts` draws from [0, FOOTSTEP_SCUFF_FIRST) at a stroll and from
 * [FOOTSTEP_SCUFF_FIRST, FOOTSTEP_VARIANTS) more often as the pace rises. Both
 * bands hold at least two takes, so "never the same take twice running" always
 * has somewhere to go.
 */
export const FOOTSTEP_SCUFF_FIRST = 5

/** The highest filter Q any footstep may use. Above this a band rings. */
export const FOOTSTEP_MAX_Q = 4

export interface StepFilter {
  readonly type: BiquadKind
  readonly hz: number
  readonly q: number
}

export type StepRole = 'heel' | 'body' | 'texture' | 'toe' | 'tail'

export interface StepLayer {
  readonly role: StepRole
  /**
   * What excites the filters. Only noise exists — `noise` is a continuous
   * burst, `grains` is the same noise gated by a cloud of tiny envelopes. There
   * is deliberately no oscillator option.
   */
  readonly source: 'noise' | 'grains'
  /** In series, in order. */
  readonly filters: readonly StepFilter[]
  /** Seconds after heel contact this layer starts. */
  readonly at: number
  /** Attack and decay time constants, seconds. */
  readonly attack: number
  readonly decay: number
  /** Relative peak of this layer in the mix (each layer is peak-normalised first). */
  readonly level: number
  /** `grains` only: how many, spread over how long, each decaying how fast. */
  readonly grains?: number
  readonly spread?: number
  readonly grainDecay?: number
}

export interface StepProfile {
  readonly seconds: number
  /** Peak the take is normalised to: how surfaces differ in loudness. */
  readonly peak: number
  readonly layers: readonly StepLayer[]
}

const lp = (hz: number, q = 0.707): StepFilter => ({ type: 'lowpass', hz, q })
const hp = (hz: number, q = 0.707): StepFilter => ({ type: 'highpass', hz, q })
const bp = (hz: number, q: number): StepFilter => ({ type: 'bandpass', hz, q })

/**
 * The heel, shared shape: noise high-passed off the sub-rumble and low-passed
 * twice (12 + 12 dB/oct) so its energy sits in 80-200 Hz. `hz` is the low-pass
 * corner, `decay` how long the weight takes to arrive.
 */
const heel = (hz: number, decay: number, level = 1, attack = 0.0025): StepLayer => ({
  role: 'heel',
  source: 'noise',
  filters: [hp(55), lp(hz), lp(hz * 1.15)],
  at: 0,
  attack,
  decay,
  level,
})

/**
 * Tuned by ear against what each place is:
 *
 *   grass    the festival ground — dry December grass over packed earth
 *   stone    the promenade paving, the bridge aprons, the park's paths
 *   sand     the strip the water has wetted, the beach, the park's sandpit
 *   tar      metalled road (kept for when the streets come back)
 *   wood     the jetty's planks, 2.4 m of air under them
 *   pontoon  the jetty's floating dock: the same planks on sealed floats
 *   deck     a boat being ridden: timber laid on a hull
 *   matting  the park's rubber safety surfacing, which absorbs everything
 *   bridge   the arch bridge's deck and stairs — firm, with a dull hollow under
 *   water    wading in the beach's shallows
 */
export const FOOTSTEP_PROFILES: Readonly<Record<StepSurface, StepProfile>> = {
  grass: {
    // A soft thud into earth, then the blades rustling round the shoe.
    seconds: 0.26,
    peak: 0.5,
    layers: [
      heel(170, 0.034, 1),
      { role: 'body', source: 'noise', filters: [bp(420, 0.8)], at: 0.001, attack: 0.003, decay: 0.028, level: 0.5 },
      {
        role: 'texture',
        source: 'grains',
        filters: [hp(1600), lp(6500)],
        at: 0.004,
        attack: 0.004,
        decay: 0.07,
        level: 0.3,
        grains: 28,
        spread: 0.09,
        grainDecay: 0.007,
      },
      { role: 'toe', source: 'noise', filters: [bp(1100, 0.7)], at: 0.07, attack: 0.008, decay: 0.03, level: 0.3 },
    ],
  },
  sand: {
    // Dull: the heel sinks rather than lands, a dense low crunch of grains,
    // and a long soft hiss of sand shifting and settling.
    seconds: 0.4,
    peak: 0.44,
    layers: [
      heel(150, 0.045, 0.9, 0.004),
      {
        role: 'texture',
        source: 'grains',
        filters: [bp(1250, 0.7), lp(3500)],
        at: 0.003,
        attack: 0.003,
        decay: 0.06,
        level: 0.6,
        grains: 42,
        spread: 0.075,
        grainDecay: 0.0045,
      },
      { role: 'tail', source: 'noise', filters: [bp(850, 0.6), lp(2400)], at: 0.03, attack: 0.03, decay: 0.09, level: 0.32 },
      {
        role: 'toe',
        source: 'grains',
        filters: [bp(1000, 0.7)],
        at: 0.085,
        attack: 0.006,
        decay: 0.05,
        level: 0.24,
        grains: 16,
        spread: 0.05,
        grainDecay: 0.005,
      },
    ],
  },
  stone: {
    // Crisp and short: a firm heel, a sole tapping a slab, a little grit.
    seconds: 0.18,
    peak: 0.56,
    layers: [
      heel(220, 0.022, 1, 0.0015),
      { role: 'body', source: 'noise', filters: [bp(650, 1)], at: 0, attack: 0.001, decay: 0.012, level: 0.5 },
      { role: 'texture', source: 'noise', filters: [hp(1500), lp(5500)], at: 0, attack: 0.0004, decay: 0.006, level: 0.45 },
      {
        role: 'toe',
        source: 'grains',
        filters: [hp(1100), lp(5000)],
        at: 0.055,
        attack: 0.0006,
        decay: 0.02,
        level: 0.32,
        grains: 4,
        spread: 0.012,
        grainDecay: 0.004,
      },
    ],
  },
  tar: {
    // Stone with the edge taken off: tarmac gives a little.
    seconds: 0.2,
    peak: 0.5,
    layers: [
      heel(200, 0.026, 1, 0.002),
      { role: 'body', source: 'noise', filters: [bp(550, 0.9)], at: 0, attack: 0.0015, decay: 0.014, level: 0.45 },
      {
        role: 'texture',
        source: 'grains',
        filters: [hp(1300), lp(4200)],
        at: 0.001,
        attack: 0.002,
        decay: 0.03,
        level: 0.28,
        grains: 9,
        spread: 0.02,
        grainDecay: 0.004,
      },
      { role: 'toe', source: 'noise', filters: [bp(1300, 0.8)], at: 0.06, attack: 0.002, decay: 0.016, level: 0.26 },
    ],
  },
  wood: {
    // A hollow KNOCK: a plank over air is a broad formant around 300 Hz, not a
    // pitch. Q 2.2 there is a ~2 ms ring — "thock", not "tonk".
    seconds: 0.26,
    peak: 0.6,
    layers: [
      heel(200, 0.03, 0.85, 0.0018),
      { role: 'body', source: 'noise', filters: [bp(300, 2.2), lp(1200)], at: 0, attack: 0.0015, decay: 0.045, level: 1 },
      { role: 'body', source: 'noise', filters: [bp(760, 1.4)], at: 0, attack: 0.001, decay: 0.02, level: 0.36 },
      { role: 'texture', source: 'noise', filters: [hp(1500), lp(5000)], at: 0, attack: 0.0005, decay: 0.004, level: 0.18 },
      { role: 'toe', source: 'noise', filters: [bp(420, 1.5), lp(1800)], at: 0.06, attack: 0.0015, decay: 0.028, level: 0.36 },
    ],
  },
  pontoon: {
    // The same timber on a float with water against it: lower, deader, and a
    // little slosh under the deck as it gives.
    seconds: 0.34,
    peak: 0.56,
    layers: [
      heel(160, 0.045, 1, 0.003),
      { role: 'body', source: 'noise', filters: [bp(170, 1.8), lp(900)], at: 0, attack: 0.002, decay: 0.055, level: 0.8 },
      { role: 'body', source: 'noise', filters: [bp(520, 1.2)], at: 0, attack: 0.0015, decay: 0.018, level: 0.4 },
      { role: 'tail', source: 'noise', filters: [lp(650), hp(120)], at: 0.03, attack: 0.04, decay: 0.11, level: 0.2 },
      { role: 'toe', source: 'noise', filters: [bp(360, 1.3), lp(1500)], at: 0.065, attack: 0.002, decay: 0.03, level: 0.3 },
    ],
  },
  deck: {
    // A boat's deck: timber on a hull. Like the jetty's planks, shorter and
    // more damped — the hull is stiffer than a span between two piles.
    seconds: 0.24,
    peak: 0.55,
    layers: [
      heel(190, 0.03, 0.9, 0.002),
      { role: 'body', source: 'noise', filters: [bp(240, 2), lp(1000)], at: 0, attack: 0.0015, decay: 0.035, level: 0.85 },
      { role: 'body', source: 'noise', filters: [bp(620, 1.2)], at: 0, attack: 0.001, decay: 0.015, level: 0.3 },
      { role: 'texture', source: 'noise', filters: [hp(1400), lp(4500)], at: 0, attack: 0.0005, decay: 0.004, level: 0.14 },
      { role: 'toe', source: 'noise', filters: [bp(380, 1.4), lp(1600)], at: 0.06, attack: 0.0015, decay: 0.025, level: 0.3 },
    ],
  },
  matting: {
    // Rubber crumb: converts the impact to heat. A soft low slap, no grit,
    // nothing up top.
    seconds: 0.18,
    peak: 0.3,
    layers: [
      heel(180, 0.03, 1, 0.003),
      { role: 'body', source: 'noise', filters: [bp(480, 0.7), lp(1500)], at: 0, attack: 0.002, decay: 0.015, level: 0.4 },
      { role: 'toe', source: 'noise', filters: [bp(850, 0.7), lp(2000)], at: 0.06, attack: 0.004, decay: 0.02, level: 0.14 },
    ],
  },
  bridge: {
    // The arch bridge's deck and stairs: a firm tap like the paving, with a
    // deep, DULL hollow under it — a broad low band, not a boom that rings.
    seconds: 0.3,
    peak: 0.62,
    layers: [
      heel(170, 0.04, 1, 0.002),
      { role: 'body', source: 'noise', filters: [bp(135, 1.5), lp(600)], at: 0, attack: 0.003, decay: 0.065, level: 0.6 },
      { role: 'body', source: 'noise', filters: [bp(600, 1)], at: 0, attack: 0.001, decay: 0.012, level: 0.42 },
      { role: 'texture', source: 'noise', filters: [hp(1500), lp(5500)], at: 0, attack: 0.0004, decay: 0.005, level: 0.36 },
      {
        role: 'toe',
        source: 'grains',
        filters: [hp(1000), lp(4500)],
        at: 0.055,
        attack: 0.0008,
        decay: 0.02,
        level: 0.22,
        grains: 3,
        spread: 0.01,
        grainDecay: 0.004,
      },
    ],
  },
  water: {
    // Wading: the foot plunging, the splash it throws, spray falling back and
    // the slosh round the shin. Droplet "plinks" are tonal (a bubble is a
    // sine chirp), so the spray is noise grains and nothing else.
    seconds: 0.46,
    peak: 0.5,
    layers: [
      { role: 'heel', source: 'noise', filters: [hp(60), lp(320)], at: 0, attack: 0.006, decay: 0.05, level: 0.7 },
      { role: 'body', source: 'noise', filters: [hp(350), bp(1300, 0.6)], at: 0.004, attack: 0.012, decay: 0.1, level: 1 },
      {
        role: 'texture',
        source: 'grains',
        filters: [hp(1800), lp(6500)],
        at: 0.02,
        attack: 0.01,
        decay: 0.14,
        level: 0.32,
        grains: 32,
        spread: 0.18,
        grainDecay: 0.006,
      },
      { role: 'tail', source: 'noise', filters: [lp(700), hp(90)], at: 0.06, attack: 0.05, decay: 0.15, level: 0.42 },
      { role: 'toe', source: 'noise', filters: [bp(900, 0.6)], at: 0.1, attack: 0.02, decay: 0.07, level: 0.28 },
    ],
  },
}

/** A stable seed per surface and take. String-hashed: 'sand' and 'stone' share a first letter. */
function seedFor(surface: StepSurface, variant: number): number {
  let h = 0x811c9dc5
  for (let i = 0; i < surface.length; i++) {
    h ^= surface.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h ^ Math.imul(variant + 1, 0x9e3779b1)) >>> 0
}

/** Attack/decay envelope, 0 before `onset`. Peaks below 1; layers are normalised. */
function envelopeAt(t: number, onset: number, attack: number, decay: number): number {
  const u = t - onset
  if (u < 0) return 0
  return (1 - Math.exp(-u / attack)) * Math.exp(-u / decay)
}

/**
 * One take of one surface, mono. Mono deliberately: the engine's panner places
 * it, and a step at your own feet has no stereo image of its own worth keeping.
 */
export function renderFootstep(sampleRate: number, surface: StepSurface, variant: number): Float32Array[] {
  const profile = FOOTSTEP_PROFILES[surface]
  const rng = createRng(seedFor(surface, variant))
  /** 1 +- spread, uniform. */
  const jitter = (spread: number): number => 1 + (rng() * 2 - 1) * spread

  const scuffed = variant >= FOOTSTEP_SCUFF_FIRST
  const n = Math.max(1, Math.floor(sampleRate * profile.seconds * (scuffed ? 1.25 : 1)))
  const out = new Float32Array(n)
  const layer = new Float32Array(n)

  // One roll per take: how long this particular foot takes from heel to toe.
  const roll = jitter(0.2)

  for (const spec of profile.layers) {
    const toe = spec.role === 'toe'
    const at = spec.at * (toe ? roll : 1) + (spec.at > 0 ? rng() * 0.003 : 0)
    // A scuffed take drags the toe: longer and a touch louder.
    const decay = spec.decay * jitter(0.15) * (scuffed && toe ? 2.4 : 1)
    const level = spec.level * jitter(0.18) * (scuffed && toe ? 1.45 : 1)
    const filters = spec.filters.map((f) => createBiquad(f.type, f.hz * jitter(0.1), f.q, sampleRate))

    // The grain cloud, when there is one: soft micro-envelopes (no clicks:
    // ~0.6 ms attack each) clustered early, as the foot rolls into the ground.
    let gate: Float32Array | null = null
    if (spec.source === 'grains') {
      gate = new Float32Array(n)
      const count = Math.max(1, Math.round((spec.grains ?? 8) * jitter(0.2)))
      const spread = (spec.spread ?? 0.05) * (scuffed && toe ? 1.8 : 1)
      const gDecayBase = spec.grainDecay ?? 0.005
      for (let g = 0; g < count; g++) {
        const u = rng()
        const start = Math.floor((at + u * u * spread) * sampleRate)
        const amp = 0.3 + 0.7 * rng()
        const gDecay = gDecayBase * (0.5 + rng())
        const gAttack = 0.0006
        for (let i = Math.max(0, start); i < n; i++) {
          const s = (i - start) / sampleRate
          const e = amp * (1 - Math.exp(-s / gAttack)) * Math.exp(-s / gDecay)
          if (s > gAttack * 4 && e < 1e-4) break
          gate[i] = (gate[i] ?? 0) + e
        }
      }
    }

    let peak = 0
    for (let i = 0; i < n; i++) {
      const t = i / sampleRate
      let v = rng() * 2 - 1
      for (const f of filters) v = f(v)
      let e = envelopeAt(t, at, spec.attack, decay)
      if (gate) e = Math.min(1, e * 4) * Math.min(1.5, gate[i] ?? 0)
      v *= e
      layer[i] = v
      const a = Math.abs(v)
      if (a > peak) peak = a
    }
    if (peak <= 1e-9) continue
    const k = level / peak
    for (let i = 0; i < n; i++) out[i] = (out[i] ?? 0) + (layer[i] ?? 0) * k
  }

  // A 0.5 ms fade-in (no DC step) and a 12 ms fade-out (no click on the cut).
  const fadeIn = Math.max(1, Math.floor(sampleRate * 0.0005))
  for (let i = 0; i < Math.min(n, fadeIn); i++) out[i] = (out[i] ?? 0) * (i / fadeIn)
  const tail = Math.min(n, Math.floor(sampleRate * 0.012))
  for (let i = 0; i < tail; i++) out[n - 1 - i] = (out[n - 1 - i] ?? 0) * (i / tail)

  const channels = [out]
  // Takes differ a little in loudness too, as real steps do.
  normalise(channels, profile.peak * (0.88 + 0.12 * rng()))
  return channels
}
