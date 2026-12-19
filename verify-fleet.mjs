/**
 * FLEET VERIFIER — the boats, checked in code rather than in a browser.
 *
 * Run:  node verify-fleet.mjs
 *
 * WHAT IT PROVES, over 20+ simulated minutes at the frame step the renderer
 * actually uses:
 *
 *   1. every HULL -- all four corners, not the centre -- stays inside the
 *      water polygons;
 *   2. no craft routed through the channel exceeds the 1.97 m air draft, and
 *      the figures are measured from the same arithmetic the renderer uses;
 *   3. the cruise vessel never enters the channel and never comes near the
 *      bridge;
 *   4. zero permanent stalls -- nothing sits dead in the water;
 *   5. no two hulls interpenetrate, tested as capsules and not as centres.
 *
 * WHY A SCRIPT AND NOT A VITEST FILE. Both, in fact: `tests/unit/fleet.test.ts`
 * holds the fast invariants that belong in CI. This runs the LONG simulation,
 * which is twenty minutes of boat traffic per scenario and too slow for a
 * watch loop, and prints the measured numbers for the report.
 *
 * `jiti` cannot parse `.tsx`, and resolves only from inside the project
 * directory -- hence a plain-`.ts` import list and a script at the root. That
 * constraint is WHY the fleet spec, the movement model and the berth contract
 * are `.ts` modules with no JSX in them: the renderer is the only part of this
 * subsystem that cannot be checked here, and it is deliberately the thinnest.
 */

import { createJiti } from 'jiti'

const jiti = createJiti(import.meta.url)
const composition = await jiti.import('./src/world/marine/composition.ts')
const craft = await jiti.import('./src/world/marine/boats/craft.ts')
const sailing = await jiti.import('./src/world/marine/boats/sailing.ts')
const bridge = await jiti.import('./src/world/marine/bridge/bridgeGeometry.ts')
const jettySite = await jiti.import('./src/world/marine/jetty/jettySite.ts')
const jettyBerths = await jiti.import('./src/world/marine/jetty/fleetBerths.ts')

const {
  CRAFT_CLASSES,
  CRUISE,
  LAUNCHES,
  airDraftOf,
  fitsUnder,
  followGapOf,
  minTurnRadius,
} = craft
const { planFleet, stepFleet, hullCorners, hullGap, defaultWaterHeight } = sailing
const { BOAT_LANES, CHANNEL, OPEN_WATER, BRIDGE, LANE_HALF_WIDTH, CRUISE_LANE } = composition

/**
 * The clearance this fleet is SIZED against: the measured headroom to the
 * lowest lighting strip over the channel, which hangs below the deck soffit.
 * The bridge module's own `navigationClearance()` is more generous because the
 * strip has since moved outboard; both are reported and the fleet is required
 * to clear the smaller of the two. Checking only the generous figure is how a
 * margin gets spent by a module that has no idea it is spending it.
 */
const MEASURED_CLEARANCE = 1.97
const PUBLISHED_CLEARANCE = bridge.navigationClearance()

/* ------------------------------------------------------------------ *
 * Reporting
 * ------------------------------------------------------------------ */

let failures = 0
const check = (ok, message) => {
  console.log(`${ok ? '  ok  ' : 'FAIL  '}${message}`)
  if (!ok) failures++
}
const heading = (text) => console.log(`\n--- ${text} ---`)

/* ------------------------------------------------------------------ *
 * Geometry helpers
 * ------------------------------------------------------------------ */

function inPolygon(x, z, polygon) {
  let hit = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, zi] = polygon[i]
    const [xj, zj] = polygon[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit
  }
  return hit
}

const wet = (x, z) => inPolygon(x, z, OPEN_WATER) || inPolygon(x, z, CHANNEL)

