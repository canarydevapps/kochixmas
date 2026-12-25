import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  FOOTSTEP_MAX_Q,
  FOOTSTEP_PROFILES,
  FOOTSTEP_SCUFF_FIRST,
  FOOTSTEP_VARIANTS,
  renderFootstep,
} from '../../src/audio/footstepSynth'
import {
  CADENCE_TRIM_FROM,
  cadenceTrim,
  createFootsteps,
  footstepGainFor,
  type FootstepSink,
} from '../../src/audio/footsteps'
import { placeholderVariants, PLACEHOLDER_LOOPS, type PlaceholderId } from '../../src/audio/placeholders'
import {
  FOOTSTEP_BY_STEP_SURFACE,
  FOOTSTEP_BY_SURFACE,
  SOURCES,
  type StepSurface,
} from '../../src/audio/sources'
import { WADE_SPLASH_DEPTH, footstepSurfaceAt, isOverWater, surfaceAt } from '../../src/audio/site'
import { BRIDGE } from '../../src/world/marine/composition'
import { SHORE_X, SWIM_Z0, SWIM_Z1, beachHeightAt, waterDepthAt } from '../../src/world/beach/plan'
import { PLAYER_SPEED } from '../../src/world/avatar/speed'
import { cadenceFor } from '../../src/world/avatar/body/gait'

/*
 * THE FOOTSTEPS MUST NOT SOUND LIKE METAL.
 *
 * The owner's complaint was "walking sounds like metal", and the cause was
 * measurable: the old renderer mixed decaying SINE "modes" into stone, wood,
 * pontoon and the bridge, and a sine thump into every surface. The spectral
 * test below scores the worst narrow peak against its neighbourhood; the old
 * takes scored 47x (pontoon), 75x (bridge), 84x (stone, an 880 Hz ting) and
 * 185x (wood, a 185 Hz bar) — and a step built from broad noise scores ~3.
 */

const SR = 48000
const SURFACES = Object.keys(FOOTSTEP_PROFILES) as StepSurface[]

/* ------------------------------------------------------------------ *
 * Spectrum helpers
 * ------------------------------------------------------------------ */

const N = 1 << 15

function powerSpectrum(x: Float32Array): Float64Array {
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  for (let i = 0; i < Math.min(N, x.length); i++) re[i] = x[i]!
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const tr = re[i]!
      re[i] = re[j]!
      re[j] = tr
      const ti = im[i]!
      im[i] = im[j]!
      im[j] = ti
    }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    const half = len >> 1
    for (let i = 0; i < N; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < half; k++) {
        const a = i + k
        const b = a + half
        const vr = re[b]! * cr - im[b]! * ci
        const vi = re[b]! * ci + im[b]! * cr
        re[b] = re[a]! - vr
        im[b] = im[a]! - vi
        re[a] = re[a]! + vr
        im[a] = im[a]! + vi
        const t = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = t
      }
    }
  }
  const p = new Float64Array(N / 2)
  for (let i = 0; i < N / 2; i++) p[i] = re[i]! * re[i]! + im[i]! * im[i]!
  return p
}

interface SpectrumReport {
  /** Fraction of energy below 2 kHz. */
  readonly lowMid: number
  /** Fraction of energy above 5 kHz. */
  readonly top: number
  /** Worst ratio of a (3-bin) peak to the mean of its +-1/2 octave neighbourhood, 60 Hz-8 kHz. */
  readonly peakiness: number
  readonly peakHz: number
}

