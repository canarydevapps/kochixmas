/**
 * The midnight moment for players: the shared count, the cheer at zero, the
 * title card and the "I was there" badge.
 *
 * WHAT BREAKS WHAT:
 *  - SocialLayer reading the raw server clock again instead of
 *    `readSharedTimeline` → "the count lands on the sequence's own clock" and
 *    the wiring test fail; under `?seq=` the big digits and the burn drift.
 *  - Scene mounting the bare ThirdPersonController → the wiring test fails;
 *    no avatar ever raises its arms at midnight.
 *  - awarding the badge at an hourly replay or a rehearsal → the badge tests.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { STATE } from '../../src/net/protocol'
import {
  BADGE_WINDOW_AFTER_S,
  MIDNIGHT_BADGE_ID,
  MIDNIGHT_BADGE_STORAGE_KEY,
  awardMidnightBadge,
  badgeDecision,
  hasMidnightBadge,
  parseMidnightBadge,
  readMidnightBadge,
  resetMidnightBadgeForTests,
  subscribeMidnightBadge,
} from '../../src/world/midnight/badge'
import { RemoteCheerWatcher, crowdCheerClip, emoteForState } from '../../src/world/midnight/crowdCheer'
import {
  BADGE_TOAST_MS,
  TITLE_CARD_MS,
  midnightMomentView,
  resetMidnightMoment,
  strikeMidnight,
} from '../../src/world/midnight/moment'
import { resolveMomentSeconds } from '../../src/world/midnight/sharedTimeline'
import { IDLE_T, midnightStateAt } from '../../src/world/pappanji/midnightSequence'
import { socialBus } from '../../src/world/social/bus'
import type { EmoteId } from '../../src/world/social/emotes'
import { clearLocalEmote, localEmote } from '../../src/world/social/localEmote'
import {
  CountIn,
  midnightPhaseAt,
  midnightPhaseInto,
  type MidnightTimeline,
} from '../../src/world/social/midnight'

const sourceOf = (relative: string) =>
  readFileSync(fileURLToPath(new URL(`../../src/${relative}`, import.meta.url)), 'utf8')

/** A localStorage stand-in; Node has none (or a stub that warns). */
function fakeStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, String(value)),
  }
}

describe('the count-in timeline', () => {
  it('writes into the caller object and matches the allocating version', () => {
    const out: MidnightTimeline = { phase: 'off', progress: 0, secondsToMidnight: 0, count: -1 }
    for (let s = 200; s >= -250; s -= 0.37) {
      const same = midnightPhaseInto(s, out)
      expect(same).toBe(out)
      expect({ ...out }).toEqual(midnightPhaseAt(s))
    }
  })

  it('shows 10 down to 1 in the last ten seconds, then strikes', () => {
    const seen: number[] = []
    for (let s = 10; s > 0; s -= 0.25) {
      const tl = midnightPhaseAt(s)
      expect(tl.phase).toBe('countin')
      if (seen[seen.length - 1] !== tl.count) seen.push(tl.count)
    }
    expect(seen).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1])
    expect(midnightPhaseAt(0).phase).toBe('strike')
    expect(midnightPhaseAt(10.01).phase).toBe('gathering')
  })

  it('lands on the sequence clock: the same digit as the stage, the strike with the ignite', () => {
    for (let t = -12; t <= 3; t += 0.1) {
      const seconds = resolveMomentSeconds(t, 9e9)
      const social = midnightPhaseAt(seconds)
      const sequence = midnightStateAt(t)
      if (sequence.finalTen) {
        expect(social.phase).toBe('countin')
        expect(social.count).toBe(sequence.countdownSeconds)
      }
      if (t >= 0) expect(social.phase).toBe('strike')
    }
  })

  it('falls back to the raw server clock when no sequence is running', () => {
    expect(resolveMomentSeconds(IDLE_T, 95)).toBe(95)
    expect(midnightPhaseAt(resolveMomentSeconds(IDLE_T, 95)).phase).toBe('gathering')
    expect(resolveMomentSeconds(-4, 9e9)).toBe(4)
    expect(resolveMomentSeconds(Number.NaN, 30)).toBe(30)
  })
})

describe('late joiners still send a lantern up', () => {
  it('queues joins that land after the release fired, once each', () => {
    const count = new CountIn()
    count.join('a')
    expect(count.fire(1000, midnightPhaseAt(-0.1))).toBe(true)
    count.join('b')
    count.join('b')
    count.join('a')
    const out: string[] = []
    expect(count.takeLate(out)).toBe(1)
    expect(out[0]).toBe('b')
    expect(count.takeLate(out)).toBe(0)
    count.clear()
    expect(count.fired).toBe(false)
  })
})

