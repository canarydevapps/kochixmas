/**
 * THE DJ, AS A REAL PERSON.
 *
 * `Dj.tsx` builds him out of seven rigid pieces and solves his hands onto the
 * decks. Near the camera a scanned, motion-captured man stands on the same
 * spot facing the same floor instead (`people/standIns.ts`), and the built
 * figure is hidden -- one or the other, never both.
 *
 * WHAT HE IS SHOWN DOING. There is no captured clip of somebody beat-matching,
 * so he does what a DJ does when the track is running and his hands are free:
 *
 *   (the set runs all day, so he is never just setting up any more)
 *   an ordinary phrase  one of the three dances, a new one each phrase
 *   the build           `clap`             over his head, bringing the floor up
 *   the first bars of a drop  `cheer`      the arm the built DJ throws up
 *
 * The changes land on the rig's own phrase lines (the same `BeatState` the
 * lights read), but the steps inside a clip are not on the kick: the captures
 * have their own tempo and nothing here retimes them.
 *
 * WHAT IS LOST, said plainly: the headphones and the hands on the jog wheels.
 */

import type { People } from '../../people/assets'
import { StandIns, chooseAvatar, type StandIn } from '../../people/standIns'
import type { BeatState } from './beat'

/**
 * The figure the DJ would like to wear, best first: the man in the hooded top
 * and cap. The roster changes, so these are preferences; `chooseAvatar` falls
 * back to any man, then to anybody. One type either way, so one draw call.
 */
export const DJ_PREFERS: readonly string[] = ['male-17', 'male-20', 'male-12']
/** His height, metres: the built figure's. */
const DJ_HEIGHT = 1.72
/** Below this much night he would be setting up. -1: never; the set runs all day. */
const SET_STARTS_AT_NIGHT = -1

const DANCES = ['dance', 'dance2', 'dance3'] as const

export type RealDj = {
  set: StandIns
  who: StandIn
  /** The avatar id he ended up wearing. */
  wears: string
}

export function createRealDj(people: People, seed: number): RealDj {
  const wears = chooseAvatar(people, 'm', DJ_PREFERS).id
  const set = new StandIns(people, {
    pick: (avatar) => avatar.id === wears,
    capacityPerAvatar: 1,
  })
  return { set, who: set.cast(seed, { id: wears, height: DJ_HEIGHT }), wears }
}

/** The clip he is shown with at this point in the set. */
export function djClip(
  beat: Pick<BeatState, 'drop' | 'build' | 'phrasePhase' | 'phraseIndex'>,
  night: number,
): string {
  // The set runs all day now (djSet.ts), so he performs all day: only a
  // stage with the lights not yet up AND no set (night < 0) would be idle.
  if (night < SET_STARTS_AT_NIGHT) return beat.phraseIndex % 2 === 0 ? 'idle' : 'idle2'
  if (beat.drop && beat.phrasePhase < 0.3) return 'cheer'
  if (beat.build) return 'clap'
  return DANCES[((beat.phraseIndex % DANCES.length) + DANCES.length) % DANCES.length]
}

/**
 * Stand him at the origin of the group the built figure lives in. In that
 * frame he faces +x (the dance floor); a captured figure faces +z at yaw 0, so
 * he is turned a quarter turn. False: show the built figure instead.
 */
export function placeRealDj(real: RealDj, beat: BeatState, night: number, now: number): boolean {
  return real.set.place(real.who, 0, 0, 0, Math.PI / 2, djClip(beat, night), now)
}
