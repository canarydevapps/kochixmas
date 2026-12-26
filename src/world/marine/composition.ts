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

import { CRAFT_CLASSES } from './boats/craft'
import { UNIT_REACH_ACROSS } from './island/outline'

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
 * How far the rain tree ITSELF stands from `TREE`, world metres.
 *
 * `TREE` above is now the ANCHOR of the Veli frame -- the point every module
 * built in the old survey frame (park, maidan, stage, clubs, DJ, fence, land)
 * is carried by -- and it no longer says where the trunk is. The client asked
 * for the big tree "some left of the image" (it went 30 m west to -52, -91),
 * then picked spots on the aerial map (`?view=map`): D11, then D10, world
 * (-88, -108), on the open west ground. Only the tree and what belongs to it (its
 * lights, the stall ring and lane, the resolution stars, its collider, its
 * crowd ring, the passport and photo spots) follow this; nothing else does.
 *
 * Read `RAIN_TREE` for the trunk in world metres, never `TREE`.
 */
/** The rain tree's trunk, world metres: the client's own point off the map. */
export const RAIN_TREE: readonly [number, number] = [-88, -108]

/** `RAIN_TREE` less `TREE`: about (-63.9, -3.0). Derived, so the two agree. */
export const RAIN_TREE_SHIFT: readonly [number, number] = [
  RAIN_TREE[0] - TREE[0],
  RAIN_TREE[1] - TREE[1],
]

/**
 * The south frontage's corner: a 20 m-radius arc about (30.93, -6), from due
 * east along z = 14 round to the old promenade line.
 *
 * WAS ten hand-typed chords of 9 degrees, ending at (50.93, -6). Two faults,
 * both measured by `geometry.test.ts` as an 8.7 mm mitre flare against its
 * 5 mm limit:
 *
 *   - The walkway builder fillets EVERY vertex at its own 8.1 m minimum
 *     radius, so a 9 degree vertex became a 1.3 m arc of 8.1 m radius with
 *     straight chord between: the 20 m corner was really ten sharp 8.1 m
 *     kinks, each turning 7.8 degrees inside one 1.1 m station.
 *   - The arc stopped at angle 0, pointing due north, but the old line it
 *     joins runs 1 in 15 west of north (x = 52 + (z - 10) / 15). That left a
 *     3.8 degree kink at the join, filleted at 8.1 m as well.
 *
 * So the arc is cut into SOUTH_CORNER_CHORDS chords of ~3 degrees, fine enough
 * that a station never takes more than a sliver of a fillet, and runs on to
 * the old line's own heading (atan(1/15) past north), where the next leg to
 * (48, -50) leaves it tangent to within 0.05 degrees. The end point sits 4 cm
 * off the old line, because the 20 m circle about this centre misses being
 * tangent to it by that much; nothing else about the route moves. Measured
 * over every station phase, the worst flare is 2.3 mm.
 */
const SOUTH_CORNER_CHORDS = 30
const SOUTH_CORNER_CENTRE = [30.93, -6] as const
const SOUTH_CORNER_RADIUS = 20

