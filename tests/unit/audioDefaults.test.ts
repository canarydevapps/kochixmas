import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The world must be SILENT until the visitor asks for sound.
 *
 * Pinned as a test because this is a product requirement the client has stated
 * directly, and because it is invisible: nothing type-checks differently and
 * nothing renders differently when it regresses. The failure mode is a visitor
 * opening the page and being shouted at by a DJ set they never asked for, and
 * the only way anybody finds out is by opening the page with speakers on.
 *
 * Asserted against the SOURCE rather than by booting the engine because
 * `AudioEngine` reaches for `AudioContext` and `localStorage`, neither of which
 * exists in the node test environment, and a stub of both would be asserting
 * that the stub works. These are the three lines that decide the behaviour.
 */

const root = join(import.meta.dirname, '..', '..')
const read = (p: string) => readFileSync(join(root, p), 'utf8')

describe('audio ships muted', () => {
  it('DEFAULT_MIX starts muted', () => {
    const src = read('src/audio/AudioEngine.ts')
    const line = /const DEFAULT_MIX: MixState = \{([^}]*)\}/.exec(src)
    expect(line, 'DEFAULT_MIX declaration not found — did it get renamed?').not.toBeNull()
    expect(line![1]).toMatch(/muted:\s*true/)
  })

  it('a stored mix with no "muted" key falls back to the default, not to unmuted', () => {
    /*
     * `rec['muted'] === true` reads a key-less stored mix as UNMUTED, which
     * silently overrides DEFAULT_MIX for anyone who ever touched a slider.
     * The check has to be an explicit typeof so a real stored choice is
     * honoured in both directions and anything else defers to the default.
     */
    const src = read('src/audio/AudioEngine.ts')
    expect(src).toMatch(/typeof rec\['muted'\] === 'boolean'\s*\?\s*rec\['muted'\]\s*:\s*DEFAULT_MIX\.muted/)
    expect(src).not.toMatch(/muted:\s*rec\['muted'\] === true/)
  })

  it('nothing arms a window-wide gesture unlock', () => {
    /*
     * `autoUnlock` armed pointerdown/touchend/keydown on the window, so the
     * click that enters the world started the soundtrack. Every visitor makes
     * that click; none of them chose sound.
     */
    const src = read('src/App.tsx')
    expect(src).toMatch(/useSpatialAudio\(\{\s*autoUnlock:\s*false\s*\}\)/)
  })

  it('the enable button unmutes, so it is not a button that does nothing', () => {
    // A muted default plus an unlock-only button is a "Turn on sound" control
    // that unlocks the context and leaves every bus at zero.
    const src = read('src/components/AudioControls.tsx')
    expect(src).toMatch(/engine\.setMuted\(false\)/)
  })
})