/** Averaged over every take, so noise variance does not read as a peak. */
function analyse(takes: readonly Float32Array[]): SpectrumReport {
  const avg = new Float64Array(N / 2)
  for (const take of takes) {
    const p = powerSpectrum(take)
    for (let i = 0; i < p.length; i++) avg[i] = avg[i]! + p[i]!
  }
  const hz = (i: number) => (i * SR) / N
  let total = 0
  let low = 0
  let top = 0
  for (let i = 1; i < avg.length; i++) {
    total += avg[i]!
    if (hz(i) < 2000) low += avg[i]!
    if (hz(i) > 5000) top += avg[i]!
  }
  const sm = new Float64Array(avg.length)
  for (let i = 1; i < avg.length - 1; i++) sm[i] = (avg[i - 1]! + avg[i]! + avg[i + 1]!) / 3
  const pre = new Float64Array(avg.length + 1)
  for (let i = 0; i < avg.length; i++) pre[i + 1] = pre[i]! + sm[i]!
  let peakiness = 0
  let peakHz = 0
  for (let i = 1; i < avg.length; i++) {
    const f = hz(i)
    if (f < 60 || f > 8000) continue
    const lo = Math.max(1, Math.floor(i / Math.SQRT2))
    const hi = Math.min(avg.length - 1, Math.ceil(i * Math.SQRT2))
    // Leave out the 1/12 octave round the bin itself, so a peak is compared
    // with its surroundings and not with itself.
    const nlo = Math.floor(i / Math.pow(2, 1 / 24))
    const nhi = Math.ceil(i * Math.pow(2, 1 / 24))
    const count = nlo - lo + (hi - nhi)
    if (count <= 0) continue
    const ref = (pre[nlo]! - pre[lo]! + (pre[hi + 1]! - pre[nhi + 1]!)) / count
    const r = sm[i]! / Math.max(ref, 1e-30)
    if (r > peakiness) {
      peakiness = r
      peakHz = f
    }
  }
  return { lowMid: low / total, top: top / total, peakiness, peakHz }
}

const takesOf = (surface: StepSurface) =>
  Array.from({ length: FOOTSTEP_VARIANTS }, (_, v) => renderFootstep(SR, surface, v)[0]!)

/** Spectra are the slow part: render and analyse each surface once. */
const REPORTS = new Map<StepSurface, SpectrumReport>()
function reportFor(surface: StepSurface): SpectrumReport {
  let r = REPORTS.get(surface)
  if (!r) {
    r = analyse(takesOf(surface))
    REPORTS.set(surface, r)
  }
  return r
}

/* ------------------------------------------------------------------ *
 * 1. Vocabulary: surface -> profile -> source -> rendering
 * ------------------------------------------------------------------ */

describe('every surface a foot can be on has a profile, a source and a pool', () => {
  it('maps every step surface to its own footstep source and rendering', () => {
    expect(Object.keys(FOOTSTEP_BY_STEP_SURFACE).sort()).toEqual([...SURFACES].sort())
    // The movement vocabulary is a strict subset: water and deck are ear-only.
    for (const s of Object.keys(FOOTSTEP_BY_SURFACE)) expect(SURFACES).toContain(s)
    expect(SURFACES).toContain('water')
    expect(SURFACES).toContain('deck')
    const ids = new Set<string>()
    for (const surface of SURFACES) {
      const id = FOOTSTEP_BY_STEP_SURFACE[surface]
      expect(id).toBe(`footstep_${surface}`)
      ids.add(id)
      const def = SOURCES[id]
      expect(def.url, `${id} must be synthesised, not a downloaded file`).toBeNull()
      expect(def.loop).toBe(false)
      expect(def.placeholder).toBe(`step_${surface}`)
      expect(PLACEHOLDER_LOOPS[def.placeholder as PlaceholderId]).toBe(false)
    }
    expect(ids.size).toBe(SURFACES.length)
  })

  it('pre-renders a pool of takes per surface, with a plain and a scuffed band', () => {
    expect(FOOTSTEP_VARIANTS).toBeGreaterThanOrEqual(6)
    expect(FOOTSTEP_SCUFF_FIRST).toBeGreaterThanOrEqual(2)
    expect(FOOTSTEP_VARIANTS - FOOTSTEP_SCUFF_FIRST).toBeGreaterThanOrEqual(2)
    for (const surface of SURFACES) {
      expect(placeholderVariants(`step_${surface}` as PlaceholderId)).toBe(FOOTSTEP_VARIANTS)
    }
  })

  it('renders every take deterministically, and no two takes alike', () => {
    for (const surface of SURFACES) {
      const a = renderFootstep(SR, surface, 2)[0]!
      const b = renderFootstep(SR, surface, 2)[0]!
      expect(a).toEqual(b)
      const takes = takesOf(surface)
      for (let i = 0; i < takes.length; i++) {
        const t = takes[i]!
        expect(t.every(Number.isFinite), `${surface} #${i} is not finite`).toBe(true)
        let peak = 0
        for (const v of t) peak = Math.max(peak, Math.abs(v))
        expect(peak, `${surface} #${i}`).toBeGreaterThan(0.2)
        expect(peak, `${surface} #${i}`).toBeLessThanOrEqual(FOOTSTEP_PROFILES[surface].peak + 1e-6)
        // Starts and ends at silence: no click on either edge.
        expect(Math.abs(t[0]!)).toBeLessThan(1e-3)
        expect(Math.abs(t[t.length - 1]!)).toBeLessThan(1e-3)
        for (let j = 0; j < i; j++) {
          const u = takes[j]!
          let diff = 0
          for (let k = 0; k < Math.min(t.length, u.length); k++) diff += Math.abs(t[k]! - u[k]!)
          expect(diff, `${surface}: takes ${j} and ${i} are the same sound`).toBeGreaterThan(1)
        }
      }
    }
  })

  it('keeps steps short: every take is gone within 0.6 s', () => {
    for (const surface of SURFACES) {
      for (const take of takesOf(surface)) expect(take.length / SR).toBeLessThanOrEqual(0.6)
    }
  })
})

