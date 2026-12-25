/**
 * The contract between this DJ setup and whatever fills the floor in front of
 * it. The crowd simulation is another agent's; this module is the only thing
 * either side has to agree on.
 *
 * COORDINATES — everything exported here is VELI-FRAME metres, which is the
 * frame `Scene.tsx` mounts this cluster in:
 *   1 unit = 1 metre, +x = east, +z = south.
 *   The great rain tree stands at RAIN_TREE_CENTRE with a 34.6 m half-spread.
 * The scene carries the whole cluster onto the composed site with one offset,
 * `TREE - RAIN_TREE_CENTRE`; `fromWorld()` below is that same offset inverted,
 * and it is the ONLY place in this file that knows about it.
 *
 * ## THE SETUP IS ON PARTY SIDE NOW, NOT BESIDE THE TREE
 *
 * It used to stand `RIG_OFFSET_FROM_TREE = (-52.9, 0.2)` — 52.9 m due west of
 * the trunk — facing east at the tree, with the back of its floor under the
 * canopy rim. That whole paragraph of reasoning (canopy clearance, the park
 * fence at x ~229, beams raking in under the crown) described the OLD site and
 * is gone with it.
 *
 * The setup now stands on PARTY SIDE: the land across the canal, reached by
 * the arch bridge, on the ground the play park vacated. TREE SIDE — the tree,
 * the palm walkway, the stalls — keeps nothing of it at all.
 *
 * ## WHY THE ANCHOR IS DERIVED AND NOT TYPED
 *
 * `RIG_ORIGIN` is solved from three published facts and nothing else:
 *
 *   1. `BRIDGE_FOOT` — the far (Party Side) foot of the arch bridge's
 *      approach, from `composition.BRIDGE` and the bridge module's own
 *      `deckLength()` / `APPROACH_LENGTH`. Everyone arrives here.
 *   2. `LANE_LENGTH` — the clear walking lane the brief requires between that
 *      foot and the back of the crowd.
 *   3. `WATER_BANK_X` — where the backwaters actually start, read off
 *      `composition.OPEN_WATER` across the floor's own z band.
 *
 * So: the floor's BACK edge sits one lane length up-frame of the bridge foot,
 * the deck sits one floor-depth beyond that, and the whole thing is pushed
 * west only as far as the water bank forces it. Re-span the bridge, move it
 * down-frame again, or redraw the backwaters, and this corner follows without
 * anyone editing a number.
 *
 * This project has been bitten twice by hand-copied constants: a bridge deck
 * height that walked the player 2.4 m above the handrails with every test
 * green, and a market LOD that compared survey metres against world metres so
 * no vendor was ever drawn. Hence: no literals that are somebody else's fact.
 *
 * ## THE RIG IS ROTATED NOW
 *
 * `RIG_YAW` was zero by construction and every consumer quietly relied on it:
 * the footprint was an axis-aligned box, the floor was "x is depth, z is
 * across", `DANCE_ZONE_CENTRE[0] + 24` was "behind the floor". The brief needs
 * the stage FACING THE BRIDGE AND THE CANAL, so the rig is turned a quarter
 * turn to look down-frame (world +z, south) and those assumptions are now
 * wrong.
 *
 * Rather than leave them to fail silently, this module now publishes the rig
 * FRAME itself — `rigToVeli` / `veliToRig`, forward and lateral metres — and
 * every derived position goes through it. Consumers that used to decompose the
 * polygon by component read the frame instead. `FLOOR` below is the floor in
 * that frame and is the single description of its shape.
 *
 * NOTHING IN THIS FILE MAY CHANGE WITHOUT TELLING THE OTHER TWO SYSTEMS. The
 * crowd layer (`world/crowd/behaviours.ts`) and the navigation layer
 * (`world/navigation/veliSite.ts`) both read these numbers; the rig is built to
 * fit them, not the other way round.
 */

import { APPROACH_LENGTH, DEFAULT_SPAN, deckLength } from '../../marine/bridge/bridgeGeometry'
import { LIGHTHOUSE_PLOT } from '../../lighthouse/plot'
import { BRIDGE, OPEN_WATER, TREE as TREE_WORLD } from '../../marine/composition'
import { OPENING_CAMERA_POSITION } from '../../openingView'

export type Vec2 = readonly [number, number]

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)
const smoothstep01 = (v: number): number => {
  const t = clamp01(v)
  return t * t * (3 - 2 * t)
}

/* ------------------------------------------------------------------ rig --- */

/**
 * The rain tree, surveyed. Still here because the world's whole Veli frame is
 * pinned to it and because `fromWorld` below is defined as the difference
 * between this and the tree's composed world position.
 *
 * It is NO LONGER what the rig is placed relative to. See the file header.
 */
export const RAIN_TREE_CENTRE: Vec2 = [294.9, 1576.8]

/** Half-spread of the crown, and the lowest point of its lumpy rim. */
export const CANOPY_HALF_SPREAD = 34.6
export const CANOPY_RIM_MIN_HEIGHT = 6.97

/**
 * World frame → Veli frame: the exact inverse of the single offset `Scene.tsx`
 * carries this cluster by, recomputed from the two numbers it is the
 * difference of rather than copied. Delete the transform in the scene and this
 * is the one line to change.
 */
const VELI_FROM_WORLD: Vec2 = [
  RAIN_TREE_CENTRE[0] - TREE_WORLD[0],
  RAIN_TREE_CENTRE[1] - TREE_WORLD[1],
]

