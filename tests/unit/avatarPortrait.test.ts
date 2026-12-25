/**
 * THE FACE ON THE WELCOME CARD IS THE PERSON YOU CHOSE, FROM THE FIRST PAINT.
 *
 * The portraits are kept between visits (src/world/people/portraitCache.ts) so
 * a returning visitor never sees a made-up stand-in face. That is only safe if
 * the keeping is exact: the chosen id finds its own picture, a different id
 * finds a different one, and a change of framing or version throws old
 * pictures away.
 */
import { describe, expect, it } from 'vitest'
import { AVATAR_PRESETS } from '../../src/player/avatarPresets'
import {
  PORTRAIT_CACHE_KEY,
  PORTRAIT_CACHE_VERSION,
  missingPortraits,
  portraitFor,
  portraitSignature,
  readPortraitCache,
  writePortraitCache,
  type PortraitFraming,
  type PortraitStorage,
} from '../../src/world/people/portraitCache'

const FRAMING: PortraitFraming = { size: 128, fov: 18, centre: 0.9, half: 0.155, yaw: 0.22 }
const SIG = portraitSignature(FRAMING)

function memoryStorage(): PortraitStorage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  }
}

const pic = (id: string) => `data:image/webp;base64,${id}`
const everyone = new Map(AVATAR_PRESETS.map((preset) => [preset.person, pic(preset.person)]))

describe('portrait cache', () => {
  it('the selected id gets its own picture, and another id a different one', () => {
    expect(portraitFor(everyone, 'male-09')).toBe(pic('male-09'))
    expect(portraitFor(everyone, 'female-05')).toBe(pic('female-05'))
    expect(portraitFor(everyone, 'male-09')).not.toBe(portraitFor(everyone, 'male-08'))
  })

  it('a retired id shows the person it now resolves to, as the world does', () => {
    expect(portraitFor(everyone, 'male-11')).toBe(pic('male-12'))
    expect(portraitFor(everyone, 'kochi-woman')).toBe(pic('female-05'))
  })

  it('nothing while loading or failed: the card then shows a shimmer, not a face', () => {
    expect(portraitFor(null, 'male-09')).toBeUndefined()
    expect(portraitFor('failed', 'male-09')).toBeUndefined()
  })

  it('round-trips through storage under the same signature', () => {
    const storage = memoryStorage()
    writePortraitCache(storage, SIG, everyone)
    const kept = readPortraitCache(storage, SIG)
    expect(portraitFor(kept, 'male-09')).toBe(pic('male-09'))
    expect(missingPortraits(kept, AVATAR_PRESETS.map((p) => p.person))).toEqual([])
  })

  it('changing the look (who is chosen) finds the new person, never the old picture', () => {
    const storage = memoryStorage()
    writePortraitCache(storage, SIG, everyone)
    const kept = readPortraitCache(storage, SIG)
    expect(portraitFor(kept, 'female-07')).toBe(pic('female-07'))
    // A person with no kept picture is reported missing, so it gets drawn.
    const partial = new Map([['male-09', pic('male-09')]])
    expect(missingPortraits(partial, ['male-09', 'female-07'])).toEqual(['female-07'])
    expect(portraitFor(partial, 'female-07')).toBeUndefined()
  })

  it('a framing change invalidates every kept picture', () => {
    const storage = memoryStorage()
    writePortraitCache(storage, SIG, everyone)
    const moved = portraitSignature({ ...FRAMING, centre: 0.92 })
    expect(moved).not.toBe(SIG)
    expect(readPortraitCache(storage, moved).size).toBe(0)
  })

  it('a version bump invalidates every kept picture', () => {
    const storage = memoryStorage()
    writePortraitCache(storage, SIG, everyone)
    const bumped = portraitSignature(FRAMING, PORTRAIT_CACHE_VERSION + 1)
    expect(bumped).not.toBe(SIG)
    expect(readPortraitCache(storage, bumped).size).toBe(0)
  })

  it('ignores junk and non-image values, and survives blocked storage', () => {
    const storage = memoryStorage()
    storage.data.set(PORTRAIT_CACHE_KEY, 'not json')
    expect(readPortraitCache(storage, SIG).size).toBe(0)
    storage.data.set(
      PORTRAIT_CACHE_KEY,
      JSON.stringify({ sig: SIG, items: { 'male-09': 'javascript:alert(1)', 'male-08': pic('male-08') } }),
    )
    const kept = readPortraitCache(storage, SIG)
    expect(kept.has('male-09')).toBe(false)
    expect(kept.get('male-08')).toBe(pic('male-08'))
    expect(readPortraitCache(null, SIG).size).toBe(0)
    const throwing: PortraitStorage = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('quota')
      },
    }
    expect(readPortraitCache(throwing, SIG).size).toBe(0)
    expect(() => writePortraitCache(throwing, SIG, everyone)).not.toThrow()
  })
})
