import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true })

const nv = await jiti.import('./src/world/navigation/playerNav.ts')
const fs = await jiti.import('./src/world/navigation/festivalSolids.ts')
const dz = await jiti.import('./src/world/veli/dj/danceZone.ts')
const comp = await jiti.import('./src/world/marine/composition.ts')

const R = nv.PLAYER_RADIUS
let fails = 0
const bad = (m) => { fails += 1; console.log('  FAIL ' + m) }
const ok = (m) => console.log('  ok   ' + m)
const f = (v, n = 3) => v.toFixed(n)

/* ============================================================= build == */
console.log('\n== build ==')
let solids
{
  let t = performance.now()
  solids = fs.buildFestivalSolids()
  const solidMs = performance.now() - t
  nv.resetPlayerNav()
  t = performance.now()
  const n = nv.buildPlayerNav()
  const totalMs = performance.now() - t
  const byTag = {}
  for (const s of solids) byTag[s.tag] = (byTag[s.tag] ?? 0) + 1
  console.log('  solids', solids.length)
  console.log('  by tag', JSON.stringify(byTag))
  console.log('  buildFestivalSolids ' + f(solidMs, 1) + ' ms (second call, warm)')
  console.log('  buildPlayerNav      ' + f(totalMs, 1) + ' ms total')
  const paving = await jiti.import('./src/world/marine/walkway/paving.ts')
  const furn = await jiti.import('./src/world/marine/walkway/furniture.ts')
  let tt = performance.now()
  const rib = paving.buildRibbon(comp.WALKWAY.map((p) => [p[0], p[1]]), 12, 2)
  const ribMs = performance.now() - tt
  tt = performance.now()
  furn.buildFurniture(rib, 12, 'right', 20261231)
  const furnMs = performance.now() - tt
  console.log('    of which buildRibbon ' + f(ribMs, 1) + ' ms, buildFurniture ' + f(furnMs, 1) + ' ms')
  console.log('  bounds ' + JSON.stringify(n.bounds))
  let nan = 0
  for (const s of solids) for (const v of Object.values(s)) if (typeof v === 'number' && !Number.isFinite(v)) nan += 1
  nan === 0 ? ok('no NaN in any solid') : bad(nan + ' NaN fields')
}

const nav = nv.getPlayerNav()
const gs = nv.createGroundSample()
const mv = nv.createPlayerMove()
const W = (x, z) => fs.veliToWorld(x, z)

/* ===================================================== known points == */
console.log('\n== known points ==')
const T = comp.TREE
const checks = [
  ['rain tree trunk centre', T[0], T[1], false],
  ['4.0 m from trunk (keep-out 4.5)', T[0], T[1] - 4, false],
  ['6.0 m from trunk, under crown', T[0], T[1] - 6, true],
  ['Scene spawn, 44 m south of trunk', T[0], T[1] + 44, true],
  ['dance floor centre', ...W(dz.DANCE_ZONE_CENTRE[0], dz.DANCE_ZONE_CENTRE[1]), true],
  ['inside the DJ rig deck', ...W(242, 1577), false],
  ['inside the play fort core', ...W(336.5, 1540.5), false],
  ['1 m off the fort core', ...W(336.5, 1540.5 + 2.6), false],
  ['park spine walk', ...W(322.3, 1577), true],
  ['canopy c3 centre (walk-under)', ...W(331, 1570), true],
  ['canopy c3 post ring', ...W(331 + 3.4 * 0.74 * Math.cos(Math.PI / 6), 1570 + 3.4 * 0.74 * Math.sin(Math.PI / 6)), false],
  ['park main gate opening', ...W(318, 1577), true],
  ['park west wall away from a gate', ...W(318, 1540), false],
  ['sandpit centre (sand, not solid)', ...W(336, 1631), true],
  ['bridge deck centre', comp.BRIDGE[0], comp.BRIDGE[1], true],
  ['channel, 20 m east of the bridge', comp.BRIDGE[0] + 20, comp.BRIDGE[1], false],
  ['open backwaters', 200, 0, false],
  ['promenade centreline, z=-100', 46.3, -100, true],
  ['south of the terrain square', 46, 200, false],
]
for (const [label, x, z, want] of checks) {
  const got = nav.canStand(x, z, R)
  got === want ? ok(label + ': canStand=' + got) : bad(label + ': canStand=' + got + ', wanted ' + want)
}