/** A composed-site world point, in the Veli frame this module publishes in. */
export function fromWorld(x: number, z: number): Vec2 {
  return [x + VELI_FROM_WORLD[0], z + VELI_FROM_WORLD[1]]
}

/**
 * The PARTY SIDE foot of the arch bridge, in the Veli frame: where the far
 * approach apron meets the bank and the visitor steps off the crossing.
 *
 * Derived, not measured off a screenshot. `composition.BRIDGE` is mid-span;
 * the deck plate reaches `deckLength()/2` either side of it and the apron a
 * further `APPROACH_LENGTH`. Party Side is up-frame, hence the subtraction.
 * `navigation/festivalSolids` computes the identical number from the identical
 * three imports, and the test suite asserts the two agree.
 */
export const BRIDGE_FOOT: Vec2 = fromWorld(
  BRIDGE[0],
  BRIDGE[1] - deckLength(DEFAULT_SPAN) / 2 - APPROACH_LENGTH,
)

/**
 * Clear walking lane between the bridge foot and the back of the crowd, metres.
 *
 * The brief: "Keep a clear lane from the bridge foot to the crowd, and space
 * behind the crowd for food stalls." Fourteen metres is about ten seconds at a
 * walking pace — long enough that stepping off the bridge is arriving
 * somewhere and not being dropped into a crush, and short enough that the
 * crowd is plainly the thing you have arrived at. `BRIDGE_LANE` below is the
 * corridor itself and the navigation sweep asserts it is clear.
 */
export const LANE_LENGTH = 14

/**
 * Half width of that lane. The bridge's own walking corridor is 3.8 m wide
 * (`BRIDGE_NAV.halfWidth` is 1.90), so 8 m is the crossing opening out into a
 * field rather than narrowing into one, and it still leaves `BANK_MARGIN` of
 * dry ground between its east kerb and the backwaters.
 */
export const LANE_HALF_WIDTH = 4

/** Metres of dry bank kept between the floor's far corner and the water. */
const BANK_MARGIN = 4

/**
 * How far west the backwaters' edge forces us, between two z lines.
 *
 * Read off `composition.OPEN_WATER` rather than from the "x = 54" everybody
 * quotes: that is one vertex of a fourteen-sided ring and it is only the bank
 * over part of its height. A segment whose z span overlaps the band
 * contributes its own x over the overlap; the smallest wins.
 */
function westWaterEdgeX(zMin: number, zMax: number): number {
  let edge = Infinity
  for (let i = 0; i < OPEN_WATER.length; i++) {
    const a = OPEN_WATER[i]
    const b = OPEN_WATER[(i + 1) % OPEN_WATER.length]
    if (!a || !b) continue
    const lo = Math.min(a[1], b[1])
    const hi = Math.max(a[1], b[1])
    if (hi < zMin || lo > zMax) continue
    // Only the x the segment actually reaches inside the band matters. For the
    // axis-aligned bank runs this is just the shared x; the general case is
    // handled so a redrawn, slanted bank is still read correctly.
    if (a[1] === b[1]) {
      edge = Math.min(edge, a[0], b[0])
      continue
    }
    const t0 = clamp01((Math.max(zMin, lo) - a[1]) / (b[1] - a[1]))
    const t1 = clamp01((Math.min(zMax, hi) - a[1]) / (b[1] - a[1]))
    edge = Math.min(edge, a[0] + (b[0] - a[0]) * t0, a[0] + (b[0] - a[0]) * t1)
  }
  return edge
}

/* --------------------------------------------------------------- floor --- */

/**
 * The dance floor, in RIG-LOCAL metres: `forward` out from the deck towards the
 * crowd, `lateral` across. This is the one description of its shape; the world
 * polygon below is this put through the rig frame.
 *
 * A trapezoid, not a rectangle, because that is the shape a pair of speaker
 * stacks actually throws: 13 m wide pressed against the barricade, fanning to
 * 30 m at the back, 22 m deep, 473 m² in all. Unchanged by the move — the
 * floor is a property of the PA, not of the field it stands in.
 *
 * `frontForward` is 1.4 m of working space past the barricade at forward 2.6.
 */
export const FLOOR = {
  frontForward: 10.6,
  backForward: 36.0,
  frontHalfWidth: 19.0,
  backHalfWidth: 24.0,
} as const

/**
 * THE BIG STAGE, 2026-12-24: "here, a big, very big stage for the DJ".
 *
 * The rig is now a festival main stage, in RIG-LOCAL UNSCALED metres
 * (`forward` = local +x at the crowd, `lateral` = local +z):
 *
 *   - a 36 x 15 m deck, `deckTop` high, forward `deckBack`..`deckFront`;
 *   - the old rig -- towers, header, wings, fixtures, the LED wall, the lights
 *     -- drawn at `scale` inside it, so the wall is 34 x 17.8 m;
 *   - the DJ booth (the old platform and console, life size) on the deck at
 *     `boothForward`, so the DJ stands centre-front;
 *   - a 27 m truss roof on four legs, two 18 m PA towers outside them, two sub
 *     arrays in the pit, and a 40 m front barrier at `barrierForward`.
 *
 * `megaStage.ts` builds it; `FOOTPRINT_LOCAL`, `SPEAKER_STACKS`, `BARRIER_LINE`
 * and `FLOOR` above and below are sized from it, so the solids, the camera,
 * the crowd and the land boundary all follow.
 *
 * The floor grew with it: 10.6..36 m forward, 38 m wide at the barrier and
 * 48 m at the back. Pushing its back edge out moved the anchor (`RIG_ORIGIN`
 * keeps the lane from the bridge), and the wider floor let the water bank push
 * it west -- both by derivation, not by editing a coordinate.
 */