describe('the "I was there" badge', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', fakeStorage())
    resetMidnightBadgeForTests()
  })
  afterEach(() => {
    resetMidnightBadgeForTests()
    vi.unstubAllGlobals()
  })

  it('is earned only at the real midnight, in the world, not in a rehearsal', () => {
    expect(badgeDecision({ inWorld: true, rehearsal: false, rawSecondsToMidnight: -0.02 })).toBe('award')
    expect(badgeDecision({ inWorld: true, rehearsal: false, rawSecondsToMidnight: -(BADGE_WINDOW_AFTER_S - 1) })).toBe('award')
    // The 01:00 replay.
    expect(badgeDecision({ inWorld: true, rehearsal: false, rawSecondsToMidnight: -3600 })).toBe('none')
    // A wrong clock thirteen days early.
    expect(badgeDecision({ inWorld: true, rehearsal: false, rawSecondsToMidnight: 1_100_000 })).toBe('none')
    expect(badgeDecision({ inWorld: false, rehearsal: false, rawSecondsToMidnight: 0 })).toBe('none')
    expect(badgeDecision({ inWorld: true, rehearsal: true, rawSecondsToMidnight: 0 })).toBe('rehearsal')
    expect(badgeDecision({ inWorld: true, rehearsal: false, rawSecondsToMidnight: Number.NaN })).toBe('none')
  })

  it('saves once, keeps the first time, and tells subscribers', () => {
    const heard: string[] = []
    const off = subscribeMidnightBadge((badge) => heard.push(badge?.id ?? 'null'))
    expect(hasMidnightBadge()).toBe(false)
    const first = awardMidnightBadge(1_798_741_800_000)
    expect(first.isNew).toBe(true)
    expect(first.badge.title).toBe('I was there — Kochi 2027')
    const second = awardMidnightBadge(1_798_741_805_000)
    expect(second.isNew).toBe(false)
    expect(second.badge.earnedAt).toBe(1_798_741_800_000)
    expect(heard).toEqual([MIDNIGHT_BADGE_ID])
    expect(readMidnightBadge()?.earnedAt).toBe(1_798_741_800_000)
    expect(localStorage.getItem(MIDNIGHT_BADGE_STORAGE_KEY)).toContain(MIDNIGHT_BADGE_ID)
    off()
  })

  it('rejects anything in storage that is not a badge', () => {
    expect(parseMidnightBadge(null)).toBeNull()
    expect(parseMidnightBadge('not json')).toBeNull()
    expect(parseMidnightBadge('{"id":"other","earnedAt":1}')).toBeNull()
    expect(parseMidnightBadge(`{"id":"${MIDNIGHT_BADGE_ID}","earnedAt":"x"}`)).toBeNull()
    expect(parseMidnightBadge('x'.repeat(5000))).toBeNull()
    expect(parseMidnightBadge(`{"id":"${MIDNIGHT_BADGE_ID}","earnedAt":5}`)?.earnedAt).toBe(5)
  })

  it('still works for the session when storage refuses', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('quota')
      },
      removeItem: () => {},
    })
    expect(awardMidnightBadge(42).isNew).toBe(true)
    expect(hasMidnightBadge()).toBe(true)
  })
})