/**
 * Is this point inside the pier's own structure?
 *
 * ASKED OF THE JETTY, not reconstructed here. `marine/jetty/jettySite.ts` is
 * deliberately free of three.js so a plain Node script can load it, and its
 * `inJettyFootprint` already knows about the forecourt, the deck, the head
 * apron, the gangway and the pontoon -- a rectangle drawn from two endpoints
 * would have missed the gangway and the inner basin entirely.
 *
 * A boat riding up onto the pier is the most visible fault this subsystem can
 * ship, and the water beside a jetty is exactly where a hull swings, so this
 * is asserted rather than eyeballed. Note that a BERTHED hull is alongside the
 * pontoon and may legitimately come within centimetres of its face: the test
 * is whether a hull is INSIDE the structure, not how close it gets.
 */
const insidePier = (x, z) => jettySite.inJettyFootprint(x, z)

/* ------------------------------------------------------------------ *
 * The proposed layout
 * ------------------------------------------------------------------ */

/**
 * A closed loop in the mid-water for the cruise vessel.
 *
 * CLOSED, NOT A RACETRACK, and that is the design. An open lane is run as a
 * one-way circuit with a HAIRPIN of the lane's own half-width at each end, and
 * a 26 m ship needs 33 m to turn at cruise -- so an open lane either gets a
 * 33 m half-width (which then has to stand 33 + 13 + 26 = 72 m clear of every
 * other lane, and there is no such room in the visible water) or it asks her
 * to hold an arc she cannot hold. A closed loop has no hairpin at all: its
 * tightest radius is the one drawn here, 55 m, which she holds at full cruise
 * without easing the throttle once. She makes a circuit of the bay, which is
 * also what a cruise boat does.
 *
 * TWENTY-FOUR VERTICES, and that number was measured rather than chosen. A
 * polyline corner is filleted by the carrot's tangent-smoothing window, which
 * is the lane's own offset -- 8 m here -- so a coarse loop asks a 26 m ship to
 * hold an 8 m fillet at every vertex. Measured over eight simulated minutes:
 * 12 vertices (30-degree corners) swings her 3.1 m outside her corridor and
 * drops her to 0.70 m/s at every turn; 18 gives 1.3 m and 1.06 m/s; 24 gives
 * 0.7 m and 1.37 m/s; past that nothing improves. So 24, where she holds her
 * line and never drops below a working speed.
 *
 * Centre (230, -54), radii 80 x 55. Her southern extremity therefore sits at
 * z = 1, which is 50.6 m from the jetty loop's nearest point -- she needs
 * 8 + 7 + 26 = 41 m of it, and at a round z = -34 she had only 30 and
 * `resolveLanes` would have dropped one of the two lanes outright. Inside the
 * open water on every sample, clear of all three existing lanes and of the
 * jetty loop, 200 m from the channel mouth, and in the opening camera's
 * right-hand third where the reference image puts the open water.
 */
/*
 * BOTH PROPOSALS HAVE LANDED. This script generated the cruise ellipse and
 * wrote the jetty loop out by hand while they were still a recommendation to
 * the composition's owner; the owner mounted both, verbatim, as BOAT_LANES[4]
 * and BOAT_LANES[3]. Two copies of a lane is how a report ends up verifying a
 * layout the scene does not run -- which is exactly what happened when the pier
 * moved to the bridge foot and the composition's loop moved with it while these
 * literals stayed 160 m down the promenade.
 *
 * So they are read, not kept. The long notes below are the DERIVATION, and they
 * are still worth reading before anyone moves either line; the numbers in them
 * are the ones from the old seat and `composition.ts` carries the current ones.
 */
function cruiseLoop() {
  return BOAT_LANES[4]
}

