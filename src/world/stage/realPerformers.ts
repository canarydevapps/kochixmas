/**
 * THE BAND, AS REAL PEOPLE.
 *
 * `Performers.tsx` still decides who is on the deck, where each stands and
 * which way they face. Near the camera, each of them is shown by a scanned,
 * motion-captured person (`people/standIns.ts`) instead of the jointed figure
 * from `humanRig.ts`; the gear they stand at -- the kit, the keyboard, the
 * console, the mic stand, the chenda -- is still drawn exactly where it was.
 *
 * WHAT EACH ROLE IS SHOWN WITH. Nobody captured a drum fill, so each role gets
 * the captured motion that reads most like it from the front of the crowd:
 *
 *   drummer        `sit`     on the throne, behind the kit
 *   percussionist  `clap`    both hands meeting in front of the chest, which is
 *                            where the chenda's head is slung
 *   keyboardist    a dance   on the spot behind the keys
 *   guitarist      a dance   (two of them, swapped every eight bars)
 *   singer         a dance, and `cheer` for the first bar of every other phrase
 *                  once the set is loud -- the arm the jointed singer throws up
 *   dj             a dance, `cheer` for the last two bars of every eight when it
 *                  is loud (the jointed DJ's "hand in the air"), `clap` between
 *
 * WHAT IS LOST, said plainly: the sticks, the guitar and the chenda's sling.
 * They were drawn from the jointed figure's hands and shoulder, and a captured
 * figure is skinned on the GPU, so the CPU does not know where its hands are.
 */

import type { People, Sex } from '../people/assets'
import { StandIns, chooseAvatar, type StandIn } from '../people/standIns'
import type { PerformerRole } from './programme'

/**
 * Who plays whom: the sex each part is cast as, and the figures it would like
 * best, by avatar id. The roster in `public/people` changes as figures are
 * converted, so these are preferences and `chooseAvatar` takes the nearest
 * thing that exists.
 *
 * The singer, the guitarist, the keyboard player, the drummer and the DJ are
 * five different people. The chenda player wears the guitarist's figure, and
 * can: the programme never puts those two on the deck together (asserted in
 * the tests), and every type on stage at once is a draw call.
 */
const CASTING: Record<Exclude<PerformerRole, 'percussionist'>, { sex: Sex; prefer: readonly string[] }> = {
  singer: { sex: 'f', prefer: ['female-party-02', 'female-03', 'female-08'] },
  dj: { sex: 'm', prefer: ['male-17', 'male-20'] },
  guitarist: { sex: 'm', prefer: ['male-09', 'male-12'] },
  keyboardist: { sex: 'm', prefer: ['male-08', 'male-07'] },
  drummer: { sex: 'm', prefer: ['male-06', 'male-12'] },
}
/** The part whose figure the chenda player shares. */
export const PERCUSSIONIST_WEARS: PerformerRole = 'guitarist'

/** Standing height of each, metres. The jointed figures were all 1.70. */
const PERFORMER_HEIGHT: Record<PerformerRole, number> = {
  singer: 1.64,
  guitarist: 1.74,
  keyboardist: 1.7,
  drummer: 1.72,
  dj: 1.73,
  percussionist: 1.68,
}

/** Chair height the sitting clip was captured on, metres, at scale 1. */
const CLIP_SEAT = 0.46

export type RealPerformers = {
  set: StandIns
  who: Record<PerformerRole, StandIn>
  /** The avatar id each part ended up wearing. */
  wears: Record<PerformerRole, string>
}

export function createRealPerformers(people: People): RealPerformers {
  const taken = new Set<string>()
  const wears = {} as Record<PerformerRole, string>
  for (const role of Object.keys(CASTING) as (keyof typeof CASTING)[]) {
    wears[role] = chooseAvatar(people, CASTING[role].sex, CASTING[role].prefer, taken).id
  }
  wears.percussionist = wears[PERCUSSIONIST_WEARS]

  // Roles that share a type are never on together, so one slot each would do;
  // two is headroom for a cast the programme has not thought of yet.
  const set = new StandIns(people, {
    pick: (avatar) => taken.has(avatar.id),
    capacityPerAvatar: 2,
  })
  const who = {} as Record<PerformerRole, StandIn>
  ;(Object.keys(PERFORMER_HEIGHT) as PerformerRole[]).forEach((role, i) => {
    who[role] = set.cast(i + 1, { id: wears[role], height: PERFORMER_HEIGHT[role] })
  })
  return { set, who, wears }
}

/** Bars a dancer keeps one dance before moving to the next. */
const BARS_PER_DANCE = 8

/**
 * The clip a role is shown with. `bar` is the transport's bar count and
 * `energy` the programme's 0..1, both from the stage's own beat clock, so the
 * band changes what it is doing on a bar line and not at random.
 */
export function performerClip(role: PerformerRole, bar: number, energy: number): string {
  const block = Math.floor(bar / BARS_PER_DANCE)
  switch (role) {
    case 'drummer':
      return 'sit'
    case 'percussionist':
      return 'clap'
    case 'keyboardist':
      return block % 2 === 0 ? 'dance3' : 'dance'
    case 'guitarist':
      return block % 2 === 0 ? 'dance' : 'dance2'
    case 'singer':
      if (energy > 0.5 && bar % 8 === 0) return 'cheer'
      return block % 2 === 0 ? 'dance2' : 'dance3'
    case 'dj':
      if (energy > 0.65 && bar % 8 >= 6) return 'cheer'
      return block % 3 === 1 ? 'clap' : block % 3 === 0 ? 'dance' : 'dance2'
  }
}

/**
 * Stand one performer on the deck. Coordinates are the stage's own, the ones
 * `PLACEMENTS` is written in. False: draw the jointed figure instead.
 *
 * @param seat height of what a seated role sits on, above `floor`
 */
export function placeRealPerformer(
  real: RealPerformers,
  role: PerformerRole,
  x: number,
  floor: number,
  z: number,
  yaw: number,
  bar: number,
  energy: number,
  now: number,
  seat: number,
): boolean {
  const who = real.who[role]
  const name = performerClip(role, bar, energy)
  // The sitting clip was captured on a chair; lift or lower the figure so its
  // seat is the throne's, not so its feet are on the riser.
  const y = name === 'sit' ? floor + seat - CLIP_SEAT * who.scale : floor
  return real.set.place(who, x, y, z, yaw, name, now)
}
