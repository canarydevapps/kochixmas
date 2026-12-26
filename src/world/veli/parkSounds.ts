/**
 * parkSounds.ts — THE PARK'S SOUNDS, MOVED INTO THE L, and an honest account
 * of which of them a visitor can actually hear.
 *
 * The brief asks for three: children, swings, and quiet chatter, heard by
 * proximity. One of the three is audible, one is a declared STAND-IN and one is
 * SILENT, and this file says which is which in a field a test checks against
 * `audio/sources.ts` itself, so the two cannot drift and the day a recording
 * lands a test tells you.
 *
 * | the brief asks for | source id           | state today                     |
 * | ------------------ | ------------------- | ------------------------------- |
 * | quiet chatter      | `crowd_murmur`      | AUDIBLE (synthesised stand-in)  |
 * | children           | `park_children`     | STAND-IN — adult crowd_murmur   |
 * | swings             | `park_swing_creak`  | SILENT — `placeholder: null`    |
 *
 * There is still NO water-splash source anywhere in this project. Not a
 * placeholder: absent. Nothing here asks for one.
 *
 * ------------------------------------------------------------------------
 * WHERE THEY MOVED FROM, AND WHY IT WAS WRONG.
 *
 * The park had exactly ONE emitter: a `crowd_murmur` at `PLACES.park`, which
 * `audio/site.ts` derives as the centre of `PARK_BOUNDS`. `PARK_BOUNDS` is the
 * L's BOUNDING BOX and its centre measures 5.3 m outside the outline, in the
 * notch the rain tree's lights keep clear — so the park's one sound came from
 * a patch of ground that is not the park, and no amount of attenuation fixes
 * a position. Every emitter below sits on a point this module has asked
 * `isInsideOutline` about.
 *
 * ------------------------------------------------------------------------
 * THE LISTENER IS 2D. `EmitterSpec` has x and z and no y, and the engine's
 * distance law is `Math.hypot(dx, dz)`. The `y` carried on each emitter below
 * is therefore DOCUMENTATION TODAY: it is the height the sound comes from, it
 * is correct, and nothing reads it. It matters here only in that the park's own
 * sounds are all within a metre and a half of the ground, so nothing in this
 * file is mispositioned by the flattening. (The one place on the canal frontage
 * where it would matter is the Pappanji, whose fire emitter sits 13 m up — not
 * this module's.)
 *
 * ------------------------------------------------------------------------
 * BUSYNESS COMES FROM `activityAt`, NOT FROM A SECOND CURVE. `playZones.ts`
 * says in as many words not to fit another one: the swings have to slow down at
 * exactly the rate the children leave, and the sound has to fade at the same
 * rate again or you get empty swings still being heard at full arc.
 */

import { EQUIPMENT } from './park/site'
import { isInsideOutline } from './park/outline'
import { activityAt } from './park/playZones'
import { FAMILY_SPOTS, PARK_LIFE_SPOTS } from './parkLife'
import { parkToWorld } from './park/outline'
import { SOURCES, type SourceId } from '../../audio/sources'

/**
 * A positioned park sound, in WORLD metres — the frame `setEmitters` wants.
 *
 * `key` is the engine's cross-frame identity and must be stable: the engine
 * diffs on it, and a key that changes between frames restarts the voice.
 */
export type ParkEmitter = {
  readonly key: string
  readonly sourceId: SourceId
  readonly x: number
  readonly z: number
  /** Height the sound comes from. Carried, correct, and unread — see above. */
  readonly y: number
  /** Trim at peak busyness, 0..1. Multiply by `parkGainAt(phase)`. */
  readonly baseGain: number
  /**
   * TRUE when this emitter makes no sound at all today because its source is a
   * silent placeholder. Checked against `sources.ts` by a test, never by hand.
   */
  readonly silentToday: boolean
  /**
   * TRUE when it IS audible but what you hear is the wrong recording standing
   * in for the right one. Audible and not finished are different states, and
   * collapsing them is how a wired emitter gets signed off.
   */
  readonly standIn: boolean
  readonly why: string
}

const isSilent = (id: SourceId): boolean => {
  const def = SOURCES[id]
  return def.url === null && def.placeholder === null
}

/* ------------------------------------------------------------------ *
 * Quiet chatter — the adults, spread down both arms
 * ------------------------------------------------------------------ */