/* ------------------------------------------------------------------ *
 * 2. Made of noise, through broad filters
 * ------------------------------------------------------------------ */

describe('no tones and no ringing filters', () => {
  it(`uses no filter with Q above ${FOOTSTEP_MAX_Q}`, () => {
    expect(FOOTSTEP_MAX_Q).toBeLessThanOrEqual(4)
    for (const surface of SURFACES) {
      for (const layer of FOOTSTEP_PROFILES[surface].layers) {
        for (const f of layer.filters) {
          expect(f.q, `${surface} ${layer.role} ${f.type} ${f.hz} Hz`).toBeLessThanOrEqual(FOOTSTEP_MAX_Q)
          expect(f.q).toBeGreaterThan(0)
        }
      }
    }
  })

  it('builds every layer from noise, and the main layer is a heel or a body, never a tone', () => {
    for (const surface of SURFACES) {
      const layers = FOOTSTEP_PROFILES[surface].layers
      expect(layers.length).toBeGreaterThanOrEqual(2)
      for (const layer of layers) expect(['noise', 'grains']).toContain(layer.source)
      const main = [...layers].sort((a, b) => b.level - a.level)[0]!
      expect(['heel', 'body']).toContain(main.role)
      expect(main.source).toBe('noise')
      // There is a heel-or-body layer with its energy in the low range.
      expect(layers.some((l) => l.role === 'heel' || l.role === 'body')).toBe(true)
    }
  })

  it('has no oscillator anywhere in the renderer', () => {
    const src = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'audio', 'footstepSynth.ts'), 'utf8')
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    expect(code).not.toMatch(/Math\.sin|Math\.cos|createOscillator|OscillatorNode|createResonator/)
  })
})

/* ------------------------------------------------------------------ *
 * 3. The spectrum: low-mid, broad, no narrow peaks
 * ------------------------------------------------------------------ */

describe('the spectrum of every surface', () => {
  it('has no narrow peaks — the metal ring is gone', () => {
    for (const surface of SURFACES) {
      const r = reportFor(surface)
      console.log(
        `  ${surface.padEnd(8)} <2 kHz ${(r.lowMid * 100).toFixed(0)}%  >5 kHz ${(r.top * 100).toFixed(1)}%  ` +
          `worst peak ${r.peakiness.toFixed(2)}x @ ${r.peakHz.toFixed(0)} Hz`,
      )
      expect(r.peakiness, `${surface}: narrow peak at ${r.peakHz.toFixed(0)} Hz`).toBeLessThan(6)
    }
  })

  it('puts most of the energy in the low-mids, where real feet are', () => {
    for (const surface of SURFACES) {
      const r = reportFor(surface)
      // Splashing water is the one honestly bright one, and still mostly low.
      const floor = surface === 'water' ? 0.55 : 0.8
      expect(r.lowMid, surface).toBeGreaterThan(floor)
      expect(r.top, surface).toBeLessThan(surface === 'water' ? 0.2 : 0.06)
    }
  })

  it('would catch the old metal: one decaying sine mode on a step trips the detector', () => {
    // The old wood recipe's fundamental, at its old level and decay.
    const takes = takesOf('wood').map((t) => {
      const out = Float32Array.from(t)
      for (let i = 0; i < out.length; i++) {
        const time = i / SR
        out[i] = out[i]! + 0.15 * Math.sin(2 * Math.PI * 184 * time) * Math.exp(-time / 0.16)
      }
      return out
    })
    expect(analyse(takes).peakiness).toBeGreaterThan(10)
  })
})

/* ------------------------------------------------------------------ *
 * 4. The ground under the foot
 * ------------------------------------------------------------------ */

