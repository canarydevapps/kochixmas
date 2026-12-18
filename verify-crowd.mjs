/**
 * NUMERIC CHECK FOR THE CROWD: where people are, what they stand on, and what
 * they cost.
 *
 *   node verify-crowd.mjs            # the shipping seed and four others
 *   node verify-crowd.mjs --quiet    # exit code only
 *
 * WHY THIS IS A SCRIPT AND NOT A COMMENT. This module's head-count has been
 * wrong in writing twice: a comment claiming "about six agents in the stalls"
 * described a seed on which the real number was zero, and the renderer's budget
 * note claimed 945 triangles a person against a measured 985. Every figure in
 * the report this prints is computed from the code that ships — the real
 * geometry, the real placement, the real stepping — at the seed the scene
 * actually builds with.
 *
 * It runs under `jiti` with JSX parsing on, which is what lets it reach the
 * whole crowd (`promenade.ts` pulls the walkway's corridor out of a `.tsx`).
 * Everything it asserts about lives in `.ts` modules regardless, so the
 * arithmetic can be read without a renderer.
 */

import { createJiti } from 'jiti'

const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true })

const behaviours = await jiti.import('./src/world/crowd/behaviours.ts')
const sites = await jiti.import('./src/world/crowd/sites.ts')
const lod = await jiti.import('./src/world/crowd/lod.ts')
const geometry = await jiti.import('./src/world/crowd/geometry.ts')
const promenade = await jiti.import('./src/world/crowd/promenade.ts')
const composition = await jiti.import('./src/world/marine/composition.ts')
const danceZone = await jiti.import('./src/world/veli/dj/danceZone.ts')
const park = await jiti.import('./src/world/veli/park/playZones.ts')
const parkSite = await jiti.import('./src/world/veli/park/site.ts')
const navigation = await jiti.import('./src/world/navigation/festivalSolids.ts')

const quiet = process.argv.includes('--quiet')
const failures = []
const notes = []

function check(ok, message) {
  if (!ok) failures.push(message)
  return ok
}

function say(line) {
  if (!quiet) console.log(line)
}

/* -------------------------------------------------------------------------- */
/* The world as the scene builds it                                             */
/* -------------------------------------------------------------------------- */

/** `Scene.tsx` mounts `<Crowd center={WORLD_CENTER} />`, which is this. */
const CENTER = [composition.TREE[0], composition.TREE[1]]
/** `crowd/index.ts`'s DEFAULT_COUNT, and `createCrowd`'s own default seed. */
const SHIPPING = { count: 880, seed: 8311 }
const SEEDS = [SHIPPING.seed, 1, 17, 4242, 90210]

function build(seed) {
  return behaviours.createCrowd({
    count: SHIPPING.count,
    centerX: CENTER[0],
    centerZ: CENTER[1],
    seed,
  })
}

/* -------------------------------------------------------------------------- */
/* Classifying people by area                                                   */
/* -------------------------------------------------------------------------- */

const path = promenade.promenadePath()
const window = promenade.promenadeFlowWindow(path)
const projection = promenade.createPromenadeProjection()

function areaOf(world, agent) {
  const lx = agent.x - world.offsetX
  const lz = agent.z - world.offsetZ
  promenade.projectOntoPromenade(path, agent.x, agent.z, projection, path.limit + 2)
  const onPath = projection.off <= path.limit + 0.9
  return sites.classifyArea(agent.x, agent.z, parkSite.TREE.x + world.offsetX, parkSite.TREE.z + world.offsetZ, {
    onDanceFloor: danceZone.isOnDanceFloor(lx, lz),
    inPark: park.isInsidePark(lx, lz),
    promenadeU: onPath ? projection.u : null,
    promenadeS: onPath ? projection.s : 0,
    promenadeSpan: window.to,
  })
}

function population(world) {
  const counts = Object.create(null)
  for (const name of sites.AREA_NAMES) counts[name] = 0
  for (const agent of world.agents) counts[areaOf(world, agent)]++
  return counts
}

/* -------------------------------------------------------------------------- */
/* 1. Nobody in the water, nobody off the terrain, everybody at the right height */
/* -------------------------------------------------------------------------- */

/**
 * A carried child's root is their parent's shoulder, so their `groundY` is
 * deliberately not a ground height at all.
 */