function southCornerArc(): (readonly [number, number])[] {
  const from = Math.PI / 2
  const to = -Math.atan(1 / 15)
  const points: (readonly [number, number])[] = []
  for (let k = 0; k <= SOUTH_CORNER_CHORDS; k += 1) {
    const a = from + ((to - from) * k) / SOUTH_CORNER_CHORDS
    points.push([
      SOUTH_CORNER_CENTRE[0] + SOUTH_CORNER_RADIUS * Math.cos(a),
      SOUTH_CORNER_CENTRE[1] + SOUTH_CORNER_RADIUS * Math.sin(a),
    ])
  }
  return points
}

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
  //
  // THE SOUTH FRONTAGE (2026-12-24). The owner cut the empty south end of
  // Tree Side (map rows 17-20, z > +20) and asked for the promenade to "go
  // round" with water under it, so the cut edge is a waterfront and not a
  // field. The path now STARTS at the west end of that frontage, runs due east
  // along z = 14 (paving z 8..20, map row 16), turns the corner on a 20 m
  // radius and joins the old line just past z = -6, tangent to it, where it
  // already ran (x = 52 + (z - 10) * 4/60), so everything north of the corner is the
  // promenade it always was. Water stays on the RIGHT of travel the whole way:
  // south along the frontage, east up the promenade. `OPEN_WATER` below wraps
  // the same corner 8 m out (half-width plus the 2 m berm).
  //
  // The west end, x = -103, is the furthest west it can go without growing
  // the land: its kerb (x = -109) is level with the club effigies, which set
  // the land's west edge already. The Tree Side fence comes down to the water
  // 12.5 m past that end (`fence/plan.ts`).
  //
  // The corner is generated, not typed: see `SOUTH_CORNER_CHORDS` for why it
  // is thirty chords and why it ends just past z = -6.
  [-103, 14],
  ...southCornerArc(),
  [48, -50],
  [46, -100],
  // -130.4, not -130: this is the bridge's apron foot exactly
  // (BRIDGE[1] + deckLength/2 + APPROACH_LENGTH = -158 + 15.6 + 12), so the
  // promenade's paving butts the bridgehead's with nothing between them. The
  // round -130 left a 0.4 m ribbon of bare ground across the full 12 m width
  // at the one place every visitor crosses.
  //
  // WAS -130.45, and moved 5 cm when the bridge's span stopped being the
  // survey's 25.9 m and became the CANAL'S OWN WIDTH, 26.0 m, measured off
  // `CHANNEL` below: deckLength/2 went from 15.55 to 15.6. Both figures are
  // real and they agree to 10 cm; the bridge is now scaled to the water it
  // crosses, which is what keeps the two in step if the channel is re-cut.
  [46, -130.4],
]
/**
 * Where the water starts along the south frontage, world z: the frontage's
 * spine plus its 6 m half-width plus the same 2 m berm the east side keeps.
 * Nothing dry lies south of this line; `OPEN_WATER` runs from it and
 * `city/Terrain.tsx` clips the surveyed ground fills to it.
 */
export const SOUTH_SHORE_Z = WALKWAY[0][1] + 6 + 2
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
 * Where the canal ENDS in the west, world x: a walled basin just past the
 * Thoppumpady Bridge (axis x = -126.5, so 24.6 m of water show beyond its deck).
 *
 * It used to run on to x = -300, off the edge of the land. The owner, on the
 * view from above the rain tree (2026-12-26): "show land also here, not river
 * in between", then "yes fill land". So everything west of here is ground: the
 * festival's own fill as far as its shoreline, then the far land
 * (`backdrop/land.ts`). The boats turn back at x = -92 and never come here.
 * It has to stay west of both fence ends (x -131.8 and -136.6), because the
 * water is what closes the fence, and inside the shoreline (x -156.6), so solid
 * ground stands behind the end wall. The 2.6 m left there is less than the
 * setback the town's row (`city/backdropTownPlan`) keeps from the water, so no
 * building or palm moved: end the canal further east and new slots open up
 * there, and the dice reshuffle the whole skyline.
 */
export const CANAL_WEST_END = -154

/** The stretch filled with land: the canal's old run west of `CANAL_WEST_END`. World box. */
export const CANAL_FILL = { minX: -300, maxX: CANAL_WEST_END, minZ: -171, maxZ: -145 } as const

/** Radius of the basin's two west corners, metres. */
const BASIN_CORNER = 2.5

/**
 * The canal ITSELF, before the Pappanji's bay is cut into it: the straight
 * "horizontal water passage" the client asked for, running east-west across the
 * frame and opening into the backwaters on the right. 26 m wide to match the
 * span. Every "where is the bank" number below is measured off THIS, not off
 * `CHANNEL`, because the bay makes `CHANNEL`'s northernmost point the back of
 * the bay rather than the canal's bank.
 */
export const CANAL_RECT: readonly (readonly [number, number])[] = [
  // Centred on BRIDGE[1] and 26 m wide to match the 25.9 m span, so the deck
  // clears the water it crosses with the abutments landing on dry bank.
  [CANAL_WEST_END, -171], [210, -171], [210, -145], [CANAL_WEST_END, -145],
]

/* ------------------------------------------------------------------------ *
 * The canal, measured
 *
 * MEASURED FROM `CANAL_RECT`, never typed in. Three modules were already
 * reading the canal's width and centreline by eye out of the polygon -- the
 * bridge ("centred in the channel it spans"), the jetty, the park's debt --
 * and a fourth, the soil island below, needs all of it. One derivation, read
 * by everybody.
 * ------------------------------------------------------------------------ */

/**
 * The canal's up-frame (north) bank, world z. Party Side is beyond it -- except
 * where the Pappanji's bay (`ISLAND_BAY`) is cut back into Party Side.
 */
export const CHANNEL_NORTH_BANK_Z = Math.min(...CANAL_RECT.map((p) => p[1]))

