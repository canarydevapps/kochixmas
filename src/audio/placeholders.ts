import { renderBreeze, renderCanopy, renderWaterLap } from './ambienceSynth'
import { createResonator, createRng, normalise, onePoleCoefficient, sealLoop } from './dsp'
import { FOOTSTEP_VARIANTS, renderFootstep } from './footstepSynth'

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
 *   boat_party     → the tour boats' sound systems (boat_music)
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

/**
 * Everything this engine can make a sound out of without a recording.
 *
 * TWO CLASSES OF ENTRY, and the distinction matters when reading the manifest:
 *
 *  - PLACEHOLDERS, awaiting a licensed recording: `sea_wash`, `crowd_murmur`,
 *    `bell`, `firework_boom`, `boat_party`. They are honest stand-ins so that the spatial
 *    engine can be heard and debugged, and every one of them should be
 *    replaced before launch.
 *
 *  - SYNTHESIS, which is the real thing: the six footsteps, the breeze, the
 *    canopy and the water lap. These are filtered noise with structure, which
 *    is what those sounds physically are, and a recording would not obviously
 *    beat them. They are not waiting for anything. See footstepSynth.ts and
 *    ambienceSynth.ts for why each one is in this class.
 */
export type PlaceholderId =
  // Placeholders — awaiting recordings.
  | 'sea_wash'
  | 'crowd_murmur'
  | 'bell'
  | 'firework_boom'
  | 'boat_party'
  // Synthesis — the finished article.
  | 'breeze'
  | 'canopy'
  | 'water_lap'
  | 'step_grass'
  | 'step_stone'
  | 'step_sand'
  | 'step_tar'
  | 'step_wood'
  | 'step_pontoon'
  | 'step_matting'
  | 'step_bridge'
  | 'step_water'
  | 'step_deck'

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

/**
 * PLACEHOLDER — a tour boat's sound system, heard from the water.
 *
 * AWAITING A LICENSED TRACK, and it will be the last source cleared: a music
 * bed needs a sync licence rather than a field recording. Said plainly, as the
 * PA's own synth is: nobody will mistake this for a record. It is a tone
 * generator standing where a boat's speakers stand, which is what the spatial
 * model needs in order to be heard working — "music that pans and dopplers as
 * the boat goes by" is untestable against silence.
 *
 * Shaped as music heard ACROSS WATER rather than as music: the kick and the
 * bass carry, the top end does not, and the whole thing sits behind a slow
 * filter sweep. The engine's own `bassOnlyBeyond` then takes the rest away
 * with distance, so a boat at 80 m is a thump and a boat alongside is a party.
 *
 * Four bars of 4/4 at 120 BPM in 8 seconds: 16 beats, a whole number, so the
 * bar line lands exactly on the loop point and the crossfade has nothing to
 * smear. Picking a tempo that did NOT divide the loop would put a half-beat
 * splice in the middle of every repeat, which is heard as a stumble and
 * invariably blamed on the panner.
 */