function standingAgents(world) {
  return world.agents.filter((agent) => agent.rideOf < 0)
}

function auditSurfaces(world, label) {
  let offSurface = 0
  let wrongHeight = 0
  const examples = []
  for (const agent of standingAgents(world)) {
    const surface = sites.standingSurfaceY(agent.x, agent.z)
    const zone = world.groups[agent.group].zone
    if (surface === null) {
      offSurface++
      if (examples.length < 4) {
        examples.push(
          `${zone} at (${agent.x.toFixed(1)}, ${agent.z.toFixed(1)}) has no surface` +
            `${navigation.inWater(agent.x, agent.z) ? ' — in the water' : ' — off the terrain'}`,
        )
      }
      continue
    }
    if (Math.abs(surface - agent.groundY) > 1e-6) {
      wrongHeight++
      if (examples.length < 4) {
        examples.push(
          `${zone} at (${agent.x.toFixed(1)}, ${agent.z.toFixed(1)}) stands at ` +
            `${agent.groundY.toFixed(3)} on a surface of ${surface.toFixed(3)}`,
        )
      }
    }
  }
  check(offSurface === 0, `${label}: ${offSurface} agents off any standing surface. ${examples.join('; ')}`)
  check(
    wrongHeight === 0,
    `${label}: ${wrongHeight} agents at the wrong height for the surface under them. ${examples.join('; ')}`,
  )
  return { offSurface, wrongHeight }
}

/* -------------------------------------------------------------------------- */
/* 2. Nobody standing inside anybody else                                       */
/* -------------------------------------------------------------------------- */

/**
 * Closest pair among the visible crowd, on a 1 m grid so it is O(n) rather than
 * O(n^2) over 880 people on every sampled frame.
 */
function closestPair(world) {
  const cell = new Map()
  const key = (cx, cz) => cx * 100003 + cz
  const live = []
  for (const agent of world.agents) {
    if (!agent.visible || agent.rideOf >= 0) continue
    live.push(agent)
  }
  for (let i = 0; i < live.length; i++) {
    const agent = live[i]
    const k = key(Math.floor(agent.x), Math.floor(agent.z))
    const bucket = cell.get(k)
    if (bucket) bucket.push(i)
    else cell.set(k, [i])
  }
  // STRANGERS AND GROUP-MATES ARE DIFFERENT QUESTIONS. Two members of one
  // family stand 0.52 m apart by design and a dance floor is a crush; two
  // people who have never met standing in the same place is a bug. Both are
  // tracked, with different thresholds.
  let best = Infinity
  let pair = null
  let bestMate = Infinity
  let mates = null
  for (let i = 0; i < live.length; i++) {
    const a = live[i]
    const cx = Math.floor(a.x)
    const cz = Math.floor(a.z)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const bucket = cell.get(key(cx + dx, cz + dz))
        if (!bucket) continue
        for (const j of bucket) {
          if (j <= i) continue
          const b = live[j]
          // Two people on different decks are not in each other, whatever the
          // plan view says: the jetty pontoon is 1.55 m below its own deck.
          if (Math.abs(a.groundY - b.groundY) > 0.9) continue
          const d = Math.hypot(a.x - b.x, a.z - b.z)
          if (a.group === b.group) {
            if (d < bestMate) {
              bestMate = d
              mates = [a, b]
            }
          } else if (d < best) {
            best = d
            pair = [a, b]
          }
        }
      }
    }
  }
  return { distance: best, pair, mateDistance: bestMate, mates }
}

/* -------------------------------------------------------------------------- */
/* 3. What a camera draws                                                       */
/* -------------------------------------------------------------------------- */

function countable(world) {
  return world.agents
    .filter((agent) => agent.rideOf < 0)
    .map((agent) => {
      const look = agent.person.look
      return {
        x: agent.x,
        z: agent.z,
        groundY: agent.groundY,
        halfHeight: agent.person.body.height * 0.5,
        visible: agent.visible,
        worn: {
          skirt: look.skirt !== null,
          cap: look.hasCap,
          glasses: look.hasGlasses,
          prop: look.prop !== 'none',
          spark: look.prop === 'phone' || look.prop === 'sparkler',
        },
      }
    })
}

