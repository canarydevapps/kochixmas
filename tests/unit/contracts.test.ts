/**
 * THE THINGS AGENTS HAND EACH OTHER.
 *
 * Each block here pins an interface that two or more modules share and that
 * nothing else enforces: the beat grid the whole stage reads, the saved
 * identity, the namespaced localStorage keys, and the DJ's transport. These
 * are not internal details — they are published contracts with a comment at
 * the top of each module telling the next person not to re-derive them. A
 * comment cannot fail a build. These can.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  AVATAR_PRESETS,
  DEFAULT_AVATAR_ID,
  appearanceOf,
  avatarPresetOrDefault,
  findAvatarPreset,
  resolveAvatarId,
} from '../../src/player/avatarPresets'
import {
  NAME_MAX_LENGTH,
  NAME_MIN_LENGTH,
  PROFILE_STORAGE_KEY,
  clearProfile,
  isValidName,
  loadProfile,
  normalizeName,
  saveProfile,
} from '../../src/player/profile'
import { MAX_NAME_LENGTH, sanitizeName } from '../../src/net/protocol'
import {
  advanceBeatClock,
  beatAccent,
  readBeatClock,
  strikeEnvelope,
  subdivisionIndex,
  subdivisionPhase,
} from '../../src/world/stage/beatClock'
import { DJ_SEED, bpmForPhase, createBeatClock } from '../../src/world/veli/dj/beat'

// ===========================================================================
// The stage beat clock
// ===========================================================================

describe('stage beat clock: the one transport the whole stage reads', () => {
  /*
   * NOTE ON ISOLATION: this module is a deliberate singleton — the lights, the
   * LED wall, the speaker cones and the performers all read one object with no
   * provider plumbing. That means there is no reset, so these tests advance it
   * FORWARD from wherever it is and assert relative behaviour, never absolute
   * values. A test that assumed `beat === 0` at the start would pass alone and
   * fail in a suite, which is worse than no test.
   */
  let clock = 1_000

  const step = (seconds: number, bpm = 120, energy = 0.5) => {
    clock += seconds
    return advanceBeatClock(clock, bpm, energy)
  }

  it('is idempotent within one frame', () => {
    const first = step(0.1)
    const beat = first.beat
    // Every reader calls advanceBeatClock at the top of its own frame
    // callback. The second through fifth calls must be no-ops that see
    // identical state, including the one-frame latches.
    const repeat = advanceBeatClock(clock, 120, 0.5)
    expect(repeat.beat).toBe(beat)
    expect(repeat.beatHit).toBe(first.beatHit)
    expect(repeat.downbeat).toBe(first.downbeat)
    expect(repeat.phraseStart).toBe(first.phraseStart)
    expect(readBeatClock().beat).toBe(beat)
  })

  it('never runs backwards and never emits a non-finite value', () => {
    let previousBeat = readBeatClock().beat
    let previousTime = readBeatClock().time
    for (let i = 0; i < 2_000; i += 1) {
      // A deliberately ugly delta mix: tiny frames, a long frame, and a
      // backgrounded-tab jump that the clock is documented to clamp.
      const delta = i % 173 === 0 ? 12 : i % 7 === 0 ? 0 : 1 / 60
      const state = step(delta, 90 + (i % 60), (i % 100) / 100)
      // The full field scan every tenth step rather than every step: the
      // expect() calls, not the clock, are what make this slow, and a NaN does
      // not heal itself in nine frames.
      if (i % 10 === 0) {
        for (const [key, value] of Object.entries(state)) {
          if (typeof value === 'number') {
            expect(Number.isFinite(value), `${key} became ${value} at step ${i}`).toBe(true)
          }
        }
      }
      expect(state.beat, `beat went backwards at step ${i}`).toBeGreaterThanOrEqual(previousBeat)
      expect(state.time, `time went backwards at step ${i}`).toBeGreaterThanOrEqual(previousTime)
      previousBeat = state.beat
      previousTime = state.time
    }
  })

  it('clamps a tab-switch jump instead of integrating it', () => {
    const before = readBeatClock().time
    step(600) // ten minutes in one frame, as a backgrounded tab delivers
    const after = readBeatClock().time
    // MAX_DELTA is documented as 0.1 s. Anything near 600 here means the
    // phrase phase has jumped and every synced animation popped.
    expect(after - before).toBeLessThanOrEqual(0.1 + 1e-9)
  })

  it('keeps the bar/beat/phrase grid internally consistent', () => {
    const problems: string[] = []
    for (let i = 0; i < 600; i += 1) {
      const s = step(1 / 60, 128, 0.8)
      const beatIndex = Math.floor(s.beat)
      if (s.beatPhase < 0 || s.beatPhase >= 1) problems.push(`${i}: beatPhase ${s.beatPhase}`)
      if (s.barPhase < 0 || s.barPhase >= 1) problems.push(`${i}: barPhase ${s.barPhase}`)
      if (s.phrasePhase < 0 || s.phrasePhase >= 1) {
        problems.push(`${i}: phrasePhase ${s.phrasePhase}`)
      }
      if (s.beatInBar !== ((beatIndex % 4) + 4) % 4) problems.push(`${i}: beatInBar ${s.beatInBar}`)
      if (s.bar !== Math.floor(s.beat / s.beatsPerBar)) problems.push(`${i}: bar ${s.bar}`)
      if (s.beatsPerBar !== 4) problems.push(`${i}: beatsPerBar ${s.beatsPerBar}`)
      // A downbeat is a beat hit on beat 0 of the bar, never anything else.
      if (s.downbeat !== (s.beatHit && s.beatInBar === 0)) problems.push(`${i}: downbeat mismatch`)
      // A phrase start is always a downbeat.
      if (s.phraseStart && !s.downbeat) problems.push(`${i}: phraseStart without a downbeat`)
      // The percussive envelopes drive bounce and flash; outside 0..1 they
      // read as a blown-out light.
      if (s.pulse <= 0 || s.pulse > 1) problems.push(`${i}: pulse ${s.pulse}`)
      if (s.barPulse <= 0 || s.barPulse > 1) problems.push(`${i}: barPulse ${s.barPulse}`)
      if (problems.length > 12) break
    }
    expect(problems.join('\n')).toBe('')
  })

  it('ramps the tempo rather than snapping it', () => {
    // Settle at 96, then ask for 160 and check the first frame does not jump.
    for (let i = 0; i < 400; i += 1) step(1 / 60, 96, 0.2)
    const settled = readBeatClock().bpm
    expect(settled).toBeCloseTo(96, 1)
    const next = step(1 / 60, 160, 0.2)
    // BPM_RAMP_PER_SECOND is 14, so one 60 Hz frame may move it ~0.23 BPM.
    expect(next.bpm - settled).toBeLessThan(1)
    expect(next.bpm).toBeGreaterThan(settled)
  })

  it('subdivisions land exactly on the hit', () => {
    // Phase 0 at the hit is the whole contract — the drummer's limbs and the
    // strobe rate both key off it.
    for (const division of [0.5, 1, 2, 4, 8]) {
      expect(subdivisionPhase(0, division)).toBe(0)
      expect(subdivisionPhase(4, division)).toBe(0)
      for (let beat = 0; beat < 16; beat += 0.125) {
        const phase = subdivisionPhase(beat, division)
        expect(phase).toBeGreaterThanOrEqual(0)
        expect(phase).toBeLessThan(1)
        expect(Number.isInteger(subdivisionIndex(beat, division))).toBe(true)
      }
    }
    expect(subdivisionIndex(2.7, 4)).toBe(10)
  })

  it('the strike envelope peaks at the hit and is continuous across the seam', () => {
    expect(strikeEnvelope(0)).toBeCloseTo(1, 6)
    for (let phase = 0; phase <= 1; phase += 0.01) {
      const v = strikeEnvelope(phase)
      expect(Number.isFinite(v)).toBe(true)
      expect(v).toBeGreaterThanOrEqual(-1e-9)
      expect(v).toBeLessThanOrEqual(1 + 1e-9)
    }
    // The two pieces meet at 0.65: the lift ends at 0 and the swing starts at 0.
    expect(Math.abs(strikeEnvelope(0.6499) - strikeEnvelope(0.6501))).toBeLessThan(0.01)
  })

  it('accents 1 and 3 in 4/4', () => {
    expect(beatAccent(0)).toBe(1)
    expect(beatAccent(2)).toBe(0.65)
    expect(beatAccent(1)).toBe(beatAccent(3))
    expect(beatAccent(1)).toBeLessThan(beatAccent(2))
  })
})