export const STAGE = {
  /** The old rig's scale inside the shell. */
  scale: 2,
  /** Deck height: the old 0.9 m platform at scale, so the scaled rig sits on it. */
  deckTop: 1.8,
  deckBack: -9,
  deckFront: 6,
  deckHalfWidth: 18,
  /** Centre of the life-size DJ booth riser on the deck. */
  boothForward: 2.4,
  /** Roof grid centre height, its four legs and its half span. */
  // BIGGER WALL: raised 2.6 m and widened so the 44 m wall hangs under it.
  roofTop: 29.6,
  roofLegForward: [-7.5, 5] as const,
  roofHalfSpan: 22,
  /** Front edge of the membrane over the back half of the roof. */
  roofSkinFront: 1.0,
  paForward: 2.5,
  paLateral: 20.4,
  paHeight: 18,
  subForward: 7.0,
  subLateral: 11,
  barrierForward: 9.4,
  barrierHalfWidth: 20,
  /** Side screens either side of the main wall. */
  // BIGGER SCREEN: the main wall is 34 x 17.8 m now (was 26.4 x 14.4), so the
  // side screens grew by the same ~1.2x and moved outboard of the wing
  // ladders, each on its own ground truss tower (megaStage.addSideScreenTowers).
  sideScreenForward: -2.2,
  sideScreenLateral: 21.2,
  sideScreenCentreY: 15.0,
  sideScreenWidth: 5.5,
  sideScreenHeight: 10.1,
  sideScreenToe: 0.22,
} as const

/* ---------------------------------------------------------- the anchor --- */

/**
 * Rig heading, radians, as a Y rotation for a model whose forward is local +X.
 *
 * −π/2: the rig faces world +z, which is DOWN-FRAME — at the canal, the bridge
 * and Tree Side beyond it. That is the brief's requirement and it buys three
 * things at once: people crossing the bridge walk straight into the back of
 * the crowd, the crowd between them and the deck faces back over the water,
 * and the 13.2 m LED wall — the brightest object on site — is square-on to
 * Tree Side across the channel.
 *
 * A QUARTER TURN, NOT AN ARBITRARY ANGLE, AND THAT IS LOAD-BEARING. Four
 * consumers (`navigation/veliSite`, `navigation/festivalSolids`,
 * `avatar/camera/festivalObstacles`, `audio/site`) take `RIG_FOOTPRINT` as an
 * AXIS-ALIGNED box, which is exact only at multiples of π/2. At any other yaw
 * that box silently inflates to the rotated quad's bounding box and the player
 * is stopped by a collider with no geometry in it — this project has shipped
 * that failure once already, as parapet colliders on a bridge approach that
 * drew no parapets. `RIG_FOOTPRINT_QUAD` is the honest shape, and the test
 * suite compares the two areas so a future nudge to this angle fails a test
 * instead of growing an invisible wall.
 */

/** Deck height of the platform, in metres above the ground. */
export const RIG_DECK_HEIGHT = 0.9

/**
 * Where the rig stands, solved rather than typed.
 *
 * z: the floor's back edge lands `LANE_LENGTH` up-frame of the bridge foot, so
 * the deck is a further `FLOOR.backForward` beyond it.
 * x: on the bridge's own axis if the bank allows it, and otherwise exactly as
 * far west as the water forces and no further — so the lane out of the bridge
 * still runs into the crowd rather than past its shoulder.
 */
const FOOTPRINT_LOCAL = {
  // BIG STAGE: the back steps reach -11.25, the front barrier stands at
  // `STAGE.barrierForward` (so the pit behind it is inside), and the PA
  // towers' feet and ground subs reach lateral +-22.7.
  minForward: -12,
  maxForward: 9.6,
  halfLateral: 23,
} as const

/**
 * Forward distance from the rig origin to the floor's centroid (trapezoid).
 */
const FLOOR_CENTROID_FORWARD =
  FLOOR.frontForward +
  ((FLOOR.backForward - FLOOR.frontForward) * (FLOOR.frontHalfWidth + 2 * FLOOR.backHalfWidth)) /
    (3 * (FLOOR.frontHalfWidth + FLOOR.backHalfWidth))

/**
 * Metres of clear ground kept between the rig's footprint (or its floor) and
 * the lighthouse plot at K3 (`lighthouse/plot.ts`), past the plot's radius.
 */
const LIGHTHOUSE_MARGIN = 2

/**
 * The opening camera's ground point, in the Veli frame. The stage faces it.
 */
const OPENING_CAMERA_VELI: Vec2 = fromWorld(OPENING_CAMERA_POSITION[0], OPENING_CAMERA_POSITION[2])

/** Distance from a point to an axis-aligned box in the rig's own frame. */
function boxGap(f: number, l: number, f0: number, f1: number, halfL: number): number {
  const df = Math.max(0, f0 - f, f - f1)
  const dl = Math.max(0, Math.abs(l) - halfL)
  return Math.hypot(df, dl)
}