/**
 * A closed loop along the pontoon face, so the tour boats call at the jetty.
 *
 * CLOSED, AND IT HAD TO BE. An open lane is run as a one-way circuit with a
 * HAIRPIN of the lane's own half-width at each end, and measured over 21
 * simulated minutes a launch swings up to 6.4 m outside an 11 m hairpin --
 * that is a property of an 11 m arc against a hull that turns in 11.7 m at
 * cruise, not something to tune out. A hairpin at the pier therefore puts
 * hulls on the structure, and moving the hairpin away from the pier moves the
 * berth with it. A closed polyline has no hairpin: the circuit is simply the
 * line offset sideways, and this loop holds its line to 0.0 m.
 *
 * THE OFFSET IS DERIVED, NOT CHOSEN. The circuit runs `laneHalfWidth` to the
 * LEFT of travel; `jetty-pontoon-south` wants a hull lying at z = 51.4 with
 * its bow EAST, and left of east is up-frame, so the drawn centreline sits
 * `laneHalfWidth` DOWN-frame of the berth:  58.4 = 51.4 + 7.  Republish the
 * berth somewhere else and that one line moves the loop to match.
 *
 * WHY THE TURNS ARE ONLY 12 m. The water west of the pier is a pocket: the
 * structure reaches z = 47.5 and the west bank stands at x = 66.5, so a loop
 * that puts 15 m of settled straight west of the berth (x = 92) has at most
 * 84 - 66.5 = 17.5 m left for its turn. Drawn at r = 5 on the centreline, the
 * circuit's turn comes out at r + half = 12 m, which a launch slowed by its
 * own curvature governor holds in 7.2 m. Hulls were measured 4.4 m off that
 * bank, and none entered the pier.
 *
 * AND WHY THE CRUISE VESSEL IS NOT ON IT, even though the pontoon was built
 * 28 m long for her. She turns in 38 m at cruise and 23 m slowed, and a 12 m
 * turn is not a figure to argue with -- reaching the pontoon at her radius
 * would need open water out to x = 42 and the bank is at 66.5. She works the
 * open water instead, which is the lane above.
 */
const JETTY_LOOP_HALF = LANE_HALF_WIDTH[3]
const JETTY_LOOP = BOAT_LANES[3]

/* ------------------------------------------------------------------ *
 * 1. Air draft
 * ------------------------------------------------------------------ */

heading('air draft per class')
console.log(
  `  bridge: measured clearance ${MEASURED_CLEARANCE.toFixed(3)} m, ` +
    `module publishes ${PUBLISHED_CLEARANCE.toFixed(3)} m`,
)
for (const c of CRAFT_CLASSES) {
  const draft = airDraftOf(c)
  const margin = MEASURED_CLEARANCE - draft
  console.log(
    `  ${c.id.padEnd(9)} seats ${String(c.seats).padStart(2)}  ` +
      `${c.length.toFixed(1)} x ${c.beam.toFixed(1)} m  ` +
      `air draft ${draft.toFixed(3)} m  ` +
      `margin vs 1.97 ${(margin * 100).toFixed(1)} cm  ` +
      `turn ${minTurnRadius(c).toFixed(1)}-${(c.cruiseHigh / c.maxYawRate).toFixed(0)} m  ` +
      `follow gap ${followGapOf(c).toFixed(1)} m`,
  )
}
for (const c of LAUNCHES) {
  check(
    fitsUnder(c, MEASURED_CLEARANCE),
    `${c.label} clears the measured 1.97 m (air draft ${airDraftOf(c).toFixed(3)} m)`,
  )
  check(
    fitsUnder(c, PUBLISHED_CLEARANCE),
    `${c.label} clears the published ${PUBLISHED_CLEARANCE.toFixed(2)} m`,
  )
}
check(
  !fitsUnder(CRUISE, MEASURED_CLEARANCE) && !fitsUnder(CRUISE, PUBLISHED_CLEARANCE),
  `the cruise vessel is refused the channel (air draft ${airDraftOf(CRUISE).toFixed(2)} m)`,
)
check(
  LAUNCHES.every((c) => c.seats === Math.round(c.seats) && c.seats % 2 === 0),
  'every launch class seats an even number, two to a thwart',
)
check(
  LAUNCHES.map((c) => c.seats).join(',') === '4,6,8',
  `the three classes seat 4, 6 and 8 (got ${LAUNCHES.map((c) => c.seats).join(', ')})`,
)

