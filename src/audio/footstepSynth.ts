import { createResonator, createRng, normalise, onePoleCoefficient } from './dsp'
import type { Surface } from './sources'

/**
 * FOOTSTEPS, SYNTHESISED.
 *
 * These are not placeholders waiting for a recording in the way the chenda or a
 * vendor's call is. A footstep is a short, broadband impact with almost no
 * recognisable content, and it is one of the few sounds in this world that
 * synthesis gets genuinely right — which matters, because footsteps are the
 * single loudest "I am really here" cue a third-person world has and we are
 * never going to be handed six surfaces' worth of licensed foley.
 *
 * THE MODEL. A real footstep is four things layered:
 *
 *   1. A low THUMP — the body's mass arriving. Pitch depends on what is under
 *      the ground: earth swallows it, a timber deck over water rings with it.
 *   2. A spray of GRAINS — dry grass, sand and gravel do not hiss, they
 *      crunch: a dozen discrete micro-impacts spread over ~60 ms. This is the
 *      difference between a footstep and a burst of filtered noise, and it is
 *      the thing most cheap foley gets wrong.
 *   3. Resonant MODES — a hollow bridge deck or a jetty plank is a struck
 *      object with pitch. Paving and grass have none.
 *   4. A SCUFF tail — the foot sliding the last centimetres, long on sand,
 *      absent on stone.
 *
 * Every surface is the same renderer with a different recipe, so the surfaces
 * are genuinely comparable rather than six unrelated noises, and so retuning
 * one is a number rather than a rewrite.
 *
 * VARIANTS. One buffer plus a random playback rate is the classic machine-gun
 * footstep. Each surface therefore renders several independent variants from
 * different seeds — different grain scatter, different noise — and the engine
 * picks one per step. Six is enough that the repeat is inaudible at a sprint.
 */

export const FOOTSTEP_VARIANTS = 6

/**
 * The first variant that is rendered SCUFFED — a long slide tail on the end of
 * the impact, which is what a foot that is being pushed off rather than placed
 * actually does.
 *
 * Why it is baked into the variants rather than layered on at playback: a scuff
 * is a second sound event a few milliseconds after the strike, and the only way
 * to add one at playback is a second one-shot. At a sprint's 3.4 steps a second
 * with a 0.36 s tail that doubles the live voice count against a one-shot
 * budget of `max(6, maxVoices/2)`, and the first thing to be refused once the
 * budget is full is the next footstep. Rendering it into the buffer costs
 * nothing at playback and cannot starve the thing it is decorating.
 *
 * `footsteps.ts` draws from [0, FOOTSTEP_SCUFF_FIRST) at a stroll and from
 * [FOOTSTEP_SCUFF_FIRST, FOOTSTEP_VARIANTS) more and more often as the pace
 * rises. Both bands hold at least two renderings, which is what lets the caller
 * guarantee that no two consecutive steps use the same buffer.
 */
export const FOOTSTEP_SCUFF_FIRST = 4

interface Mode {
  readonly hz: number
  readonly decay: number
  readonly amp: number
}

interface StepRecipe {
  readonly seconds: number
  /** Peak the buffer is normalised to: this is how surfaces differ in loudness. */
  readonly peak: number
  /** The body arriving. */
  readonly thumpHz: number
  readonly thumpDecay: number
  readonly thumpAmp: number
  /** Surface texture: band centre, sharpness, and how long it rattles. */
  readonly grainHz: number
  readonly grainQ: number
  readonly grainAmp: number
  /** How many discrete micro-impacts, over how long, each decaying how fast. */
  readonly grains: number
  readonly grainSpread: number
  readonly grainDecay: number
  /** The slide-off. */
  readonly scuffHz: number
  readonly scuffDecay: number
  readonly scuffAmp: number
  /** Struck-object ring. Empty for ground that does not ring. */
  readonly modes: readonly Mode[]
}

/**
 * The six surfaces. Tuned by ear against what each place actually is:
 *
 *   grass    the festival ground itself — dry December grass over packed earth
 *   stone    the promenade paving, the bridge's aprons and the park's paths
 *   sand     the strip the water has wetted, and the park's sandpit
 *   tar      metalled road (kept for when the streets come back)
 *   wood     the jetty's planks, suspended over water
 *   pontoon  the jetty's floating dock: the same planks on sealed floats
 *   matting  the park's rubber safety surfacing, which absorbs everything
 *   bridge   the arch bridge's deck — a hollow box that booms
 */