/* ==================================================== surfaces/height == */
console.log('\n== ground samples ==')
for (const [label, x, z] of [
  ['promenade', 46.3, -100],
  ['bridge deck', comp.BRIDGE[0], comp.BRIDGE[1]],
  ['bridge ramp mid', comp.BRIDGE[0], fs.BRIDGE_RAMP_FEET.south - 6],
  ['park spine', ...W(322.3, 1577)],
  ['park lawn', ...W(334, 1620)],
  ['sandpit', ...W(336, 1631)],
  ['open lawn by the tree', T[0], T[1] + 20],
]) {
  nav.groundAt(x, z, gs)
  console.log('  ' + label.padEnd(22) + ' y=' + f(gs.y) + ' ' + gs.surface.padEnd(7) +
    ' speed x' + f(gs.speedScale, 2) + (gs.onBridge ? ' [bridge]' : ''))
}

/* ========================================================= the bridge == */
console.log('\n== bridge ==')
{
  const B = fs.BRIDGE_NAV
  console.log('  deck y=' + B.deckY + '  halfWidth=' + B.halfWidth + '  halfLength=' + B.halfLength +
    '  rampLength=' + B.rampLength)
  console.log('  ramp feet: south z=' + f(fs.BRIDGE_RAMP_FEET.south, 2) + '  north z=' + f(fs.BRIDGE_RAMP_FEET.north, 2))
  console.log('  grade = 1 : ' + f(B.rampLength / B.deckY, 2) + '  (' + f(Math.atan2(B.deckY, B.rampLength) * 180 / Math.PI, 1) + ' deg)')

  // WALK IT. Start 6 m south of the south ramp foot, sprint north, 60 Hz.
  const speed = 5.4, dt = 1 / 60
  let x = B.x, z = fs.BRIDGE_RAMP_FEET.south + 6
  let maxStepUp = 0, prevY = 0, crossed = false, samples = []
  for (let frame = 0; frame < 900; frame += 1) {
    nav.move(x, z, 0, -speed * dt, R, mv)
    maxStepUp = Math.max(maxStepUp, Math.abs(mv.y - prevY))
    prevY = mv.y
    x = mv.x; z = mv.z
    if (frame % 30 === 0) samples.push(f(z, 1) + ':' + f(mv.y, 2))
    if (z < fs.BRIDGE_RAMP_FEET.north - 4) { crossed = true; break }
  }
  console.log('  walk north: ' + samples.join('  '))
  crossed ? ok('crossed the bridge end to end, final z=' + f(z, 2) + ' y=' + f(prevY, 2))
          : bad('did not cross: stopped at z=' + f(z, 2) + ' y=' + f(prevY, 2))
  maxStepUp < 0.05 ? ok('largest single-frame height change ' + f(maxStepUp * 100, 2) + ' cm')
                   : bad('height jumped ' + f(maxStepUp, 3) + ' m in one frame')

  // And back south again.
  let back = false
  for (let frame = 0; frame < 900; frame += 1) {
    nav.move(x, z, 0, speed * dt, R, mv)
    x = mv.x; z = mv.z
    if (z > fs.BRIDGE_RAMP_FEET.south + 4) { back = true; break }
  }
  back ? ok('walked back south off the bridge, z=' + f(z, 2)) : bad('could not get back, z=' + f(z, 2))

  // Try to walk off the side of the deck at full sprint.
  x = B.x; z = B.z
  let offDeck = false
  for (let frame = 0; frame < 240; frame += 1) {
    nav.move(x, z, speed * dt, 0, R, mv)
    x = mv.x; z = mv.z
    if (!mv.onBridge) offDeck = true
  }
  offDeck ? bad('walked off the deck into the channel at x=' + f(x, 2))
          : ok('held on the deck pushing east for 4 s, x=' + f(x, 3) + ' (rail at ' + f(B.x + B.halfWidth, 2) + ')')
}