function renderBoatParty(sampleRate: number): Float32Array[] {
  const loopSeconds = 8
  const bpm = 120
  const beat = 60 / bpm
  const fade = Math.floor(sampleRate * 0.9)
  const n = Math.floor(sampleRate * loopSeconds) + fade
  const out: Float32Array[] = [new Float32Array(n), new Float32Array(n)]

  // A minor pentatonic over two bars, root A1 — the same scale the PA uses, so
  // a boat passing the dance floor is not in a different key from it.
  const root = 55
  const semitones = [0, 0, 7, 0, 3, 0, 10, 7]
  const hz = (s: number) => root * 2 ** (s / 12)

  for (let c = 0; c < 2; c++) {
    const rng = createRng(0xb0a7 + c * 7717)
    const ch = out[c] as Float32Array
    // The air in front of the speakers: a little hiss, a lot of low rumble.
    const rumbleA = onePoleCoefficient(140, sampleRate)
    const airA = onePoleCoefficient(3200, sampleRate)
    let rumble = 0
    let air = 0
    const cone = createResonator(1500 + c * 90, 2.5, sampleRate)

    for (let i = 0; i < n; i++) {
      const t = i / sampleRate
      const position = t % loopSeconds
      const beatIndex = Math.floor(position / beat)
      const intoBeat = position - beatIndex * beat

      // Kick, four to the floor. A sine whose pitch drops from 95 to 48 Hz over
      // its first 60 ms, which is what gives a kick its punch rather than its
      // being a click with bass behind it.
      const kickEnv = Math.exp(-intoBeat * 14)
      const kickHz = 48 + 47 * Math.exp(-intoBeat * 34)
      const kick = Math.sin(2 * Math.PI * kickHz * intoBeat) * kickEnv

      // Bass, one note a beat, slightly detuned per channel for width.
      const note = hz(semitones[beatIndex % semitones.length]) * (1 + c * 0.0015)
      const bassEnv = Math.exp(-intoBeat * 3.2) * (1 - Math.exp(-intoBeat * 60))
      const bass =
        (Math.sin(2 * Math.PI * note * t) * 0.7 +
          Math.sin(4 * Math.PI * note * t) * 0.22) *
        bassEnv

      // Offbeat hat: a short band of noise, which is physically what it is.
      const white = rng() * 2 - 1
      air = air * airA + white * (1 - airA)
      const high = white - air
      const offbeat = Math.abs(intoBeat - beat * 0.5)
      const hat = high * Math.exp(-offbeat * 220) * 0.5

      // A stab every other bar, so eight seconds does not read as one bar
      // repeated. Through a cone resonance, so it sounds like a speaker.
      const bar = Math.floor(position / (beat * 4))
      const intoBar = position - bar * beat * 4
      const stabEnv = bar % 2 === 1 ? Math.exp(-Math.abs(intoBar - beat * 2.5) * 9) : 0
      const stab = cone(white) * stabEnv * 0.35

      rumble = rumble * rumbleA + white * (1 - rumbleA)

      // One slow sweep over the whole loop, so the bed breathes. Built from a
      // period that divides the loop exactly, for the same reason as the tempo.
      const sweep = 0.72 + 0.28 * Math.sin((2 * Math.PI * position) / loopSeconds + c)

      ch[i] = (kick * 1.5 + bass * 1.1 + hat * sweep + stab + rumble * 0.5) * 0.5
    }
  }

  const sealed = out.map((channel) => sealLoop(channel, fade))
  normalise(sealed, 0.78)
  return sealed
}

type Renderer = (sampleRate: number, variant: number) => Float32Array[]

const RENDERERS: Record<PlaceholderId, Renderer> = {
  sea_wash: renderSeaWash,
  crowd_murmur: renderCrowdMurmur,
  bell: renderBell,
  firework_boom: renderFireworkBoom,
  boat_party: renderBoatParty,
  breeze: renderBreeze,
  canopy: renderCanopy,
  water_lap: renderWaterLap,
  step_grass: (sr, v) => renderFootstep(sr, 'grass', v),
  step_stone: (sr, v) => renderFootstep(sr, 'stone', v),
  step_sand: (sr, v) => renderFootstep(sr, 'sand', v),
  step_tar: (sr, v) => renderFootstep(sr, 'tar', v),
  step_wood: (sr, v) => renderFootstep(sr, 'wood', v),
  step_pontoon: (sr, v) => renderFootstep(sr, 'pontoon', v),
  step_matting: (sr, v) => renderFootstep(sr, 'matting', v),
  step_bridge: (sr, v) => renderFootstep(sr, 'bridge', v),
  step_water: (sr, v) => renderFootstep(sr, 'water', v),
  step_deck: (sr, v) => renderFootstep(sr, 'deck', v),
}

/** Which placeholders are safe to loop (the beds); the hits are one-shots. */
export const PLACEHOLDER_LOOPS: Readonly<Record<PlaceholderId, boolean>> = {
  sea_wash: true,
  crowd_murmur: true,
  bell: false,
  firework_boom: false,
  boat_party: true,
  breeze: true,
  canopy: true,
  water_lap: true,
  step_grass: false,
  step_stone: false,
  step_sand: false,
  step_tar: false,
  step_wood: false,
  step_pontoon: false,
  step_matting: false,
  step_bridge: false,
  step_water: false,
  step_deck: false,
}

/**
 * How many independent renderings each id has. More than one only where the
 * sound fires repeatedly and fast enough that a single buffer would be heard
 * as a repeat — i.e. the footsteps. See footstepSynth.ts.
 */
export function placeholderVariants(id: PlaceholderId): number {
  return id.startsWith('step_') ? FOOTSTEP_VARIANTS : 1
}

/**
 * Render a placeholder into a buffer for `ctx`. Synchronous and pure given the
 * sample rate and variant; the engine caches the result, since rendering nine
 * seconds of noise is a few milliseconds of work we only want to do once.
 */
export function renderPlaceholder(ctx: BaseAudioContext, id: PlaceholderId, variant = 0): AudioBuffer {
  const channels = RENDERERS[id](ctx.sampleRate, variant)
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