const RECIPES: Readonly<Record<Surface, StepRecipe>> = {
  grass: {
    seconds: 0.24,
    peak: 0.5,
    thumpHz: 74,
    thumpDecay: 0.042,
    thumpAmp: 0.55,
    grainHz: 2600,
    grainQ: 1.6,
    grainAmp: 1,
    grains: 13,
    grainSpread: 0.055,
    grainDecay: 0.009,
    scuffHz: 1500,
    scuffDecay: 0.07,
    scuffAmp: 0.3,
    modes: [],
  },
  stone: {
    seconds: 0.2,
    peak: 0.62,
    thumpHz: 96,
    thumpDecay: 0.028,
    thumpAmp: 0.4,
    grainHz: 4200,
    grainQ: 1.1,
    grainAmp: 0.85,
    grains: 4,
    grainSpread: 0.012,
    grainDecay: 0.006,
    scuffHz: 3200,
    scuffDecay: 0.022,
    scuffAmp: 0.22,
    // A slab under a shoe has one short slap, not a ring.
    modes: [{ hz: 880, decay: 0.03, amp: 0.3 }],
  },
  sand: {
    seconds: 0.32,
    peak: 0.42,
    thumpHz: 58,
    thumpDecay: 0.055,
    thumpAmp: 0.42,
    grainHz: 1500,
    grainQ: 0.8,
    grainAmp: 0.75,
    grains: 22,
    grainSpread: 0.1,
    grainDecay: 0.016,
    scuffHz: 900,
    scuffDecay: 0.14,
    scuffAmp: 0.6,
    modes: [],
  },
  tar: {
    seconds: 0.21,
    peak: 0.55,
    thumpHz: 88,
    thumpDecay: 0.032,
    thumpAmp: 0.45,
    grainHz: 3100,
    grainQ: 1.2,
    grainAmp: 0.7,
    grains: 6,
    grainSpread: 0.02,
    grainDecay: 0.007,
    scuffHz: 2200,
    scuffDecay: 0.035,
    scuffAmp: 0.28,
    modes: [],
  },
  wood: {
    seconds: 0.36,
    peak: 0.66,
    thumpHz: 110,
    thumpDecay: 0.05,
    thumpAmp: 0.5,
    grainHz: 3400,
    grainQ: 1.4,
    grainAmp: 0.5,
    grains: 3,
    grainSpread: 0.01,
    grainDecay: 0.005,
    scuffHz: 2600,
    scuffDecay: 0.03,
    scuffAmp: 0.18,
    // A plank between two joists: a low fundamental and two overtones.
    modes: [
      { hz: 184, decay: 0.16, amp: 0.55 },
      { hz: 327, decay: 0.1, amp: 0.3 },
      { hz: 521, decay: 0.07, amp: 0.16 },
    ],
  },
  pontoon: {
    /*
     * A FLOAT, not a plank. The same timber as `wood`, but what is under it is
     * a sealed drum half in the water instead of 2.4 m of air over a pile, and
     * the difference is audible in three places:
     *
     *   - the thump is lower and longer: the float has mass and the water
     *     holds it, so the deck moves under you instead of ringing;
     *   - the modes are lower and HEAVILY damped — water against the skin is a
     *     dissipative load, which is exactly the opposite of a plank over air;
     *   - the peak is lower. A pontoon is not loud, it is deep.
     */
    seconds: 0.44,
    peak: 0.6,
    thumpHz: 68,
    thumpDecay: 0.082,
    thumpAmp: 0.74,
    grainHz: 2900,
    grainQ: 1.3,
    grainAmp: 0.42,
    grains: 3,
    grainSpread: 0.012,
    grainDecay: 0.006,
    scuffHz: 2100,
    scuffDecay: 0.036,
    scuffAmp: 0.22,
    modes: [
      { hz: 96, decay: 0.21, amp: 0.6 },
      { hz: 152, decay: 0.12, amp: 0.26 },
      { hz: 247, decay: 0.055, amp: 0.1 },
    ],
  },
  matting: {
    /*
     * Wet-pour rubber crumb, 40 mm over a sub-base. The quietest ground in the
     * world and the only one with NOTHING in the top two octaves: the whole
     * point of the material is that it converts the impact to heat. So: no
     * grains (there is nothing loose on it), no modes (it cannot ring), a
     * soft low slap and a short rubbery squeak on the slide.
     */
    seconds: 0.19,
    peak: 0.3,
    thumpHz: 82,
    thumpDecay: 0.036,
    thumpAmp: 0.62,
    grainHz: 700,
    grainQ: 0.7,
    grainAmp: 0.2,
    grains: 2,
    grainSpread: 0.006,
    grainDecay: 0.005,
    scuffHz: 1100,
    scuffDecay: 0.026,
    scuffAmp: 0.3,
    modes: [],
  },
  bridge: {
    seconds: 0.5,
    peak: 0.78,
    thumpHz: 62,
    thumpDecay: 0.09,
    thumpAmp: 0.72,
    grainHz: 5200,
    grainQ: 1.6,
    grainAmp: 0.5,
    grains: 3,
    grainSpread: 0.008,
    grainDecay: 0.004,
    scuffHz: 3600,
    scuffDecay: 0.03,
    scuffAmp: 0.2,
    // The deck is a hollow box over water: it answers every step.
    modes: [
      { hz: 88, decay: 0.3, amp: 0.7 },
      { hz: 139, decay: 0.19, amp: 0.4 },
      { hz: 1840, decay: 0.05, amp: 0.1 },
    ],
  },
}