/** The canal's down-frame (south) bank, world z. Tree Side is beyond it. */
export const CHANNEL_SOUTH_BANK_Z = Math.max(...CANAL_RECT.map((p) => p[1]))

/** Bank to bank, metres. 26.0 m, matching the bridge's 25.9 m span. */
export const CHANNEL_WIDTH = CHANNEL_SOUTH_BANK_Z - CHANNEL_NORTH_BANK_Z

/** Bank to centreline, metres. Half of `CHANNEL_WIDTH`, and not the same thing
 * as `ISLAND_ACROSS` below even though today both come to 13 m. */
export const CHANNEL_HALF_WIDTH = CHANNEL_WIDTH / 2

/** The canal's centreline, world z. The bridge is centred on it. */
export const CHANNEL_CENTRE_Z = (CHANNEL_NORTH_BANK_Z + CHANNEL_SOUTH_BANK_Z) / 2

/* ------------------------------------------------------------------------ *
 * The soil island
 * ------------------------------------------------------------------------ */

/**
 * How far the big Pappanji stands from the Tree Side canal wall, metres,
 * measured due north across the water to his feet.
 *
 * MOVED BACK TWICE on 2026-12-24, both times because the client, looking
 * across from Tree Side, found him looming over the crowd: "some back, in water
 * itself, but well back", then "move more back, 25 m". He was 11 m off the wall
 * on the canal's centreline, then 17.5 m against the canal's far bank, then
 * 42.5 m -- 16.5 m PAST the canal's north bank, which the 26 m canal could
 * not hold. So a bay (`ISLAND_BAY`) is cut into Party Side round his island,
 * and he still stands on his island in the water.
 *
 * MOVED BACK A THIRD TIME (2026-12-24), from the aerial map: "move pappanji to
 * here, reposition, some back". 12.5 m further north, to 55 m off the wall --
 * 29 m past the canal's north bank -- and the bay deepened to match.
 *
 * MOVED A FOURTH TIME (2026-12-24), from the aerial map: "move pappanji to E7".
 * Grid E7 is x -80..-60, z -180..-160 (`map/grid.ts`), so he went 46 m WEST
 * (`ISLAND_X`) and as far north inside E7 as the cell allows: 33 m off the
 * wall, z = -178, 2 m short of row 6. The old bay was filled back in and a new
 * one cut round him; see `ISLAND_BAY_SHAPE`.
 */
export const ISLAND_SETBACK = 33

/**
 * The island's centre, world x: grid column E (x -80..-60), mid-cell. With
 * `ISLAND_SETBACK` this is the whole of "where is the Pappanji": the bay, the
 * stage's yaw, the wish box, the burn site, the lights, the solids and the map
 * labels all read `ISLAND_CENTRE`, so moving him again is these two numbers.
 *
 * WAS `TREE[0] - 2` = -24, between the Party Side club effigies at x = -58 and
 * x = 4. The one at -58 stood where the new bay is and moved to x = -30
 * (`stage/site.ts` `CLUB_SITES`), onto the old bay's filled-in ground.
 */
export const ISLAND_X = -70

/**
 * The natural soil island where the big Pappanji stands, in the bay off the
 * canal's north bank. Centre, world metres.
 *
 * x is `ISLAND_X`, grid column E on the aerial map. It used to be written as
 * `TREE[0] - 2`; it is its own number now, so the island moves on its own.
 *
 * z is `ISLAND_SETBACK` north of the Tree Side wall. The effigy stands ON the
 * crown (`stage/site.ts` `PAPPANJI_SITE`), so that is also where his feet are.
 *
 * Clear water all round, measured: at least 7 m from the waterline to the bay's
 * shore on every side (`tests/unit/island.test.ts`), 70 m from the bridge deck
 * and far from the pier. Boats do not enter the bay: lane 0 turns short of it.
 */
export const ISLAND_CENTRE: readonly [number, number] = [
  ISLAND_X,
  CHANNEL_SOUTH_BANK_Z - ISLAND_SETBACK,
]

/**
 * The Pappanji's bay: a rounded lagoon cut into Party Side off the canal's
 * north bank, with the island standing in the middle of it.
 *
 * A superellipse -- squarer than an ellipse, rounder than a box, which is what
 * a dredged bay with a soft bank looks like -- centred a little south of the
 * island so its mouth opens wide onto the canal instead of pinching. Open to
 * the canal along z = `CHANNEL_NORTH_BANK_Z`, about 32 m across there, and
 * reaching back to z = -214.5.
 */