describe('the stroke of midnight', () => {
  const drained: EmoteId[] = []
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('localStorage', fakeStorage())
    resetMidnightBadgeForTests()
    resetMidnightMoment()
    socialBus.drainEmotes(drained)
    clearLocalEmote()
  })
  afterEach(() => {
    resetMidnightMoment()
    resetMidnightBadgeForTests()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('does nothing in the lobby', () => {
    strikeMidnight({ inWorld: false, rehearsal: false, rawSecondsToMidnight: 0, nowMs: 1 })
    expect(midnightMomentView().titleCard).toBe(false)
    expect(socialBus.pendingEmotes).toBe(0)
    expect(hasMidnightBadge()).toBe(false)
  })

  it('cheers, shows the card, earns the badge, then gets out of the way', () => {
    strikeMidnight({ inWorld: true, rehearsal: false, rawSecondsToMidnight: -0.01, nowMs: 7 })
    expect(localEmote.pose).toBe('cheer')
    expect(socialBus.drainEmotes(drained)).toBe(1)
    expect(drained[0]).toBe('cheer')
    const view = midnightMomentView()
    expect(view.titleCard).toBe(true)
    expect(view.toast?.kind).toBe('new')
    expect(hasMidnightBadge()).toBe(true)

    vi.advanceTimersByTime(TITLE_CARD_MS + 1)
    expect(midnightMomentView().titleCard).toBe(false)
    expect(midnightMomentView().toast).not.toBeNull()
    vi.advanceTimersByTime(BADGE_TOAST_MS - TITLE_CARD_MS)
    expect(midnightMomentView().toast).toBeNull()
  })

  it('a reload at midnight keeps the badge it already has', () => {
    awardMidnightBadge(3)
    strikeMidnight({ inWorld: true, rehearsal: false, rawSecondsToMidnight: -1, nowMs: 9 })
    expect(midnightMomentView().toast?.kind).toBe('kept')
  })

  it('a rehearsal plays the moment but saves nothing', () => {
    strikeMidnight({ inWorld: true, rehearsal: true, rawSecondsToMidnight: 1e6, nowMs: 9 })
    expect(midnightMomentView().titleCard).toBe(true)
    expect(midnightMomentView().toast?.kind).toBe('rehearsal')
    expect(hasMidnightBadge()).toBe(false)
  })

  it('an hourly replay cheers and shows the card, with no badge toast', () => {
    strikeMidnight({ inWorld: true, rehearsal: false, rawSecondsToMidnight: -3600, nowMs: 9 })
    expect(midnightMomentView().titleCard).toBe(true)
    expect(midnightMomentView().toast).toBeNull()
    expect(hasMidnightBadge()).toBe(false)
  })
})

describe('cheering in unison', () => {
  it('the whole near crowd has its arms up at the peak and thins as it fades', () => {
    const share = (level: number) => {
      let n = 0
      for (let seed = 0; seed < 2000; seed++) if (crowdCheerClip(seed, level) !== null) n++
      return n / 2000
    }
    expect(share(0)).toBe(0)
    expect(share(0.1)).toBe(0)
    expect(share(1)).toBe(1)
    expect(share(0.5)).toBeGreaterThan(0.3)
    expect(share(0.5)).toBeLessThan(0.7)
    expect(share(0.3)).toBeLessThan(share(0.6))
    expect(crowdCheerClip(5, Number.NaN)).toBeNull()
    // Deterministic per person.
    expect(crowdCheerClip(77, 0.8)).toBe(crowdCheerClip(77, 0.8))
  })

  it('a remote avatar starting to cheer is spotted once, on the edge', () => {
    const watch = new RemoteCheerWatcher()
    expect(watch.observe('p1', STATE.CHEER, 0)).toBeNull() // first sighting: baseline only
    expect(watch.observe('p2', STATE.IDLE, 0)).toBeNull()
    expect(watch.observe('p2', STATE.CHEER, 16)).toBe('cheer')
    expect(watch.observe('p2', STATE.CHEER, 32)).toBeNull()
    expect(watch.observe('p2', STATE.WALK, 48)).toBeNull()
    expect(watch.observe('p2', STATE.DANCE, 64)).toBe('dance')
    expect(emoteForState(STATE.RUN)).toBeNull()
    watch.prune(64 + 6000)
    expect(watch.size).toBe(0)
  })
})

describe('wiring', () => {
  it('the social layer counts on the shared clock and plays remote cheers', () => {
    const layer = sourceOf('world/social/SocialLayer.tsx')
    expect(layer).toMatch(/readSharedTimeline\(/)
    expect(layer).toMatch(/cheers\.observe\(/)
    expect(layer).toMatch(/countIn\.takeLate\(/)
  })

  it('the local avatar is given its emotes, and the moment is mounted', () => {
    // Scene mounts the dance game's wrapper, which in turn renders the
    // midnight LocalEmoteController: either way the emote reaches the body.
    const scene = sourceOf('world/Scene.tsx')
    const direct = /import ThirdPersonController from '\.\/midnight\/LocalEmoteController'/.test(scene)
    const wrapped =
      /import ThirdPersonController from '\.\/dancegame\/DanceAwareController'/.test(scene) &&
      /import LocalEmoteController from '\.\.\/midnight\/LocalEmoteController'/.test(
        sourceOf('world/dancegame/DanceAwareController.tsx'),
      )
    expect(direct || wrapped).toBe(true)
    expect(sourceOf('App.tsx')).toMatch(/<MidnightMoment inWorld=\{inWorld\} \/>/)
    expect(sourceOf('world/midnight/LocalEmoteController.tsx')).toMatch(/emote=\{props\.emote \?\? local\}/)
  })
})