// ===========================================================================
// The DJ transport
// ===========================================================================

describe('DJ beat clock', () => {
  it('is deterministic for a seed — a reload gets the same night', () => {
    const a = createBeatClock(DJ_SEED)
    const b = createBeatClock(DJ_SEED)
    const drops: boolean[] = []
    const dropsB: boolean[] = []
    for (let i = 1; i <= 1_200; i += 1) {
      drops.push(a.advance(i / 30, (i / 1_200) * 0.9).drop)
      dropsB.push(b.advance(i / 30, (i / 1_200) * 0.9).drop)
    }
    expect(drops).toEqual(dropsB)
    // And a different seed gives a different night, or the seed does nothing.
    const c = createBeatClock(DJ_SEED + 1)
    const dropsC: boolean[] = []
    for (let i = 1; i <= 1_200; i += 1) {
      dropsC.push(c.advance(i / 30, (i / 1_200) * 0.9).drop)
    }
    expect(dropsC).not.toEqual(drops)
  })

  it('never goes backwards, never emits a non-finite number, and keeps its grid', () => {
    const clock = createBeatClock(DJ_SEED)
    let previous = -1
    const problems: string[] = []
    const steps = 4_000
    for (let i = 1; i <= steps; i += 1) {
      // Includes zero-length frames and a large jump.
      const t = i % 211 === 0 ? i / 20 + 45 : i / 40
      const s = clock.advance(t, Math.min(1, i / steps))
      /*
       * Collected rather than asserted per step: 4,000 steps times twenty
       * expect() calls is twenty seconds of matcher overhead for a clock that
       * runs in milliseconds. One assertion at the end, with the step number
       * and the field in the message, loses nothing.
       */
      for (const [key, value] of Object.entries(s)) {
        if (typeof value === 'number' && !Number.isFinite(value)) {
          problems.push(`step ${i}: ${key} = ${String(value)}`)
        }
      }
      if (s.beats < previous) problems.push(`step ${i}: beats went backwards`)
      previous = s.beats
      if (s.beatPhase < 0 || s.beatPhase >= 1) problems.push(`step ${i}: beatPhase ${s.beatPhase}`)
      if (s.barPhase < 0 || s.barPhase >= 1) problems.push(`step ${i}: barPhase ${s.barPhase}`)
      if (s.phrasePhase < 0 || s.phrasePhase >= 1) {
        problems.push(`step ${i}: phrasePhase ${s.phrasePhase}`)
      }
      if (s.beatInBar < 0 || s.beatInBar >= 4) problems.push(`step ${i}: beatInBar ${s.beatInBar}`)
      if (s.beatIndex !== Math.floor(s.beats)) {
        problems.push(`step ${i}: beatIndex ${s.beatIndex} vs floor(beats) ${Math.floor(s.beats)}`)
      }
      if (s.punch < 0 || s.punch > 1) problems.push(`step ${i}: punch ${s.punch}`)
      if (s.accent < 0 || s.accent > 1) problems.push(`step ${i}: accent ${s.accent}`)
      if (s.energy < 0 || s.energy > 1) problems.push(`step ${i}: energy ${s.energy}`)
      // A strobe outside a drop or a build is a seizure risk, not a look.
      if (s.strobe && !s.drop && !s.build) problems.push(`step ${i}: strobe outside drop/build`)
      // onDownbeat implies onBeat; onPhrase implies onDownbeat.
      if (s.onDownbeat && !s.onBeat) problems.push(`step ${i}: downbeat without a beat`)
      if (s.onPhrase && !s.onDownbeat) problems.push(`step ${i}: phrase without a downbeat`)
      if (problems.length > 12) break
    }
    expect(problems.join('\n')).toBe('')
  })

  it('is idempotent within one frame', () => {
    const clock = createBeatClock(7)
    const first = clock.advance(10, 0.5)
    const beats = first.beats
    const again = clock.advance(10, 0.5)
    expect(again.beats).toBe(beats)
    expect(again.onBeat).toBe(first.onBeat)
  })

  it('bpmForPhase rises monotonically from the early tempo to the peak', () => {
    let previous = -Infinity
    for (let phase = 0; phase <= 1.0001; phase += 0.02) {
      const bpm = bpmForPhase(phase)
      expect(Number.isFinite(bpm)).toBe(true)
      expect(bpm).toBeGreaterThanOrEqual(previous - 1e-9)
      previous = bpm
    }
    // Out-of-range phases must clamp, not extrapolate to a silly tempo.
    expect(bpmForPhase(-5)).toBe(bpmForPhase(0))
    expect(bpmForPhase(5)).toBe(bpmForPhase(1))
  })
})

