/**
 * THE JETTY, CHECKED IN CODE.
 *
 * The client asked that this be validated without opening a browser, so this
 * script answers the four questions that decide whether the pier is actually
 * finished:
 *
 *   1. is there a CONTINUOUS walkable path from the promenade to the head and
 *      on down to the pontoon, with no step over the limit and no gap?
 *   2. does the structure sit where it should — root on dry land, head and
 *      pontoon over water, nothing past the surveyed centreline?
 *   3. do the piles stay clear of every boat lane?
 *   4. do the berths face real water, at the freeboard they claim?
 *
 * jiti resolves only from inside the project and cannot parse .tsx, so this
 * imports .ts data modules only. Run: `node jetty.verify.mjs`
 */

import { createJiti } from 'jiti'

const jiti = createJiti(import.meta.url)
const c = await jiti.import('./src/world/marine/composition.ts')
const j = await jiti.import('./src/world/marine/jetty/jettySite.ts')
const paving = await jiti.import('./src/world/marine/walkway/paving.ts')

let fail = 0
const check = (ok, msg) => {
  console.log((ok ? '  ok  ' : 'FAIL  ') + msg)
  if (!ok) fail++
}

const inPoly = (pt, poly) => {
  let hit = false
  for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) {
    const [xi, zi] = poly[i]
    const [xk, zk] = poly[k]
    if (zi > pt[1] !== zk > pt[1] && pt[0] < ((xk - xi) * (pt[1] - zi)) / (zk - zi) + xi) hit = !hit
  }
  return hit
}
const wet = (p) => inPoly(p, c.OPEN_WATER) || inPoly(p, c.CHANNEL)

/* ---------------------------------------------------- 1. the walk ------- */

console.log('--- a continuous walk from the promenade to the pontoon ---')

/*
 * The route, in the jetty's own (s, t) frame, starting 4 m BEHIND the root so
 * the first legs are on the promenade itself: out along the forecourt, down
 * the deck, onto the head, across to the gangway mouth, down the gangway and
 * out along the pontoon. Sampled at 10 cm, which is half of `playerNav`'s
 * 0.22 m substep — nothing the solver can cross is finer than this.
 */
const route = [
  [-4, 0],
  [5, 0],
  [9, 0],
  [20, 0],
  [27, 0],
  [34, 0],
  [34, -4.5],
  [31.2, -4.5],
  [31.2, -15.5],
  [40, -15.5],
  [45, -15.5],
]

const heights = []
const samples = []
for (let leg = 0; leg + 1 < route.length; leg++) {
  const [s0, t0] = route[leg]
  const [s1, t1] = route[leg + 1]
  const span = Math.hypot(s1 - s0, t1 - t0)
  const steps = Math.max(1, Math.ceil(span / 0.1))
  for (let i = leg === 0 ? 0 : 1; i <= steps; i++) {
    const s = s0 + ((s1 - s0) * i) / steps
    const t = t0 + ((t1 - t0) * i) / steps
    const [x, z] = j.fromJettyFrame(s, t)
    // The promenade is ordinary ground at y = 0; everything from the root out
    // has to be answered by the jetty itself or there is a hole in the walk.
    const deck = j.jettyHeightAt(x, z)
    const onPromenade = s < 0 && !wet([x, z])
    samples.push({ s, t, x, z, deck, onPromenade })
    heights.push(deck === null ? (onPromenade ? 0 : NaN) : deck)
  }
}

const gaps = samples.filter((p, i) => !Number.isFinite(heights[i]))
check(
  gaps.length === 0,
  `no gap in the surface: ${samples.length} samples, ${gaps.length} with nothing to stand on` +
    (gaps.length ? ` (first at s=${gaps[0].s.toFixed(2)}, t=${gaps[0].t.toFixed(2)})` : ''),
)

let worstStep = 0
let worstAt = null
for (let i = 1; i < heights.length; i++) {
  const step = Math.abs(heights[i] - heights[i - 1])
  if (step > worstStep) {
    worstStep = step
    worstAt = samples[i]
  }
}
check(
  worstStep <= j.MAX_STEP,
  `largest step along the whole walk ${worstStep.toFixed(4)} m <= MAX_STEP ${j.MAX_STEP} m` +
    (worstAt ? ` (at s=${worstAt.s.toFixed(2)}, t=${worstAt.t.toFixed(2)})` : ''),
)