/**
 * The park's level at peak, before the busyness curve. Carried over unchanged
 * from the single emitter this replaces (`0.65` at phase 0), so moving the
 * sound into the L does not also make the park louder.
 */
const CHATTER_PEAK = 0.65

/**
 * Chatter knots. ONE PER FAMILY GROUP, at the family positions themselves,
 * because the chatter in a park comes out of the families and putting it
 * anywhere else is a second set of coordinates to keep in step.
 *
 * Divided by sqrt(n) rather than by n: these are incoherent sources and they
 * sum in POWER, so sqrt is what keeps the park at the level it was at when it
 * was one emitter. Divide by n and the park goes quiet; do not divide at all
 * and it is four times as loud as the dance floor's own knots.
 */
export const CHATTER_EMITTERS: readonly ParkEmitter[] = FAMILY_SPOTS.map((s) => ({
  key: `park-chatter:${s.id}`,
  sourceId: 'crowd_murmur' as const,
  x: s.worldX,
  z: s.worldZ,
  // Mouth height, standing. 1.6 m.
  y: 1.6,
  baseGain: CHATTER_PEAK / Math.sqrt(Math.max(1, FAMILY_SPOTS.length)),
  silentToday: isSilent('crowd_murmur'),
  standIn: true,
  why: 'AUDIBLE. crowd_murmur is synthesised and loops; it is itself a stand-in for a licensed crowd recording, which is what the manifest says, so it is marked as one here too.',
}))

/* ------------------------------------------------------------------ *
 * Children and swings — at the kit, so they follow it
 * ------------------------------------------------------------------ */

/**
 * The play equipment that is actually inside the L.
 *
 * Read from `EQUIPMENT` and filtered by the outline rather than listed, so
 * that when the park's contents are re-laid into the L the children and the
 * swings MOVE WITH THEM with no edit here. If a piece is not in the park, no
 * sound is invented for it: an emitter at a swing that is not there is worse
 * than a quiet park, because it sounds exactly like a bug in the mix.
 */
const KIT_IN_PARK = EQUIPMENT.filter((piece) => isInsideOutline(piece.x, piece.z))

/** Of that, the swings. */
const SWINGS_IN_PARK = KIT_IN_PARK.filter((piece) => piece.kind === 'swings')

/**
 * Children's voices, one emitter per pair of neighbouring pieces of kit.
 *
 * Not one loop over the whole park: a playground is a set of places children
 * are, and walking from the slide to the sandpit should pan.
 */
const CHILDREN_AT = (() => {
  // ONE VOICE PER NEIGHBOURING PAIR, at the busier piece of the two. The twelve
  // pieces stand about 8 m apart, well inside the voice's own reach, and twelve
  // of these left no room for the families in the 12 pushes a tick allowed.
  const along = [...KIT_IN_PARK].sort((a, b) => a.z - b.z)
  return along
    .filter((_, i) => i % 2 === 0)
    .map((piece, i) => {
      const next = along[i * 2 + 1]
      return next && piece.toddler && !next.toddler ? next : piece
    })
})()

export const CHILDREN_EMITTERS: readonly ParkEmitter[] = CHILDREN_AT.map((piece) => {
  const [x, z] = parkToWorld(piece.x, piece.z)
  return {
    key: `park-children:${piece.id}`,
    sourceId: 'park_children' as const,
    x,
    z,
    // A child's mouth, not an adult's.
    y: 1.1,
    // Toddler kit is quieter than the big kit, which is what it sounds like.
    baseGain: piece.toddler ? 0.5 : 0.75,
    silentToday: isSilent('park_children'),
    standIn: true,
    why: 'STAND-IN: park_children uses the crowd_murmur placeholder. Audible, but it is adults talking, not children playing. Replace with a recording.',
  }
})

/**
 * The swing pivots.
 *
 * `y` is derived from the piece's own rope length plus the seat at rest, so a
 * re-rigged swing takes its squeak up or down with it.
 */
export const SWING_EMITTERS: readonly ParkEmitter[] = SWINGS_IN_PARK.map((piece) => {
  const [x, z] = parkToWorld(piece.x, piece.z)
  return {
    key: `park-swings:${piece.id}`,
    sourceId: 'park_swing_creak' as const,
    x,
    z,
    y: piece.size + 0.45,
    baseGain: 1,
    silentToday: isSilent('park_swing_creak'),
    standIn: false,
    why: 'SILENT: sources.ts declares park_swing_creak with url null and placeholder null. Wired, positioned, attenuated, and makes no sound. Needs a recording of a swing pivot.',
  }
})

