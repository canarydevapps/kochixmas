/**
 * The ferries' live trim: how each boat is heaving, pitching and rolling on the
 * swell RIGHT NOW, as `FerryFleet` drew it this frame.
 *
 * The timetable (`ferryTimetable.ts`) owns where a boat is and which way it
 * points, on the shared clock. The swell is the water module's and runs on the
 * render clock, so it cannot be recomputed from the timetable: the fleet
 * publishes what it drew here, and a body riding the deck (`trips/ride.ts`)
 * stands on the deck the player can see instead of on still water.
 *
 * Plain numbers, written in place: nothing allocates. All zero until the fleet
 * has drawn a frame (and in node tests), which is the still-water deck.
 */

export type FerryTrim = {
  /** Metres the boat's waterline origin sits above still water. */
  heave: number
  /** Radians, bow-up negative (three's X rotation in the fleet's 'YXZ' order). */
  pitch: number
  /** Radians about the boat's own z. */
  roll: number
}

/** One per ferry, by fleet index. Sized for a generous fleet; unused entries stay zero. */
export const FERRY_TRIM: FerryTrim[] = Array.from({ length: 8 }, () => ({ heave: 0, pitch: 0, roll: 0 }))

/**
 * Metres a point on ferry `index`'s deck (boat-local x, z) stands above where
 * it would on still water, from the fleet's own matrix (Ry * Rx(pitch) * Rz(roll)):
 * y = heave + (lx sin roll + ly cos roll) cos pitch - lz sin pitch, with the
 * deck's own ly cos terms taken as ly (they differ by under a millimetre).
 */
export function ferryDeckLift(index: number, lx: number, lz: number): number {
  const t = FERRY_TRIM[index]
  if (!t) return 0
  return t.heave + lx * Math.sin(t.roll) * Math.cos(t.pitch) - lz * Math.sin(t.pitch)
}