export const ISLAND_BAY_SHAPE = {
  /** Centre of the superellipse, world metres. */
  cx: ISLAND_CENTRE[0] - 1,
  cz: ISLAND_CENTRE[1] + 14,
  /** Semi-axes, metres: across (x) and up-frame (z). Deepened from 22 to 28.5
   * when the island went 12.5 m further back, so the back of the bay is the
   * same 14.5 m behind his feet and the mouth stays 32 m wide. */
  a: 17.5,
  b: 28.5,
  /** Superellipse exponent: 2 is an ellipse, higher is boxier. */
  n: 2.5,
} as const

/** How many chords each rounded mouth corner is drawn with. */
const BAY_CORNER_CHORDS = 8

/**
 * Radius of the two land corners where the bay meets the canal's north bank,
 * metres.
 *
 * ROUNDED (2026-12-24), from the aerial map: "make the corners curved, a small
 * curve, not this sharp corner". The superellipse meets the straight bank at
 * 84.6 degrees, so each side of the bay's mouth was a sharp 90-degree point of
 * Party Side sticking out between the canal and the bay, ringed by surf foam.
 * Each is now a 3.5 m arc tangent to the bank and to the bay wall. Only land
 * is cut away -- the water grows by about 2 square metres a corner -- and the
 * island, the back of the bay and its centre do not move.
 */
export const ISLAND_BAY_CORNER_RADIUS = 3.5

/**
 * The bay's superellipse as a curve in its parameter t, and the parameter
 * range [from, to] that runs from the west mouth round the back to the east
 * mouth.
 */
function bayCurve() {
  const { cx, cz, a, b, n } = ISLAND_BAY_SHAPE
  const e = 2 / n
  const pow = (v: number) => Math.sign(v) * Math.abs(v) ** e
  const curve = (t: number): [number, number] => [cx + a * pow(Math.cos(t)), cz + b * pow(Math.sin(t))]
  // Where the curve meets the bank: sign(sin t)|sin t|^(2/n) = (bank - cz) / b
  // ... solved for t, so the two mouth points land on z = CHANNEL_NORTH_BANK_Z
  // exactly. SIGNED: the centre may sit north of the bank (a deep bay, t0 > 0,
  // the arc runs a little past the east-west axis) or south of it, in the
  // canal (a shallow bay, t0 < 0, only the northern cap is cut).
  const s = (CHANNEL_NORTH_BANK_Z - cz) / b
  const sinMouth = Math.sign(s) * Math.abs(s) ** (n / 2)
  const t0 = Math.asin(Math.min(1, Math.max(-1, sinMouth)))
  return { curve, from: Math.PI - t0, to: 2 * Math.PI + t0 }
}

/**
 * The bay's two SHARP mouth corners, west then east, world metres: where the
 * superellipse itself meets z = `CHANNEL_NORTH_BANK_Z`. No longer on the drawn
 * shoreline (each is rounded off by `ISLAND_BAY_CORNER_RADIUS`); kept as the
 * bay's nominal mouth, 34.6 m wide.
 */
export const ISLAND_BAY_CORNERS: readonly (readonly [number, number])[] = (() => {
  const { curve, from } = bayCurve()
  const x = curve(from)[0]
  return [[x, CHANNEL_NORTH_BANK_Z], [2 * ISLAND_BAY_SHAPE.cx - x, CHANNEL_NORTH_BANK_Z]]
})()

/**
 * The bay's shoreline, west mouth to east mouth round the back, world metres.
 * Both ends sit exactly on the canal's north bank, where the rounded corners
 * (`ISLAND_BAY_CORNER_RADIUS`) leave it.
 *
 * Drawn as: the west corner's arc (from the bank, turning north), the
 * superellipse from that arc's tangent point round the back to the mirrored
 * tangent point on the east wall, then the east corner's arc down to the bank.
 * Symmetric about x = `ISLAND_BAY_SHAPE.cx`, with an even number of steps on
 * the superellipse, so the deepest point is still a sample.
 */
