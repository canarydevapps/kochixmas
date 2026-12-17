import { createResonator, createRng, normalise, onePoleCoefficient, sealLoop } from './dsp'

/**
 * AMBIENCE, SYNTHESISED — air, leaves and water.
 *
 * Like the footsteps, these three are sounds synthesis actually gets right:
 * they are all filtered noise with structure, and none of them carries
 * recognisable content that a listener could catch us faking. (A chenda or a
 * vendor's call is the opposite, which is why neither is synthesised anywhere
 * in this engine — see placeholders.ts.)
 *
 * All three are LOOPS, and the two rules every loop here obeys:
 *
 *  1. The modulation only uses periods that divide the loop exactly, so the
 *     envelope is continuous across the splice as well as the noise.
 *  2. Discrete events (a wave lapping) are never placed inside the crossfade
 *     region, so no event is ever heard cut in half.
 */

/**
 * The air of the place: the bed that plays everywhere, under everything.
 *
 * Mostly below 700 Hz with a thin top, and so slow that you stop hearing it
 * within seconds — which is the point. Its job is to stop the world sounding
 * like an anechoic chamber between the things you can actually name.
 */
export function renderBreeze(sampleRate: number): Float32Array[] {
  // 9 s, not 15: measured in Chrome at 48 kHz, every extra second of stereo
  // noise is ~17 ms of main-thread work, and this is the longest renderer in
  // the engine. Nine seconds of air is already past the point where anyone can
  // hear the repeat.
  const loopSeconds = 9
  const fade = Math.floor(sampleRate * 1.6)
  const n = Math.floor(sampleRate * loopSeconds) + fade
  const period = sampleRate * loopSeconds
  const out: Float32Array[] = [new Float32Array(n), new Float32Array(n)]

  for (let c = 0; c < 2; c++) {
    const rng = createRng(0xa12 + c * 4409)
    const bodyA = onePoleCoefficient(260, sampleRate)
    const topA = onePoleCoefficient(2600, sampleRate)
    let body = 0
    let top = 0
    const ch = out[c]
    for (let i = 0; i < n; i++) {
      const white = rng() * 2 - 1
      body = body * bodyA + white * (1 - bodyA)
      top = top * topA + white * (1 - topA)
      const p = (i % period) / period
      // One and two swells per loop, offset per channel: slow to the ear,
      // exactly periodic to the buffer.
      const swell =
        0.6 + 0.26 * Math.sin(2 * Math.PI * p + c * 1.1) + 0.14 * Math.sin(4 * Math.PI * p + 2.3)
      ch[i] = body * 3.4 * swell + (white - top) * 0.06 * swell
    }
  }
  const sealed = out.map((ch) => sealLoop(ch, fade))
  normalise(sealed, 0.5)
  return sealed
}

/**
 * The rain tree's canopy in the breeze.
 *
 * The tree is 69 m across with a 25 m apex, so what you hear standing under it
 * is thousands of small leaves at once: a bright, dry rustle that comes in
 * gusts, with the occasional low creak as a limb loads. The ~150 clay bells
 * hung in it are NOT baked in here — a bell every eight seconds in a loop is
 * the most obviously artificial sound a world can make. They are fired as
 * one-shots from scattered points in the crown instead (see useSpatialAudio).
 */