/* ------------------------------------------------------------------ *
 * 2. The simulation
 * ------------------------------------------------------------------ */

/** Simulated minutes per scenario. */
const MINUTES = 21
/** Frame step, matching a 60 Hz client. */
const STEP = 1 / 60
/** Below this a boat is not under way, m/s. */
const STOPPED = 0.05
/** Continuous seconds stopped that counts as a stall rather than a pause. */
const STALL_SECONDS = 45

function simulate(name, request) {
  heading(name)
  const planned = planFleet(request)
  for (const note of planned.notes) console.log(`  note: ${note}`)

  const fleet = planned.fleet
  const boats = fleet.boats
  if (boats.length === 0) {
    check(false, 'the fleet has no boats at all')
    return
  }

  const classCount = new Map()
  for (const boat of boats) {
    classCount.set(boat.craft.id, (classCount.get(boat.craft.id) ?? 0) + 1)
  }
  console.log(
    `  ${boats.length} craft on ${fleet.lanes.length} lanes: ` +
      [...classCount].map(([id, n]) => `${n} x ${id}`).join(', '),
  )
  console.log(
    `  lane half-widths ${fleet.laneHalfWidth.map((h) => h.toFixed(1)).join(' / ')}; ` +
      `calls ${fleet.calls.map((c) => (c ? `${c.berth.key}@${c.set.toFixed(1)}m` : '-')).join(' / ')}`,
  )

  // --- running tallies ---------------------------------------------------
  const stopped = boats.map(() => 0)
  const worstStall = boats.map(() => 0)
  let dryFrames = 0
  let worstDry = null
  let minHullGap = Infinity
  let minGapPair = null
  let overlaps = 0
  let cruiseInChannel = 0
  let cruiseNearBridge = Infinity
  let channelAirDraftBreach = 0
  const calls = boats.map(() => 0)
  let maxSpeedSeen = 0
  let overSpeed = 0
  let maxCrossTrack = boats.map(() => 0)
  const corners = [0, 0, 0, 0, 0, 0, 0, 0]
  // Channel discipline, which is a different question from staying wet: the
  // channel is 26 m of water between two dry banks and the bridge's abutments
  // land on them, so a hull that wanders in there hits concrete long before it
  // hits the polygon edge.
  let channelCrossTrack = 0
  let toBank = Infinity
  let inPier = 0
  let transits = 0
  const underBefore = boats.map(() => false)
  const channelZ = [CHANNEL[0][1], CHANNEL[2][1]]

  const steps = Math.round((MINUTES * 60) / STEP)
  // Sample the expensive geometry at 5 Hz: a hull moves 0.6 m between samples
  // at cruise, which is well inside the clearances being asserted, and the
  // alternative is forty million polygon tests.
  const sampleEvery = Math.round(0.2 / STEP)

  for (let i = 0; i < steps; i++) {
    stepFleet(fleet, STEP, defaultWaterHeight)
    const t = i * STEP

    for (let b = 0; b < boats.length; b++) {
      const boat = boats[b]
      maxSpeedSeen = Math.max(maxSpeedSeen, boat.speed)
      if (boat.speed > boat.craft.maxSpeed + 1e-6) overSpeed++
      maxCrossTrack[b] = Math.max(maxCrossTrack[b], boat.crossTrack)
      // A boat lying at a berth is STOPPED ON PURPOSE and is not a stall.
      if (boat.speed < STOPPED && boat.dwell <= 0) {
        stopped[b] += STEP
        worstStall[b] = Math.max(worstStall[b], stopped[b])
      } else {
        stopped[b] = 0
      }
      if (boat.dwell > 0 && boat.berth) calls[b] = Math.max(calls[b], 1)
    }

    if (i % sampleEvery !== 0) continue

    for (let b = 0; b < boats.length; b++) {
      const boat = boats[b]
      hullCorners(boat, corners)
      for (let k = 0; k < 4; k++) {
        const x = corners[k * 2]
        const z = corners[k * 2 + 1]
        if (insidePier(x, z)) inPier++
        if (!wet(x, z)) {
          dryFrames++
          if (!worstDry) {
            worstDry = { t, index: boat.index, id: boat.craft.id, x, z }
          }
        }
      }

      if (boat.craft.id === CRUISE.id) {
        // Her CORNERS, not her centre: a 26 m hull can have its bow in the
        // channel with its midships 13 m clear of it.
        let any = false
        for (let k = 0; k < 4; k++) {
          if (inPolygon(corners[k * 2], corners[k * 2 + 1], CHANNEL)) any = true
        }
        if (any) cruiseInChannel++
        cruiseNearBridge = Math.min(
          cruiseNearBridge,
          Math.hypot(boat.x - BRIDGE[0], boat.z - BRIDGE[1]),
        )
      } else {
        if (inPolygon(boat.x, boat.z, CHANNEL)) {
          if (airDraftOf(boat.craft) > MEASURED_CLEARANCE) channelAirDraftBreach++
        }
        // The channel REACH -- a window round the channel, not the polygon
        // itself: a boat 17 m off the centreline is OUTSIDE the polygon, and
        // that is the fault being looked for, so "is it inside" would hide it.
        // The z window is the channel's own band plus 40 m, which is wide
        // enough to catch a stray and narrow enough to exclude the jetty spur
        // 200 m down-frame of it.
        const channelCentre = (channelZ[0] + channelZ[1]) / 2
        if (
          boat.x > CHANNEL[0][0] &&
          boat.x < CHANNEL[1][0] &&
          Math.abs(boat.z - channelCentre) < 40
        ) {
          const half = fleet.laneHalfWidth[boat.lane] ?? 0
          channelCrossTrack = Math.max(channelCrossTrack, boat.crossTrack - half)
        }
        const under = Math.abs(boat.x - BRIDGE[0]) < 13
        if (under) {
          for (let k = 0; k < 4; k++) {
            const cz = corners[k * 2 + 1]
            toBank = Math.min(toBank, Math.abs(cz - channelZ[0]), Math.abs(cz - channelZ[1]))
          }
          if (!underBefore[b]) transits++
        }
        underBefore[b] = under
      }

      for (let o = b + 1; o < boats.length; o++) {
        const gap = hullGap(boat, boats[o])
        if (gap < minHullGap) {
          minHullGap = gap
          minGapPair = [boat.craft.id, boats[o].craft.id, t]
        }
        if (gap < 0) overlaps++
      }
    }
  }

  const stalls = worstStall.filter((s) => s >= STALL_SECONDS).length
  const called = calls.filter((c) => c > 0).length

  check(dryFrames === 0, `every hull corner stayed in the water (${dryFrames} dry samples)`)
  if (worstDry) {
    console.log(
      `       first dry corner: boat ${worstDry.index} (${worstDry.id}) at ` +
        `${worstDry.t.toFixed(1)} s, (${worstDry.x.toFixed(1)}, ${worstDry.z.toFixed(1)})`,
    )
  }
  check(
    channelAirDraftBreach === 0,
    `nothing over 1.97 m of air draft entered the channel (${channelAirDraftBreach} samples)`,
  )
  check(cruiseInChannel === 0, `the cruise vessel never entered the channel (${cruiseInChannel} samples)`)
  if (Number.isFinite(cruiseNearBridge)) {
    check(
      cruiseNearBridge > 40,
      `the cruise vessel stayed ${cruiseNearBridge.toFixed(0)} m clear of the bridge`,
    )
  }
  check(
    stalls === 0,
    `no permanent stalls over ${MINUTES} minutes (${stalls} craft stopped ` +
      `${STALL_SECONDS}s+; worst ${Math.max(...worstStall).toFixed(1)} s)`,
  )
  check(overlaps === 0, `no two hulls interpenetrated (${overlaps} samples)`)
  check(
    overSpeed === 0,
    `nothing exceeded its own maximum speed (peak ${maxSpeedSeen.toFixed(2)} m/s)`,
  )
  console.log(
    `  closest hull-to-hull ${minHullGap.toFixed(2)} m` +
      (minGapPair ? ` (${minGapPair[0]} / ${minGapPair[1]} at ${minGapPair[2].toFixed(0)} s)` : ''),
  )
  // Per lane, and as an EXCURSION outside the corridor rather than as a raw
  // cross-track: a boat exactly on its circuit is already `laneHalfWidth` off
  // the centreline, so the raw figure says nothing on its own.
  const excursion = fleet.lanes.map(() => 0)
  for (let b = 0; b < boats.length; b++) {
    const lane = boats[b].lane
    const half = fleet.laneHalfWidth[lane] ?? 0
    excursion[lane] = Math.max(excursion[lane], maxCrossTrack[b] - half)
  }
  console.log(
    `  worst excursion outside the corridor, per lane: ` +
      `${excursion.map((e) => e.toFixed(1)).join(' / ')} m`,
  )
  check(
    channelCrossTrack <= 1.5,
    `boats held their lane through the channel reach (worst ` +
      `${channelCrossTrack.toFixed(2)} m outside the corridor)`,
  )
  check(
    inPier === 0,
    `no hull entered the pier's structure (${inPier} samples)`,
  )
  if (Number.isFinite(toBank)) {
    check(
      toBank > 1,
      `hulls under the bridge stayed ${toBank.toFixed(2)} m off the channel bank ` +
        `(${transits} transits in ${MINUTES} min)`,
    )
  }
  if (request.berths && request.berths.length > 0) {
    check(called > 0, `boats called at the jetty (${called} of ${boats.length} did)`)
  }
  return { stalls, minHullGap, called }
}

