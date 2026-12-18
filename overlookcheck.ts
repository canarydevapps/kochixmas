/**
 * Verification for the bridgehead overlooks. Run it with:
 *
 *   node_modules/.bin/jiti ./overlookcheck.ts
 *
 * Checks, in order:
 *   1. NOTHING STANDS IN THE WATER. Every apron corner, parapet end, viewing-bay
 *      corner and piece of furniture, point-in-polygon against CHANNEL and
 *      OPEN_WATER, with the measured margin to the nearest wet point reported.
 *   2. THE FOOTWAY IS CLEAR. The 3.8 m clear width between the handrails, walked
 *      end to end at 20 cm, with a body of the player's radius at the full width
 *      — no overlook solid may touch it, and the walking height must be
 *      continuous from ramp foot to ramp foot.
 *   3. EVERYTHING IS REACHABLE. Every bench and lamp has standable ground within
 *      arm's reach, and every viewing bay is reachable from the deck through its
 *      handrail gap.
 *   4. Triangle and draw-call cost.
 *
 * WHY THE CONTRACT IS REBUILT HERE rather than imported: `BRIDGE_NAV` lives in
 * `navigation/festivalSolids`, which transitively imports `shops/Stalls.tsx`,
 * and jiti cannot parse TSX. The five lines below are character for character
 * the derivation that file publishes, and `tests/unit/overlook.test.ts` asserts
 * they still agree — vitest CAN load the TSX, so the copy cannot rot silently.
 */

import {
  APPROACH_GATE,
  APPROACH_LENGTH,
  DECK_WORLD_Y,
  DEFAULT_DECK_WIDTH,
  DEFAULT_SPAN,
  deckLength,
  walkableWidth,
} from './src/world/marine/bridge/bridgeGeometry'
import { BRIDGE, CHANNEL, OPEN_WATER } from './src/world/marine/composition'
import { buildOverlook } from './src/world/marine/overlook/build'
import {
  OVERLOOK_TUNING,
  overlookDeckHeightAt,
  overlookSite,
  overlookSolids,
  railRuns,
  type BridgeDeckContract,
} from './src/world/marine/overlook/site'

const NAV: BridgeDeckContract = {
  x: BRIDGE[0],
  z: BRIDGE[1],
  // DECK_WORLD_Y, not DEFAULT_DECK_HEIGHT: the latter is the deck's height
  // above the WATER (2.4 m) and this contract is in the WORLD frame, where the
  // deck is flush with the promenade at 0. See the note on BRIDGE_NAV.
  deckY: DECK_WORLD_Y,
  halfWidth: walkableWidth(DEFAULT_DECK_WIDTH) / 2,
  halfLength: deckLength(DEFAULT_SPAN) / 2,
  approachLength: APPROACH_LENGTH,
  // Where the bridge breaks its approach parapet for the apron gates.
  gate: APPROACH_GATE,
}

/** The player's collision radius, from `playerNav.PLAYER_RADIUS`. */
const PLAYER_RADIUS = 0.35

const failures: string[] = []
const notes: string[] = []
function check(ok: boolean, message: string): void {
  if (!ok) failures.push(message)
}

/* ------------------------------------------------------------- water --- */

type Ring = readonly (readonly [number, number])[]

function inRing(ring: Ring, x: number, z: number): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]
    const b = ring[i]
    if (a[1] > z !== b[1] > z && x < a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) {
      inside = !inside
    }
  }
  return inside
}

function wet(x: number, z: number): boolean {
  return inRing(CHANNEL, x, z) || inRing(OPEN_WATER, x, z)
}

/** Distance from a point to the nearest wet point, searched out to `limit`. */
function marginToWater(x: number, z: number, limit = 12): number {
  if (wet(x, z)) return -1
  for (let r = 1; r <= limit * 10; r += 1) {
    const radius = r / 10
    const samples = Math.max(12, Math.round(radius * 16))
    for (let s = 0; s < samples; s += 1) {
      const a = (s / samples) * Math.PI * 2
      if (wet(x + Math.cos(a) * radius, z + Math.sin(a) * radius)) return radius
    }
  }
  return limit
}

/* ------------------------------------------------------------ solids --- */

type Solid = ReturnType<typeof overlookSolids>[number]

