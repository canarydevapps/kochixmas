/**
 * EVERYTHING THAT STANDS ON THE GROUND IS SOLID TO THE PLAYER.
 *
 * Reported: at night, by the walkway, the player walked into one of the park's
 * dark faceted shrubs (which read as boulders) and stood inside it with only
 * head and shoulders showing. The cause was that the park's planting was never
 * in `festivalSolids` at all — it was scattered inside the renderer, where no
 * collision could see it. These tests pin the fix and the general rule:
 *
 *   - every shrub, tree and palm the park draws is solid where it is drawn;
 *   - walking straight into one stops at its surface, every frame;
 *   - walking past one at a glancing angle slides round it, not sticks;
 *   - the same holds for a sample of every other kind of solid in the world;
 *   - a long random walk through the park never ends a frame inside anything.
 */
import { describe, expect, it } from 'vitest'
import {
  PLAYER_RADIUS,
  buildPlayerNav,
  createPlayerMove,
} from '../../src/world/navigation/playerNav'
import type { PlayerNav } from '../../src/world/navigation/playerNav'
import {
  buildFestivalSolids,
  veliToWorld,
  type Solid,
} from '../../src/world/navigation/festivalSolids'
import {
  PARK_BINS,
  parkPlanting,
  plantingFootprints,
} from '../../src/world/veli/park/planting'
import { FESTOON_POSTS } from '../../src/world/veli/park/Lighting'
import { PARK, isInsidePark } from '../../src/world/veli/park/site'
import { STAGE_SITE } from '../../src/world/stage/site'
import { CROWD_BODY_RADIUS, pushOutOfPlanting } from '../../src/world/crowd/plantingKeepOut'
import { DEFAULT_CENTER, createCrowd, stepCrowd } from '../../src/world/crowd/behaviours'

const nav: PlayerNav = buildPlayerNav()
const solids = buildFestivalSolids()

/** 60 Hz at a full sprint. */
const DT = 1 / 60
const SPRINT = 5.4

/** Penetration of a body at (x, z) into one solid, metres (0 if clear). */
function penetration(s: Solid, x: number, z: number, radius: number): number {
  if (s.kind === 'circle') return Math.max(0, s.r + radius - Math.hypot(x - s.x, z - s.z))
  if (s.kind === 'capsule') {
    const ex = s.bx - s.ax
    const ez = s.bz - s.az
    const len2 = ex * ex + ez * ez
    let t = len2 > 0 ? ((x - s.ax) * ex + (z - s.az) * ez) / len2 : 0
    t = Math.max(0, Math.min(1, t))
    return Math.max(0, s.r + radius - Math.hypot(x - (s.ax + ex * t), z - (s.az + ez * t)))
  }
  const rx = x - s.x
  const rz = z - s.z
  const lu = rx * s.cu + rz * s.su
  const lv = -rx * s.su + rz * s.cu
  const du = Math.max(0, Math.abs(lu) - s.hu)
  const dv = Math.max(0, Math.abs(lv) - s.hv)
  if (du === 0 && dv === 0) return radius + Math.min(s.hu - Math.abs(lu), s.hv - Math.abs(lv))
  return Math.max(0, radius - Math.hypot(du, dv))
}

/** Deepest overlap of a body at (x, z) with anything, measured independently of the solver. */
function deepest(x: number, z: number, radius = PLAYER_RADIUS): number {
  let worst = 0
  for (const s of solids) {
    const p = penetration(s, x, z, radius)
    if (p > worst) worst = p
  }
  return worst
}

/** A rough centre for any solid, for picking approach lines. */
function centreOf(s: Solid): [number, number] {
  if (s.kind === 'capsule') return [(s.ax + s.bx) / 2, (s.az + s.bz) / 2]
  return [s.x, s.z]
}