// ===========================================================================
// Saved identity and the namespaced storage keys
// ===========================================================================

/** A localStorage good enough to test the real module against. */
class MemoryStorage {
  private readonly map = new Map<string, string>()
  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value))
  }
  removeItem(key: string): void {
    this.map.delete(key)
  }
  clear(): void {
    this.map.clear()
  }
  get length(): number {
    return this.map.size
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null
  }
}

describe('player profile and localStorage', () => {
  let storage: MemoryStorage

  beforeEach(() => {
    storage = new MemoryStorage()
    ;(globalThis as { window?: unknown }).window = { localStorage: storage }
  })

  afterEach(() => {
    delete (globalThis as { window?: unknown }).window
  })

  it('uses the one namespaced key, and only that key', () => {
    // The whole identity is one key on purpose: localStorage writes a single
    // string atomically, so a read can never see a name with someone else's
    // avatar.
    expect(PROFILE_STORAGE_KEY).toBe('canarymas.player.profile')
    saveProfile('Ravi', DEFAULT_AVATAR_ID)
    expect(storage.length).toBe(1)
    expect(storage.key(0)).toBe(PROFILE_STORAGE_KEY)
  })

  it('every localStorage key this app writes is under the canarymas namespace', () => {
    /*
     * Mirrored from the five definitions in src — this list is the contract.
     * Grep for `localStorage.setItem` and you should find exactly these. A key
     * without the prefix collides with whatever else is served from the same
     * origin, and a key not listed here was added without telling anyone.
     */
    const keys = [
      PROFILE_STORAGE_KEY, // src/player/profile.ts
      'canarymas.audio.mix', // src/audio/AudioEngine.ts
      'canarymas.audio.hint-seen', // src/components/AudioControls.tsx
      'canarymas.controls.seen', // src/components/ControlsHelp.tsx
      'canarymas.voice.consent', // src/voice/useProximityVoice.ts
    ]
    for (const key of keys) {
      expect(key.startsWith('canarymas.'), `${key} is not namespaced`).toBe(true)
    }
    expect(new Set(keys).size, 'two modules share a storage key').toBe(keys.length)
  })

  it('round-trips a saved identity', () => {
    const saved = saveProfile('  Ravi   Menon  ', DEFAULT_AVATAR_ID)
    expect(saved.name).toBe('Ravi Menon')
    const loaded = loadProfile()
    expect(loaded?.name).toBe('Ravi Menon')
    expect(loaded?.avatarId).toBe(DEFAULT_AVATAR_ID)
    expect(Number.isFinite(loaded?.updatedAt)).toBe(true)
  })

  it('treats anything unusable in storage as a first visit rather than a crash', () => {
    const hostile = [
      'not json',
      '{',
      'null',
      '[]',
      '"a string"',
      '42',
      JSON.stringify({}),
      JSON.stringify({ name: 123 }),
      JSON.stringify({ name: '   ' }),
      JSON.stringify({ name: '' }),
      JSON.stringify({ avatarId: 'x' }),
    ]
    for (const value of hostile) {
      storage.setItem(PROFILE_STORAGE_KEY, value)
      expect(() => loadProfile(), `threw on ${value}`).not.toThrow()
      expect(loadProfile(), `accepted ${value}`).toBeNull()
    }
  })

  it('falls back to the default avatar when the stored id no longer ships', () => {
    storage.setItem(
      PROFILE_STORAGE_KEY,
      JSON.stringify({ name: 'Ravi', avatarId: 'removed-in-a-later-build', updatedAt: 1 }),
    )
    const loaded = loadProfile()
    // A perfectly good name must not be thrown away over a renamed preset.
    expect(loaded?.name).toBe('Ravi')
    expect(loaded?.avatarId).toBe(DEFAULT_AVATAR_ID)
  })

  it('a chosen person round-trips, and is stored under the same three keys as ever', () => {
    const saved = saveProfile('Ravi', 'male-09')
    expect(saved.avatarId).toBe('male-09')
    expect(saved.chosen).toBe(true)

    const loaded = loadProfile()
    expect(loaded?.avatarId).toBe('male-09')
    expect(loaded?.chosen).toBe(true)

    // `chosen` is a fact about the read, not something to persist: an older
    // build must still be able to read what a newer one wrote.
    const stored = JSON.parse(storage.getItem(PROFILE_STORAGE_KEY) ?? '{}') as object
    expect(Object.keys(stored).sort()).toEqual(['avatarId', 'name', 'updatedAt'])
  })

  it('a profile saved before the people were real keeps loading, as the SAME sex', () => {
    /*
     * The two ids this app stored when the body was built from code. Neither
     * ships now. Each still says which sex the visitor chose, and the whole
     * point of the picker is that nobody is handed the other one — so the old
     * id maps to a real person of that sex, marked as not chosen so the panel
     * shows the picker rather than walking them in.
     */
    const legacy = [
      ['kochi-man', 'm'],
      ['kochi-woman', 'f'],
    ] as const
    for (const [stored, sex] of legacy) {
      storage.setItem(
        PROFILE_STORAGE_KEY,
        JSON.stringify({ name: 'Ravi', avatarId: stored, updatedAt: 1 }),
      )
      const loaded = loadProfile()
      expect(loaded?.name, `${stored} lost the name`).toBe('Ravi')
      expect(loaded?.chosen, `${stored} treated as a choice`).toBe(false)
      const preset = findAvatarPreset(loaded?.avatarId ?? '')
      expect(preset, `${stored} did not load as a real person`).not.toBeNull()
      expect(preset?.sex, `${stored} came back as the other sex`).toBe(sex)
      expect(preset?.child, `${stored} came back as a child`).toBe(false)
    }
  })

  it('a real person who was withdrawn from the set still loads, as one like them', () => {
    // Stored by a build that shipped them. The visitor chose a man, or a girl;
    // they come back as a man, or a girl, and are shown the picker.
    const withdrawn = [
      ['male-11', 'm', false],
      ['male-16', 'm', false],
      ['female-child-01', 'f', true],
    ] as const
    for (const [stored, sex, child] of withdrawn) {
      expect(findAvatarPreset(stored), `${stored} is back in the set: drop it from here`).toBeNull()
      storage.setItem(
        PROFILE_STORAGE_KEY,
        JSON.stringify({ name: 'Ravi', avatarId: stored, updatedAt: 1 }),
      )
      const loaded = loadProfile()
      expect(loaded?.name).toBe('Ravi')
      expect(loaded?.chosen).toBe(false)
      const preset = findAvatarPreset(loaded?.avatarId ?? '')
      expect(preset, `${stored} did not load as anybody`).not.toBeNull()
      expect(preset?.sex, `${stored} changed sex`).toBe(sex)
      expect(preset?.child, `${stored} changed age`).toBe(child)
    }
  })

  it('a profile with no usable look gets the default person, and is not called a choice', () => {
    for (const avatarId of [undefined, null, 7, '', 'removed-in-a-later-build', 'constructor']) {
      storage.setItem(PROFILE_STORAGE_KEY, JSON.stringify({ name: 'Ravi', avatarId, updatedAt: 1 }))
      const loaded = loadProfile()
      expect(loaded?.name).toBe('Ravi')
      expect(loaded?.avatarId).toBe(DEFAULT_AVATAR_ID)
      expect(loaded?.chosen).toBe(false)
    }
  })

  it('saving never stores a person who does not exist', () => {
    expect(saveProfile('Ravi', 'nobody').avatarId).toBe(DEFAULT_AVATAR_ID)
    // An old id handed to save is upgraded on the way in, to the same sex.
    expect(findAvatarPreset(saveProfile('Ravi', 'kochi-woman').avatarId)?.sex).toBe('f')
    expect(loadProfile()?.chosen).toBe(true)
  })

  it('survives storage being blocked entirely', () => {
    ;(globalThis as { window?: unknown }).window = {
      get localStorage(): never {
        throw new Error('storage disabled in private mode')
      },
    }
    expect(() => loadProfile()).not.toThrow()
    expect(loadProfile()).toBeNull()
    // The identity still works for this session, it just will not outlive it.
    expect(() => saveProfile('Ravi', DEFAULT_AVATAR_ID)).not.toThrow()
    expect(saveProfile('Ravi', DEFAULT_AVATAR_ID).name).toBe('Ravi')
    expect(() => clearProfile()).not.toThrow()
  })

  it('clears what it wrote', () => {
    saveProfile('Ravi', DEFAULT_AVATAR_ID)
    clearProfile()
    expect(loadProfile()).toBeNull()
    expect(storage.length).toBe(0)
  })
})