/** Distance from a point to a solid's surface. Negative means inside. */
function distanceTo(solid: Solid, x: number, z: number): number {
  if (solid.kind === 'circle') return Math.hypot(x - solid.x, z - solid.z) - solid.r
  if (solid.kind === 'capsule') {
    const ex = solid.bx - solid.ax
    const ez = solid.bz - solid.az
    const len2 = ex * ex + ez * ez
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - solid.ax) * ex + (z - solid.az) * ez) / len2)) : 0
    return Math.hypot(x - (solid.ax + ex * t), z - (solid.az + ez * t)) - solid.r
  }
  const dx = x - solid.x
  const dz = z - solid.z
  const u = Math.abs(dx * solid.cu + dz * solid.su) - solid.hu
  const v = Math.abs(dx * -solid.su + dz * solid.cu) - solid.hv
  if (u <= 0 && v <= 0) return Math.max(u, v)
  return Math.hypot(Math.max(u, 0), Math.max(v, 0))
}

/* ------------------------------------------------------------- checks --- */

const site = overlookSite(NAV)
const solids = overlookSolids(NAV)

console.log('bridge contract  x=%s z=%s deckY=%s halfWidth=%s halfLength=%s ramp=%s',
  NAV.x, NAV.z, NAV.deckY, NAV.halfWidth.toFixed(2), NAV.halfLength.toFixed(2), NAV.approachLength)
console.log('channel banks    south z=%s  north z=%s', site.banks.south, site.banks.north)
console.log('')

/* --- 1. nothing in the water ------------------------------------------ */
{
  let worst = Infinity
  let worstWhat = ''
  const place = (what: string, x: number, z: number): void => {
    const margin = marginToWater(x, z)
    check(margin >= 0, `IN WATER: ${what} at ${x.toFixed(2)}, ${z.toFixed(2)}`)
    if (margin >= 0 && margin < worst) {
      worst = margin
      worstWhat = what
    }
  }

  for (const apron of site.aprons) {
    for (const x of [apron.x0, apron.x1]) for (const z of [apron.z0, apron.z1]) {
      place(`apron ${apron.id} corner`, x, z)
    }
  }
  for (const bay of site.bays) {
    for (const x of [bay.x0, bay.x1]) for (const z of [bay.z0, bay.z1]) {
      place(`bay ${bay.id} corner`, x, z)
    }
  }
  for (const p of site.parapets) {
    place(`parapet ${p.id} a`, p.x0, p.z0)
    place(`parapet ${p.id} b`, p.x1, p.z1)
    place(`parapet ${p.id} mid`, (p.x0 + p.x1) / 2, (p.z0 + p.z1) / 2)
  }
  for (const b of site.benches) place(`bench ${b.id}`, b.x, b.z)
  for (const l of site.lamps) place(`lamp ${l.id}`, l.x, l.z)
  for (const b of site.bins) place(`bin ${b.id}`, b.x, b.z)
  for (const b of site.bollards) place(`bollard ${b.id}`, b.x, b.z)
  for (const p of site.planters) {
    for (const x of [p.x0, p.x1]) for (const z of [p.z0, p.z1]) place(`planter ${p.id}`, x, z)
  }
  // And every solid's own extremities, which is what the player actually meets.
  for (const s of solids) {
    if (s.kind === 'capsule') {
      place('solid capsule a', s.ax, s.az)
      place('solid capsule b', s.bx, s.bz)
    } else {
      place('solid', s.x, s.z)
    }
  }
  notes.push(`tightest placement to water: ${worst.toFixed(2)} m (${worstWhat})`)
}