/**
 * TURNED TO THE OPENING CAMERA, 2026-12-24. The owner, on the countdown
 * screenshot: "this is the front-facing view, so the wheel and Pappanji and
 * stage [should be] straight to this view, like a slight rotate, for the best
 * viewing angle." Before that (the same day) it was turned about 40 degrees to
 * face the bridge landing ("rotate the stage some 35 degrees ... so people
 * coming onto the second land get a direct view of the DJ"); the owner's newer
 * word wins, and the landing now sees the stage about 40 degrees off its axis
 * (`bigDjStage.test.ts` logs the exact figure).
 *
 * Solved, not typed:
 *   1. THE FLOOR STAYS PUT. Its centroid is where the old quarter-turn layout
 *      put it: `LANE_LENGTH` up-frame of the bridge foot for its back edge, and
 *      as far west as the bank forced.
 *   2. THE STAGE FACES THE OPENING CAMERA. Forward is the unit vector from that
 *      centroid to the camera's ground point (`openingView.ts`), so the camera
 *      looks straight up the middle of the crowd at the DJ booth (lateral 0)
 *      and the LED wall is square-on in the establishing shot. The camera is
 *      almost due south of the floor, so this is within a degree or so of the
 *      original quarter turn.
 *   3. THE ORIGIN is the centroid less the centroid's forward distance.
 *   4. THE BANK. If the turned floor or stage would come within `BANK_MARGIN`
 *      of the east water, the floor spot slides west by the excess and 1-3 are
 *      re-solved. A few rounds settle it.
 *   5. THE LIGHTHOUSE. Likewise if the deck's back corner would come within
 *      `LIGHTHOUSE_MARGIN` of the lighthouse plot at K3.
 *   6. THE LANE. Square-on, step 5 slides the floor 8 m west and the bridge
 *      landing ends up past the floor's east shoulder. So the camera line is
 *      turned toward the landing by the smallest half-degree step that keeps
 *      the landing a metre inside the floor's back width (`PLACEMENT`): a few
 *      degrees -- the owner's "slight rotate".
 *
 * `RIG_YAW` is NOT a quarter turn any more. `RIG_FOOTPRINT` is therefore only
 * the bounding box; `RIG_FOOTPRINT_QUAD` / `RIG_FOOTPRINT_OBB` are the shape,
 * and the solids, the walk raster and the camera all use the oriented shape.
 */
/** Largest turn off the camera line `PLACEMENT` may take, radians (15 deg). */
const MAX_TILT = (15 * Math.PI) / 180

/** One placement attempt: the floor's spot, the camera line turned by `tilt`
 * toward the bridge foot, then slid west until the bank and the lighthouse
 * are clear. */
function solvePlacement(tilt: number): { yaw: number; origin: Vec2; footLateral: number } {
  const legacyZ = BRIDGE_FOOT[1] - LANE_LENGTH - FLOOR.backForward
  const legacyBank =
    westWaterEdgeX(
      legacyZ + FLOOR.frontForward - VELI_FROM_WORLD[1],
      legacyZ + FLOOR.backForward - VELI_FROM_WORLD[1],
    ) + VELI_FROM_WORLD[0]
  const legacyX = Math.min(BRIDGE_FOOT[0], legacyBank - FLOOR.backHalfWidth - BANK_MARGIN)
  const spot: [number, number] = [legacyX, legacyZ + FLOOR_CENTROID_FORWARD]
  const lighthouse = fromWorld(LIGHTHOUSE_PLOT.x, LIGHTHOUSE_PLOT.z)

  let yaw = -Math.PI / 2
  let origin: [number, number] = [legacyX, legacyZ]
  let fx = 0
  let fz = 1
  for (let round = 0; round < 12; round++) {
    const dx = OPENING_CAMERA_VELI[0] - spot[0]
    const dz = OPENING_CAMERA_VELI[1] - spot[1]
    const len = Math.hypot(dx, dz) || 1
    const cx = dx / len
    const cz = dz / len
    // Turn the camera line by `tilt` toward the bridge foot.
    const tx = BRIDGE_FOOT[0] - spot[0]
    const tz = BRIDGE_FOOT[1] - spot[1]
    const phi = cx * tz - cz * tx >= 0 ? tilt : -tilt
    fx = cx * Math.cos(phi) - cz * Math.sin(phi)
    fz = cx * Math.sin(phi) + cz * Math.cos(phi)
    // forward = (cos yaw, -sin yaw), see `rigToVeli`.
    yaw = Math.atan2(-fz, fx)
    origin = [spot[0] - fx * FLOOR_CENTROID_FORWARD, spot[1] - fz * FLOOR_CENTROID_FORWARD]
    const lx = Math.sin(yaw)
    const lz = Math.cos(yaw)
    const at = (f: number, l: number): Vec2 => [origin[0] + f * fx + l * lx, origin[1] + f * fz + l * lz]
    const pts: Vec2[] = [
      at(FLOOR.frontForward, -FLOOR.frontHalfWidth),
      at(FLOOR.frontForward, FLOOR.frontHalfWidth),
      at(FLOOR.backForward, -FLOOR.backHalfWidth),
      at(FLOOR.backForward, FLOOR.backHalfWidth),
      at(FOOTPRINT_LOCAL.minForward, -FOOTPRINT_LOCAL.halfLateral),
      at(FOOTPRINT_LOCAL.minForward, FOOTPRINT_LOCAL.halfLateral),
      at(FOOTPRINT_LOCAL.maxForward, -FOOTPRINT_LOCAL.halfLateral),
      at(FOOTPRINT_LOCAL.maxForward, FOOTPRINT_LOCAL.halfLateral),
    ]
    let maxX = -Infinity
    let minZ = Infinity
    let maxZ = -Infinity
    for (const [x, z] of pts) {
      maxX = Math.max(maxX, x)
      minZ = Math.min(minZ, z)
      maxZ = Math.max(maxZ, z)
    }
    const bank =
      westWaterEdgeX(minZ - VELI_FROM_WORLD[1], maxZ - VELI_FROM_WORLD[1]) + VELI_FROM_WORLD[0]
    const excess = maxX - (bank - BANK_MARGIN)
    // The lighthouse plot, in the rig's own frame: its gap to the footprint
    // box and to the floor's bounding box (the trapezoid's widest run).
    const ldx = lighthouse[0] - origin[0]
    const ldz = lighthouse[1] - origin[1]
    const lf = ldx * fx + ldz * fz
    const ll = ldx * lx + ldz * lz
    const gap = Math.min(
      boxGap(lf, ll, FOOTPRINT_LOCAL.minForward, FOOTPRINT_LOCAL.maxForward, FOOTPRINT_LOCAL.halfLateral),
      boxGap(lf, ll, FLOOR.frontForward, FLOOR.backForward, FLOOR.backHalfWidth),
    )
    const lighthouseExcess = LIGHTHOUSE_PLOT.radius + LIGHTHOUSE_MARGIN - gap
    const slide = Math.max(excess, lighthouseExcess)
    if (slide <= 0.01) break
    spot[0] -= slide
  }
  const footLateral =
    (BRIDGE_FOOT[0] - origin[0]) * Math.sin(yaw) + (BRIDGE_FOOT[1] - origin[1]) * Math.cos(yaw)
  return { yaw, origin: origin as Vec2, footLateral }
}

