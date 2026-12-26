/**
 * THE CANAL RAILING AND ITS FINGERPOSTS (`src/world/marine/bankrail`).
 *
 * The owner stood on a bare canal bank with nothing between them and the
 * water and asked for a fence, with signs pointing both ways to the bridge or
 * the jetty. These tests hold that:
 *
 *   - no walkable edge of land meets the water without a barrier -- this
 *     railing, the promenade's sea-wall railing, the tetrapods, a bridgehead
 *     parapet -- except at the openings people must pass: the two bridges, the
 *     boat landing, the piers and the beach's swim zone. Checked against the
 *     REAL tetrapods and the REAL promenade kerb, not the plan's own reasoning;
 *   - every arm of every sign names the truly nearest crossing or boarding
 *     point that way, points the right way, and gives a walk no shorter than
 *     the straight line and no wilder than the bank allows;
 *   - the solids navigation lays are the railing that is drawn, and nothing
 *     already standing on the bank is walled in or run through;
 *   - two draw calls, a bounded triangle count, a bounded atlas.
 */

import { describe, expect, it } from 'vitest'

import { onLand } from '../../src/world/city/extent'
import { fenceSolids, fencedLandAt } from '../../src/world/fence/plan'
import { CHANNEL, OPEN_WATER, WALKWAY } from '../../src/world/marine/composition'
import { planTetrapods } from '../../src/world/marine/breakwater/breakwaterPlan'
import { buildRibbon } from '../../src/world/marine/walkway/paving'
import { overlookSite } from '../../src/world/marine/overlook/site'
import { inThoppumpadyFootprint } from '../../src/world/bridges/thoppumpady/thoppumpadySite'
import { LANDING_BOX, LANDING_RAILS, LANDING_SITE, PLATFORM_X0, PLATFORM_X1 } from '../../src/world/marine/trips/landingSite'
import { inJettyFootprint } from '../../src/world/marine/jetty/jettySite'
import { inWaterMetroFootprint } from '../../src/world/marine/watermetro/waterMetroSite'
import { inBeachFootprint } from '../../src/world/beach/plan'
import { santaDisplaySolids } from '../../src/world/santa/site'
import {
  BRIDGE_NAV,
  buildFestivalSolids,
  inBridgeCorridor,
  inWater,
  type Solid,
} from '../../src/world/navigation/festivalSolids'
import {
  BANK_RAIL_DRAW_CALLS,
  RAIL_DIMENSIONS,
  RAIL_SETBACK,
  SIGN_DIMENSIONS,
  bankRailSolids,
  formatDistance,
  planBankRail,
  walkTo,
  type Vec2,
} from '../../src/world/marine/bankrail/bankRailPlan'
import {
  atlasSize,
  buildBankRailGeometry,
  buildSignFaceGeometry,
  signCells,
  triangleCount,
} from '../../src/world/marine/bankrail/bankRailGeometry'

const plan = planBankRail(BRIDGE_NAV)

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax
  const dz = bz - az
  const len2 = dx * dx + dz * dz || 1e-12
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2))
  return Math.hypot(px - ax - dx * t, pz - az - dz * t)
}

function polyDist(px: number, pz: number, line: readonly (readonly [number, number])[]): number {
  let best = Infinity
  for (let i = 0; i + 1 < line.length; i += 1) {
    best = Math.min(best, segDist(px, pz, line[i][0], line[i][1], line[i + 1][0], line[i + 1][1]))
  }
  return best
}

/** Distance from a point to a solid's boundary (negative inside). */
function solidDist(s: Solid, x: number, z: number): number {
  if (s.kind === 'circle') return Math.hypot(x - s.x, z - s.z) - s.r
  if (s.kind === 'capsule') return segDist(x, z, s.ax, s.az, s.bx, s.bz) - s.r
  const dx = x - s.x
  const dz = z - s.z
  const u = Math.abs(dx * s.cu + dz * s.su) - s.hu
  const v = Math.abs(-dx * s.su + dz * s.cu) - s.hv
  const ou = Math.max(u, 0)
  const ov = Math.max(v, 0)
  return Math.hypot(ou, ov) + Math.min(Math.max(u, v), 0)
}

