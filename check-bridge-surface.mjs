/**
 * Does the bridge a visitor WALKS sit where the bridge a visitor SEES is?
 *
 * The pedestrian contract lives in `navigation/festivalSolids.ts`
 * (`bridgeHeightAt`) and the geometry lives in `marine/bridge`. Nothing in the
 * type system or the unit suite relates the two, and for as long as that was
 * true they disagreed by the whole deck height: navigation walked people 2.4 m
 * over a deck that was drawn flush with the promenade, and there was no drawn
 * approach at all.
 *
 * So this samples the REAL SURFACE — the merged deck geometry, mounted exactly
 * as `Scene.tsx` mounts it (turned a quarter turn, origin at the waterline) and
 * raycast straight down from above, which is what the player's feet are doing —
 * against `bridgeHeightAt` over the whole corridor: both approaches, both
 * deck/approach joins, both feet, the full clear width.
 *
 *   node check-bridge-surface.mjs
 *
 * Nothing here is imported by the app. `jiti` only resolves from inside the
 * project and cannot parse .tsx, so this stays at the root and imports .ts.
 */
import { createJiti } from 'jiti'
import { Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three'

/*
 * `navigation/festivalSolids.ts` pulls `stallSites` from the shops barrel, and
 * that barrel re-exports a .tsx component jiti cannot parse. `stallSites`
 * itself lives in a plain .ts module, so the barrel is aliased straight to it:
 * the contract under test is reached without dragging a React component into
 * Node. Nothing else in the graph is a component.
 */
const jiti = createJiti(import.meta.url, {
  interopDefault: true,
  alias: {
    '../shops': new URL('./src/world/shops/stallLayout.ts', import.meta.url).pathname.slice(1),
  },
})

const bridge = await jiti.import('./src/world/marine/bridge/bridgeGeometry.ts')
const nav = await jiti.import('./src/world/navigation/festivalSolids.ts')
const composition = await jiti.import('./src/world/marine/composition.ts')

const { BRIDGE_NAV, BRIDGE_APPROACH_FEET, bridgeHeightAt } = nav
const { BRIDGE } = composition

/* --- the mount, mirrored from Scene.tsx ---------------------------------- *
 * <group position={[BRIDGE[0], -2.4, BRIDGE[1]]} rotation={[0, Math.PI/2, 0]}>
 * Mirrored rather than imported because a component's props cannot be, and
 * asserted against the file so it cannot drift silently.                     */
const sceneSource = await import('node:fs').then((fs) =>
  fs.readFileSync('src/world/Scene.tsx', 'utf8'),
)
const mountMatch = sceneSource.match(
  /position=\{\[BRIDGE\[0\],\s*(-?[\d.]+),\s*BRIDGE\[1\]\]\}\s*rotation=\{\[0,\s*Math\.PI\s*\/\s*2,\s*0\]\}/,
)
if (!mountMatch) throw new Error('Scene.tsx no longer mounts the bridge the way this check assumes')
const MOUNT_Y = Number(mountMatch[1])
const YAW = Math.PI / 2

const dims = bridge.resolveDims()
const deck = bridge.buildDeckGeometry(dims)
const steel = bridge.buildSteelGeometry(dims)
const glow = bridge.buildGlowGeometry(dims)
const bulbs = bridge.buildLightPoints(dims)

const mesh = new Mesh(deck, new MeshBasicMaterial())
mesh.position.set(BRIDGE[0], MOUNT_Y, BRIDGE[1])
mesh.rotation.y = YAW
mesh.updateMatrixWorld(true)

const raycaster = new Raycaster()
const down = new Vector3(0, -1, 0)

/**
 * World y of the drawn walking surface under (x, z), or null if nothing is.
 *
 * Sampled over a 8 cm patch and taken at its HIGHEST, because the paving is
 * laid in bays with a 2 cm joint between them and a single ray dropped into a
 * joint reports the plate 5.5 cm below the surface. A joint 2 cm across is not
 * a hole a foot falls into; what a foot stands on is the bay either side of it.
 */
function drawnSurfaceY(x, z) {
  let best = null
  for (const ox of [-0.04, 0, 0.04]) {
    for (const oz of [-0.04, 0, 0.04]) {
      raycaster.set(new Vector3(x + ox, MOUNT_Y + 40, z + oz), down)
      const hits = raycaster.intersectObject(mesh, false)
      if (hits.length > 0 && (best === null || hits[0].point.y > best)) best = hits[0].point.y
    }
  }
  return best
}

/* --- sample the whole corridor ------------------------------------------- */

const halfWidth = BRIDGE_NAV.halfWidth
const samples = []
// Along: every 5 cm from one foot to the other, plus the four joins exactly.
const zStart = BRIDGE_APPROACH_FEET.north
const zEnd = BRIDGE_APPROACH_FEET.south
for (let z = zStart; z <= zEnd + 1e-9; z += 0.05) samples.push(z)
for (const z of [
  zStart,
  zEnd,
  BRIDGE_NAV.z - BRIDGE_NAV.halfLength,
  BRIDGE_NAV.z + BRIDGE_NAV.halfLength,
  BRIDGE_NAV.z,
]) {
  samples.push(z, z - 1e-4, z + 1e-4)
}

const across = []
for (let u = -1; u <= 1 + 1e-9; u += 0.1) across.push(u * halfWidth)
across.push(-halfWidth, halfWidth, 0)

let worst = 0
let worstAt = null
let missing = 0
let missingAt = null
let checked = 0

for (const z of samples) {
  for (const dx of across) {
    const x = BRIDGE_NAV.x + dx
    const walked = bridgeHeightAt(x, z)
    if (walked === null) continue // outside the corridor: not this check's business
    checked += 1
    const drawn = drawnSurfaceY(x, z)
    if (drawn === null) {
      missing += 1
      if (missingAt === null) missingAt = { x, z, walked }
      continue
    }
    const error = Math.abs(drawn - walked)
    if (error > worst) {
      worst = error
      worstAt = { x, z, walked, drawn }
    }
  }
}

/* --- is the clear width actually clear? ---------------------------------- *
 * The module promises "nothing of this module's stands on it". The parapet is
 * the thing most likely to break that promise, since it was just extended over
 * 24 m of new approach.                                                      */

const clearHalf = bridge.DEFAULT_WALKABLE_WIDTH / 2
let intrusions = 0
let worstIntrusion = 0
for (const geometry of [steel, deck, glow]) {
  const pos = geometry.getAttribute('position').array
  for (let i = 0; i < pos.length; i += 3) {
    const surface = bridge.bridgeSurfaceY(dims, pos[i])
    if (surface === null) continue
    // Between the paving and head height only: the arch, its bracing and the
    // crown beacon all cross the deck's centreline 20 m up, and nobody walks
    // into those.
    if (pos[i + 1] <= surface + 1e-6 || pos[i + 1] > surface + 2.2) continue
    const inside = clearHalf - Math.abs(pos[i + 2])
    if (inside > 1e-6) {
      intrusions += 1
      worstIntrusion = Math.max(worstIntrusion, inside)
    }
  }
}

/* --- does the drawn parapet end where the solid one does? ---------------- */

const drawnRailEndZ = BRIDGE_NAV.z - bridge.railRunHalfLength(dims)
const solidRailEndZ = BRIDGE_APPROACH_FEET.north + 1.5

/* --- is there a drawn rail exactly where a body is stopped? --------------- *
 * The gate the overlook's benches are reached through is cut out of the SOLID
 * railing by `railRuns` and out of the DRAWN railing by `approachParapetRuns`.
 * Those are two different code paths in two different frames, so this casts a
 * ray ACROSS the corridor at handrail height — which is what a shoulder does —
 * and checks that steel is there at every z navigation stops a body, and at no
 * z it does not.                                                             */

const overlook = await jiti.import('./src/world/marine/overlook/site.ts')
const railMesh = new Mesh(steel, new MeshBasicMaterial())
railMesh.position.set(BRIDGE[0], MOUNT_Y, BRIDGE[1])
railMesh.rotation.y = YAW
railMesh.updateMatrixWorld(true)

const solidRuns = overlook.railRuns(BRIDGE_NAV, solidRailEndZ, BRIDGE_APPROACH_FEET.south - 1.5)
const inSolidRail = (z) => solidRuns.some(([a, b]) => z > a + 0.12 && z < b - 0.12)
const inSolidGap = (z) => !solidRuns.some(([a, b]) => z > a - 0.12 && z < b + 0.12)

/** Is a drawn rail in the way, crossing the corridor at `z` on `side`? */
function drawnRailAt(z, side) {
  const surface = bridgeHeightAt(BRIDGE_NAV.x, z) ?? 0
  const dir = new Vector3(side, 0, 0)
  for (const h of [0.3, 0.58, 0.86, 1.12]) {
    raycaster.set(new Vector3(BRIDGE_NAV.x, surface + h, z), dir)
    raycaster.far = BRIDGE_NAV.halfWidth + 0.6
    const hits = raycaster.intersectObject(railMesh, false)
    raycaster.far = Infinity
    if (hits.length > 0) return true
  }
  return false
}

let railMissing = 0
let railExtra = 0
let railChecked = 0
let railFault = ''
for (let z = solidRailEndZ; z <= BRIDGE_APPROACH_FEET.south - 1.5; z += 0.1) {
  for (const side of [1, -1]) {
    const drawn = drawnRailAt(z, side)
    if (inSolidRail(z)) {
      railChecked += 1
      if (!drawn) {
        railMissing += 1
        if (railFault === '') railFault = `stopped but nothing drawn at z ${z.toFixed(2)}`
      }
    } else if (inSolidGap(z)) {
      railChecked += 1
      if (drawn) {
        railExtra += 1
        if (railFault === '') railFault = `drawn but nothing stops you at z ${z.toFixed(2)}`
      }
    }
  }
}

/* --- cost ---------------------------------------------------------------- */

const tris = (g) => (g.index ? g.index.count / 3 : g.getAttribute('position').count / 3)
const total = tris(steel) + tris(deck) + tris(glow)

console.log('mount             ', `[${BRIDGE[0]}, ${MOUNT_Y}, ${BRIDGE[1]}] yaw ${YAW.toFixed(4)}`)
console.log('corridor          ', `z ${zStart.toFixed(2)} .. ${zEnd.toFixed(2)}, x +/-${halfWidth}`)
console.log('samples compared  ', checked)
console.log('no drawn surface  ', missing, missingAt ? JSON.stringify(missingAt) : '')
console.log('MAX DISAGREEMENT  ', `${worst.toFixed(6)} m`, worstAt ? JSON.stringify(worstAt) : '')
console.log(
  'in the clear width',
  `${intrusions} vertices`,
  intrusions > 0 ? `worst ${worstIntrusion.toFixed(3)} m inboard` : '',
)
console.log(
  'parapet end, world z',
  `drawn ${drawnRailEndZ.toFixed(3)}  solid ${solidRailEndZ.toFixed(3)}`,
  `delta ${Math.abs(drawnRailEndZ - solidRailEndZ).toFixed(6)} m`,
)
console.log(
  'parapet vs colliders',
  `${railChecked} crossings | ${railMissing} stopped-but-undrawn | ${railExtra} drawn-but-open`,
  railFault,
)
console.log('  solid rail runs   ', solidRuns.map(([a, b]) => `${a.toFixed(2)}..${b.toFixed(2)}`).join('  '))
console.log('')
console.log('triangles  steel  ', tris(steel))
console.log('triangles  deck   ', tris(deck))
console.log('triangles  glow   ', tris(glow))
console.log('triangles  total  ', total)
console.log('light points      ', bulbs.getAttribute('position').count)
console.log('vertices   steel  ', steel.getAttribute('position').count)
console.log('vertices   deck   ', deck.getAttribute('position').count)
console.log('vertices   glow   ', glow.getAttribute('position').count)

/* --- the arch's own smoothness, which is the other half of the job -------- */

{
  const p = (t) => bridge.archPoint(dims, t, 1, new Vector3())

  /**
   * Worst sagitta: how far the drawn polyline stands off the true curve. The
   * curve is sampled 400x finer than the stations and every fine point is
   * measured to its chord, so this is the faceting itself rather than a
   * proxy for it.
   */
  function facets(ts) {
    let maxSag = 0
    let maxArc = 0
    let maxTurn = 0
    for (let i = 0; i + 1 < ts.length; i++) {
      const a = p(ts[i])
      const b = p(ts[i + 1])
      maxArc = Math.max(maxArc, a.distanceTo(b))
      const ab = new Vector3().subVectors(b, a)
      const len2 = ab.lengthSq()
      for (let k = 1; k < 400; k++) {
        const c = p(ts[i] + ((ts[i + 1] - ts[i]) * k) / 400)
        const u = new Vector3().subVectors(c, a)
        const proj = ab.clone().multiplyScalar(u.dot(ab) / len2)
        maxSag = Math.max(maxSag, u.sub(proj).length())
      }
      if (i + 2 < ts.length) {
        const c = p(ts[i + 2])
        const u = new Vector3().subVectors(b, a).normalize()
        const v = new Vector3().subVectors(c, b).normalize()
        maxTurn = Math.max(maxTurn, Math.acos(Math.min(1, u.dot(v))))
      }
    }
    return { maxSag, maxArc, maxTurn }
  }

  const now = facets(bridge.ribCurveStations(56, dims))
  const was = facets(bridge.ribStations(56))
  console.log('')
  for (const [label, m] of [
    ['rib facets, now  ', now],
    ['rib facets, was  ', was],
  ]) {
    console.log(
      label,
      `off-curve ${(m.maxSag * 1000).toFixed(1)} mm`,
      `| worst chord ${m.maxArc.toFixed(2)} m`,
      `| worst turn ${((m.maxTurn * 180) / Math.PI).toFixed(2)} deg`,
    )
  }
  // And the section, which is the faceting that actually reaches the eye.
  const r = bridge.RIB_RADIUS_SPRINGING
  for (const n of [8, 12]) {
    console.log(
      `rib section at ${n}  `,
      `silhouette flats ${((r * (1 - Math.cos(Math.PI / n))) * 1000).toFixed(1)} mm`,
    )
  }
}

process.exitCode =
  worst < 0.01 && missing === 0 && intrusions === 0 && railMissing === 0 && railExtra === 0
    ? 0
    : 1