/** How far a solid reaches from its centre, generously. */
function reachOf(s: Solid): number {
  if (s.kind === 'circle') return s.r
  if (s.kind === 'capsule') return Math.hypot(s.bx - s.ax, s.bz - s.az) / 2 + s.r
  return Math.hypot(s.hu, s.hv)
}

/**
 * Hold the stick towards (tx, tz) from (x, z) for `seconds` at a sprint and
 * report the worst overlap seen at the end of any frame.
 */
function sprint(
  x: number,
  z: number,
  dirX: number,
  dirZ: number,
  seconds: number,
): { x: number; z: number; worst: number; hit: boolean } {
  const out = createPlayerMove()
  const len = Math.hypot(dirX, dirZ)
  const ux = dirX / len
  const uz = dirZ / len
  let px = x
  let pz = z
  let worst = 0
  let hit = false
  for (let f = 0; f < Math.round(seconds / DT); f += 1) {
    nav.move(px, pz, ux * SPRINT * DT, uz * SPRINT * DT, PLAYER_RADIUS, out)
    px = out.x
    pz = out.z
    hit ||= out.hit
    worst = Math.max(worst, deepest(px, pz))
  }
  return { x: px, z: pz, worst, hit }
}

/** True if a body can stand at every point along a straight line, sampled every 0.2 m. */
function laneClear(x0: number, z0: number, x1: number, z1: number): boolean {
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.2))
  for (let i = 0; i <= n; i += 1) {
    const t = i / n
    if (!nav.canStand(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t)) return false
  }
  return true
}

/** Tolerance: the solver's skin plus float noise. A millimetre. */
const EPS = 1e-3