// The join that matters most, measured on its own and reported as a number.
const atRoot = j.fromJettyFrame(0.05, 0)
const beforeRoot = j.fromJettyFrame(-0.05, 0)
const joinStep = Math.abs(j.jettyHeightAt(atRoot[0], atRoot[1]) - 0)
check(
  joinStep === 0,
  `shore join: promenade y=0 -> forecourt y=${j.jettyHeightAt(atRoot[0], atRoot[1]).toFixed(3)}, step ${joinStep.toFixed(3)} m`,
)
check(
  j.jettyHeightAt(beforeRoot[0], beforeRoot[1]) === null && !wet(beforeRoot),
  `the 5 cm before the root is plain promenade, not jetty and not water`,
)

// The gangway: the only slope, and it must arrive exactly on the pontoon.
const gangTop = j.fromJettyFrame(31.2, -6)
const gangFoot = j.fromJettyFrame(31.2, -14)
check(
  j.jettyHeightAt(gangTop[0], gangTop[1]) === j.DECK_Y,
  `gangway head meets the deck at y=${j.jettyHeightAt(gangTop[0], gangTop[1])}`,
)
check(
  Math.abs(j.jettyHeightAt(gangFoot[0], gangFoot[1]) - j.PONTOON_Y) < 1e-9,
  `gangway foot meets the pontoon at y=${j.jettyHeightAt(gangFoot[0], gangFoot[1]).toFixed(3)}`,
)
const grade = (j.DECK_Y - j.PONTOON_Y) / 8
check(grade <= 0.21, `gangway grade 1 : ${(1 / grade).toFixed(2)} (bridge ramps are 1 : 5)`)

/* ------------------------------------------------- 2. where it sits ----- */

console.log('\n--- the structure sits on the right water ---')
check(!wet(j.fromJettyFrame(0, 0)), `root ${JSON.stringify(j.fromJettyFrame(0, 0))} on dry land`)
check(wet(j.fromJettyFrame(46, 0)), `head ${JSON.stringify(j.fromJettyFrame(46, 0))} over water`)
for (const zone of j.JETTY_ZONES) {
  check(
    zone.s0 >= -0.001 && zone.s1 <= j.JETTY_AXIS.length + 0.001,
    `zone ${zone.id} spans s ${zone.s0}..${zone.s1}, inside the surveyed 0..${j.JETTY_AXIS.length.toFixed(1)} m`,
  )
}
// The head and the pontoon must be afloat over their whole area, or a pile
// lands on a beach and a boat berths in a field.
for (const zone of j.JETTY_ZONES) {
  if (zone.id === 'forecourt') continue
  let dry = 0
  let n = 0
  for (let s = zone.s0; s <= zone.s1; s += 0.5) {
    for (let t = zone.t0; t <= zone.t1; t += 0.5) {
      n++
      if (!wet(j.fromJettyFrame(s, t))) dry++
    }
  }
  check(dry === 0, `zone ${zone.id}: ${dry}/${n} samples over dry land`)
}

// The gate has to line up with the promenade's actual kerb, not with the
// centreline plus a remembered half-width.
const ribbon = paving.buildRibbon(
  c.WALKWAY.map((p) => [p[0], p[1]]),
  12,
  2,
)
let kerbGap = Infinity
for (const edge of ribbon.right) {
  const frame = j.toJettyFrame(edge[0], edge[1])
  if (Math.abs(frame[1]) > j.JETTY_GATE.halfWidth) continue
  kerbGap = Math.min(kerbGap, Math.abs(frame[0]))
}
check(
  kerbGap < 1.5,
  `promenade kerb passes ${kerbGap.toFixed(2)} m from the root inside the gate — no gap to cross`,
)

/* ------------------------------------------------- 3. the boat lanes ---- */

console.log('\n--- piles and platform clear of the boat lanes ---')
const LANE_HALF = [9, 13, 13]
const distToSegment = (px, pz, ax, az, bx, bz) => {
  const dx = bx - ax
  const dz = bz - az
  const len2 = dx * dx + dz * dz
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2)) : 0
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t))
}
const clearanceTo = (x, z) => {
  let worst = Infinity
  c.BOAT_LANES.forEach((lane, li) => {
    for (let i = 0; i + 1 < lane.length; i++) {
      const d =
        distToSegment(x, z, lane[i][0], lane[i][1], lane[i + 1][0], lane[i + 1][1]) - LANE_HALF[li]
      if (d < worst) worst = d
    }
  })
  return worst
}

let worstPile = Infinity
for (const pile of j.JETTY_PILES) {
  worstPile = Math.min(worstPile, clearanceTo(pile.x, pile.z) - pile.r)
}
check(
  worstPile > 0,
  `${j.JETTY_PILES.length} piles clear every lane corridor by at least ${worstPile.toFixed(1)} m`,
)