/**
 * One footstep, mono. Mono deliberately: the engine's StereoPannerNode places
 * it, and a step at your own feet has no stereo image of its own worth keeping.
 */
export function renderFootstep(sampleRate: number, surface: Surface, variant: number): Float32Array[] {
  const r = RECIPES[surface]
  const n = Math.max(1, Math.floor(sampleRate * r.seconds))
  const out = new Float32Array(n)
  const rng = createRng(0xf007 + variant * 7717 + surface.charCodeAt(0) * 131)

  // Grain envelope: a sum of one-sided exponentials at scattered onsets. Built
  // first, as a signal, so the texture band can be driven by it rather than
  // each grain needing its own filter.
  const env = new Float32Array(n)
  const onsets = Math.max(1, Math.round(r.grains))
  for (let g = 0; g < onsets; g++) {
    // Onsets cluster early: the heel lands, the rest follows as the foot rolls.
    const u = rng()
    const at = Math.floor(u * u * r.grainSpread * sampleRate)
    const amp = 0.35 + 0.65 * rng()
    const decay = r.grainDecay * (0.6 + 0.8 * rng())
    for (let i = at; i < n; i++) {
      const e = amp * Math.exp(-(i - at) / (decay * sampleRate))
      if (e < 1e-4) break
      env[i] += e
    }
  }

  // A scuffed rendering slides longer and louder off the same impact. Applied
  // to the RECIPE rather than mixed in afterwards so the normalisation below
  // still sees one event and the peak stays where the surface says it is.
  const scuffed = variant >= FOOTSTEP_SCUFF_FIRST
  const scuffDecay = r.scuffDecay * (scuffed ? 2.4 : 1)
  const scuffAmp = r.scuffAmp * (scuffed ? 1.7 : 1)

  const grainBand = createResonator(r.grainHz, r.grainQ, sampleRate)
  const scuffA = onePoleCoefficient(r.scuffHz, sampleRate)
  const thumpA = onePoleCoefficient(r.thumpHz * 2.2, sampleRate)
  let scuff = 0
  let thumpNoise = 0

  for (let i = 0; i < n; i++) {
    const t = i / sampleRate
    const white = rng() * 2 - 1

    // 1. Texture, gated by the grain envelope.
    let v = grainBand(white) * Math.min(env[i], 3) * r.grainAmp

    // 2. The body landing. Noise through a low one-pole plus a short pitch
    //    drop: a pure sine here reads as a kick drum, not a heel.
    thumpNoise = thumpNoise * thumpA + white * (1 - thumpA)
    const pitchDrop = Math.exp(-t / (r.thumpDecay * 0.7))
    v +=
      (thumpNoise * 4 + Math.sin(2 * Math.PI * r.thumpHz * (1 + 0.5 * pitchDrop) * t) * 0.5) *
      Math.exp(-t / r.thumpDecay) *
      r.thumpAmp

    // 3. Struck-object modes.
    for (const m of r.modes) {
      v += Math.sin(2 * Math.PI * m.hz * t + variant) * m.amp * Math.exp(-t / m.decay)
    }

    // 4. Scuff: starts a few milliseconds late, which is the foot settling.
    scuff = scuff * scuffA + white * (1 - scuffA)
    const slide = Math.min(1, t / 0.012) * Math.exp(-t / scuffDecay)
    v += scuff * slide * scuffAmp * 3

    // A 1 ms fade-in kills the DC step that a buffer starting mid-noise makes.
    out[i] = v * Math.min(1, t / 0.001)
  }

  // And a fade-out, or stopping mid-tail clicks.
  const tail = Math.min(n, Math.floor(sampleRate * 0.008))
  for (let i = 0; i < tail; i++) out[n - 1 - i] *= i / tail

  const channels = [out]
  normalise(channels, r.peak)
  return channels
}