/*
 * SCENARIO A -- the layout exactly as `composition.ts` has it today, which is
 * what ships if nobody touches the lanes. Three lanes, no berth published, so
 * nothing calls anywhere and the cruise vessel takes whichever lane has the
 * sea room for her.
 */
simulate(
  `as composed today: BOAT_LANES, laneHalfWidth [${LANE_HALF_WIDTH.map((h) => h.toFixed(2)).join(', ')}]`,
  {
  routes: BOAT_LANES,
  // IMPORTED, not pinned. This script used to hard-code [9, 13, 13], and the
  // moment the canal lane was widened to 9.75 for the soil island it was
  // verifying twenty-one minutes of a layout the scene does not mount.
  laneHalfWidth: LANE_HALF_WIDTH,
  // Lane 0 is the channel: it runs along z = -158, under the bridge. The
  // renderer measures this off the bridge's published soffit; here it is
  // declared, because a Node script has no scene graph to read it from.
  routeClearance: BOAT_LANES.map((_, i) => (i === 0 ? MEASURED_CLEARANCE : Infinity)),
  launches: 14,
  seed: 20261231,
  // NAMED, because the composition names it and the scene passes it. Left to
  // choose she takes the JETTY LOOP -- measured, not feared: `pickCruiseLane`
  // finds no lane with her 38 m turning room, returns -1, and the fallback puts
  // her on the shortest closed circuit there is. A 26 m vessel on a loop with
  // 12 m turns grounds, and this script used to omit the argument and then
  // report the grounding as a property of the layout.
  cruiseLane: CRUISE_LANE,
  },
)