const railDist = (x: number, z: number) => {
  let best = Infinity
  for (const run of plan.runs) best = Math.min(best, polyDist(x, z, run.posts))
  return best
}

/* ------------------------------------------------- independent barriers --- */

const tetrapods = planTetrapods()
const TET_CELL = 8
const tetGrid = new Map<string, { x: number; z: number }[]>()
for (const t of tetrapods) {
  const key = `${Math.floor(t.x / TET_CELL)},${Math.floor(t.z / TET_CELL)}`
  const list = tetGrid.get(key) ?? []
  list.push(t)
  tetGrid.set(key, list)
}
function tetrapodWithin(x: number, z: number, r: number): boolean {
  const cx = Math.floor(x / TET_CELL)
  const cz = Math.floor(z / TET_CELL)
  for (let i = -1; i <= 1; i += 1) {
    for (let j = -1; j <= 1; j += 1) {
      for (const t of tetGrid.get(`${cx + i},${cz + j}`) ?? []) if (Math.hypot(t.x - x, t.z - z) < r) return true
    }
  }
  return false
}

const boundary = fenceSolids()
const promenadeKerb = buildRibbon(WALKWAY, 12, 2).right
const overlook = overlookSite(BRIDGE_NAV)
const parapetLines = overlook.parapets.map((p) => [
  [p.x0, p.z0],
  [p.x1, p.z1],
] as [number, number][])

type Verdict = 'boundary-fence' | 'rail' | 'promenade' | 'tetrapods' | 'parapet' | 'rainbow' | 'thoppumpady' | 'landing' | 'jetty' | 'watermetro' | 'beach'

/** Why this bit of bank is safe, by evidence independent of the plan. */
function verdict(ex: number, ez: number, lx: number, lz: number): Verdict | null {
  if (railDist(lx, lz) < 0.3) return 'rail'
  // Where the wooden boundary fence comes down to the water.
  if (boundary.some((f) => solidDist(f, lx, lz) < 0.8)) return 'boundary-fence'
  if (polyDist(lx, lz, promenadeKerb) < 3.5) return 'promenade'
  for (const line of parapetLines) if (polyDist(lx, lz, line) < 1.6) return 'parapet'
  if (inBridgeCorridor(lx, lz, 3)) return 'rainbow'
  for (const r of [...overlook.aprons, ...overlook.bays]) {
    if (lx >= r.x0 - 0.5 && lx <= r.x1 + 0.5 && lz >= r.z0 - 0.5 && lz <= r.z1 + 0.5) return 'rainbow'
  }
  if (inThoppumpadyFootprint(lx, lz, 0.5)) return 'thoppumpady'
  // The landing: its platform mouth, and the quay edge its own rails close.
  for (const [ax, az, bx, bz] of LANDING_RAILS) {
    if (az <= LANDING_SITE.bankZ && bz <= LANDING_SITE.bankZ && segDist(lx, lz, ax, az, bx, bz) < 0.6) return 'landing'
  }
  // ...and the whole quay it opens onto: the ghat from its west end to the platform.
  if (lx >= Math.min(PLATFORM_X0, LANDING_BOX.minX) - 0.5 && lx <= PLATFORM_X1 + 0.5 && Math.abs(lz - LANDING_SITE.bankZ) < 2.5) return 'landing'
  if (inJettyFootprint(lx, lz, 1)) return 'jetty'
  if (inWaterMetroFootprint(lx, lz, 1)) return 'watermetro'
  if (inBeachFootprint(lx, lz, 1)) return 'beach'
  if (tetrapodWithin(ex, ez, 5.5)) return 'tetrapods'
  return null
}