export const ISLAND_BAY: readonly (readonly [number, number])[] = (() => {
  const { cx } = ISLAND_BAY_SHAPE
  const { curve, from, to } = bayCurve()
  const bank = CHANNEL_NORTH_BANK_Z
  const cornerW = ISLAND_BAY_CORNERS[0]

  // THE WEST CORNER'S FILLET. Its centre sits on land, r north of the bank
  // and r from the bay wall: slide it west along z = bank - r until the
  // nearest point of the (densely sampled) wall is exactly r away. The wall is
  // searched over the first quarter of the curve only -- the corner is there.
  const r = ISLAND_BAY_CORNER_RADIUS
  const czFillet = bank - r
  const SEARCH = 2000
  const nearest = (x: number, z: number) => {
    let best = Infinity
    let bestT = from
    for (let k = 0; k <= SEARCH; k += 1) {
      const t = from + ((to - from) * 0.25 * k) / SEARCH
      const p = curve(t)
      const d = Math.hypot(p[0] - x, p[1] - z)
      if (d < best) {
        best = d
        bestT = t
      }
    }
    return { d: best, t: bestT }
  }
  let lo = cornerW[0] - 4 * r // far enough west: wall more than r away
  let hi = cornerW[0] // on the corner: wall nearer than r
  for (let k = 0; k < 50; k += 1) {
    const mid = (lo + hi) / 2
    if (nearest(mid, czFillet).d > r) lo = mid
    else hi = mid
  }
  const fx = (lo + hi) / 2
  const tTangent = nearest(fx, czFillet).t
  const tangent = curve(tTangent)
  const aBank = Math.atan2(bank - czFillet, 0)
  const aWall = Math.atan2(tangent[1] - czFillet, tangent[0] - fx)
  const westArc: [number, number][] = []
  for (let k = 0; k < BAY_CORNER_CHORDS; k += 1) {
    const ang = aBank + ((aWall - aBank) * k) / BAY_CORNER_CHORDS
    westArc.push([fx + r * Math.cos(ang), k === 0 ? bank : czFillet + r * Math.sin(ang)])
  }

  // The superellipse between the two tangent points. t -> 3pi - t mirrors the
  // curve about x = cx, so the east tangent is the west one reflected.
  const steps = 40
  const tEnd = 3 * Math.PI - tTangent
  const middle: [number, number][] = []
  for (let i = 0; i <= steps; i += 1) {
    const t = tTangent + ((tEnd - tTangent) * i) / steps
    const p = curve(t)
    // Mirror the west end exactly so the two sides agree to the last bit.
    middle.push(i === steps ? [2 * cx - tangent[0], tangent[1]] : p)
  }
  const eastArc = westArc.map((p) => [2 * cx - p[0], p[1]] as [number, number]).reverse()
  return [...westArc, ...middle, ...eastArc]
})()

/**
 * The water under the bridge and round the Pappanji: the canal with the bay
 * cut into its north bank. THIS is the polygon to ask "is it water here?" --
 * the terrain, the water surface, navigation, the crowd, the fence and the
 * audio all read it -- and NOT the one to measure the canal's banks from; use
 * `CHANNEL_NORTH_BANK_Z` / `CHANNEL_SOUTH_BANK_Z` for those.
 */
export const CHANNEL: readonly (readonly [number, number])[] = [
  ...basinCorner(CANAL_RECT[0], 1),
  ...ISLAND_BAY,
  CANAL_RECT[1],
  CANAL_RECT[2],
  ...basinCorner(CANAL_RECT[3], -1),
]

/**
 * A west corner of the basin, rounded, in the ring's own order: up the end
 * wall and out along the north bank (`into` = 1, the canal's inside is +z), or
 * in along the south bank and up the end wall (`into` = -1).
 */
function basinCorner([x, z]: readonly [number, number], into: 1 | -1): [number, number][] {
  const r = BASIN_CORNER
  const arc: [number, number][] = []
  for (let i = 0; i <= 4; i += 1) {
    const a = (i / 4) * (Math.PI / 2)
    arc.push([x + r * (1 - Math.cos(a)), z + into * r * (1 - Math.sin(a))])
  }
  return into === 1 ? arc : arc.reverse()
}

/**
 * How far the island's waterline spans ACROSS the canal, metres.
 *
 * "About half the canal width across", as asked, and derived from the canal
 * rather than typed as 13 so it follows if the channel is ever re-cut. Read
 * this as "half of the width", not as "the half-width": `CHANNEL_HALF_WIDTH`
 * above happens to be the same 13 m today and means something else entirely.
 */
export const ISLAND_ACROSS = CHANNEL_WIDTH / 2

/**
 * How far the waterline reaches from the island's centre toward the NEARER
 * bank, metres. 6.56 m, against 6.43 m on the other side.
 *
 * Not half of `ISLAND_ACROSS`: the bank is lopsided (see `island/outline.ts`),
 * so one side reaches further, and the boat lane below has to be set against
 * the side that reaches further rather than against the average.
 */
