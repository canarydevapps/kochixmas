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
  // TRIMMED TWICE. First to the land that actually exists: the terrain only
  // fills CITY_RADIUS around the tree, so an over-long path paved promenade
  // out over open sea and navigation had to stop the player at an invisible
  // wall mid-path. Then again when the site was compacted -- the old south
  // tail ran to z=130, 220 m of identical promenade that the visitor had to
  // cross before reaching anything, which is what made the festival read as
  // small in a big empty field.
  //
  // The north end is the SOUTH RAMP FOOT, not the bridge centre: the deck and
  // its approach are the bridge module's, and paving to the centre would lay
  // promenade out over the channel. It must stay equal to
  // BRIDGE[1] + deckLength/2 + APPROACH_LENGTH = -158 + 15.55 + 12.
  //
  // Corner radii, measured: 11850, 509, 1882, 750 m. The walkway builder holds
  // a constant 12 m width and its one precondition is a corner radius above
  // half that, so anything here under 6 m would be a real defect.
  [59.2, 62],
  [57, 46],
  [52, 10],
  [48, -50],
  [46, -100],
  // -130.45, not -130: this is the bridge's apron foot exactly
  // (BRIDGE[1] - deckLength/2 - APPROACH_LENGTH = -158 + 15.55 + 12), so the
  // promenade's paving butts the bridgehead's with nothing between them. The
  // round -130 left a 0.45 m ribbon of bare ground across the full 12 m width
  // at the one place every visitor crosses.
  [46, -130.45],
]
/**
 * Where the walkway crosses the water. On the path, by construction.
 *
 * MOVED DOWN-FRAME 28 m (-186 -> -158) to bring the crossing into the opening
 * view instead of leaving it a silhouette in the fog. This could not be done
 * on its own: the park's north boundary sat 5.2 m off the channel's south
 * edge, so every metre the bridge travels down-frame is a metre the park has
 * to give back. `PARK_NORTH_LIMIT` below is that debt, and the park module
 * owes it. Move this without moving that and the swings end up in the water.
 */
export const BRIDGE: readonly [number, number] = [46, -158]

/**
 * The southernmost (most down-frame) z the Veli park may build to, world
 * metres. Published HERE rather than in the park's own site file because it is
 * a consequence of where the bridge sits, and the two have to move together.
 *
 * Derived: channel south edge (BRIDGE[1] + 13 = -145) plus a 5.2 m bank, the
 * same clearance the composition held before the bridge moved. The park owns
 * everything down-frame of this line and nothing up-frame of it -- no paths,
 * no equipment, no benches, no lamps.
 */
export const PARK_NORTH_LIMIT = -139.8

/**
 * The channel under the bridge: the "horizontal water passage" the client
 * asked for, running east-west across the frame and opening into the
 * backwaters on the right. Drawn as a polygon, 26 m wide to match the span.
 */
export const CHANNEL: readonly (readonly [number, number])[] = [
  // Centred on BRIDGE[1] and 26 m wide to match the 25.9 m span, so the deck
  // clears the water it crosses with the abutments landing on dry bank.
  [-300, -171], [210, -171], [210, -145], [-300, -145],
]

/**
 * Open backwaters filling the right of the frame, meeting the channel so a
 * boat can run from under the bridge straight out into open water.
 */
export const OPEN_WATER: readonly (readonly [number, number])[] = [
  // The west edge TRACKS THE WALKWAY, 2 m off the foot of the sea wall. It
  // used to run straight down x ~116-150, which left between 39 and 71 m of
  // dry land between the promenade and the water: the walkway's 2.4 m sea
  // wall dropped into a field, and a waterfront promenade had no waterfront.
  // These are the walkway centreline plus its 6 m half-width plus a 2 m berm,
  // resampled at the compacted path's own breakpoints. Re-derive this whenever
  // WALKWAY moves or the promenade goes back to fronting a meadow.
  //
  // The notch at z -145..-171 is the channel, which CHANNEL draws instead, so
  // a boat runs from under the bridge straight out into open water.
  [54, -430], [560, -430], [560, 470], [104, 470],
  [101, 400], [81, 250], [67, 62], [65, 46],
  [60, 10], [56, -50], [54, -145],
  [210, -145], [210, -171], [54, -171], [54, -330],
]
/**
 * The boat jetty, as a deck centreline: root on the promenade, head out over
 * the water. 46 m, the real deck length from the survey.
 *
 * RE-SEATED so it can actually be walked onto. It used to run [150,250] to
 * [214,268] -- both ends in open water, the root 69 m off the nearest bank and
 * the whole thing outside the terrain disc entirely, so the one structure in
 * the scene whose entire purpose is to be boarded from was the one structure
 * nobody could reach. The root now sits at x=60, which is the walkway's east
 * kerb at z=30 (centreline 54.5 + 6 m half-width), so the visitor steps off
 * the promenade onto the deck with no gap to cross.
 */