/**
 * The smallest turn off the camera line, in half-degree steps, that keeps the
 * lane from the bridge foot running INTO the back of the crowd (the foot at
 * least a metre inside the floor's back half-width) once the lighthouse has
 * pushed the floor west. Square-on (tilt 0) slides the floor 8 m west and puts
 * the landing 5.7 m past the floor's east shoulder.
 */
const PLACEMENT = (() => {
  let best = solvePlacement(0)
  for (let tilt = 0; tilt <= MAX_TILT + 1e-9; tilt += Math.PI / 360) {
    best = solvePlacement(tilt)
    if (Math.abs(best.footLateral) <= FLOOR.backHalfWidth - 1) break
  }
  return { yaw: best.yaw, origin: best.origin }
})()

/**
 * Rig heading, radians, as a Y rotation for a model whose forward is local +X.
 * Solved in `PLACEMENT` above: the stage's front faces the opening camera.
 */
export const RIG_YAW = PLACEMENT.yaw

/** Where the rig stands, in the Veli frame. Solved in `PLACEMENT` above. */
export const RIG_ORIGIN: Vec2 = PLACEMENT.origin

/**
 * Where the rig stands relative to the trunk. DERIVED now, and kept only
 * because `DjSetup` places its group with it and because "how far is the DJ
 * from the tree" is the first question anyone asks about this site. It is a
 * CONSEQUENCE of `RIG_ORIGIN`, not its cause: writing a number here no longer
 * moves anything.
 */
export const RIG_OFFSET_FROM_TREE: Vec2 = [
  RIG_ORIGIN[0] - RAIN_TREE_CENTRE[0],
  RIG_ORIGIN[1] - RAIN_TREE_CENTRE[1],
]

/**
 * The tallest thing in the whole setup, in metres above the ground: the
 * sky-beam fixture in the yoke on top of a tower, which is the kingpost
 * standing 1.5 m over a tower head to guy the header's cantilever.
 *
 * It used to be checked against the rain tree's canopy, because the rig stood
 * 52.9 m from the trunk with the crown's rim 18.3 m away. It is on the far
 * side of the canal now and there is nothing overhead on Party Side at all, so
 * the clearance question has gone away rather than been answered. The figure
 * stays because `avatar/camera/festivalObstacles` raises the camera over it.
 */
export const RIG_MAX_HEIGHT = 30.8
// BIGGER WALL: the kingpost over the raised tower heads (15.35 m x 2 = 30.7 m)
// now tops the 29.6 m roof. Before: the membrane on top of the 27 m roof grid (`STAGE.roofTop` plus
// half the 0.6 m truss and the skin). The old figure, 12.85, was the kingpost
// over a tower head; at `STAGE.scale` that is 25.7 and under the roof.

/**
 * Rig frame → Veli frame. `forward` is metres out of the deck towards the
 * crowd, `lateral` is metres to the DJ's right.
 *
 * Written out as the rotation it is rather than hidden behind a matrix, so
 * that `veliToRig` is visibly its inverse. three.js rotates a point about +Y
 * by θ to (x cos θ + z sin θ, y, −x sin θ + z cos θ), and the rig's forward is
 * its local +x — which is why `forward` multiplies the first column.
 */
export function rigToVeli(forward: number, lateral: number): Vec2 {
  const c = Math.cos(RIG_YAW)
  const s = Math.sin(RIG_YAW)
  return [
    RIG_ORIGIN[0] + forward * c + lateral * s,
    RIG_ORIGIN[1] - forward * s + lateral * c,
  ]
}

/** Veli frame → rig frame. The exact inverse of `rigToVeli`. */
export function veliToRig(x: number, z: number): { forward: number; lateral: number } {
  const dx = x - RIG_ORIGIN[0]
  const dz = z - RIG_ORIGIN[1]
  const c = Math.cos(RIG_YAW)
  const s = Math.sin(RIG_YAW)
  return { forward: dx * c - dz * s, lateral: dx * s + dz * c }
}

/** Unit vector, in the Veli frame, from the deck towards the crowd. */
export const RIG_FORWARD: Vec2 = (() => {
  const tip = rigToVeli(1, 0)
  return [tip[0] - RIG_ORIGIN[0], tip[1] - RIG_ORIGIN[1]]
})()