/* ===================================================== ram everything == */
console.log('\n== deliberate collisions (sprint into every structure) ==')
{
  const speed = 5.4, dt = 1 / 60
  const targets = [
    ['rain tree trunk', T[0], T[1]],
    ['DJ rig deck', ...W(242.1, 1577)],
    ['speaker stack N', ...W(dz.SPEAKER_STACKS[0][0], dz.SPEAKER_STACKS[0][1])],
    ['barricade', ...W(244.6, 1577)],
    ['play fort', ...W(336.5, 1540.5)],
    ['big swings', ...W(331, 1518)],
    ['tall slide', ...W(341.5, 1523)],
    ['roundabout', ...W(342.5, 1557)],
    ['jungle gym', ...W(330.8, 1610)],
    ['park west wall', ...W(318, 1545)],
    ['park east fence', ...W(356, 1600)],
    ['park north wall', ...W(335, 1500)],
    ['canopy c1 posts', ...W(331, 1525)],
    ['park bench b09', ...W(334, 1578.5)],
    ['park lamp', ...W(320.6, 1552)],
    ['stall ring (east of trunk)', T[0] + 19, T[1]],
    ['channel shore', comp.BRIDGE[0] - 30, -173],
    ['promenade sea rail', 52, -60],
    ['bridge handrail', comp.BRIDGE[0] + 1.9, comp.BRIDGE[1]],
  ]
  let worstPen = 0, stuckCount = 0, pens = 0, recoveries = 0
  for (const [label, tx, tz] of targets) {
    let labelWorst = 0, labelStuck = 0
    for (let dir = 0; dir < 16; dir += 1) {
      const a = (dir / 16) * Math.PI * 2
      // Start 9 m out, aim dead at the target, hold the stick for 3 s.
      let x = tx + Math.cos(a) * 9
      let z = tz + Math.sin(a) * 9
      if (!nav.canStand(x, z, R)) continue
      const vx = -Math.cos(a) * speed, vz = -Math.sin(a) * speed
      let lastX = x, lastZ = z, still = 0
      for (let frame = 0; frame < 180; frame += 1) {
        nav.move(x, z, vx * dt, vz * dt, R, mv)
        if (!Number.isFinite(mv.x) || !Number.isFinite(mv.z) || !Number.isFinite(mv.y)) {
          bad(label + ' dir ' + dir + ': NaN position'); break
        }
        x = mv.x; z = mv.z
        if (mv.recovered) recoveries += 1
        // Hard check: never inside anything.
        const inside = nav.solidsNear(x, z, R - 1e-4)
        if (inside.length > 0) { pens += 1; labelWorst = Math.max(labelWorst, 1) }
        if (!nav.groundAt(x, z, gs).standable) { pens += 1 }
        if (Math.hypot(x - lastX, z - lastZ) < 1e-4) still += 1
        else still = 0
        lastX = x; lastZ = z
      }
      // Stuck = cannot move AT ALL afterwards: try eight escape directions.
      if (still > 30) {
        let escaped = false
        for (let e = 0; e < 8; e += 1) {
          const ea = (e / 8) * Math.PI * 2
          nav.move(x, z, Math.cos(ea) * 0.09, Math.sin(ea) * 0.09, R, mv)
          if (Math.hypot(mv.x - x, mv.z - z) > 0.02) { escaped = true; break }
        }
        if (!escaped) { labelStuck += 1; stuckCount += 1 }
      }
      worstPen = Math.max(worstPen, labelWorst)
    }
    const flag = labelWorst > 0 ? ' PENETRATED' : labelStuck > 0 ? ' STUCK' : ''
    if (flag) bad(label + flag)
  }
  pens === 0 ? ok('0 penetrations over ' + (targets.length * 16) + ' sprint impacts x 180 frames')
             : bad(pens + ' penetrations')
  stuckCount === 0 ? ok('0 stuck states') : bad(stuckCount + ' stuck states')
  console.log('  in-move recoveries triggered: ' + recoveries)
}