let worstPlatform = Infinity
for (const zone of j.JETTY_ZONES) {
  for (const s of [zone.s0, zone.s1]) {
    for (const t of [zone.t0, zone.t1]) {
      const p = j.fromJettyFrame(s, t)
      worstPlatform = Math.min(worstPlatform, clearanceTo(p[0], p[1]))
    }
  }
}
check(
  worstPlatform > 0,
  `the platform's corners clear every lane corridor by at least ${worstPlatform.toFixed(1)} m`,
)

/* ---------------------------------------------------- 4. the berths ----- */

console.log('\n--- the berths ---')
for (const berth of j.BERTHS) {
  const [a, b] = berth.face
  const measured = Math.hypot(b[0] - a[0], b[1] - a[1])
  check(
    Math.abs(measured - berth.length) < 0.05,
    `${berth.id}: face measures ${measured.toFixed(2)} m, contract says ${berth.length} m`,
  )
  // The water the hull actually occupies has to be water, and has to be clear
  // of the structure for the whole beam the berth advertises.
  const hull = j.berthHullCentre(berth, berth.maxBeam)
  check(wet(hull), `${berth.id}: hull centre ${hull.map((v) => v.toFixed(1))} is afloat`)
  for (const end of [0, 1]) {
    for (const sign of [-1, 1]) {
      const corner = [
        berth.face[end][0] + berth.waterSide[0] * ((berth.maxBeam / 2) * (sign > 0 ? 2 : 0.1)),
        berth.face[end][1] + berth.waterSide[1] * ((berth.maxBeam / 2) * (sign > 0 ? 2 : 0.1)),
      ]
      check(
        wet(corner) && !j.inJettyFootprint(corner[0], corner[1], 0),
        `${berth.id}: ${berth.maxBeam} m of clear water off the face at ${corner.map((v) => v.toFixed(1))}`,
      )
    }
  }
  check(
    wet(berth.entry) && !j.inJettyFootprint(berth.entry[0], berth.entry[1], 2),
    `${berth.id}: approach entry ${berth.entry.map((v) => v.toFixed(0))} is open water clear of the pier`,
  )
  check(
    Math.abs(berth.edgeY - j.WATER_Y - berth.freeboard) < 1e-9,
    `${berth.id}: edge y=${berth.edgeY.toFixed(2)} is ${berth.freeboard.toFixed(2)} m over still water`,
  )
}

// How far the fleet would have to come off its circuits to call here. The
// registry treats anything beyond ACCEPTABLE_SET (9 m) as a drive-past, so this
// number is the whole of whether the boats ever stop at the pier.
console.log('\n--- how far the lanes pass from the berths ---')
for (const berth of j.BERTHS) {
  const mid = j.berthCentre(berth)
  let nearest = Infinity
  c.BOAT_LANES.forEach((lane) => {
    for (let i = 0; i + 1 < lane.length; i++) {
      nearest = Math.min(
        nearest,
        distToSegment(mid[0], mid[1], lane[i][0], lane[i][1], lane[i + 1][0], lane[i + 1][1]),
      )
    }
  })
  console.log(`  ${berth.id.padEnd(14)} nearest lane centreline ${nearest.toFixed(0)} m away`)
}

console.log('\n--- the numbers ---')
console.log(`  deck / forecourt / head walking surface   y = ${j.DECK_Y.toFixed(2)} m`)
console.log(`  still water                              y = ${j.WATER_Y.toFixed(2)} m`)
console.log(`  deck freeboard                               ${j.DECK_FREEBOARD.toFixed(2)} m`)
console.log(`  pontoon walking surface                  y = ${j.PONTOON_Y.toFixed(2)} m`)
console.log(`  pontoon freeboard                            ${j.PONTOON_FREEBOARD.toFixed(2)} m`)
console.log(`  measured step at the shore join               ${joinStep.toFixed(3)} m`)
console.log(`  largest step anywhere on the walk            ${worstStep.toFixed(3)} m`)
console.log(`  gangway                                      8.00 m at 1 : ${(1 / grade).toFixed(2)}`)
console.log(`  surveyed deck length                        ${j.JETTY_AXIS.length.toFixed(2)} m`)

console.log(fail === 0 ? '\nALL JETTY CHECKS PASS' : `\n${fail} FAILURE(S)`)
process.exit(fail === 0 ? 0 : 1)
