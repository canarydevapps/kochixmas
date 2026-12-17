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
export const TREE: readonly [number, number] = [-170, -30]

/**
 * The promenade: a gentle S running up the middle of the frame, bottom to
 * top, passing the ground on its east side and arriving at the bridge.
 * Curvature is deliberately mild -- the walkway builder holds a constant 12 m
 * width, and its one precondition is that corner radius stays above half the
 * width, so a tight bend here would be a real defect, not a style choice.
 */
export const WALKWAY: readonly (readonly [number, number])[] = [
  [96, 430],
  [88, 350],
  [76, 272],
  [66, 196],
  [58, 118],
  [52, 40],
  [48, -40],
  [46, -118],
  [46, -186],
]

/** Where the walkway crosses the water. On the path, by construction. */
export const BRIDGE: readonly [number, number] = [46, -186]

/**
 * The channel under the bridge: the "horizontal water passage" the client
 * asked for, running east-west across the frame and opening into the
 * backwaters on the right. Drawn as a polygon, 26 m wide to match the span.
 */
export const CHANNEL: readonly (readonly [number, number])[] = [
  [-430, -199],
  [210, -199],
  [210, -173],
  [-430, -173],
]

/**
 * Open backwaters filling the right of the frame, meeting the channel so a
 * boat can run from under the bridge straight out into open water.
 */
export const OPEN_WATER: readonly (readonly [number, number])[] = [
  [118, -900], [1500, -900], [1500, 900], [150, 900],
  [138, 420], [128, 120], [122, -173],
  [210, -173], [210, -199], [120, -199], [116, -460],
]

/** The boat jetty, reaching out from the right-hand shore. Bottom-right. */
export const JETTY: readonly (readonly [number, number])[] = [
  [196, 300],
  [268, 318],
]

/**
 * Boat lanes: one through the channel and out, one working the open water.
 * Never surveyed -- OSM has no boat routes here -- and kept separate from the
 * real shapes for that reason.
 */
export const BOAT_LANES: readonly (readonly (readonly [number, number])[])[] = [
  [[-360, -186], [-120, -186], [40, -186], [170, -186], [260, -230], [380, -300], [520, -360]],
  [[300, 420], [360, 240], [420, 40], [470, -140], [530, -330], [600, -500]],
  [[840, 400], [700, 190], [600, -20], [520, -230], [460, -440]],
]