describe('the park planting is solid where it is drawn', () => {
  const plan = parkPlanting()
  const footprints = plantingFootprints()

  it('publishes a real scatter, and every piece of it is in the solid table', () => {
    // Fewer than there were: the owner had every shrub on or near the play
    // kit, its approaches, the benches and the ways in taken out ("UX is
    // important. Remove these things"; see tests/unit/parkClear.test.ts).
    // The lawn scatter only ever found room in the play arm, so it is empty.
    expect(plan.verge.length).toBeGreaterThan(4)
    expect(plan.verge.length + plan.lawn.length).toBeGreaterThan(4)
    console.log(
      `  planting: ${plan.verge.length} verge shrubs, ${plan.lawn.length} lawn shrubs, ${plan.trees.length} trees, ${plan.palms.length} palms`,
    )
    expect(footprints.length).toBe(
      plan.verge.length + plan.lawn.length + plan.trees.length + plan.palms.length,
    )
    const counts = { shrub: 0, tree: 0, palm: 0 }
    for (const s of solids) {
      if (s.tag === 'shrub' || s.tag === 'tree') counts[s.tag] += 1
    }
    expect(counts.shrub).toBe(plan.verge.length + plan.lawn.length)
    expect(counts.tree).toBe(plan.trees.length)
  })

  it('will not let a body stand where any shrub, tree or palm is drawn', () => {
    const standable: string[] = []
    for (const f of footprints) {
      const [x, z] = veliToWorld(f.x, f.z)
      if (nav.canStand(x, z)) standable.push(`${f.kind} at ${x.toFixed(1)}, ${z.toFixed(1)}`)
    }
    expect(standable).toEqual([])
  })

  it('sizes a shrub to what it puts at body height: never smaller than most of its drawn radius', () => {
    for (const shrub of [...plan.verge, ...plan.lawn]) {
      const drawn = Math.min(shrub.sx, shrub.sz)
      const solid = footprints.find((f) => f.x === shrub.x && f.z === shrub.z)
      expect(solid).toBeDefined()
      expect(solid!.r).toBeGreaterThan(drawn * 0.8)
    }
  })

  it('stops a sprint into every shrub at its surface, from four sides', () => {
    let tried = 0
    let worst = 0
    const shrubs = [...plan.lawn, ...plan.verge]
    for (const shrub of shrubs) {
      const [cx, cz] = veliToWorld(shrub.x, shrub.z)
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const sx = cx + dx * 3
        const sz = cz + dz * 3
        if (!nav.canStand(sx, sz)) continue
        tried += 1
        const run = sprint(sx, sz, -dx, -dz, 1.2)
        worst = Math.max(worst, run.worst)
        // It got there and touched it, and it is outside it.
        expect(run.hit).toBe(true)
        const footprint = footprints.find((f) => f.x === shrub.x && f.z === shrub.z)!
        expect(Math.hypot(run.x - cx, run.z - cz)).toBeGreaterThanOrEqual(
          footprint.r + PLAYER_RADIUS - EPS,
        )
      }
    }
    console.log(`  ${tried} sprints into ${shrubs.length} shrubs: worst overlap ${(worst * 1000).toFixed(2)} mm`)
    expect(tried).toBeGreaterThan(shrubs.length)
    expect(worst).toBeLessThan(EPS)
  })

  it('slides round a shrub met at a glancing angle instead of sticking to it', () => {
    let tried = 0
    let progressed = 0
    for (const shrub of [...plan.lawn, ...plan.verge]) {
      const [cx, cz] = veliToWorld(shrub.x, shrub.z)
      const footprint = footprints.find((f) => f.x === shrub.x && f.z === shrub.z)!
      // Aimed to pass 40 % of the combined radius off-centre: a clear hit, but
      // a glancing one, which is what sliding is for. Four headings, each
      // with the offset to its left.
      const offset = (footprint.r + PLAYER_RADIUS) * 0.4
      const graze = footprint.r + PLAYER_RADIUS + 0.05
      for (const [ux, uz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        // Left of the heading.
        const lx = -uz
        const lz = ux
        const at = (along: number, side: number): [number, number] => [
          cx + ux * along + lx * side,
          cz + uz * along + lz * side,
        ]
        const [sx, sz] = at(-3, offset)
        // Only judged where the way round is open ground: another shrub or a
        // bench just beside this one is a legitimate stop, not a failure to
        // slide. The way round is the line that grazes this shrub.
        const [ax, az] = at(-graze - 0.1, offset)
        const [bx, bz] = at(-0.6, graze)
        const [ex, ez] = at(3, graze)
        if (!laneClear(sx, sz, ax, az) || !laneClear(bx, bz, ex, ez)) continue
        tried += 1
        const run = sprint(sx, sz, ux, uz, 1.4)
        expect(run.worst).toBeLessThan(EPS)
        const progress = (run.x - cx) * ux + (run.z - cz) * uz
        if (progress > footprint.r) progressed += 1
      }
    }
    console.log(`  glancing passes: ${progressed}/${tried} slid round and carried on`)
    // Few: the shrubs that are left are the verge's, against the hedge, and
    // only a lane with open ground round it is judged. See parkClear.test.ts.
    expect(tried).toBeGreaterThan(1)
    expect(progressed / tried).toBeGreaterThan(0.9)
  })
})