/*
 * SCENARIO B -- the proposed layout: the three existing lanes, a spur past the
 * jetty head so the tour boats call there, and a closed loop in the mid-water
 * for the cruise vessel. This is what the report asks the composition owner to
 * mount.
 */
// ALL OF IT comes from the layout now; see the note on `cruiseLoop`. Appending
// the two proposals to BOAT_LANES, as this line used to, ran seven lanes against
// five half-widths -- lanes 5 and 6 read `undefined`, every assertion about them
// was asserted on NaN, and two of the five lanes were duplicates of lanes the
// simulation was already running.
const PROPOSED = BOAT_LANES
const PROPOSED_HALF = LANE_HALF_WIDTH
simulate('as composed, with the pier\'s real berths published', {
  routes: PROPOSED,
  laneHalfWidth: PROPOSED_HALF,
  routeClearance: PROPOSED.map((_, i) => (i === 0 ? MEASURED_CLEARANCE : Infinity)),
  launches: 14,
  seed: 20261231,
  // The REAL berths, as `JettyPier` publishes them on mount -- not a guess at
  // them. `fleetBerths.ts` is plain `.ts` for exactly this reason.
  berths: jettyBerths.jettyFleetBerths(),
  cruiseLane: CRUISE_LANE,
})

/* ------------------------------------------------------------------ *
 * 3. Lane geometry of the proposal, stated rather than assumed
 * ------------------------------------------------------------------ */