describe('the canal railing: where it runs', () => {
  it('leaves no walkable land-water edge without a barrier, except the listed openings', () => {
    const bare: string[] = []
    const seen = new Map<Verdict, number>()
    for (const ring of [CHANNEL, OPEN_WATER]) {
      for (let i = 0; i < ring.length; i += 1) {
        const a = ring[i]
        const b = ring[(i + 1) % ring.length]
        const len = Math.hypot(b[0] - a[0], b[1] - a[1])
        const steps = Math.max(1, Math.round(len / 0.5))
        const ux = (b[0] - a[0]) / (len || 1)
        const uz = (b[1] - a[1]) / (len || 1)
        for (let k = 0; k < steps; k += 1) {
          const t = (k + 0.5) / steps
          const ex = a[0] + (b[0] - a[0]) * t
          const ez = a[1] + (b[1] - a[1]) * t
          for (const side of [1, -1]) {
            const lx = ex - uz * side * RAIL_SETBACK
            const lz = ez + ux * side * RAIL_SETBACK
            if (inWater(lx, lz) || !onLand(lx, lz) || fencedLandAt(lx, lz) === null) continue
            const why = verdict(ex, ez, lx, lz)
            if (why === null) bare.push(`(${ex.toFixed(1)}, ${ez.toFixed(1)})`)
            else seen.set(why, (seen.get(why) ?? 0) + 1)
          }
        }
      }
    }
    expect(bare).toEqual([])
    // And the railing really is what closes the canal: one sample per 0.5 m.
    expect(seen.get('rail') ?? 0).toBeGreaterThan((plan.length / 0.5) * 0.9)
  })

  it('stands on dry land, a setback in from the water, along every run', () => {
    for (const run of plan.runs) {
      for (let i = 0; i + 1 < run.posts.length; i += 1) {
        const a = run.posts[i]
        const b = run.posts[i + 1]
        for (const t of [0, 0.25, 0.5, 0.75]) {
          const x = a[0] + (b[0] - a[0]) * t
          const z = a[1] + (b[1] - a[1]) * t
          expect(inWater(x, z), `rail over water at ${x}, ${z}`).toBe(false)
          expect(onLand(x, z)).toBe(true)
        }
      }
    }
  })

  it('runs along both canal banks and round the bay, open at both bridges and the boat landing', () => {
    const openings = plan.banks
      .filter((b) => plan.runs.some((r) => plan.banks[r.bank] === b))
      .flatMap((b) => b.openings.map((o) => `${b.land}:${o.id}`))
      .sort()
    expect(openings).toEqual(
      ['partySide:landing', 'partySide:rainbow', 'partySide:thoppumpady', 'treeSide:rainbow', 'treeSide:thoppumpady'].sort(),
    )
    // Total length: both banks of a ~170 m stretch of canal, plus the bay.
    expect(plan.length).toBeGreaterThan(250)
    expect(plan.length).toBeLessThan(450)
    // The landing's gap is where the landing is, read from its own exports.
    const north = plan.banks.find((b) => b.land === 'partySide' && b.openings.some((o) => o.id === 'landing'))
    expect(north).toBeDefined()
    for (const run of plan.runs) {
      for (const p of run.posts) {
        const onLandingQuay = p[0] > PLATFORM_X0 - 0.2 && p[0] < PLATFORM_X1 - 0.2 && Math.abs(p[1] - LANDING_SITE.bankZ) < 1
        expect(onLandingQuay, `rail post across the landing mouth at ${p}`).toBe(false)
      }
    }
  })

  it('keeps the bridge walks open', () => {
    for (const run of plan.runs) {
      for (const p of run.posts) {
        expect(inBridgeCorridor(p[0], p[1], 0.2)).toBe(false)
        expect(inThoppumpadyFootprint(p[0], p[1], 0.1)).toBe(false)
      }
    }
  })
})