describe('the rest of the park ground', () => {
  it('makes the bins and the festoon posts solid', () => {
    for (const [bx, bz] of PARK_BINS) {
      const [x, z] = veliToWorld(bx, bz)
      expect(nav.canStand(x, z), `bin at ${x.toFixed(1)}, ${z.toFixed(1)}`).toBe(false)
    }
    // Every one of them, now that none is left out on the maidan.
    const inPark = FESTOON_POSTS.filter((post) => isInsidePark(post.x, post.z))
    expect(inPark.length).toBe(FESTOON_POSTS.length)
    for (const post of inPark) {
      const [x, z] = veliToWorld(post.x, post.z)
      expect(nav.canStand(x, z), `festoon post at ${x.toFixed(1)}, ${z.toFixed(1)}`).toBe(false)
    }
  })

  it('never ends a frame inside anything on a long random walk through the park', () => {
    // Seeded, so a failure is reproducible.
    let seed = 1234567
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 4294967296
    }
    const near = veliToWorld(PARK.west, PARK.north)
    const far = veliToWorld(PARK.eastApprox, PARK.south)
    const minX = Math.min(near[0], far[0])
    const maxX = Math.max(near[0], far[0])
    const minZ = Math.min(near[1], far[1])
    const maxZ = Math.max(near[1], far[1])
    let walks = 0
    let worst = 0
    let frames = 0
    let hits = 0
    for (let attempt = 0; attempt < 4000 && walks < 150; attempt += 1) {
      const x = minX + rand() * (maxX - minX)
      const z = minZ + rand() * (maxZ - minZ)
      if (!nav.canStand(x, z)) continue
      walks += 1
      const angle = rand() * Math.PI * 2
      const run = sprint(x, z, Math.cos(angle), Math.sin(angle), 2)
      frames += 120
      if (run.hit) hits += 1
      worst = Math.max(worst, run.worst)
    }
    console.log(`  ${walks} random sprints (${frames} frames), ${hits} touched something: worst overlap ${(worst * 1000).toFixed(2)} mm`)
    expect(walks).toBe(150)
    expect(hits).toBeGreaterThan(25)
    expect(worst).toBeLessThan(EPS)
  })
})

describe('a sample of every other kind of solid', () => {
  const byTag = new Map<string, Solid[]>()
  for (const s of solids) {
    const list = byTag.get(s.tag) ?? []
    list.push(s)
    byTag.set(s.tag, list)
  }

  for (const tag of ['trunk', 'wall', 'stall', 'bench', 'lamp', 'palm', 'railing', 'equipment', 'fort', 'canopy-post', 'rig', 'speaker', 'shrub']) {
    it(`stops a sprint at the surface of '${tag}' solids, from eight directions`, () => {
      const list = byTag.get(tag) ?? []
      expect(list.length, `no '${tag}' solids at all`).toBeGreaterThan(0)
      // Up to twelve of each kind, spread through the list.
      const step = Math.max(1, Math.floor(list.length / 12))
      let tried = 0
      let touched = 0
      let worst = 0
      for (let i = 0; i < list.length; i += step) {
        const s = list[i]
        const [cx, cz] = centreOf(s)
        const reach = reachOf(s) + PLAYER_RADIUS + 1.5
        for (let k = 0; k < 8; k += 1) {
          const a = (k / 8) * Math.PI * 2
          const sx = cx + Math.cos(a) * reach
          const sz = cz + Math.sin(a) * reach
          if (!nav.canStand(sx, sz)) continue
          tried += 1
          const run = sprint(sx, sz, -Math.cos(a), -Math.sin(a), (reach + 1) / SPRINT)
          if (run.hit) touched += 1
          worst = Math.max(worst, run.worst)
        }
      }
      console.log(`  ${tag}: ${tried} sprints, ${touched} touched, worst overlap ${(worst * 1000).toFixed(2)} mm`)
      expect(tried).toBeGreaterThan(0)
      expect(touched).toBeGreaterThan(0)
      expect(worst).toBeLessThan(EPS)
    })
  }

  it('slides along a long hedge met at 45 degrees rather than stopping dead', () => {
    // The longest straight run of the park hedge.
    const walls = (byTag.get('wall') ?? []).filter((s): s is Extract<Solid, { kind: 'capsule' }> => s.kind === 'capsule')
    let tried = 0
    let slid = 0
    for (const w of walls) {
      const ex = w.bx - w.ax
      const ez = w.bz - w.az
      const len = Math.hypot(ex, ez)
      if (len < 2) continue
      const tx = ex / len
      const tz = ez / len
      for (const side of [-1, 1]) {
        const nx = -tz * side
        const nz = tx * side
        const mx = (w.ax + w.bx) / 2
        const mz = (w.az + w.bz) / 2
        // Start 1.2 m off the hedge, a little behind its midpoint, heading in at 45 degrees.
        const sx = mx + nx * (w.r + PLAYER_RADIUS + 0.6) - tx * 1.5
        const sz = mz + nz * (w.r + PLAYER_RADIUS + 0.6) - tz * 1.5
        // Judged only where the strip along the hedge face is open: the park's
        // verge shrubs stand against the inside of its hedge, and stopping at
        // one of those is right.
        const graze = w.r + PLAYER_RADIUS + 0.05
        if (
          !nav.canStand(sx, sz) ||
          !laneClear(mx + nx * graze - tx * 1.5, mz + nz * graze - tz * 1.5, mx + nx * graze + tx * 2.5, mz + nz * graze + tz * 2.5)
        ) {
          continue
        }
        tried += 1
        const run = sprint(sx, sz, tx - nx, tz - nz, 0.5)
        expect(run.worst).toBeLessThan(EPS)
        const along = (run.x - sx) * tx + (run.z - sz) * tz
        // 0.5 s at a sprint is 2.7 m of stick; the along-wall half of that is
        // 1.9 m. Anything over a metre is a slide, not a stop.
        if (along > 1) slid += 1
      }
      if (tried >= 20) break
    }
    console.log(`  hedge at 45 degrees: ${slid}/${tried} slid along it`)
    expect(tried).toBeGreaterThan(5)
    expect(slid / tried).toBeGreaterThan(0.8)
  })

  it('keeps the main stage deck and the Pappanji off-limits', () => {
    const [x, z] = veliToWorld(STAGE_SITE[0], STAGE_SITE[1])
    expect(nav.canStand(x, z)).toBe(false)
    expect(solids.some((s) => s.tag === 'stage')).toBe(true)
    expect(solids.some((s) => s.tag === 'effigy')).toBe(true)
  })
})