/** The same crowd with the part LOD switched off: every drawn person at full. */
function countTrianglesFlat(people, camera) {
  let drawn = 0
  let triangles = 0
  const cullSq = lod.LOD_CULL * lod.LOD_CULL
  for (const person of people) {
    if (!person.visible) continue
    const dx = person.x - camera.x
    const dy = person.groundY + person.halfHeight - camera.y
    const dz = person.z - camera.z
    if (dx * dx + dy * dy + dz * dz > cullSq) continue
    drawn++
    triangles += lod.personTriangles(0, person.worn)
  }
  return { drawn, triangles }
}

const CAMERAS = [
  { name: 'orbit framing shot [38,88,52]', at: { x: 38, y: 88, z: 52 } },
  { name: 'on the ground at the tree', at: { x: -22, y: 2.5, z: -41 } },
  { name: 'on the promenade by the jetty', at: { x: 58, y: 2.5, z: 34 } },
  { name: 'on the bridge, mid-span', at: { x: 46, y: navigation.BRIDGE_NAV.deckY + 2.5, z: -158 } },
]

/* -------------------------------------------------------------------------- */
/* Run                                                                          */
/* -------------------------------------------------------------------------- */

say('======================================================================')
say('CROWD CHECK — composition as built')
say('======================================================================')
say(
  `terrain square x ${navigation.LAND_SQUARE.minX}..${navigation.LAND_SQUARE.maxX}, ` +
    `z ${navigation.LAND_SQUARE.minZ}..${navigation.LAND_SQUARE.maxZ}`,
)
say(
  `bridge deck y ${navigation.BRIDGE_NAV.deckY}, corridor x ` +
    `${(navigation.BRIDGE_NAV.x - navigation.BRIDGE_NAV.halfWidth).toFixed(2)}..` +
    `${(navigation.BRIDGE_NAV.x + navigation.BRIDGE_NAV.halfWidth).toFixed(2)}, ` +
    `ramp feet z ${navigation.BRIDGE_APPROACH_FEET.north.toFixed(2)}..${navigation.BRIDGE_APPROACH_FEET.south.toFixed(2)}`,
)
say(`jetty deck y ${navigation.JETTY_NAV.deckY}, ${navigation.JETTY_NAV.length} m from (${navigation.JETTY_NAV.x}, ${navigation.JETTY_NAV.z})`)
say(`promenade ${path.length.toFixed(1)} m, usable window ${window.from.toFixed(1)}..${window.to.toFixed(1)} m`)

/* ---- the geometry budget, measured ------------------------------------- */
say('')
say('--- triangles per part, from the built geometry -----------------------')
let perPerson = 0
for (const key of Object.keys(geometry.PART_TRIANGLES)) {
  const each = geometry.PART_TRIANGLES[key]
  const copies = geometry.PART_INSTANCES[key]
  perPerson += each * copies
  say(`  ${key.padEnd(9)} ${String(each).padStart(4)} x ${copies} = ${String(each * copies).padStart(4)}`)
}
say(`  every part, every accessory: ${perPerson}`)
say(`  body only, per detail level: ${lod.BODY_TRIANGLES.join(' / ')} (bands ${lod.DETAIL_BANDS.join(' / ')} m)`)
check(
  lod.BODY_TRIANGLES[0] > lod.BODY_TRIANGLES[1] &&
    lod.BODY_TRIANGLES[1] > lod.BODY_TRIANGLES[2] &&
    lod.BODY_TRIANGLES[2] > lod.BODY_TRIANGLES[3],
  'detail levels do not get cheaper as they get further away',
)
check(
  lod.drawsPart('torso', 3) && lod.drawsPart('head', 3) && lod.drawsPart('thigh', 3),
  'the furthest detail level has lost part of the silhouette (torso, head or legs)',
)