/* ============================================================== fuzz == */
console.log('\n== fuzz ==')
{
  let seed = 20261231
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
  const B = nav.bounds
  let placed = 0, pens = 0, offGround = 0, nans = 0, blocked = 0, recovered = 0
  let worstOverlap = 0
  const N = 60000
  for (let i = 0; i < N; i += 1) {
    let x = B.minX + rnd() * (B.maxX - B.minX)
    let z = B.minZ + rnd() * (B.maxZ - B.minZ)
    // Half the samples start on legal ground; half start anywhere at all,
    // including inside the fort, inside the rig and out in the channel.
    if (i % 2 === 0) {
      if (!nav.canStand(x, z, R)) continue
    }
    placed += 1
    const a = rnd() * Math.PI * 2
    // Speeds from a stroll to well past sprint, and occasional lag spikes.
    const speed = 0.5 + rnd() * 9
    const dt = rnd() < 0.05 ? 0.25 : 1 / 60
    const vx = Math.cos(a) * speed, vz = Math.sin(a) * speed
    for (let frame = 0; frame < 20; frame += 1) {
      nav.move(x, z, vx * dt, vz * dt, R, mv)
      if (!Number.isFinite(mv.x + mv.y + mv.z + mv.nx + mv.nz + mv.travelled)) { nans += 1; break }
      x = mv.x; z = mv.z
      if (mv.blocked) blocked += 1
      if (mv.recovered) { recovered += 1; continue }
      const hits = nav.solidsNear(x, z, R - 1e-4)
      if (hits.length > 0) {
        pens += 1
        worstOverlap = Math.max(worstOverlap, 1)
      }
      if (!nav.groundAt(x, z, gs).standable) offGround += 1
    }
  }
  console.log('  ' + placed + ' starts x 20 frames = ' + (placed * 20) + ' resolved moves')
  console.log('  blocked substeps ' + blocked + ', recoveries ' + recovered)
  nans === 0 ? ok('0 NaN results') : bad(nans + ' NaN results')
  pens === 0 ? ok('0 penetrations') : bad(pens + ' penetrations')
  offGround === 0 ? ok('0 frames standing on water or off the terrain') : bad(offGround + ' off-ground frames')
}

/* ========================================================== recovery == */
console.log('\n== recovery from inside geometry ==')
{
  const spots = [
    ['play fort core', ...W(336.5, 1540.5)],
    ['DJ rig deck', ...W(242.1, 1577)],
    ['rain tree trunk', T[0], T[1]],
    ['middle of the channel', comp.BRIDGE[0] + 60, -186],
    ['open backwaters', 200, 0],
    ['inside the park wall', ...W(318, 1545)],
    ['inside a stall', ...(() => { const s = solids.find((q) => q.tag === 'stall'); return [s.x, s.z] })()],
  ]
  for (const [label, x, z] of spots) {
    const out = { x: 0, z: 0 }
    const got = nav.recover(x, z, R, out)
    const dist = Math.hypot(out.x - x, out.z - z)
    const standable = nav.canStand(out.x, out.z, R)
    got && standable
      ? ok(label + ': out in ' + f(dist, 2) + ' m to (' + f(out.x, 1) + ', ' + f(out.z, 1) + ')')
      : bad(label + ': recover=' + got + ' standable=' + standable)
    // And confirm move() itself escapes without an explicit recover call.
    let px = x, pz = z, moved = 0
    for (let frame = 0; frame < 30; frame += 1) {
      nav.move(px, pz, 0.09, 0, R, mv)
      px = mv.x; pz = mv.z
    }
    moved = Math.hypot(px - x, pz - z)
    nav.canStand(px, pz, R)
      ? ok('  ...and move() alone escapes to standable ground in ' + f(moved, 2) + ' m')
      : bad('  ...move() alone left it un-standable at (' + f(px, 1) + ', ' + f(pz, 1) + ')')
  }
}