export const JETTY: readonly (readonly [number, number])[] = [
  [60, 30], [106, 30],
]
/**
 * Boat lanes: one through the channel and out, one working the open water.
 * Never surveyed -- OSM has no boat routes here -- and kept separate from the
 * real shapes for that reason.
 */
export const BOAT_LANES: readonly (readonly (readonly [number, number])[])[] = [
  // Follows the channel, so it must move with BRIDGE[1]. A lane left on the
  // old z=-186 would have run the boats under 28 m of dry bank.
  [[-250, -158], [-120, -158], [40, -158], [170, -158], [250, -187], [330, -232], [400, -272]],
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

  /*
   * Lane 3 -- the jetty loop. This is how the tour launches actually call at
   * the pier; without it the nearest lane passed 205 m away and every boat
   * sailed straight past the one structure built to be boarded from.
   *
   * CLOSED, and that is not a style choice. Every lane here is a one-way
   * circuit driven by pure pursuit: no astern, no standing turn, no reversing,
   * so a spur cannot dead-end. An OPEN polyline gets a hairpin of its own
   * half-width at each end, and a launch was measured swinging up to 6.4 m
   * outside an 11 m hairpin -- arithmetic about an arc against a hull that
   * turns in 11.7 m, not a tuning fault. That put a hull corner 0.00 m from
   * the pier deck, and moving the hairpin clear moves the berth with it. A
   * closed line has no hairpin: the circuit is the line offset sideways, and
   * it holds to 0.0 m.
   *
   * The offset is DERIVED. The circuit runs one half-width to the LEFT of
   * travel; the berth wants a hull at z = 51.4 bow EAST; left of east is
   * up-frame; so the drawn line sits a half-width down-frame of the berth,
   * 58.4 = 51.4 + 7. Republish the berth and this line has to move with it.
   *
   * The 12 m turns are forced by the pocket of water west of the pier --
   * structure to z = 47.5, west bank at x = 66.5. Allowing 15 m of settled
   * straight west of the berth leaves at most 17.5 m for the turn. Hulls
   * measured 4.4 m off that bank.
   */
  [[84, 58.4], [200, 58.4], [202.5, 59.1], [204.3, 60.9], [205, 63.4],
   [204.3, 65.9], [202.5, 67.7], [200, 68.4], [84, 68.4], [81.5, 67.7],
   [79.7, 65.9], [79, 63.4], [79.7, 60.9], [81.5, 59.1], [84, 58.4]],

  /*
   * Lane 4 -- the cruise vessel's circuit of the open bay. A 24-vertex ellipse
   * about (230, -54), radii 80 x 55, first vertex repeated to close it.
   *
   * She is 26 m and turns in 38 m at cruise, so she cannot use the channel
   * (and must not: the bridge gives 1.97 m of air draft against her 6.085 m)
   * and she cannot reach the pontoon either -- lying alongside there bow-east
   * at her turning radius needs open water out to x ~ 42, and the bank is at
   * 66.5. No drawing of this lane gets her there, which is why she works the
   * open water instead.
   *
   * Centred on z = -54 rather than a rounder -34 so her southern extremity
   * sits 57.4 m from the jetty loop; she needs 41 (her 26 m plus both
   * corridors' half-widths), and at -34 she had 30 and the module would have
   * dropped one of the two lanes outright.
   */
  [
    [310, -54], [307.3, -39.8], [299.3, -26.5], [286.6, -15.1],
    [270, -6.4], [250.7, -0.9], [230, 1], [209.3, -0.9],
    [190, -6.4], [173.4, -15.1], [160.7, -26.5], [152.7, -39.8],
    [150, -54], [152.7, -68.2], [160.7, -81.5], [173.4, -92.9],
    [190, -101.6], [209.3, -107.1], [230, -109], [250.7, -107.1],
    [270, -101.6], [286.6, -92.9], [299.3, -81.5], [307.3, -68.2],
    [310, -54],
  ],
]

/**
 * Half-width of each lane's corridor, metres, indexed with `BOAT_LANES`.
 *
 * Lives HERE, beside the lanes, because it is meaningless apart from them and
 * because keeping it anywhere else means keeping it twice. It already was:
 * `Scene.tsx` passed one copy and `tests/unit/fleet.test.ts` pinned another,
 * so adding the jetty loop and the cruise circuit left the test driving five
 * lanes with three widths, reading `undefined` for the other two and asserting
 * on NaN. Add a lane, add its width on the next line, and both follow.
 */
export const LANE_HALF_WIDTH: readonly number[] = [9, 13, 13, 7, 8]

/**
 * Which lane the cruise vessel rides. She is 26 m, turns in 38 m at cruise and
 * carries 6.085 m of air draft against the bridge's 1.97 m, so she belongs on
 * exactly one circuit and must never be issued another.
 */
export const CRUISE_LANE = 4