heading('proposed lanes: wet, and clear of everything else')
for (let i = 0; i < PROPOSED.length; i++) {
  const lane = PROPOSED[i]
  const half = PROPOSED_HALF[i]
  let dry = 0
  let n = 0
  for (let k = 0; k < lane.length - 1; k++) {
    for (let t = 0; t <= 1; t += 0.02) {
      const cx = lane[k][0] + (lane[k + 1][0] - lane[k][0]) * t
      const cz = lane[k][1] + (lane[k + 1][1] - lane[k][1]) * t
      // Both edges of the corridor, not just the centreline: a lane whose
      // middle is wet and whose sides are not is a lane that beaches boats.
      const dx = lane[k + 1][0] - lane[k][0]
      const dz = lane[k + 1][1] - lane[k][1]
      const len = Math.hypot(dx, dz) || 1
      for (const side of [-1, 0, 1]) {
        n++
        if (!wet(cx + (dz / len) * half * side, cz - (dx / len) * half * side)) dry++
      }
    }
  }
  check(dry === 0, `lane ${i}: whole ${(half * 2).toFixed(0)} m corridor wet (${dry}/${n} dry)`)
}

/* ------------------------------------------------------------------ *
 * 4. Triangles
 * ------------------------------------------------------------------ */

heading('triangle budget')
const model = await jiti.import('./src/world/marine/boats/boatModel.ts')
let total = 0
const person = model.buildPassenger()
const personTris = model.triangleCount(person)
for (const c of CRAFT_CLASSES) {
  const body = model.buildBoatBody(c)
  const tris = model.triangleCount(body)
  const seats = c.id === CRUISE.id ? model.cruiseSeats(c).length : model.seatOffsetsOf(c).length
  const bulbs = c.id === CRUISE.id ? model.cruiseBulbs(c).length : model.bulbOffsetsOf(c).length
  console.log(
    `  ${c.id.padEnd(9)} hull ${String(tris).padStart(5)} tris, ` +
      `${seats} seats (${personTris} tris each), ${bulbs} bulbs`,
  )
  const copies = c.id === CRUISE.id ? 1 : 5
  total += tris * copies + personTris * seats * copies
  body.dispose()
}
// Wake: two quads per trail sample, plus stern wash and lantern streak.
const wake = (13 * 2 + 2) * 2 * 15
total += wake
console.log(`  passenger ${personTris} tris; wake ${wake} tris for 15 craft`)
console.log(`  FLEET TOTAL about ${total} triangles for 14 launches + 1 cruise vessel`)
console.log(`  draw calls: 4 fixed + one hull mesh per class afloat = 7`)
person.dispose()

console.log(
  failures === 0
    ? '\nALL FLEET CHECKS PASS'
    : `\n${failures} FAILURE(S)`,
)
process.exit(failures === 0 ? 0 : 1)