/* ------------------------------------------------------------ footprint --- */

/**
 * The rig's ground footprint in RIG-LOCAL metres: platform, speaker stacks,
 * tower feet and ballast, and the banner behind.
 *
 * This box is the binding constraint on how the rig is built, not a
 * description of it after the fact. The towers sit at lateral ±3.95 with
 * 0.86 m base plates, so their feet reach ±4.38 against the ±4.4 allowed here,
 * and their ballast is stacked inboard for the same reason. The wide side
 * structure — the header's 3.35 m cantilever, the wing ladders and the line
 * arrays — is FLOWN and touches nothing.
 */
// FOOTPRINT_LOCAL moved above the anchor solve, which needs it.

/** The footprint as it really is: four corners in the Veli frame, wound. */
export const RIG_FOOTPRINT_QUAD: readonly Vec2[] = [
  rigToVeli(FOOTPRINT_LOCAL.minForward, -FOOTPRINT_LOCAL.halfLateral),
  rigToVeli(FOOTPRINT_LOCAL.maxForward, -FOOTPRINT_LOCAL.halfLateral),
  rigToVeli(FOOTPRINT_LOCAL.maxForward, FOOTPRINT_LOCAL.halfLateral),
  rigToVeli(FOOTPRINT_LOCAL.minForward, FOOTPRINT_LOCAL.halfLateral),
]

/**
 * Keep-out box for the rig itself, in the Veli frame. Nobody should be
 * simulated inside it.
 *
 * Still given as min/max because four consumers rasterise it that way, and
 * still EXACT because `RIG_YAW` is a quarter turn — see the note there, and
 * `RIG_FOOTPRINT_QUAD` above for the shape this is the bounding box of.
 */
export const RIG_FOOTPRINT = (() => {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const [x, z] of RIG_FOOTPRINT_QUAD) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  return { minX, maxX, minZ, maxZ } as const
})()

/**
 * The footprint as an ORIENTED box in the Veli frame, in the convention the
 * navigation solids and the camera prisms share: `(cu, su)` is the local +u
 * axis (here the rig's forward), +v is `(-su, cu)` (the rig's lateral).
 */
export const RIG_FOOTPRINT_OBB = (() => {
  const midF = (FOOTPRINT_LOCAL.minForward + FOOTPRINT_LOCAL.maxForward) / 2
  const [x, z] = rigToVeli(midF, 0)
  return {
    x,
    z,
    hu: (FOOTPRINT_LOCAL.maxForward - FOOTPRINT_LOCAL.minForward) / 2,
    hv: FOOTPRINT_LOCAL.halfLateral,
    cu: RIG_FORWARD[0],
    su: RIG_FORWARD[1],
  } as const
})()

/** Is a Veli-frame point inside the rig's real (rotated) footprint, plus `pad`? */
export function inRigFootprint(x: number, z: number, pad = 0): boolean {
  const { forward, lateral } = veliToRig(x, z)
  return (
    forward >= FOOTPRINT_LOCAL.minForward - pad &&
    forward <= FOOTPRINT_LOCAL.maxForward + pad &&
    Math.abs(lateral) <= FOOTPRINT_LOCAL.halfLateral + pad
  )
}

/**
 * The two speaker stacks, Veli-frame centres at the ground. Useful for the
 * crowd agent in two ways: nobody stands inside ~1.2 m of a stack, and people
 * in the first few metres directly in front of one shout rather than talk.
 *
 * Rig-local (0.45, ±3.05), matching `STACK_X` / `STACK_Z` in `rigGeometry`.
 */
export const SPEAKER_STACKS: readonly Vec2[] = [
  // BIG STAGE: the two pit sub arrays (`STAGE.subForward`, +-`STAGE.subLateral`).
  rigToVeli(STAGE.subForward, -STAGE.subLateral),
  rigToVeli(STAGE.subForward, STAGE.subLateral),
]

/**
 * The barricade line. A real ground setup fences off a metre or two in front
 * of the speakers so the stacks do not get pushed over; the front row leans on
 * it. Given as the two end points of the line, Veli frame.
 *
 * Rig-local forward 2.6 — `BARRIER_X` in `rigGeometry` — across the full
 * footprint width.
 */
export const BARRIER_LINE: readonly [Vec2, Vec2] = [
  // BIG STAGE: the 40 m front barrier.
  rigToVeli(STAGE.barrierForward, -STAGE.barrierHalfWidth),
  rigToVeli(STAGE.barrierForward, STAGE.barrierHalfWidth),
]

/* ----------------------------------------------------------- dance zone --- */

/**
 * The dance floor, as a closed convex quadrilateral in Veli-frame [x, z],
 * wound front-left, back-left, back-right, front-right — the same winding it
 * has always had, because a rotation preserves winding.
 *
 * Shape and area are `FLOOR`'s; only the frame has changed. The back of the
 * floor no longer sits under the rain tree's canopy, because the canopy is
 * across the water: what is behind the back rows now is the lane out of the
 * bridge and the food stalls flanking it.
 */
export const DANCE_ZONE_POLYGON: readonly Vec2[] = [
  rigToVeli(FLOOR.frontForward, -FLOOR.frontHalfWidth),
  rigToVeli(FLOOR.backForward, -FLOOR.backHalfWidth),
  rigToVeli(FLOOR.backForward, FLOOR.backHalfWidth),
  rigToVeli(FLOOR.frontForward, FLOOR.frontHalfWidth),
]