describe('the crowd keeps out of the planting too', () => {
  it('puts a park visitor who ends a step in a shrub back on its edge', () => {
    const discs = plantingFootprints()
    let inNeighbour = 0
    for (const f of discs) {
      const out = pushOutOfPlanting(f.x + 0.05, f.z)
      expect(out).not.toBeNull()
      // Always out of the shrub it started in.
      expect(Math.hypot(out![0] - f.x, out![1] - f.z)).toBeGreaterThanOrEqual(f.r + CROWD_BODY_RADIUS - 1e-6)
      // The verge shrubs overlap in clumps, so one call can leave a point in a
      // neighbour; the crowd calls this every step, and the minute-long run
      // below is the real guarantee. Counted here so it cannot get worse unseen.
      if (discs.some((g) => Math.hypot(out![0] - g.x, out![1] - g.z) < g.r + CROWD_BODY_RADIUS - 1e-6)) {
        inNeighbour += 1
      }
    }
    console.log(`  one-call push from ${discs.length} shrub centres: ${inNeighbour} left touching a neighbour`)
    expect(inNeighbour).toBeLessThan(discs.length * 0.15)
  })

  it('has no park visitor standing inside a shrub after a minute of crowd', () => {
    const [cx, cz] = veliToWorld(DEFAULT_CENTER[0], DEFAULT_CENTER[1])
    const world = createCrowd({ count: 880, centerX: cx, centerZ: cz })
    world.phase = 0.4
    for (let f = 0; f < 60 * 20; f += 1) stepCrowd(world, 1 / 20)
    const discs = plantingFootprints()
    const offenders: string[] = []
    for (const agent of world.agents) {
      const group = world.groups[agent.group]
      if (!(group.playZone >= 0 || group.zone === 'walkway')) continue
      const vx = agent.x - (cx - DEFAULT_CENTER[0])
      const vz = agent.z - (cz - DEFAULT_CENTER[1])
      for (const d of discs) {
        if (Math.hypot(vx - d.x, vz - d.z) < d.r + CROWD_BODY_RADIUS - 0.02) {
          offenders.push(`${agent.x.toFixed(1)}, ${agent.z.toFixed(1)} in a ${d.kind}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })
})
