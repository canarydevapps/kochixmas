/**
 * THE PLAY KIT STANDS IN OPEN GROUND.
 *
 * The owner, at the tall slide, behind a row of big faceted shrubs that hid
 * the slide and its "Go down the slide" prompt: "UX is important. Remove these
 * things; it's difficult to go here and play." These hold the fix:
 *
 *   - no shrub, low crown or hedge planter within `PLAY_CLEAR` (4 m) of any
 *     piece's safety surface, nor in the 4 m lane from the paving to any play
 *     slot's prompt or put-down point;
 *   - every one of those lanes is clear of every solid a body collides with;
 *   - no shrub stands on a walk, against a bench or across a way in.
 */

import { describe, expect, it } from 'vitest'
import { buildFestivalSolids, veliToWorld, type Solid } from '../../src/world/navigation/festivalSolids'
import { PLAY_SLOTS } from '../../src/world/veli/park/play/slots'
import { isOpenGround, parkPlanting, plantingFootprints, treeCrownBottom } from '../../src/world/veli/park/planting'
import {
  APPROACH_HALF_WIDTH,
  LOW_FOLIAGE_CEILING,
  PLAY_APPROACHES,
  PLAY_AREAS,
  PLAY_CLEAR,
  distanceToPlayApproach,
  distanceToPlayArea,
} from '../../src/world/veli/park/playClearance'
import { APPROACH_PATHS, BENCHES, ENTRANCES, EQUIPMENT, PATHS, faceTowards, hedgeRuns } from '../../src/world/veli/park/site'
import { worldToVeli } from '../../src/world/veli/frame'

const plan = parkPlanting()
const shrubs = [...plan.verge, ...plan.lawn]

function segmentDistance(x: number, z: number, a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const l2 = dx * dx + dz * dz
  const t = l2 === 0 ? 0 : Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / l2))
  return Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t))
}

/** How far inside a solid a point is (positive = inside), world frame. */
function penetration(solid: Solid, x: number, z: number): number {
  if (solid.kind === 'circle') return solid.r - Math.hypot(x - solid.x, z - solid.z)
  if (solid.kind === 'capsule') return solid.r - segmentDistance(x, z, [solid.ax, solid.az], [solid.bx, solid.bz])
  const dx = x - solid.x
  const dz = z - solid.z
  const u = dx * solid.cu + dz * solid.su
  const v = -dx * solid.su + dz * solid.cu
  const ou = Math.abs(u) - solid.hu
  const ov = Math.abs(v) - solid.hv
  if (ou <= 0 && ov <= 0) return -Math.max(ou, ov)
  return -Math.hypot(Math.max(ou, 0), Math.max(ov, 0))
}