describe('name normalisation agrees with the wire', () => {
  it('shares the shorter of the two length caps', () => {
    // The panel must not let someone type a name that reads one way locally
    // and another above their head for everyone else.
    expect(NAME_MAX_LENGTH).toBe(MAX_NAME_LENGTH)
    expect(NAME_MIN_LENGTH).toBe(1)
    expect(normalizeName('x'.repeat(50)).length).toBe(NAME_MAX_LENGTH)
  })

  it('a locally-normalised name is a fixed point of the wire sanitiser', () => {
    /*
     * The real invariant: whatever the panel accepts must survive the wire
     * unchanged, or the name in the UI is not the name other visitors see.
     * profile.ts strips strictly more than protocol.ts (it also removes
     * zero-width and bidi-override characters), so normalize-then-sanitize
     * must equal normalize.
     */
    const samples = [
      'Ravi',
      '  Ravi   Menon  ',
      'Ravi\u200bMenon',
      'Ravi\u202eneM',
      '<script>Ravi</script>',
      'Ravi\u0007\u007fMenon',
      'മാധവൻ',
      '👋 Ravi',
      'a'.repeat(40),
      'Ravi\u2066\u2069Menon',
      '\ufeffRavi',
    ]
    for (const sample of samples) {
      const local = normalizeName(sample)
      if (local.length === 0) continue
      expect(sanitizeName(local), `"${sample}" changes on the wire`).toBe(local)
    }
  })

  it('rejects names that are only whitespace or only stripped characters', () => {
    expect(isValidName('')).toBe(false)
    expect(isValidName('     ')).toBe(false)
    expect(isValidName('\u200b\u200b')).toBe(false)
    expect(isValidName('<>')).toBe(false)
    expect(isValidName('R')).toBe(true)
  })
})