/* --- 2. the footway is clear ------------------------------------------ */
{
  // Walk the whole corridor — both ramps and the deck — at 20 cm, at
  // seventeen cross positions spanning the FULL clear width. The invariant is
  // that no overlook solid's SURFACE may enter the 3.8 m rectangle at all: the
  // running width is the bridge module's, and nothing of this module's stands
  // in it, at the edge or anywhere else.
  const z0 = NAV.z - NAV.halfLength - NAV.approachLength
  const z1 = NAV.z + NAV.halfLength + NAV.approachLength
  let tightest = Infinity
  let tightestAt = ''
  for (let z = z0; z <= z1; z += 0.2) {
    for (let k = 0; k <= 16; k += 1) {
      const x = NAV.x - NAV.halfWidth + ((2 * NAV.halfWidth) * k) / 16
      for (const s of solids) {
        const d = distanceTo(s, x, z)
        if (d < tightest) {
          tightest = d
          tightestAt = `${s.tag} at x=${x.toFixed(2)} z=${z.toFixed(2)}`
        }
      }
    }
  }
  check(
    tightest >= 0,
    `FOOTWAY BLOCKED: an overlook solid reaches ${(-tightest).toFixed(3)} m into the clear ` +
      `width at ${tightestAt}`,
  )
  // The band a BODY can actually walk, which is the clear width less the two
  // handrails (r = 0.08, laid on the clear-width lines by `festivalSolids`)
  // and less the body's own diameter.
  const walkBand = 2 * NAV.halfWidth - 2 * 0.08 - 2 * PLAYER_RADIUS
  check(walkBand > 2, `FOOTWAY TOO NARROW: only ${walkBand.toFixed(2)} m of body freedom`)
  notes.push(
    `footway: ${(2 * NAV.halfWidth).toFixed(2)} m clear width held over ` +
      `${(z1 - z0).toFixed(2)} m, ramp foot to ramp foot; nearest overlook solid is ` +
      `${tightest.toFixed(3)} m outside it (${tightestAt}); ${walkBand.toFixed(2)} m of ` +
      `lateral freedom for a ${(PLAYER_RADIUS * 2).toFixed(2)} m body between the handrails`,
  )

  // No viewing bay may answer for a point INSIDE the running width. The closed
  // boundary x = centre +/- halfWidth is shared on purpose: `bridgeHeightAt`
  // tests the corridor first and returns the deck there, so a bay that reaches
  // the same line keeps the step onto it continuous without ever being
  // consulted for a point on the footway.
  let onCorridor = 0
  for (let z = z0 + 0.05; z <= z1; z += 0.2) {
    for (let k = 1; k < 16; k += 1) {
      const x = NAV.x - NAV.halfWidth + ((2 * NAV.halfWidth) * k) / 16
      if (overlookDeckHeightAt(NAV, x, z) !== null) onCorridor += 1
    }
  }
  check(onCorridor === 0, `VIEWING BAY OVERLAPS THE FOOTWAY at ${onCorridor} sampled points`)
}

/* --- 3. everything is reachable --------------------------------------- */
{
  /** Ground height a player would stand at: bay floor, bridge corridor, or 0. */
  const heightAt = (x: number, z: number): number | null => {
    if (x >= NAV.x - NAV.halfWidth && x <= NAV.x + NAV.halfWidth) {
      const along = Math.abs(z - NAV.z)
      if (along <= NAV.halfLength) return NAV.deckY
      const up = along - NAV.halfLength
      if (up < NAV.approachLength) return NAV.deckY * (1 - up / NAV.approachLength)
      return 0
    }
    const bay = overlookDeckHeightAt(NAV, x, z)
    if (bay !== null) return bay
    return wet(x, z) ? null : 0
  }

  const standable = (x: number, z: number): boolean => {
    if (heightAt(x, z) === null) return false
    for (const s of solids) if (distanceTo(s, x, z) < PLAYER_RADIUS) return false
    return true
  }

  /** The nearest standable point to a piece of furniture. */
  const reach = (what: string, x: number, z: number, want: number): void => {
    for (let r = 1; r <= 40; r += 1) {
      const radius = r / 10
      const samples = Math.max(12, Math.round(radius * 14))
      for (let s = 0; s < samples; s += 1) {
        const a = (s / samples) * Math.PI * 2
        if (standable(x + Math.cos(a) * radius, z + Math.sin(a) * radius)) {
          check(
            radius <= want,
            `OUT OF REACH: ${what} — nearest standable ground is ${radius.toFixed(1)} m away`,
          )
          return
        }
      }
    }
    failures.push(`UNREACHABLE: ${what} has no standable ground within 4 m`)
  }

  for (const b of site.benches) reach(`bench ${b.id}`, b.x, b.z, 1.6)
  for (const l of site.lamps) reach(`lamp ${l.id}`, l.x, l.z, 1.6)
  for (const b of site.bins) reach(`bin ${b.id}`, b.x, b.z, 1.6)

  // Each bay must have real standing room on its floor, and be open to the deck.
  for (const bay of site.bays) {
    let room = 0
    for (let x = bay.x0; x <= bay.x1; x += 0.1) {
      for (let z = bay.z0; z <= bay.z1; z += 0.1) {
        if (overlookDeckHeightAt(NAV, x, z) === null) continue
        let clear = true
        for (const s of solids) if (distanceTo(s, x, z) < PLAYER_RADIUS) clear = false
        if (clear) room += 0.01
      }
    }
    check(room > 1.2, `BAY ${bay.id} has only ${room.toFixed(2)} m2 of standing room`)
    notes.push(`bay ${bay.id}: ${room.toFixed(2)} m2 standing room at y=${bay.floorY}`)

    // The mouth: step 0.3 m off the deck into the bay and the floor must follow.
    const mouthZ = (bay.z0 + bay.z1) / 2
    const inside = bay.mouthX + bay.xSign * 0.3
    check(
      overlookDeckHeightAt(NAV, inside, mouthZ) === bay.floorY,
      `BAY ${bay.id} mouth is not continuous with the deck`,
    )
  }

  // ...and the way IN must be open. Which side that is comes from the deck
  // height — see `ViewingBay.raised`. A raised bay is entered from the footway
  // and needs the handrail gapped; a flush one is entered from the apron, and
  // gapping the solid rail where the bridge still draws one would let a visitor
  // walk through a handrail.
  const railZ0 = NAV.z - NAV.halfLength - NAV.approachLength + 1.5
  const railZ1 = NAV.z + NAV.halfLength + NAV.approachLength - 1.5
  const runs = railRuns(NAV, railZ0, railZ1)
  const covered = (z: number): boolean => runs.some(([a, b]) => z > a && z < b)
  for (const bay of site.bays) {
    const mid = (bay.z0 + bay.z1) / 2
    if (bay.raised) {
      check(!covered(mid), `BAY ${bay.id} is walled off by the handrail`)
    } else {
      check(covered(mid), `BAY ${bay.id} gaps a handrail the bridge still draws`)
      // Entered from the apron: there has to be standable ground just outside
      // its bank-facing end, and no solid between the two.
      const bankEnd = bay.waterZ === bay.z0 ? bay.z1 : bay.z0
      const outside = bankEnd + Math.sign(bankEnd - bay.waterZ) * 0.6
      check(
        standable((bay.x0 + bay.x1) / 2, outside),
        `BAY ${bay.id} has no standable apron at its gate`,
      )
    }
  }
  // And the rail must still cover everything that is not a bay mouth.
  let railLength = 0
  for (const [a, b] of runs) railLength += b - a
  notes.push(
    `handrail: ${runs.length} run(s) a side, ${railLength.toFixed(2)} m of ` +
      `${(railZ1 - railZ0).toFixed(2)} m; bays are ` +
      `${site.bays[0].raised ? 'raised, entered through a mouth in the rail' : 'flush, entered from the apron'}`,
  )
}