/* ---- per seed ----------------------------------------------------------- */
const populations = []
for (const seed of SEEDS) {
  const label = seed === SHIPPING.seed ? `seed ${seed} (SHIPPING)` : `seed ${seed}`
  const world = build(seed)
  world.phase = 0.55
  world.density = 1

  const atBuild = auditSurfaces(world, `${label} at build`)

  // Two simulated minutes, sampled twice a second. Stepping is what moves
  // people into places placement never put them.
  const frames = 60 * 120
  let stepOffSurface = 0
  let stepWrongHeight = 0
  let tightest = Infinity
  let tightestWhere = ''
  let tightestMate = Infinity
  let tightestMateWhere = ''
  for (let frame = 0; frame < frames; frame++) {
    behaviours.stepCrowd(world, 1 / 60)
    if (frame % 30 !== 0) continue
    const audit = auditSurfaces(world, `${label} at frame ${frame}`)
    stepOffSurface += audit.offSurface
    stepWrongHeight += audit.wrongHeight
    const near = closestPair(world)
    if (near.distance < tightest) {
      tightest = near.distance
      tightestWhere = near.pair
        ? `${world.groups[near.pair[0].group].zone}/${world.groups[near.pair[1].group].zone} at ` +
          `(${near.pair[0].x.toFixed(1)}, ${near.pair[0].z.toFixed(1)})`
        : ''
    }
    if (near.mateDistance < tightestMate) {
      tightestMate = near.mateDistance
      tightestMateWhere = near.mates
        ? `${world.groups[near.mates[0].group].zone} at ` +
          `(${near.mates[0].x.toFixed(1)}, ${near.mates[0].z.toFixed(1)})`
        : ''
    }
  }

  const counts = population(world)
  populations.push({ seed, counts })

  say('')
  say(`--- ${label} ------------------------------------------------`)
  say(`  agents ${world.agents.length} in ${world.groups.length} groups`)
  const byZone = Object.create(null)
  for (const group of world.groups) {
    byZone[group.zone] = (byZone[group.zone] ?? 0) + group.members.length
  }
  say(`  by zone:  ${Object.entries(byZone).map(([k, v]) => `${k} ${v}`).join(', ')}`)
  say(`  by area:  ${sites.AREA_NAMES.map((name) => `${name} ${counts[name]}`).join(', ')}`)
  say(
    `  surfaces: ${atBuild.offSurface + stepOffSurface} off-surface, ` +
      `${atBuild.wrongHeight + stepWrongHeight} wrong-height over ${frames} frames`,
  )
  say(`  closest strangers:  ${tightest.toFixed(3)} m  ${tightestWhere}`)
  say(`  closest group-mates: ${tightestMate.toFixed(3)} m  ${tightestMateWhere}`)

  for (const area of sites.POPULATED_AREAS) {
    check(counts[area] > 0, `${label}: nobody at all in ${area}`)
  }
  // Two people cannot share a body. The dance floor is a crush by design and
  // relaxes to 0.52 m, so anything above 0.3 m is a crowd and anything below it
  // is a bug.
  check(tightest > 0.3, `${label}: two strangers only ${tightest.toFixed(3)} m apart — ${tightestWhere}`)
  check(
    tightestMate > 0.25,
    `${label}: two members of one group only ${tightestMate.toFixed(3)} m apart — ${tightestMateWhere}`,
  )

  if (seed === SHIPPING.seed) {
    say('')
    say('--- what a camera draws, at the shipping seed ------------------------')
    const people = countable(world)
    for (const camera of CAMERAS) {
      const withLod = lod.countTriangles(people, camera.at)
      const flat = countTrianglesFlat(people, camera.at)
      const saved = flat.triangles - withLod.triangles
      say(
        `  ${camera.name.padEnd(30)} ${String(withLod.drawn).padStart(3)} drawn  ` +
          `${String(withLod.triangles).padStart(7)} tris  ` +
          `(was ${String(flat.triangles).padStart(7)}, saved ${((saved / flat.triangles) * 100).toFixed(1)}%)  ` +
          `detail split ${withLod.byDetail.join('/')}`,
      )
      check(
        withLod.triangles <= flat.triangles,
        `${camera.name}: part LOD made the crowd more expensive, not less`,
      )
      notes.push({ camera: camera.name, drawn: withLod.drawn, lod: withLod.triangles, flat: flat.triangles })
    }
  }
}

/* ---- areas that must never be empty, across every seed ------------------ */
say('')
say('--- every area, every seed -------------------------------------------')
for (const area of sites.AREA_NAMES) {
  const row = populations.map((p) => p.counts[area])
  say(`  ${area.padEnd(16)} ${row.map((n) => String(n).padStart(4)).join(' ')}`)
}

say('')
if (failures.length === 0) {
  say(`PASS — ${SEEDS.length} seeds, every area populated, nobody in the water.`)
  process.exit(0)
}
console.error(`FAIL — ${failures.length} problem(s):`)
for (const failure of failures) console.error(`  - ${failure}`)
process.exit(1)