/** Area of the floor in square metres (trapezoid, exact). */
export const DANCE_ZONE_AREA =
  (FLOOR.frontHalfWidth + FLOOR.backHalfWidth) * (FLOOR.backForward - FLOOR.frontForward)

/** Centroid of the floor — a reasonable place to aim a camera or a beam. */
export const DANCE_ZONE_CENTRE: Vec2 = rigToVeli(
  FLOOR.frontForward +
    ((FLOOR.backForward - FLOOR.frontForward) *
      (FLOOR.frontHalfWidth + 2 * FLOOR.backHalfWidth)) /
      (3 * (FLOOR.frontHalfWidth + FLOOR.backHalfWidth)),
  0,
)

/**
 * The clear lane the brief asks for: bridge foot to the back of the crowd,
 * nothing in it.
 *
 * Published as a polygon so the navigation sweep can walk it rather than take
 * anyone's word. It is centred on the bridge's own axis, which is NOT the
 * rig's axis when the bank has pushed the rig west — that offset is real and
 * is exactly why the lane is published separately instead of being assumed to
 * run up the floor's centre line.
 */
export const BRIDGE_LANE: readonly Vec2[] = (() => {
  const nearZ = BRIDGE_FOOT[1]
  const farZ = BRIDGE_FOOT[1] - LANE_LENGTH
  return [
    [BRIDGE_FOOT[0] - LANE_HALF_WIDTH, nearZ],
    [BRIDGE_FOOT[0] - LANE_HALF_WIDTH, farZ],
    [BRIDGE_FOOT[0] + LANE_HALF_WIDTH, farZ],
    [BRIDGE_FOOT[0] + LANE_HALF_WIDTH, nearZ],
  ]
})()

/**
 * Ground reserved behind the crowd for food stalls, Veli frame.
 *
 * The brief asks for "space behind the crowd for food stalls". This module
 * does not place stalls — `world/shops` does, and it is another owner's — so
 * what is published here is the GROUND, as two aprons flanking `BRIDGE_LANE`
 * between the bridge foot and the back of the floor. Keeping them either side
 * of the lane rather than across it is what keeps the lane clear.
 */
export const STALL_APRONS: readonly (readonly Vec2[])[] = (() => {
  const nearZ = BRIDGE_FOOT[1]
  const farZ = BRIDGE_FOOT[1] - LANE_LENGTH
  const bank =
    westWaterEdgeX(farZ - VELI_FROM_WORLD[1], nearZ - VELI_FROM_WORLD[1]) +
    VELI_FROM_WORLD[0] -
    BANK_MARGIN
  // Two candidates, one either side of the lane, each trimmed to the land that
  // is there. ONLY THE WEST ONE SURVIVES, and it is worth saying why rather
  // than silently returning one polygon: the bridge lands near the EAST edge
  // of Party Side, and between the lane's east kerb and the backwaters there
  // are `BANK_MARGIN` metres and no more. A stall row east of the lane would
  // be a row of stalls in the water. Party Side opens out to the west, which
  // is where the floor and the stalls both go.
  const candidates: { minX: number; maxX: number }[] = [
    { minX: BRIDGE_FOOT[0] - LANE_HALF_WIDTH - 13, maxX: BRIDGE_FOOT[0] - LANE_HALF_WIDTH },
    { minX: BRIDGE_FOOT[0] + LANE_HALF_WIDTH, maxX: bank },
  ]
  const out: Vec2[][] = []
  for (const { minX, maxX } of candidates) {
    // A stall pitch is 3 m deep with a metre of counter in front of it, so
    // anything under 4 m of width cannot hold one and is not published.
    if (maxX - minX < 4) continue
    out.push([
      [minX, nearZ],
      [minX, farZ],
      [maxX, farZ],
      [maxX, nearZ],
    ])
  }
  return out
})()

/** Point-in-polygon, for a crowd agent that wants to reject a sampled point. */
export function isOnDanceFloor(x: number, z: number): boolean {
  let inside = false
  for (
    let i = 0, j = DANCE_ZONE_POLYGON.length - 1;
    i < DANCE_ZONE_POLYGON.length;
    j = i++
  ) {
    const [xi, zi] = DANCE_ZONE_POLYGON[i]
    const [xj, zj] = DANCE_ZONE_POLYGON[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
      inside = !inside
    }
  }
  return inside
}

/**
 * Half width of the floor at a given depth into it, rig-local metres. The one
 * place the trapezoid's taper is computed; `danceIntensityAt`, the sampler and
 * the crowd layer's clamp all read it.
 */
export function floorHalfWidthAt(forward: number): number {
  const depth = clamp01(
    (forward - FLOOR.frontForward) / (FLOOR.backForward - FLOOR.frontForward),
  )
  return FLOOR.frontHalfWidth + (FLOOR.backHalfWidth - FLOOR.frontHalfWidth) * depth
}

/**
 * Pull a point onto the floor, keeping `margin` metres inside its edge.
 * Returns Veli-frame [x, z]. Lives here rather than in the crowd layer because
 * it has to agree with `isOnDanceFloor` exactly, and because the crowd layer's
 * old copy worked by clamping x and z separately — which was only ever correct
 * while the rig was axis-aligned.
 */
export function clampOntoDanceFloor(x: number, z: number, margin = 0): Vec2 {
  const { forward, lateral } = veliToRig(x, z)
  const lo = FLOOR.frontForward + margin
  const hi = FLOOR.backForward - margin
  const f = forward < lo ? lo : forward > hi ? hi : forward
  const half = Math.max(floorHalfWidthAt(f) - margin, 0)
  const l = lateral > half ? half : lateral < -half ? -half : lateral
  return rigToVeli(f, l)
}