describe('the park keeps its play kit in open ground', () => {
  it('publishes a play area for every piece and two approaches for every slot', () => {
    for (const piece of EQUIPMENT) expect(PLAY_AREAS.some((area) => area.pieceId === piece.id)).toBe(true)
    expect(PLAY_APPROACHES.length).toBe(PLAY_SLOTS.length * 2)
    // Every slot's prompt is on or beside its piece's play area: the areas
    // mirror ParkFurniture's matting, and a stale copy would show here.
    for (const slot of PLAY_SLOTS) {
      const [x, z] = worldToVeli(slot.prompt[0], slot.prompt[1])
      expect(distanceToPlayArea(x, z), `${slot.pieceId} #${slot.sub} prompt`).toBeLessThan(3)
    }
  })

  it(`has no shrub within ${PLAY_CLEAR} m of any play area, nor on any approach lane`, () => {
    let worstArea = Number.POSITIVE_INFINITY
    let worstLane = Number.POSITIVE_INFINITY
    for (const shrub of shrubs) {
      const r = Math.max(shrub.sx, shrub.sz)
      worstArea = Math.min(worstArea, distanceToPlayArea(shrub.x, shrub.z) - r)
      worstLane = Math.min(worstLane, distanceToPlayApproach(shrub.x, shrub.z) - r)
    }
    console.log(
      `  ${plan.verge.length} verge + ${plan.lawn.length} lawn shrubs; nearest edge ${worstArea.toFixed(2)} m from a play area, ${worstLane.toFixed(2)} m from a lane's centre`,
    )
    expect(worstArea).toBeGreaterThanOrEqual(PLAY_CLEAR)
    expect(worstLane).toBeGreaterThanOrEqual(APPROACH_HALF_WIDTH)
  })

  it('has no low crown near the play kit, and no trunk on an approach lane', () => {
    for (const tree of plan.trees) {
      if (treeCrownBottom(tree) < LOW_FOLIAGE_CEILING) {
        expect(distanceToPlayArea(tree.x, tree.z) - (tree.crownSX + tree.crownSZ) / 2).toBeGreaterThanOrEqual(PLAY_CLEAR)
      }
      expect(distanceToPlayApproach(tree.x, tree.z)).toBeGreaterThanOrEqual(APPROACH_HALF_WIDTH)
    }
    for (const palm of plan.palms) {
      expect(distanceToPlayApproach(palm.x, palm.z)).toBeGreaterThanOrEqual(APPROACH_HALF_WIDTH)
    }
  })

  it(`opens the boundary hedge wherever it comes within ${PLAY_CLEAR} m of a play area`, () => {
    for (const run of hedgeRuns()) {
      for (let t = 0; t <= 1; t += 0.02) {
        const x = run.from[0] + (run.to[0] - run.from[0]) * t
        const z = run.from[1] + (run.to[1] - run.from[1]) * t
        // The planter's own half-thickness, and the half-metre step `hedgeRuns` samples at.
        expect(distanceToPlayArea(x, z)).toBeGreaterThan(PLAY_CLEAR - 0.6)
      }
    }
  })

  it('keeps every approach lane itself free of planting and hedge', () => {
    const green = buildFestivalSolids().filter(
      (solid) => solid.tag === 'shrub' || solid.tag === 'tree' || solid.tag === 'palm' || solid.tag === 'wall',
    )
    const blocked: string[] = []
    for (const lane of PLAY_APPROACHES) {
      for (let t = 0; t <= 1; t += 0.02) {
        // Across the whole lane, not just its centre line.
        for (const side of [-1, 0, 1]) {
          const dx = lane.to[0] - lane.from[0]
          const dz = lane.to[1] - lane.from[1]
          const l = Math.hypot(dx, dz) || 1
          const vx = lane.from[0] + dx * t + (-dz / l) * side * APPROACH_HALF_WIDTH
          const vz = lane.from[1] + dz * t + (dx / l) * side * APPROACH_HALF_WIDTH
          const [x, z] = veliToWorld(vx, vz)
          const hit = green.find((solid) => penetration(solid, x, z) > 0)
          if (hit) blocked.push(`slot ${lane.slot} ${lane.pieceId}: ${hit.tag}`)
        }
      }
    }
    expect(blocked).toEqual([])
  })

  it('walks every play slot in from the nearest paving, round nothing but kit and posts, without meeting a solid', () => {
    const solids = buildFestivalSolids()
    const body = 0.3
    const cell = 0.25
    const failures: string[] = []
    let worstDetour = 0
    const check = (label: string, fromVeli: readonly [number, number], toVeli: readonly [number, number], reach: number) => {
      const from = veliToWorld(fromVeli[0], fromVeli[1])
      const to = veliToWorld(toVeli[0], toVeli[1])
      const pad = 5
      const x0 = Math.min(from[0], to[0]) - pad
      const z0 = Math.min(from[1], to[1]) - pad
      const nx = Math.ceil((Math.abs(from[0] - to[0]) + pad * 2) / cell)
      const nz = Math.ceil((Math.abs(from[1] - to[1]) + pad * 2) / cell)
      const near = solids.filter((solid) => {
        const sx = solid.kind === 'capsule' ? (solid.ax + solid.bx) / 2 : solid.x
        const sz = solid.kind === 'capsule' ? (solid.az + solid.bz) / 2 : solid.z
        return Math.hypot(sx - (from[0] + to[0]) / 2, sz - (from[1] + to[1]) / 2) < 40
      })
      const free = new Uint8Array(nx * nz)
      for (let i = 0; i < nx; i += 1) {
        for (let k = 0; k < nz; k += 1) {
          const x = x0 + (i + 0.5) * cell
          const z = z0 + (k + 0.5) * cell
          free[i * nz + k] = near.every((solid) => penetration(solid, x, z) <= -body) ? 1 : 0
        }
      }
      const index = (x: number, z: number) =>
        Math.min(nx - 1, Math.max(0, Math.floor((x - x0) / cell))) * nz +
        Math.min(nz - 1, Math.max(0, Math.floor((z - z0) / cell)))
      // The nearest point of the paving may be under a lamp or a bench on its
      // edge: start from the nearest free cell on the paving side of it.
      let start = index(from[0], from[1])
      for (let ring = 1; !free[start] && ring <= 8; ring += 1) {
        for (let a = 0; a < 16 && !free[start]; a += 1) {
          const angle = (a / 16) * Math.PI * 2
          const c = index(from[0] + Math.cos(angle) * ring * cell, from[1] + Math.sin(angle) * ring * cell)
          if (free[c]) start = c
        }
      }
      if (!free[start]) {
        failures.push(`${label}: the paving point is boxed in by solids`)
        return
      }
      const dist = new Int32Array(nx * nz).fill(-1)
      dist[start] = 0
      const queue = [start]
      for (let q = 0; q < queue.length; q += 1) {
        const c = queue[q]
        const ci = Math.floor(c / nz)
        const ck = c % nz
        const x = x0 + (ci + 0.5) * cell
        const z = z0 + (ck + 0.5) * cell
        if (Math.hypot(x - to[0], z - to[1]) <= reach) {
          const walked = dist[c] * cell
          const straight = Math.hypot(to[0] - from[0], to[1] - from[1])
          worstDetour = Math.max(worstDetour, walked - straight)
          // Straightforward: no more than a few steps round a post or a frame.
          if (walked > straight * 1.5 + 3) failures.push(`${label}: ${walked.toFixed(1)} m walked for ${straight.toFixed(1)} m`)
          return
        }
        for (const [di, dk] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ni = ci + di
          const nk = ck + dk
          if (ni < 0 || nk < 0 || ni >= nx || nk >= nz) continue
          const n = ni * nz + nk
          if (!free[n] || dist[n] >= 0) continue
          dist[n] = dist[c] + 1
          queue.push(n)
        }
      }
      failures.push(`${label}: no way through`)
    }
    for (const slot of PLAY_SLOTS) {
      const prompt = worldToVeli(slot.prompt[0], slot.prompt[1])
      const exit = worldToVeli(slot.exit[0], slot.exit[1])
      const lanes = PLAY_APPROACHES.filter((lane) => lane.slot === slot.index)
      // To anywhere the E prompt shows (it shows within promptRadius).
      check(`slot ${slot.index} ${slot.pieceId} prompt`, lanes[0].from, prompt, slot.promptRadius * 0.9)
      // And from where the ride puts the rider down, back to the paving.
      check(`slot ${slot.index} ${slot.pieceId} exit`, lanes[1].from, exit, 0.5)
    }
    console.log(`  ${PLAY_SLOTS.length} slots walked in and out; worst detour ${worstDetour.toFixed(1)} m`)
    expect(failures).toEqual([])
  })

  it('keeps shrubs off the walks, the benches and the ways in', () => {
    for (const shrub of shrubs) {
      const r = Math.max(shrub.sx, shrub.sz)
      for (const run of [...PATHS, ...APPROACH_PATHS]) {
        expect(segmentDistance(shrub.x, shrub.z, run.from, run.to) - r).toBeGreaterThanOrEqual(run.width / 2 + 0.5)
      }
      for (const bench of BENCHES) {
        // Never in front of a seat (2.6 m out), nor crowding its ends.
        const heading = faceTowards(bench.x, bench.z, bench.lookAt)
        const v = (shrub.x - bench.x) * Math.cos(heading) + (shrub.z - bench.z) * Math.sin(heading)
        const u = -(shrub.x - bench.x) * Math.sin(heading) + (shrub.z - bench.z) * Math.cos(heading)
        const ou = Math.max(0, Math.abs(u) - 2.06)
        const ov = Math.max(0, -0.6 - v, v - 2.6)
        expect(Math.hypot(ou, ov)).toBeGreaterThanOrEqual(r)
      }
      for (const entrance of ENTRANCES) {
        expect(Math.hypot(shrub.x - entrance.x, shrub.z - entrance.z) - r).toBeGreaterThanOrEqual(entrance.width / 2 + 3)
      }
      expect(isOpenGround(shrub.x, shrub.z, r)).toBe(true)
    }
  })

  it('still has a green edge: the verge and the hedge are kept away from the play kit', () => {
    expect(plan.verge.length).toBeGreaterThan(4)
    expect(hedgeRuns().length).toBeGreaterThan(5)
    // And what is drawn is solid: every kept shrub has its footprint.
    const discs = plantingFootprints().filter((f) => f.kind === 'shrub')
    expect(discs.length).toBe(shrubs.length)
  })
})