describe('the fingerposts', () => {
  it('stand along every run of any length, with one arm each way', () => {
    expect(plan.signs.length).toBeGreaterThanOrEqual(8)
    for (const sign of plan.signs) {
      expect(sign.arms.length).toBeGreaterThan(0)
      if (sign.arms.length === 2) {
        const [a, b] = sign.arms
        expect(a.dir[0] * b.dir[0] + a.dir[1] * b.dir[1]).toBeLessThan(-0.9)
      }
    }
    // No stretch of railing over 60 m without a sign.
    for (const run of plan.runs) {
      if (run.s1 - run.s0 < 20) continue
      const at = plan.signs.filter((s) => s.bank === run.bank && s.s >= run.s0 && s.s <= run.s1).map((s) => s.s)
      at.sort((p, q) => p - q)
      expect(at.length).toBeGreaterThan(0)
      expect(at[0] - run.s0).toBeLessThan(10)
      expect(run.s1 - at[at.length - 1]).toBeLessThan(10)
      for (let i = 1; i < at.length; i += 1) expect(at[i] - at[i - 1]).toBeLessThan(60)
    }
  })

  it('point each arm at the truly nearest crossing or boarding point that way', () => {
    for (const sign of plan.signs) {
      const bank = plan.banks[sign.bank]
      for (const arm of sign.arms) {
        const way = arm.dir[0] * (bank.line[bank.line.length - 1][0] - bank.line[0][0]) > 0 ? 1 : -1
        const ahead = bank.openings.filter((o) => (way > 0 ? o.s0 > sign.s : o.s1 < sign.s))
        const best = Math.min(...ahead.map((o) => walkTo(bank, sign.s, o)))
        expect(arm.primary.distance).toBeCloseTo(Math.min(best, arm.primary.distance), 6)
        if (ahead.some((o) => o.id === arm.primary.id)) expect(arm.primary.distance).toBeCloseTo(best, 6)
        // The board points towards it.
        const target = ahead.find((o) => o.id === arm.primary.id) ?? ahead[0]
        const entry = way > 0 ? target.s0 : target.s1
        expect(Math.sign(entry - sign.s)).toBe(way)
        // A walk is never shorter than the straight line, and on this bank
        // never more than the bay's detour longer.
        const straight = Math.hypot(target.target[0] - sign.x, target.target[1] - sign.z)
        expect(arm.primary.distance).toBeGreaterThanOrEqual(straight - SIGN_DIMENSIONS.collisionRadius - 1.2)
        expect(arm.primary.distance).toBeLessThan(straight * 1.8 + 12)
        // When the nearest thing is not a bridge, the second line names one.
        if (arm.primary.kind !== 'bridge' && ahead.some((o) => o.kind === 'bridge')) {
          expect(arm.secondary?.kind).toBe('bridge')
        }
      }
    }
  })

  it('say the right things on each bank', () => {
    const say = (land: string, west: boolean) =>
      plan.signs
        .filter((s) => plan.banks[s.bank].land === land)
        .flatMap((s) => s.arms.filter((a) => (a.dir[0] < 0) === west).map((a) => a.primary.id))
    expect(new Set(say('treeSide', true))).toEqual(new Set(['thoppumpady']))
    expect(new Set(say('treeSide', false))).toEqual(new Set(['rainbow']))
    expect(new Set(say('partySide', true))).toEqual(new Set(['thoppumpady', 'landing']))
    expect(new Set(say('partySide', false))).toEqual(new Set(['landing', 'rainbow']))
    // Tree Side's east arms carry on to the luxury jetty, down the promenade.
    for (const s of plan.signs.filter((q) => plan.banks[q.bank].land === 'treeSide')) {
      const east = s.arms.find((a) => a.dir[0] > 0)
      expect(east?.secondary?.id).toBe('jetty')
      expect((east?.secondary?.distance ?? 0) > (east?.primary.distance ?? 0)).toBe(true)
    }
  })

  it('round distances the way a painted board would', () => {
    expect(formatDistance(2)).toBe('5 m')
    expect(formatDistance(63)).toBe('65 m')
    expect(formatDistance(126)).toBe('130 m')
  })
})