export const ISLAND_REACH_ACROSS = ISLAND_ACROSS * UNIT_REACH_ACROSS

/**
 * The widest hull allowed down the canal, metres. 2.9 m -- the 8-seat launch.
 *
 * Taken from the fleet spec rather than from this file, because the corridor
 * the island has to leave is a fact about the boats and not about the layout.
 * `boats/craft.ts` imports nothing, so this costs the composition no graph.
 */
export const WIDEST_CHANNEL_BEAM = Math.max(
  ...CRAFT_CLASSES.filter((craft) => craft.channelCapable).map((craft) => craft.beam),
)

/**
 * Half-width of boat lane 0 -- the canal lane -- metres. 9.78.
 *
 * Declared up here, with the island it is derived from, rather than down beside
 * `LANE_HALF_WIDTH` where it is used: a `const` is not hoisted, and the array
 * reading this from below it would throw at module init. The same trap
 * `festivalSolids` documents around `APPROACH_RUN`.
 *
 * ## The island does not block the canal, and here is the arithmetic
 *
 * An OPEN lane in `boats/sailing.ts` is run as a RACETRACK, not a shuttle: out
 * along one side of the drawn line at `+laneHalfWidth`, round a semicircle at
 * the end, back along the other side at `-laneHalfWidth`. Boats are placed at
 * that offset and never leave it -- `boat.offset` is written once when the
 * fleet is planned and never again. So the drawn centreline at z = -158 is a
 * CONSTRUCTION LINE that no hull ever occupies, and the corridor is not one
 * 19.6 m channel the island has to fit beside: it is two 2.9 m lanes with
 * 16.6 m of unused water between them, which is where the island goes.
 *
 * Measured over 25 simulated minutes before the island existed, hull corners on
 * this lane reached z = -168.450 and z = -147.550 and nothing came within 8.4 m
 * of the centreline. The island sits inside the racetrack, boats pass it on
 * BOTH sides, and no lane had to be moved out of the way.
 *
 * ## Why the width changed at all, from 9 m to 9.78 m
 *
 * The two legs are the only things in the canal besides the island, so the 26 m
 * divides up as bank, lane, island, lane, bank. Setting the lane MIDWAY between
 * the island's edge and the bank is what makes those two clearances equal, and
 * that is the whole reason for the number: at the old 9 m the island would have
 * had 1.03 m of water to the hulls and the banks 2.55 m, which is the wrong way
 * round, since it is the island a boat would hit first. Both now come to 1.77 m.
 *
 * It must also stay under the ceiling `resolveLanes` imposes -- half the gap to
 * lane 1 less a cruise length, which is 9.928 m. Ask for more than that and the
 * fleet SILENTLY narrows this lane back down, which is a clearance you think
 * you have and do not. 9.78 is under it, so the number written here is the
 * number the boats actually run at; `tests/unit/island.test.ts` holds that line.
 *
 * ## Since the island moved back (2026-12-24)
 *
 * The island now sits in its own bay off the north bank (`ISLAND_BAY`), so it
 * is no longer inside this racetrack: lane 0 turns short of it, east of the island,
 * and the width is kept at the same 9.75 m because it is still the right width
 * for the canal -- each leg midway between the centreline and its bank.
 */
export const CHANNEL_LANE_HALF_WIDTH = (CHANNEL_HALF_WIDTH + ISLAND_REACH_ACROSS) / 2

/**
 * Water between the island's waterline and the nearest hull corner, and equally
 * between a hull corner and the bank, metres. 1.77 m. Reported, not chosen --
 * it falls out of the line above.
 */