/** Everything the park sounds of, in one list for `setEmitters`. */
export const PARK_EMITTERS: readonly ParkEmitter[] = [
  ...CHATTER_EMITTERS,
  ...CHILDREN_EMITTERS,
  ...SWING_EMITTERS,
]

/**
 * The subset a frame actually has to push.
 *
 * A silent source cannot be heard however it is scored, so pushing one buys
 * nothing and costs a slot in the engine's per-tick ranking. `silentToday` is
 * computed at module load from `sources.ts`, so the day a recording lands this
 * list grows on its own with no edit anywhere.
 */
export const PARK_AUDIBLE_EMITTERS: readonly ParkEmitter[] = PARK_EMITTERS.filter(
  (e) => !e.silentToday,
)

/**
 * Circles that cover the L, for `audio/zones.ts`'s "which place am I standing
 * in" weighting — the thing that trims the open-air bed.
 *
 * It used to be ONE 58 m circle centred on `PLACES.park`, which is the centre
 * of the L's BOUNDING BOX and sits outside the park: a 58 m radius thrown from
 * outside a 1722 m^2 park also takes in the rain tree's ground, half the
 * walkway and a slice of canal, so "I am in the park" was true in places that
 * are plainly not. These follow the arms.
 */
export const PARK_ZONE_SPOTS: readonly { x: number; z: number; radius: number }[] =
  FAMILY_SPOTS.map((s) => ({ x: s.worldX, z: s.worldZ, radius: 18 }))

/* ------------------------------------------------------------------ *
 * Proximity
 * ------------------------------------------------------------------ */

/**
 * The park's busyness at `phase`, straight off `playZones.activityAt` — the
 * ONE curve the crowd simulation and the equipment animation already share.
 */
export function parkGainAt(phase: number): number {
  return activityAt(phase)
}

/**
 * The 0..1 distance gain the engine's own law gives this emitter at a world
 * point, ignoring occlusion and the mix.
 *
 * The engine's law, not a second one: full inside `near`, nothing at or beyond
 * `far`, linear between. A test asserts it against the park and against the
 * far side of the canal, with the numbers printed.
 */
export function proximityAt(emitter: ParkEmitter, x: number, z: number): number {
  const def = SOURCES[emitter.sourceId]
  const d = Math.hypot(x - emitter.x, z - emitter.z)
  if (d <= def.near) return 1
  if (d >= def.far) return 0
  return 1 - (d - def.near) / (def.far - def.near)
}

/**
 * The loudest any park emitter is at a world point, at this phase — "can you
 * hear the park from here", as one number. Silent emitters contribute 0,
 * because they do.
 */
export function parkAudibilityAt(x: number, z: number, phase: number): number {
  const busy = parkGainAt(phase)
  let best = 0
  for (const e of PARK_EMITTERS) {
    if (e.silentToday) continue
    best = Math.max(best, proximityAt(e, x, z) * e.baseGain * busy)
  }
  return best
}

/* ------------------------------------------------------------------ *
 * Report
 * ------------------------------------------------------------------ */

/** Source ids this module emits that make no sound today. */
export const SILENT_SOURCES: readonly SourceId[] = Array.from(
  new Set(PARK_EMITTERS.filter((e) => e.silentToday).map((e) => e.sourceId)),
)

/** Source ids this module emits that are audible but are the wrong recording. */
export const STAND_IN_SOURCES: readonly SourceId[] = Array.from(
  new Set(PARK_EMITTERS.filter((e) => !e.silentToday && e.standIn).map((e) => e.sourceId)),
)

export const PARK_SOUND_REPORT = {
  emitters: PARK_EMITTERS.length,
  chatter: CHATTER_EMITTERS.length,
  children: CHILDREN_EMITTERS.length,
  swings: SWING_EMITTERS.length,
  audible: PARK_EMITTERS.filter((e) => !e.silentToday).length,
  silent: SILENT_SOURCES,
  standIns: STAND_IN_SOURCES,
  kitInsideOutline: KIT_IN_PARK.length,
  kitTotal: EQUIPMENT.length,
  swingsInsideOutline: SWINGS_IN_PARK.length,
  peopleSpots: PARK_LIFE_SPOTS.length,
} as const