/* =========================================================== corners == */
console.log('\n== corner behaviour ==')
{
  const dt = 1 / 60, speed = 5.4
  // Walk at 45 degrees into a long straight wall: should keep ~cos(45) of speed.
  const wallZ = W(318, 1545)[1]
  let x = W(318, 1545)[0] - 3, z = wallZ
  let travelled = 0
  for (let i = 0; i < 120; i += 1) {
    const bx = x, bz = z
    nav.move(x, z, speed * dt * Math.SQRT1_2, speed * dt * Math.SQRT1_2, R, mv)
    x = mv.x; z = mv.z
    if (i > 40) travelled += Math.hypot(x - bx, z - bz)
  }
  const retained = travelled / (79 * speed * dt)
  console.log('  45 deg into the park wall: kept ' + f(retained * 100, 1) + '% of speed (ideal 70.7%)')
  retained > 0.6 && retained < 0.78 ? ok('slides along the wall') : bad('speed retention ' + f(retained, 3))

  // Now drive straight into the park's north-west corner, where two walls meet.
  const c = W(318, 1500)
  x = c[0] + 6; z = c[1] + 6
  let settled = null
  for (let i = 0; i < 240; i += 1) {
    nav.move(x, z, -speed * dt * Math.SQRT1_2, -speed * dt * Math.SQRT1_2, R, mv)
    const step = Math.hypot(mv.x - x, mv.z - z)
    x = mv.x; z = mv.z
    if (i > 120 && step < 1e-3 && settled === null) settled = i
  }
  const dxw = x - c[0], dzw = z - c[1]
  console.log('  into the NW corner: rests at (+' + f(dxw, 3) + ', +' + f(dzw, 3) + ') m from the corner, settled frame ' + settled)
  dxw > 0.3 && dzw > 0.3 && dxw < 1.0 && dzw < 1.0
    ? ok('wedges into the corner without jitter and without penetrating')
    : bad('corner rest position looks wrong')
  // Jitter check: is it actually still, or oscillating?
  const jx = [], jz = []
  for (let i = 0; i < 20; i += 1) {
    nav.move(x, z, -speed * dt * Math.SQRT1_2, -speed * dt * Math.SQRT1_2, R, mv)
    x = mv.x; z = mv.z
    jx.push(x); jz.push(z)
  }
  const spread = Math.max(...jx) - Math.min(...jx) + Math.max(...jz) - Math.min(...jz)
  spread < 1e-3 ? ok('no jitter: 20 frames of held input move it ' + f(spread * 1000, 3) + ' mm')
                : bad('jitters ' + f(spread * 1000, 2) + ' mm in the corner')
}

/* ====================================================== reachability == */
console.log('\n== reachable world (flood from the spawn) ==')
{
  const STEP = 0.5
  const B = nav.bounds
  const w = Math.floor((B.maxX - B.minX) / STEP)
  const h = Math.floor((B.maxZ - B.minZ) / STEP)
  const seen = new Uint8Array(w * h)
  const qx = new Int32Array(w * h)
  const qz = new Int32Array(w * h)
  const px = (i) => B.minX + (i + 0.5) * STEP
  const pz = (j) => B.minZ + (j + 0.5) * STEP
  const si = Math.floor((T[0] - B.minX) / STEP)
  const sj = Math.floor((T[1] + 44 - B.minZ) / STEP)
  let head = 0, tail = 0
  seen[sj * w + si] = 1; qx[tail] = si; qz[tail] = sj; tail += 1
  let open = 0
  while (head < tail) {
    const i = qx[head], j = qz[head]; head += 1
    open += 1
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di, nj = j + dj
      if (ni < 0 || nj < 0 || ni >= w || nj >= h) continue
      const k = nj * w + ni
      if (seen[k]) continue
      seen[k] = 1
      if (nav.canStand(px(ni), pz(nj), R)) { qx[tail] = ni; qz[tail] = nj; tail += 1 }
    }
  }
  console.log('  reachable from the spawn: ' + (open * STEP * STEP).toFixed(0) + ' m2 of ' +
    ((B.maxX - B.minX) * (B.maxZ - B.minZ)).toFixed(0) + ' m2 inside the bounds')
  const reach = (label, x, z) => {
    const i = Math.floor((x - B.minX) / STEP), j = Math.floor((z - B.minZ) / STEP)
    const got = i >= 0 && j >= 0 && i < w && j < h && seen[j * w + i] === 1 && nav.canStand(x, z, R)
    got ? ok('reachable: ' + label) : bad('NOT reachable from the spawn: ' + label)
  }
  reach('dance floor centre', ...W(dz.DANCE_ZONE_CENTRE[0], dz.DANCE_ZONE_CENTRE[1]))
  reach('stall ring, west of the tree', T[0] - 19, T[1])
  reach('park main gate', ...W(316, 1577))
  reach('park spine walk', ...W(322.3, 1577))
  reach('park south lawn (sandpit)', ...W(336, 1631))
  reach('play fort approach', ...W(330, 1541))
  reach('promenade at z=-100', 46.3, -100)
  reach('promenade at z=+100', 50.5, 100)
  reach('bridge south ramp foot', comp.BRIDGE[0], fs.BRIDGE_RAMP_FEET.south - 0.5)
  reach('bridge deck centre', comp.BRIDGE[0], comp.BRIDGE[1])
  reach('north bank, past the bridge', comp.BRIDGE[0], fs.BRIDGE_RAMP_FEET.north - 2)
}

console.log('\n' + (fails === 0 ? 'ALL CHECKS PASSED' : fails + ' CHECK(S) FAILED'))
process.exitCode = fails === 0 ? 0 : 1