/**
 * Crowd density in people per square metre at a given point in the evening.
 *
 * Calibrated against what these numbers mean on the ground, not picked for
 * looks: 0.5/m² is a loose gathering with room to walk, 1.4/m² is shoulder to
 * shoulder but still able to dance, and anything past 2/m² is a crush where
 * people stop dancing. A ground DJ night peaks at the top of the dancing band.
 */
export function crowdDensityForPhase(phase: number): number {
  return 0.08 + 1.27 * smoothstep01(phase)
}

/**
 * How many people this floor actually holds at that density: 38 at phase 0,
 * ~640 by phase 1. This is the honest figure and it is not capped — thinning it
 * to fit a budget would quietly change the shape of the crowd.
 */
export function suggestedCrowdCount(phase: number): number {
  return Math.round(DANCE_ZONE_AREA * crowdDensityForPhase(phase))
}

/**
 * How many of those a mid-range phone can afford as fully articulated figures.
 *
 * Past this, keep the density and make the BACK of the floor cheaper — shared
 * animation phase, fewer joints, billboards at the far edge. Do not thin the
 * front rows: a sparse front row against the barricade is the single thing that
 * gives a fake crowd away, and `danceIntensityAt` already tells you which
 * people those are.
 */
export const ARTICULATED_BUDGET = 320

/**
 * Split `suggestedCrowdCount` into what to render well and what to render
 * cheaply, nearest to the barricade first.
 */
export function crowdTierSplit(phase: number): { articulated: number; simple: number } {
  const total = suggestedCrowdCount(phase)
  const articulated = total > ARTICULATED_BUDGET ? ARTICULATED_BUDGET : total
  return { articulated, simple: total - articulated }
}

/**
 * Yaw, in radians, that turns a figure at (x, z) to face the decks.
 *
 * Returned for three.js' own convention — a model whose forward is local −Z,
 * which is what `Object3D.lookAt` and the drei helpers assume. For a model built
 * facing local +X instead, add `YAW_FORWARD_X_OFFSET`.
 */
export function yawTowardsRig(x: number, z: number): number {
  return Math.atan2(-(RIG_ORIGIN[0] - x), -(RIG_ORIGIN[1] - z))
}

/** Convert a `yawTowardsRig` result for a model whose forward is local +X. */
export const YAW_FORWARD_X_OFFSET = -Math.PI / 2

/**
 * 0..1 — how hard someone at (x, z) is going, before their own personality is
 * applied. The front rows are against the barricade with their hands up; the
 * back is swaying, filming on phones and talking. Use it to scale jump height,
 * arm raising and step rate.
 */
export function danceIntensityAt(x: number, z: number): number {
  const { forward, lateral } = veliToRig(x, z)
  const depth = clamp01(
    (forward - FLOOR.frontForward) / (FLOOR.backForward - FLOOR.frontForward),
  )
  // Falls off with depth, and also towards the wings where the sound is weaker.
  const across = clamp01(Math.abs(lateral) / floorHalfWidthAt(forward))
  return clamp01((1 - 0.6 * depth) * (1 - 0.3 * across * across))
}

/**
 * Sample a point on the floor, biased towards the barricade the way a real
 * crowd packs — the front fills first and stays fullest.
 *
 * Pass a deterministic RNG (`createRng` from `world/layout`) so the floor is the
 * same on every reload. Returns Veli-frame [x, z].
 */
export function sampleDanceFloorPoint(rng: () => number): Vec2 {
  // Square-rooted towards the front: more samples land near the barricade.
  const depth = Math.pow(rng(), 1.7)
  const forward = FLOOR.frontForward + (FLOOR.backForward - FLOOR.frontForward) * depth
  const halfWidth = floorHalfWidthAt(forward)
  // Two rolls averaged: a gentle centre bias, because people face the decks.
  const across = rng() + rng() - 1
  return rigToVeli(forward, across * halfWidth)
}

/**
 * The whole contract in one object, for a consumer that would rather destructure
 * than import a dozen names.
 */
export const DANCE_ZONE = {
  polygon: DANCE_ZONE_POLYGON,
  area: DANCE_ZONE_AREA,
  centre: DANCE_ZONE_CENTRE,
  treeCentre: RAIN_TREE_CENTRE,
  bridgeFoot: BRIDGE_FOOT,
  lane: BRIDGE_LANE,
  stallAprons: STALL_APRONS,
  rigOrigin: RIG_ORIGIN,
  rigOffsetFromTree: RIG_OFFSET_FROM_TREE,
  rigYaw: RIG_YAW,
  rigForward: RIG_FORWARD,
  rigMaxHeight: RIG_MAX_HEIGHT,
  stage: STAGE,
  rigFootprint: RIG_FOOTPRINT,
  rigFootprintQuad: RIG_FOOTPRINT_QUAD,
  speakerStacks: SPEAKER_STACKS,
  barrier: BARRIER_LINE,
  articulatedBudget: ARTICULATED_BUDGET,
  contains: isOnDanceFloor,
  clampOnto: clampOntoDanceFloor,
  densityForPhase: crowdDensityForPhase,
  suggestedCount: suggestedCrowdCount,
  tierSplit: crowdTierSplit,
  toRig: veliToRig,
  fromRig: rigToVeli,
  floor: FLOOR,
  halfWidthAt: floorHalfWidthAt,
  yawTowardsRig,
  intensityAt: danceIntensityAt,
  samplePoint: sampleDanceFloorPoint,
} as const