export const CHANNEL_LANE_CLEARANCE =
  CHANNEL_HALF_WIDTH - CHANNEL_LANE_HALF_WIDTH - WIDEST_CHANNEL_BEAM / 2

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
  //
  // WRAPPED ROUND THE SOUTH FRONTAGE (2026-12-24): the empty south end of Tree
  // Side is water now. From the old far bank at [81, 250] the edge runs in to
  // z = 150, west past the land's whole width, up to z = 22 (the frontage's
  // spine at z = 14 plus 6 + 2) and back east under the frontage, round the
  // corner on a 28 m radius (20 + 8) and on up the promenade as before.
  [54, -430], [560, -430], [560, 470], [104, 470],
  [101, 400], [81, 250], [70, 150], [-200, 150], [-200, SOUTH_SHORE_Z],
  [30.93, SOUTH_SHORE_Z], [39.58, 20.63], [47.39, 16.65], [53.58, 10.46], [57.56, 2.65],
  [58.93, -6], [56, -50], [54, -145],
  [210, -145], [210, -171], [54, -171], [54, -330],
]
/**
 * The boat jetty, as a deck centreline: root on the promenade, head out over
 * the water. 46 m, the real deck length from the survey.
 *
 * RE-SEATED TWICE, and the second move is the one to read.
 *
 * First, so it could be walked onto at all. It used to run [150,250] to
 * [214,268] -- both ends in open water, the root 69 m off the nearest bank and
 * the whole thing outside the terrain disc entirely, so the one structure in
 * the scene whose entire purpose is to be boarded from was the one structure
 * nobody could reach. It was re-seated to [60,30]-[106,30]: the walkway's east
 * kerb at the FAR (down-frame) end of the promenade.
 *
 * MOVED TO THE BRIDGE END, which is this line. Same bearing (due east), same
 * 46 m, same water-facing side -- only the root moved, so every derived thing
 * in `jetty/jettySite` (zones, gangway grade, berths, rails, kiosk, lamps,
 * piles) travels with it and nothing about the structure was redesigned.
 *
 *   x = 52   the promenade's east kerb, MEASURED off the built ribbon rather
 *            than assumed: `buildRibbon(WALKWAY, 12, 2).right` holds x = 52.000
 *            over the whole run z -108..-130.45, so the root sits exactly on
 *            the kerb with a 0.00 m gap (the old seat at x = 60 was 0.78 m
 *            inboard of its own kerb).
 *   z = -114.45
 *            The bridge's south apron foot is z = -130.45 (= BRIDGE[1] +
 *            deckLength/2 + APPROACH_LENGTH), which is also where this file
 *            stops paving the promenade. The forecourt's up-frame edge sits at
 *            t = +6, i.e. z = -120.45, so the NEAREST part of the structure
 *            stands 10.00 m clear of that foot and the deck axis 16.00 m.
 *            Nothing touches the bridge or its south-east apron (x 47.9..53.2,
 *            z -144.8..-130.45), and the whole structure stays 24.55 m
 *            down-frame of the channel's south edge at z = -145, so the water
 *            passage under the span is untouched.
 *
 * The SECOND, smaller jetty that used to stand at this bridge foot
 * (`marine/boatjetty`) is gone: it was merged into this one pier, which is why
 * there is one jetty on this water and one gap in the promenade railing.
 */
/*
 * SHORTENED TO 25.5 m (2026-12-24), on the owner's word: with few people about,
 * 46 m was too long a walk. The head now ends at x = 77.5, inside aerial grid
 * column L (x 60..80) and short of M; the root did not move. The structure
 * was redesigned around the shorter line in `jetty/jettySite` -- a 3.5 m neck
 * instead of an 18 m walkway, a 12 m head, an 11 m pontoon.
 */
export const JETTY: readonly (readonly [number, number])[] = [
  [52, -114.45], [77.5, -114.45],
]
/**
 * Boat lanes: one through the channel and out, one working the open water.
 * Never surveyed -- OSM has no boat routes here -- and kept separate from the
 * real shapes for that reason.
 */