describe('footstepSurfaceAt knows wading water and boat decks', () => {
  it('splashes in the beach shallows and is sand on the dry beach', () => {
    const z = (SWIM_Z0 + SWIM_Z1) / 2
    let wet: number | null = null
    for (let d = 0; d <= 30; d += 0.25) {
      if (beachHeightAt(SHORE_X + d, z) !== null && waterDepthAt(SHORE_X + d, z) >= WADE_SPLASH_DEPTH + 0.05) {
        wet = SHORE_X + d
        break
      }
    }
    expect(wet, 'no wading water found on the beach').not.toBeNull()
    expect(footstepSurfaceAt(wet!, z)).toBe('water')
    expect(footstepSurfaceAt(SHORE_X + 1, z)).toBe('sand')
  })

  it('is a timber deck anywhere a body can only be standing on a boat', () => {
    let decks = 0
    for (let x = BRIDGE[0] - 300; x <= BRIDGE[0] + 300; x += 6) {
      for (let z = BRIDGE[1] - 300; z <= BRIDGE[1] + 300; z += 6) {
        if (!isOverWater(x, z) || beachHeightAt(x, z) !== null) continue
        const base = surfaceAt(x, z)
        if (base !== 'grass' && base !== 'sand') continue
        const step = footstepSurfaceAt(x, z)
        if (step === 'deck') decks++
        else expect(['stone', 'pontoon', 'deck']).toContain(step)
      }
    }
    expect(decks).toBeGreaterThan(20)
  })

  it('agrees with surfaceAt everywhere off the water, and names only known surfaces', () => {
    const vocabulary = new Set<string>(SURFACES)
    for (let x = BRIDGE[0] - 220; x <= BRIDGE[0] + 220; x += 5) {
      for (let z = BRIDGE[1] - 60; z <= BRIDGE[1] + 300; z += 5) {
        const step = footstepSurfaceAt(x, z)
        expect(vocabulary.has(step), `${x},${z} -> ${step}`).toBe(true)
        const base = surfaceAt(x, z)
        if (base === 'wood' || base === 'pontoon' || base === 'bridge') expect(step).toBe(base)
      }
    }
  })
})

/* ------------------------------------------------------------------ *
 * 5. Loudness and pace
 * ------------------------------------------------------------------ */

describe('running is a little louder, and a sprint is not a machine-gun', () => {
  const impactAt = (speed: number) => Math.min(1, speed / 5.4)

  it('makes the player\'s jog and sprint only a few dB louder than the walk', () => {
    const walk = footstepGainFor(impactAt(PLAYER_SPEED.walk))
    const jog = footstepGainFor(impactAt(PLAYER_SPEED.jog))
    const sprint = footstepGainFor(impactAt(PLAYER_SPEED.sprint))
    const db = (a: number, b: number) => 20 * Math.log10(a / b)
    expect(jog).toBeGreaterThan(walk)
    expect(db(jog, walk)).toBeLessThan(4)
    expect(db(sprint, walk)).toBeLessThan(4.5)
    expect(sprint).toBeLessThan(1)
  })

  it('trims each step above the trim cadence so the total power stays level', () => {
    expect(cadenceTrim(1.4)).toBe(1)
    const fast = PLAYER_SPEED.sprint
    const cadence = cadenceFor(fast)
    expect(cadence).toBeGreaterThan(CADENCE_TRIM_FROM)
    const perStep = cadenceTrim(fast) ** 2
    // Power per second: steps/s x energy per step is held at the trim cadence's.
    expect(perStep * cadence).toBeCloseTo(CADENCE_TRIM_FROM, 6)
  })

  it('never plays two steps with the same take, level and time at a sprint', () => {
    const shots: { variant?: number; gain?: number; delay?: number }[] = []
    const sink: FootstepSink = {
      playOneShot(_id, opts = {}) {
        shots.push({ variant: opts.variant, gain: opts.gain, delay: opts.delay })
        return true
      },
    }
    const feet = createFootsteps(sink)
    for (let i = 0; i < 60 * 10; i++) feet.update(1 / 60, { x: 0, z: 0, heading: 0, speed: PLAYER_SPEED.sprint }, () => 'stone')
    expect(shots.length).toBeGreaterThan(30)
    const gains = shots.map((s) => s.gain!)
    const spread = Math.max(...gains) / Math.min(...gains)
    // Level varies step to step (about +-1 dB) ...
    expect(spread).toBeGreaterThan(1.1)
    // ...but stays moderate.
    expect(Math.max(...gains)).toBeLessThan(1)
    expect(new Set(shots.map((s) => s.delay)).size).toBeGreaterThan(shots.length / 2)
  })
})