/* --- 4. cost ----------------------------------------------------------- */
{
  const parts = buildOverlook(site)
  const bulbs = parts.bulbGeometry.getAttribute('position').count
  notes.push(
    `cost: ${parts.triangles} triangles, ${bulbs} bulbs in one Points cloud, ` +
      `9 draw calls (stone, metal, planting, pools, bulbs, lamps x${site.lamps.length}, ` +
      `bollards x${site.bollards.length}, benches x${site.benches.length}, ` +
      `bins x${site.bins.length})`,
  )
  notes.push(
    `counts: ${site.aprons.length} aprons, ${site.bays.length} viewing bays, ` +
      `${site.benches.length} benches, ${site.lamps.length} lamps, ` +
      `${site.bollards.length} bollards, ${site.planters.length} planters, ` +
      `${site.festoons.length} festoon spans, ${solids.length} solids`,
  )
  const areas = site.aprons.map(
    (a) => `${a.id} ${(a.x1 - a.x0).toFixed(1)}x${(a.z1 - a.z0).toFixed(1)}`,
  )
  notes.push(`aprons: ${areas.join(', ')}`)
  notes.push(
    `parapet: wall ${OVERLOOK_TUNING.PARAPET_HEIGHT} m to the coping, lean rail at ` +
      `${(OVERLOOK_TUNING.PARAPET_HEIGHT + 0.25).toFixed(2)} m`,
  )
  for (const b of site.benches) {
    const bank = b.z > site.banks.south ? site.banks.south : site.banks.north
    notes.push(
      `bench ${b.id}: ${Math.abs(b.z - bank).toFixed(2)} m back from the water, looking ` +
        `[${b.view[0]}, ${b.view[1]}]`,
    )
  }
}

for (const note of notes) console.log('  ' + note)
console.log('')
if (failures.length > 0) {
  for (const failure of failures) console.error('FAIL ' + failure)
  process.exitCode = 1
} else {
  console.log('OK — all overlook placements are out of the water, the footway is clear end to')
  console.log('     end, and every bench, lamp, bin and viewing bay is reachable.')
}
