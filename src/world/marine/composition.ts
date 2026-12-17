/**
 * The festival layout, composed to the client's reference image.
 *
 * HONESTY NOTE, because this matters for anyone reading later: the shapes in
 * `survey.ts` are REAL, projected from OpenStreetMap. The positions in THIS
 * file are NOT. The real Marine Drive spreads these landmarks over 1.3 km --
 * the walkway runs 838 m away to the south-east, and the bridge sits 215 m
 * from the ground with the lagoon off to the west. The client's image puts
 * them in one tight frame: tree and park on the left, DJ behind the tree, the
 * promenade curving up the middle, the arch bridge over a channel at the top,
 * open water to the right, jetty bottom-right.
 *
 * Those two things cannot both be true, and the client has asked three times
 * for the image. So this file composes the scene to the image and keeps every
 * real SHAPE -- the bridge's 25.9 m span, the walkway's 12 m width, the
 * lagoon's outline, the jetty's 46 m deck -- from the survey. What moves is
 * where things sit relative to each other, not what they are.
 *
 * Frame: 1 unit = 1 metre, +x east, +z south, y = 0 at ground. The camera
 * looks NORTH, so in the rendered image +x is to the RIGHT and -z is AWAY.
 * That is what puts the water on the right, as the reference does.
 */

/** The rain tree, and with it the whole Veli cluster. Left of frame. */
/**
 * The rain tree, and with it the whole Veli cluster -- park, DJ rig, stalls --
 * since they are all carried by one offset from this point.
 *
 * Seated so the festival TOUCHES the water's edge rather than sitting in a
 * field away from it. In the Veli frame the park reaches 62.1 m east of the
 * tree and 76.8 m south of it, so this puts its east fence just clear of the
 * walkway ribbon and its south fence just clear of the channel.
 */
export const TREE: readonly [number, number] = [-22, -91]

/**
 * The promenade: a gentle S running up the middle of the frame, bottom to
 * top, passing the ground on its east side and arriving at the bridge.
 * Curvature is deliberately mild -- the walkway builder holds a constant 12 m
 * width, and its one precondition is that corner radius stays above half the
 * width, so a tight bend here would be a real defect, not a style choice.
 */
export const WALKWAY: readonly (readonly [number, number])[] = [
  // TRIMMED to the land that actually exists. The terrain only fills 230 m
  // around the tree (z -321..139), so the old north end at z=430 paved 300 m
  // of promenade out over open sea, and navigation had to stop the player at
  // an invisible wall mid-path. The old south end at z=-186 was the bridge
  // CENTRE, so the last 13 m were paved out over the channel; it now stops at
  // the south ramp foot, where the bridge approach begins.
  [59.2, 130],
  [58, 118],
  [52, 40],
  [48, -40],
  [46, -118],
  [46, -158],
]

/** Where the walkway crosses the water. On the path, by construction. */
export const BRIDGE: readonly [number, number] = [46, -186]

/**
 * The channel under the bridge: the "horizontal water passage" the client
 * asked for, running east-west across the frame and opening into the
 * backwaters on the right. Drawn as a polygon, 26 m wide to match the span.
 */
export const CHANNEL: readonly (readonly [number, number])[] = [
  [-300, -199], [210, -199], [210, -173], [-300, -173],
]

/**
 * Open backwaters filling the right of the frame, meeting the channel so a
 * boat can run from under the bridge straight out into open water.
 */
export const OPEN_WATER: readonly (readonly [number, number])[] = [
  // The west edge TRACKS THE WALKWAY, about 2 m off the foot of the sea wall.
  // It used to run straight down x ~116-150, which left between 39 and 71 m of
  // dry land between the promenade and the water: the walkway's 2.4 m sea wall
  // dropped into a field, and a waterfront promenade had no waterfront. These
  // are the walkway centreline plus its 6 m half-width plus a 2 m berm,
  // sampled at the path's own breakpoints. The notch at z -173..-199 is the
  // channel, which CHANNEL draws instead.
  [56, -430], [560, -430], [560, 470], [104, 470],
  [101, 400], [81, 250], [66, 120], [54, -173],
  [210, -173], [210, -199], [54, -199], [54, -330],
]

/** The boat jetty, reaching out from the right-hand shore. Bottom-right. */
export const JETTY: readonly (readonly [number, number])[] = [
  [150, 250], [214, 268],
]

/**
 * Boat lanes: one through the channel and out, one working the open water.
 * Never surveyed -- OSM has no boat routes here -- and kept separate from the
 * real shapes for that reason.
 */
export const BOAT_LANES: readonly (readonly (readonly [number, number])[])[] = [
  [[-250, -186], [-120, -186], [40, -186], [170, -186], [250, -215], [330, -260], [400, -300]],
  [[260, 380], [300, 230], [346, 60], [386, -110], [430, -270]],
  // Redrawn. The old eastern circuit passed 12.9 m from lane 1 while both run
  // 13 m wide, so their out and return legs physically interleaved and NINE of
  // fourteen boats ended up permanently stopped giving way to each other.
  // Shifting it east does not help: the two converge before they separate, and
  // past +50 m the corridor leaves the water. This line holds 52.5 m from
  // lane 1 and 88.3 m from the channel, whole 13 m corridor wet, no turn
  // sharper than 1.3 degrees. Confirmed by the boats module: all three lanes
  // then run at full 9/13/13 width with zero stalls over 20 simulated minutes.
  [[320, 400], [362, 240], [406, 70], [446, -100], [486, -280]],
]