export const BOAT_LANES: readonly (readonly (readonly [number, number])[])[] = [
  // Follows the channel, so it must move with BRIDGE[1]. A lane left on the
  // old z=-186 would have run the boats under 28 m of dry bank.
  //
  // The WEST END is x = 12, not -250: boats keep out of the Pappanji's bay
  // (`ISLAND_BAY`, whose east shore meets the canal at x = -53.7 since the
  // island moved to grid E7). The racetrack reaches `CHANNEL_LANE_HALF_WIDTH`
  // (9.75 m) past this end, so the turn sweeps to x = 2.25, 56 m short of the
  // bay mouth and 65 m short of the island.
  //
  // WEST END PULLED BACK TO x = 145 (2026-12-25), OUT OF THE CANAL. The canal
  // is now the trip boats' loop (`marine/trips/route.ts`): the Water Metro
  // ferry and the trip yacht come up its north lane, stop at the Pappanji
  // landing in F7, turn at D7/D8 and come back down its south lane. They run
  // on a timetable and cannot give way, and the launches' racetrack (legs at
  // z -158 +- 9.75) ran across both trip lanes and round the turn at x 2 --
  // in a 26 m canal there is no water for four lanes. So the launches now
  // turn at the canal's mouth, east of where the trip boats come north
  // the jetty basin and the canal's mouth (the yachts turn off the south lane
  // at x 112, the Water Metro runs in and out at x ~116-127): the turn sweeps
  // to x = 135.25, and the whole
  // racetrack stays more than 12 m clear of either trip boat
  // (`tests/unit/tripRoute.test.ts`).
  [[145, -158], [170, -158], [250, -187], [330, -232], [400, -272]],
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
   * travel; the berth wants a hull at z = -93.05 bow EAST; left of east is
   * up-frame; so the drawn line sits a half-width down-frame of the berth,
   * -86.05 = -93.05 + 7. Republish the berth and this line has to move with it.
   *
   * MOVED WITH THE PIER, and SHORTENED, which is the part to read. The pier is
   * now at the bridge end of the promenade (see `JETTY`), so the whole stadium
   * translated by (-8, -144.45): the berth face moved from z = 47 to z = -97.45
   * and the hull with it. That translation alone would have run the loop's old
   * 116 m straight clean across LANE 4, the cruise circuit -- which is not a
   * cosmetic clash. `resolveLanes` needs this lane's 7 m plus lane 4's 8 m plus
   * the cruise vessel's own 26 m = 41 m between the two centrelines, and drops
   * the LATER lane when narrowing cannot find it. Translated whole, the gap is
   * 0.0 m and the cruise vessel is deleted from the water.
   *
   * So the east end stops at x = 104 instead of 192. Measured against lane 4:
   * 45.55 m at x = 104, 41.69 m at x = 108, 39.77 m at x = 110 -- i.e. the
   * cruise circuit is lost somewhere between 108 and 110, and 104 keeps a
   * 4.55 m margin. The circuit is 131 m of water for the three launches the
   * planner puts on it; simulated five minutes, nothing dry, nothing
   * overlapping, worst stall 0.12 s, and all three call at the pontoon.
   *
   * The 12 m turns are forced by the pocket of water west of the pier --
   * structure to z = -97.45, west bank at x = 55.4 (the backwaters' west edge
   * at this z, 11 m further out than the old site's 66.5). Allowing 8 m of
   * settled straight west of the berth centre, as before.
   */
  /*
   * WEST END PULLED IN to x = 70 when the pier was shortened to 25.5 m: the
   * pontoon-south berth centre moved from x = 84 to x = 72, so the straight
   * now starts 2 m west of it instead of 8. The turn cannot go further west --
   * its 12 m path radius puts the hulls at x = 58 against the bank at 55.2.
   * The east end is unchanged, so the 45.55 m to lane 4 is unchanged.
   */
  [[70, -86.05], [104, -86.05], [106.5, -85.35], [108.3, -83.55], [109, -81.05],
   [108.3, -78.55], [106.5, -76.75], [104, -76.05], [70, -76.05], [67.5, -76.75],
   [65.7, -78.55], [65, -81.05], [65.7, -83.55], [67.5, -85.35], [70, -86.05]],

  /*
   * Lane 4 -- the cruise vessel's circuit of the open bay. A 24-vertex ellipse
   * about (230, -54), radii 80 x 55, first vertex repeated to close it.
   *
   * She is 26 m and turns in 38 m at cruise, so she cannot use the channel
   * (and must not: the bridge gives 1.97 m of air draft against her 6.085 m)
   * and she cannot reach the pontoon either -- lying alongside there bow-east
   * at her turning radius needs open water out to x ~ 34, and the bank is at
   * 55.4. No drawing of this lane gets her there, which is why she works the
   * open water instead.
   *
   * SHE DID NOT MOVE when the pier did, and this line is unchanged. What was
   * true of z = -54 before -- that it held 57.4 m from the jetty loop, against
   * the 41 m `resolveLanes` needs -- is no longer the reason it survives: the
   * loop is now down-frame of her on the SAME flank, and the separation is held
   * by the loop's east end instead. It measures 45.55 m, and the arithmetic is
   * written out on lane 3 above, where the lane that has to give is. Move this
   * ellipse west or up-frame and you spend that margin.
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
export const LANE_HALF_WIDTH: readonly number[] = [
  CHANNEL_LANE_HALF_WIDTH,
  13,
  13,
  7,
  8,
]

/**
 * Which lane the cruise vessel rides. She is 26 m, turns in 38 m at cruise and
 * carries 6.085 m of air draft against the bridge's 1.97 m, so she belongs on
 * exactly one circuit and must never be issued another.
 */
export const CRUISE_LANE = 4