describe('the canal railing: solids and drawing agree', () => {
  const solids = bankRailSolids(BRIDGE_NAV)
  const festival = buildFestivalSolids()

  it('lays one capsule per drawn bay and a disc per fingerpost, all in the festival table', () => {
    const bays = plan.runs.reduce((n, r) => n + r.posts.length - 1, 0)
    expect(solids.filter((s) => s.kind === 'capsule').length).toBe(bays)
    expect(solids.filter((s) => s.kind === 'circle').length).toBe(plan.signs.length)
    const key = (s: Solid) => JSON.stringify(s)
    const table = new Set(festival.map(key))
    for (const s of solids) expect(table.has(key(s))).toBe(true)
  })

  it('draws iron only where the solids are', () => {
    const geometry = buildBankRailGeometry(plan)
    const pos = geometry.getAttribute('position')
    const caps = solids.filter((s) => s.kind === 'capsule')
    const reach = SIGN_DIMENSIONS.postWidth / 2 + SIGN_DIMENSIONS.armGap + SIGN_DIMENSIONS.armLength + SIGN_DIMENSIONS.tipLength + 0.1
    for (let i = 0; i < pos.count; i += 7) {
      const x = pos.getX(i)
      const z = pos.getZ(i)
      const nearRail = caps.some((c) => solidDist(c, x, z) < RAIL_DIMENSIONS.postWidth)
      const nearSign = plan.signs.some((s) => Math.hypot(s.x - x, s.z - z) < reach)
      expect(nearRail || nearSign, `iron vertex at ${x}, ${z} with no solid`).toBe(true)
    }
    geometry.dispose()
  })

  it('stands clear of everything else on the bank, the Santa display included', () => {
    const mine = new Set(solids.map((s) => JSON.stringify(s)))
    // Only what stands within 8 m of the railing or a sign.
    const near = (s: Solid) => {
      const x = s.kind === 'capsule' ? (s.ax + s.bx) / 2 : s.x
      const z = s.kind === 'capsule' ? (s.az + s.bz) / 2 : s.z
      return railDist(x, z) < 8 + (s.kind === 'capsule' ? Math.hypot(s.bx - s.ax, s.bz - s.az) / 2 : 0)
    }
    const others = festival.filter((s) => !mine.has(JSON.stringify(s)) && s.tag !== 'shore' && near(s))
    // The structures the railing meets at its ends (bridge parapets and
    // shore returns, the landing's rails, the boundary fence's ends) may come
    // close; nothing may be crossed or touched by a sign.
    for (const sign of plan.signs) {
      for (const o of others) {
        expect(solidDist(o, sign.x, sign.z), `sign ${sign.id} on top of a ${o.tag}`).toBeGreaterThan(0.6)
      }
    }
    for (const run of plan.runs) {
      for (let i = 0; i + 1 < run.posts.length; i += 1) {
        const a = run.posts[i]
        const b = run.posts[i + 1]
        const mid: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
        for (const o of others) {
          if (o.tag === 'fence' || o.tag === 'railing') continue
          expect(solidDist(o, mid[0], mid[1]), `rail through a ${o.tag} at ${mid}`).toBeGreaterThan(0.1)
        }
      }
    }
    for (const s of santaDisplaySolids()) {
      for (const run of plan.runs) for (const p of run.posts) expect(solidDist(s, p[0], p[1])).toBeGreaterThan(1)
    }
  })
})

describe('the canal railing: cost', () => {
  it('is two draw calls, a bounded mesh and a bounded atlas', () => {
    expect(BANK_RAIL_DRAW_CALLS).toBe(2)
    const iron = buildBankRailGeometry(plan)
    const faces = buildSignFaceGeometry(plan)
    expect(triangleCount(iron)).toBeLessThan(30000)
    expect(triangleCount(faces)).toBe(plan.signs.reduce((n, s) => n + s.arms.length, 0) * 4)
    const { width, height } = atlasSize(signCells(plan).length)
    expect(width * height).toBeLessThanOrEqual(1024 * 2048)
    iron.dispose()
    faces.dispose()
  })

  it('maps every face quad left to right for its own viewer', () => {
    const faces = buildSignFaceGeometry(plan)
    const pos = faces.getAttribute('position')
    const nor = faces.getAttribute('normal')
    const uv = faces.getAttribute('uv')
    for (let q = 0; q < pos.count; q += 6) {
      // Vertices 0 (left-bottom) and 1 (right-bottom) of each quad's first triangle.
      const nx = nor.getX(q)
      const nz = nor.getZ(q)
      const rx = nz
      const rz = -nx
      const along = (pos.getX(q + 1) - pos.getX(q)) * rx + (pos.getZ(q + 1) - pos.getZ(q)) * rz
      expect(along).toBeGreaterThan(0)
      expect(uv.getX(q + 1)).toBeGreaterThan(uv.getX(q))
    }
    faces.dispose()
  })
})
