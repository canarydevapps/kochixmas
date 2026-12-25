import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  CHANNEL_NORTH_BANK_Z,
  CHANNEL_SOUTH_BANK_Z,
  TREE,
} from '../../src/world/marine/composition'
import { FOOTSTEP_BY_STEP_SURFACE, SOURCES } from '../../src/audio/sources'
import { burnStateAt, CLIMB_END, ENGULFED_END, COLLAPSE_END } from '../../src/world/pappanji/burn'
import {
  BANK_AUDIO_REPORT,
  FIRE_CRACKLE_EMITTERS,
  FLAG_FLUTTER_EMITTERS,
  ISLAND_BANK_EMITTERS,
  ROPE_CREAK_EMITTERS,
  SILENT_SOURCES,
  WATER_LAP_EMITTERS,
  crackleProximityAt,
  fireCrackleGain,
} from '../../src/world/pappanji/bankAudio'
import { EFFIGY_SITE } from '../../src/world/pappanji/islandBurnSite'

/**
 * SOFT SOUND NEAR THE BANKS — and which of it is honestly audible.
 *
 * The brief asks for water lapping, rope creak, flag flutter and fire crackle
 * heard by proximity from both banks. Three of those map onto sources that
 * already exist and ONE of those three makes a sound: this project has 31
 * declared audio sources and 13 of them are `placeholder: null` — wired,
 * positioned, occluded, attenuated, and silent.
 *
 * The temptation is to wire the emitters, see no errors, and call the sound
 * done. These tests exist so that the silence is DECLARED and checked against
 * what `sources.ts` actually says, rather than discovered by someone standing
 * on the bank at midnight with their speakers on. The day a recording lands,
 * `silentToday` flips and a test tells you.
 */

const root = join(import.meta.dirname, '..', '..')
const read = (p: string) => readFileSync(join(root, p), 'utf8')

describe('the bank emitters', () => {
  it('reports what it declared', () => {
    // eslint-disable-next-line no-console
    console.log('[bank audio]', JSON.stringify(BANK_AUDIO_REPORT))
    expect(ISLAND_BANK_EMITTERS.length).toBe(
      WATER_LAP_EMITTERS.length +
        ROPE_CREAK_EMITTERS.length +
        FLAG_FLUTTER_EMITTERS.length +
        FIRE_CRACKLE_EMITTERS.length,
    )
  })

  it('every emitter names a source that actually exists', () => {
    for (const e of ISLAND_BANK_EMITTERS) {
      expect(SOURCES[e.id as keyof typeof SOURCES], `no such source: ${e.id}`).toBeDefined()
      expect(e.far, `${e.id} far <= near`).toBeGreaterThan(e.near)
      expect(Number.isFinite(e.x) && Number.isFinite(e.y) && Number.isFinite(e.z)).toBe(true)
    }
  })

  it('SILENCE IS DECLARED: every emitter marked silent really is, and vice versa', () => {
    /*
     * THE POINT OF THIS FILE. `silentToday` is checked against `sources.ts`
     * itself, so the two cannot drift: an emitter claiming to be audible whose
     * source has no url and no placeholder fails here, and so does one still
     * marked silent after somebody gave it a placeholder.
     */
    for (const e of ISLAND_BANK_EMITTERS) {
      const def = SOURCES[e.id as keyof typeof SOURCES]
      const reallySilent = def.url === null && def.placeholder === null
      expect(
        e.silentToday,
        `${e.id}: declared ${e.silentToday ? 'silent' : 'audible'} but sources.ts says ` +
          `url=${def.url} placeholder=${def.placeholder}`,
      ).toBe(reallySilent)
    }
    // eslint-disable-next-line no-console
    console.log(
      `[silent today] ${SILENT_SOURCES.join(', ') || 'none'} — these are wired, positioned and ` +
        'attenuated, and make no sound. They need a recording or a synthesiser.',
    )
  })

  it('names the two that the midnight moment is missing', () => {
    // Stated as an expectation so that FIXING it is what breaks the test, and
    // whoever fixes it has to come and delete this. Silence that nobody has
    // written down is the failure mode; silence with a test on it is a task.
    expect(SILENT_SOURCES).toContain('pappanji_fire')
    expect(SILENT_SOURCES).toContain('fishing_nets_creak')
    expect(SILENT_SOURCES).not.toContain('water_lap')
    expect(SILENT_SOURCES).not.toContain('flag_flutter')
  })

  it('there is still no water splash source at all', () => {
    // Not a placeholder: absent. Nothing in this change needs one; recorded
    // here because the next person to look for one should find this line
    // rather than conclude the audio layer is broken.
    // Scoped to the sound sources that are not a FOOT: wading in the beach's
    // shallows is a footstep (`footstep_water`), not water splashing at the
    // island bank, and may describe itself however it likes.
    const feet = new Set<string>(Object.values(FOOTSTEP_BY_STEP_SURFACE))
    const splashes = Object.values(SOURCES)
      .filter((def) => !feet.has(def.id))
      .filter((def) => /splash/i.test(`${def.id} ${def.placeholder ?? ''} ${def.url ?? ''} ${def.note}`))
      .map((def) => def.id)
    expect(splashes).toEqual([])
  })
})