export function renderCanopy(sampleRate: number): Float32Array[] {
  const loopSeconds = 10
  const fade = Math.floor(sampleRate * 1.5)
  const n = Math.floor(sampleRate * loopSeconds) + fade
  const period = sampleRate * loopSeconds
  const out: Float32Array[] = [new Float32Array(n), new Float32Array(n)]

  for (let c = 0; c < 2; c++) {
    const rng = createRng(0x1eaf + c * 6151)
    // Leaves live in the 2-7 kHz band; below that is branch, above is nothing.
    const leafA = onePoleCoefficient(5200, sampleRate)
    const dullA = onePoleCoefficient(1300, sampleRate)
    let leaf = 0
    let dull = 0
    // The gust envelope is itself filtered noise, slow enough to read as wind
    // rather than as tremolo.
    let gust = 0
    const gustA = onePoleCoefficient(0.55, sampleRate)
    const creak = createResonator(148, 26, sampleRate)
    let creakDrive = 0
    const creakA = onePoleCoefficient(2.2, sampleRate)
    const ch = out[c]
    for (let i = 0; i < n; i++) {
      const white = rng() * 2 - 1
      leaf = leaf * leafA + white * (1 - leafA)
      dull = dull * dullA + white * (1 - dullA)
      gust = gust * gustA + white * (1 - gustA)
      creakDrive = creakDrive * creakA + white * (1 - creakA)
      const p = (i % period) / period
      // One slow breath per loop on top of the random gusting, so the loop has
      // a shape and its ends match.
      const breath = 0.55 + 0.45 * Math.sin(2 * Math.PI * p + c * 0.7)
      const g = Math.max(0, 0.35 + gust * 26) * breath
      // The rustle is the bright band minus the dull one: a band-pass by
      // subtraction, which costs two one-poles instead of a biquad.
      ch[i] = (leaf - dull) * 3.6 * g + creak(creakDrive * 12) * 0.5 * g * g
    }
  }
  const sealed = out.map((ch) => sealLoop(ch, fade))
  normalise(sealed, 0.6)
  return sealed
}

/**
 * Water lapping a bank — the channel and the backwater edge, not surf.
 *
 * A backwater does not break: it slaps. So this is a quiet continuous wash
 * with discrete LAP events scattered through it, each one a swell of
 * mid-filtered noise with a small bright slap at its head. The gaps between
 * laps are as much of the sound as the laps.
 *
 * MONO, unlike the breeze and the canopy, and for a reason rather than to save
 * the 2 MB: the bank is a LINE of emitters every 18 m, each panned to where it
 * actually is. A stereo buffer would give every one of them the same fake
 * width on top of its real position, which is the sound of a wide recording
 * being panned rather than the sound of a bank.
 */
export function renderWaterLap(sampleRate: number): Float32Array[] {
  const loopSeconds = 11
  const fade = Math.floor(sampleRate * 1.3)
  const body = Math.floor(sampleRate * loopSeconds)
  const n = body + fade
  const out: Float32Array[] = [new Float32Array(n)]

  // Lap onsets. The longest lap is ~0.75 s, and onsets stop early enough that
  // no lap is ever heard cut in half by the crossfade.
  const LAP_SECONDS = 0.75
  for (let c = 0; c < out.length; c++) {
    const rng = createRng(0x1a9 + c * 2749)
    const env = new Float32Array(n)
    const latest = body - Math.floor(LAP_SECONDS * sampleRate)
    let at = Math.floor(rng() * 1.2 * sampleRate)
    while (at < latest) {
      const amp = 0.45 + 0.55 * rng()
      const length = (0.3 + 0.45 * rng()) * sampleRate
      for (let i = 0; i < length && at + i < n; i++) {
        const w = i / length
        // Fast rise, slow fall: the slap then the drain.
        const shape = Math.pow(Math.sin(Math.PI * Math.pow(w, 0.55)), 1.6)
        env[at + i] += amp * shape
      }
      // max(1): the warm-up pass renders these at a token sample rate, and a
      // gap that rounds to zero samples would be an infinite loop.
      at += Math.max(1, Math.floor((0.7 + rng() * 2.1) * sampleRate))
    }

    const washA = onePoleCoefficient(420, sampleRate)
    const slapA = onePoleCoefficient(2300, sampleRate)
    const dullA = onePoleCoefficient(700, sampleRate)
    let wash = 0
    let slap = 0
    let dull = 0
    const ch = out[c]
    for (let i = 0; i < n; i++) {
      const white = rng() * 2 - 1
      wash = wash * washA + white * (1 - washA)
      slap = slap * slapA + white * (1 - slapA)
      dull = dull * dullA + white * (1 - dullA)
      const e = Math.min(env[i], 1.6)
      // Baseline wash is always there; the lap adds body and, at its peak, a
      // bright edge that is the water actually breaking on the stone.
      ch[i] = wash * (0.55 + 2.8 * e) * 2.2 + (slap - dull) * e * e * 1.4
    }
  }
  const sealed = out.map((ch) => sealLoop(ch, fade))
  normalise(sealed, 0.62)
  return sealed
}