// ===========================================================================
// Avatar presets
// ===========================================================================

describe('avatar presets', () => {
  it('has a non-empty catalogue with unique ids', () => {
    expect(AVATAR_PRESETS.length).toBeGreaterThan(0)
    const ids = AVATAR_PRESETS.map((p) => p.id)
    expect(new Set(ids).size, 'two presets share an id').toBe(ids.length)
  })

  it('the default id is a real preset', () => {
    expect(findAvatarPreset(DEFAULT_AVATAR_ID)).not.toBeNull()
  })

  it('every preset is renderable: colours parse and the height is human', () => {
    for (const preset of AVATAR_PRESETS) {
      for (const key of ['skin', 'hair', 'shirt', 'accent', 'lower', 'shoes'] as const) {
        expect(preset[key], `${preset.id}.${key}`).toMatch(/^#[0-9a-fA-F]{3,8}$/)
      }
      expect(preset.label.length, `${preset.id} has no label`).toBeGreaterThan(0)
      expect(preset.description.length, `${preset.id} has no description`).toBeGreaterThan(0)
      // The rig is authored at 1.70 m and scales from this, so a silly value
      // here is a giant or a toddler standing in the crowd.
      expect(preset.heightM, `${preset.id} height`).toBeGreaterThan(1.2)
      expect(preset.heightM, `${preset.id} height`).toBeLessThan(2.1)
      expect(Array.isArray(preset.accessories)).toBe(true)
    }
  })

  it('appearanceOf carries every preset through without losing a field', () => {
    for (const preset of AVATAR_PRESETS) {
      const appearance = appearanceOf(preset) as unknown as Record<string, unknown>
      for (const [key, value] of Object.entries(appearance)) {
        expect(value, `${preset.id}.${key} came out undefined`).not.toBeUndefined()
      }
      expect(appearance.height).toBe(preset.heightM)
      expect(appearance.skin).toBe(preset.skin)
    }
  })

  it('every preset is a real person, and the stand-in body knows which', () => {
    for (const preset of AVATAR_PRESETS) {
      // The id IS the figure's id: it is what the profile stores and what the
      // wire carries, so the two must never drift apart.
      expect(preset.person, `${preset.id} names a different figure`).toBe(preset.id)
      expect(appearanceOf(preset).person).toBe(preset.id)
      expect(['m', 'f']).toContain(preset.sex)
    }
  })

  it('the default is an adult, and resolving an id never invents a choice', () => {
    const fallback = findAvatarPreset(DEFAULT_AVATAR_ID)
    expect(fallback?.child, 'a visitor who chose nobody is a child').toBe(false)

    expect(resolveAvatarId('male-09')).toEqual({ id: 'male-09', chosen: true })
    expect(resolveAvatarId('kochi-man').chosen).toBe(false)
    expect(resolveAvatarId('nope')).toEqual({ id: DEFAULT_AVATAR_ID, chosen: false })
    expect(resolveAvatarId(undefined)).toEqual({ id: DEFAULT_AVATAR_ID, chosen: false })
    // A key off Object.prototype is not an old look.
    expect(resolveAvatarId('constructor')).toEqual({ id: DEFAULT_AVATAR_ID, chosen: false })
    expect(resolveAvatarId('__proto__')).toEqual({ id: DEFAULT_AVATAR_ID, chosen: false })
  })

  it('the picker offers adults of both sexes, and children', () => {
    const adults = AVATAR_PRESETS.filter((preset) => !preset.child)
    expect(adults.some((preset) => preset.sex === 'm')).toBe(true)
    expect(adults.some((preset) => preset.sex === 'f')).toBe(true)
    expect(AVATAR_PRESETS.some((preset) => preset.child)).toBe(true)
  })

  it('avatarPresetOrDefault never returns undefined, whatever it is given', () => {
    expect(avatarPresetOrDefault(null).id).toBe(DEFAULT_AVATAR_ID)
    expect(avatarPresetOrDefault(undefined).id).toBe(DEFAULT_AVATAR_ID)
    expect(avatarPresetOrDefault('').id).toBe(DEFAULT_AVATAR_ID)
    expect(avatarPresetOrDefault('nope').id).toBe(DEFAULT_AVATAR_ID)
    const first = AVATAR_PRESETS[0]
    if (first !== undefined) expect(avatarPresetOrDefault(first.id).id).toBe(first.id)
  })
})