describe('fire crackle reaches BOTH banks', () => {
  it('both banks hear something and the far side of town does not', () => {
    const north = crackleProximityAt(EFFIGY_SITE.x, CHANNEL_NORTH_BANK_Z)
    const south = crackleProximityAt(EFFIGY_SITE.x, CHANNEL_SOUTH_BANK_Z)
    // eslint-disable-next-line no-console
    console.log(
      `[crackle] north bank ${north.toFixed(2)}, south bank ${south.toFixed(2)}, ` +
        `far ${BANK_AUDIO_REPORT.crackleFar.toFixed(1)} m`,
    )
    expect(north, 'the north bank cannot hear the fire').toBeGreaterThan(0.1)
    expect(south, 'the south bank cannot hear the fire').toBeGreaterThan(0.1)
    // Derived from the geometry, so a wider canal cannot silently cut one side
    // out: the further bank must still be inside the radius.
    expect(BANK_AUDIO_REPORT.crackleFar).toBeGreaterThan(
      Math.max(
        Math.abs(EFFIGY_SITE.z - CHANNEL_NORTH_BANK_Z),
        Math.abs(EFFIGY_SITE.z - CHANNEL_SOUTH_BANK_Z),
      ),
    )
    // And it does not carry across the whole peninsula.
    expect(crackleProximityAt(TREE[0], TREE[1] + 400)).toBe(0)
  })

  it('the crackle follows the burn and bangs as the frame folds', () => {
    expect(fireCrackleGain(burnStateAt(-1))).toBe(0)
    expect(fireCrackleGain(burnStateAt(1))).toBeGreaterThan(0)
    const peak = fireCrackleGain(burnStateAt(CLIMB_END))
    expect(peak).toBeGreaterThan(0.8)
    // The fold is louder than the fire is by then, which is the whole reason
    // this is not just `fireIntensity`.
    const folding = burnStateAt(ENGULFED_END + (COLLAPSE_END - ENGULFED_END) / 2)
    expect(fireCrackleGain(folding)).toBeGreaterThan(folding.fireIntensity)
    for (let t = -5; t <= 200; t += 1) {
      const g = fireCrackleGain(burnStateAt(t))
      expect(Number.isFinite(g), `crackle gain at t=${t}`).toBe(true)
      expect(g).toBeGreaterThanOrEqual(0)
      expect(g).toBeLessThanOrEqual(1)
    }
  })

  it('the lapping is SOFT near the banks, not loud', () => {
    for (const e of WATER_LAP_EMITTERS) {
      // Audible from a bank across a canal, full volume only at the shore.
      expect(e.near).toBeLessThan(8)
      expect(e.far).toBeGreaterThan(Math.abs(EFFIGY_SITE.z - CHANNEL_NORTH_BANK_Z))
    }
    // Four, at the quarters of the waterline. One in the middle would be a
    // point source you can hear rotate, which is wrong for an EDGE.
    expect(WATER_LAP_EMITTERS).toHaveLength(4)
  })

  it('the flag is on the figure, not on a bank', () => {
    const f = FLAG_FLUTTER_EMITTERS[0]
    expect(Math.hypot(f.x - EFFIGY_SITE.x, f.z - EFFIGY_SITE.z)).toBeLessThan(1)
    expect(f.y).toBeGreaterThan(EFFIGY_SITE.groundY)
    expect(f.y).toBeLessThan(EFFIGY_SITE.groundY + EFFIGY_SITE.height)
  })
})

describe('the world still ships muted', () => {
  it('the default mix is muted and nothing here unmutes it', () => {
    /*
     * `tests/unit/audioDefaults.test.ts` owns this requirement. It is asserted
     * again from here because this change ADDS a source and a set of emitters,
     * and "the new sound is the one that plays on load" is exactly the way a
     * muted-by-default world stops being one.
     */
    const engine = read('src/audio/AudioEngine.ts')
    const mix = /const DEFAULT_MIX: MixState = \{([^}]*)\}/.exec(engine)
    expect(mix).not.toBeNull()
    expect(mix![1]).toMatch(/muted:\s*true/)

    // And the new source is an ordinary ambience-bus loop, not something that
    // bypasses the mix.
    const flag = SOURCES.flag_flutter
    expect(flag.bus).toBe('ambience')
    expect(flag.loop).toBe(true)
    expect(flag.gain).toBeLessThan(0.3)
    expect(flag.global ?? false).toBe(false)
  })
})
