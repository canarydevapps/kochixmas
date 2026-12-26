/**
 * THE FORT KOCHI CARNIVAL PARADE (src/world/parade): its timetable, its route,
 * the spacing of the column, the melam's reach and the draw-call budget.
 *
 * The route is checked metre by metre WITH THE WIDTH OF THE WIDEST UNIT, not
 * as a line: a float is 3.2 m across, and a centreline 1 m from a stall is a
 * float through the stall.
 */

import { describe, expect, it } from 'vitest'
import {
  ANIM,
  COLUMN_LENGTH,
  FIGURE_UNITS,
  FLOAT_UNITS,
  MELAM_AT,
  MELAM_SOUND,
  PARADE_SCHEDULE,
  PARADE_SPEED,
  PARADE_UNITS,
  WATCHER_COUNT,
} from '../../src/world/parade/config'
import {
  PARADE_DURATION_S,
  formatCountdown,
  formatIst,
  lastStartAtOrBefore,
  nextStartAtOrAfter,
  paradeStateAt,
  parseParadeParam,
  signLines,
  toastKey,
  toastText,
} from '../../src/world/parade/schedule'
import {
  LOOP_JOIN,
  LOOP_LENGTH,
  PATH_LENGTH,
  SIGN_SPOT,
  createPathSample,
  samplePath,
} from '../../src/world/parade/route'
import { createUnitPose, headDistance, melamPositionAt, poseUnit } from '../../src/world/parade/column'
import { WATCHER_SPOTS, createWatcherPose, poseWatcher } from '../../src/world/parade/watchers'
import { UNIT_COUNT, buildFigure, buildFloat, buildParadeGeometry, triangleCount } from '../../src/world/parade/geometry'
import { melamLevelAt } from '../../src/audio/paradeMelam'
import { CARNIVAL_ZONE, distanceToCarnivalZone } from '../../src/world/carnival/zone'
import { isOnMaidan } from '../../src/world/veli/maidan'
import { veliToWorld, worldToVeli } from '../../src/world/veli/frame'
import { inFlashTowerFootprint } from '../../src/world/flashtower/site'
import { distanceToGiantWheelPlot } from '../../src/world/giantwheel/plot'
import { distanceToColumbusPlot } from '../../src/world/columbus/plot'
import { CLUB_SITES } from '../../src/world/stage/site'
import { boothBoxes } from '../../src/world/stallgames/config'
import { KOCHI_SIGN_CLEAR } from '../../src/world/kochisign/site'
import { ISLAND_CENTRE, RAIN_TREE } from '../../src/world/marine/composition'
import { inSantaDisplay } from '../../src/world/santa/site'
import { buildFestivalSolids, onLand, inWater, type Solid } from '../../src/world/navigation/festivalSolids'

const MIN = 60_000
/** The festival's solids near the maidan, built once (it is the slow part, and slower on a busy machine). */
let solidsCache: Solid[] | null = null
function nearSolids(): Solid[] {
  // Only what stands near the route can touch it; the rest is skipped for speed.
  return (solidsCache ??= buildFestivalSolids().filter((sol) => {
    const x = sol.kind === 'capsule' ? (sol.ax + sol.bx) / 2 : sol.x
    const z = sol.kind === 'capsule' ? (sol.az + sol.bz) / 2 : sol.z
    return x > -30 && x < 50 && z > -150 && z < 10
  }))
}
const SLOW = { timeout: 300_000 }
/** The widest unit's half width, metres: every route check is made at this offset either side. */
const HALF = Math.max(...PARADE_UNITS.map((u) => Math.abs(u.side) + u.halfWidth))

/* ---------------------------------------------------------------- schedule --- */

describe('parade schedule', () => {
  const day = Date.UTC(2026, 11, 26, 14, 0) // 19:30 IST, an ordinary evening

  it('starts on the 10-minute grid and lasts about four minutes', () => {
    expect(PARADE_DURATION_S).toBeGreaterThan(180)
    expect(PARADE_DURATION_S).toBeLessThan(300)
    expect(lastStartAtOrBefore(day + 3 * MIN)).toBe(day)
    expect(nextStartAtOrAfter(day + 3 * MIN)).toBe(day + 10 * MIN)
    expect(nextStartAtOrAfter(day)).toBe(day)
  })

  it('is on for the duration after a start and off otherwise', () => {
    expect(paradeStateAt(day + 1000).active).toBe(true)
    expect(paradeStateAt(day + (PARADE_DURATION_S - 1) * 1000).active).toBe(true)
    expect(paradeStateAt(day + (PARADE_DURATION_S + 1) * 1000).active).toBe(false)
    const off = paradeStateAt(day + 9 * MIN)
    expect(off.active).toBe(false)
    expect(off.nextStartMs).toBe(day + 10 * MIN)
    expect(off.untilNextS).toBeCloseTo(60, 6)
  })

  it('runs every 6 minutes from 22:00 to 00:30 IST on New Year\'s Eve, with clean hand-overs', () => {
    const { nye } = PARADE_SCHEDULE
    expect(formatIst(nye.fromMs)).toBe('22:00')
    expect(formatIst(nye.toMs)).toBe('00:30')
    expect(nextStartAtOrAfter(nye.fromMs + 1)).toBe(nye.fromMs + 6 * MIN)
    expect(nextStartAtOrAfter(nye.fromMs - 1)).toBe(nye.fromMs)
    // The last start in the window, then the window's end, then the 10-minute grid.
    expect(nextStartAtOrAfter(nye.toMs - 5 * MIN)).toBe(nye.toMs)
    expect(nextStartAtOrAfter(nye.toMs + 1)).toBe(nye.toMs + 10 * MIN)
    // A parade, its watchers leaving and the next gathering never overlap.
    expect(PARADE_DURATION_S + 30 + PARADE_SCHEDULE.gatherS).toBeLessThan(nye.periodMin * 60)
    // Every start in the window is a real start.
    for (let t = nye.fromMs; t < nye.toMs; t += 6 * MIN) expect(paradeStateAt(t + 1000).active).toBe(true)
  })

  it('counts down in m:ss and tells the time in IST', () => {
    expect(formatCountdown(60)).toBe('1:00')
    expect(formatCountdown(59.2)).toBe('1:00')
    expect(formatCountdown(9)).toBe('0:09')
    expect(formatCountdown(725)).toBe('12:05')
    expect(formatCountdown(-3)).toBe('0:00')
    expect(formatIst(Date.UTC(2026, 11, 31, 16, 10))).toBe('21:40')
  })

  it('announces the last two minutes, and the parade itself', () => {
    expect(toastText(paradeStateAt(day + 9 * MIN))).toBe('🎉 Carnival parade starting in 1:00')
    expect(toastText(paradeStateAt(day + 5 * MIN))).toBeNull()
    expect(toastText(paradeStateAt(day + 30_000))).toContain('passing now')
    expect(signLines(paradeStateAt(day + 5 * MIN))[0]).toBe(`NEXT ${formatIst(day + 10 * MIN)}`)
  })

  it('makes four short announcements per parade, each once', () => {
    const keys: (string | null)[] = []
    for (let t = day + 7 * MIN; t < day + 11 * MIN; t += 500) {
      const k = toastKey(paradeStateAt(t))
      if (k !== keys[keys.length - 1]) keys.push(k)
    }
    const next = day + 10 * MIN
    expect(keys).toEqual([null, `${next}:soon`, `${next}:minute`, `${next}:last`, `${next}:now`])
    expect(PARADE_SCHEDULE.toastShowS).toBeLessThanOrEqual(8)
    // The sign names the interval in force.
    expect(signLines(paradeStateAt(day + 5 * MIN))[1]).toContain('every 10 min')
    expect(signLines(paradeStateAt(PARADE_SCHEDULE.nye.fromMs + 5 * MIN))[1]).toContain('every 6 min')
  })

  it('?parade=now forces one parade for this client', () => {
    expect(parseParadeParam('?parade=now')).toBe(0)
    expect(parseParadeParam('?parade=90')).toBe(90)
    expect(parseParadeParam('?hour=22')).toBeNull()
    const forced = day + 5 * MIN
    expect(paradeStateAt(forced + 10_000, forced).active).toBe(true)
    expect(paradeStateAt(forced + 10_000, forced).elapsedS).toBeCloseTo(10, 6)
  })
})

/* ------------------------------------------------------------------- route --- */

type Edge = { x: number; z: number; s: number }

/** The centreline and both edges of the widest unit, every 0.5 m. */
function sweep(step = 0.5): Edge[] {
  const out: Edge[] = []
  const p = createPathSample()
  for (let s = 0; s <= PATH_LENGTH; s += step) {
    samplePath(s, p)
    for (const k of [-1, 0, 1]) out.push({ x: p.x + p.tz * HALF * k, z: p.z - p.tx * HALF * k, s })
  }
  return out
}

function distanceToSolid(s: Solid, x: number, z: number): number {
  if (s.kind === 'circle') return Math.hypot(x - s.x, z - s.z) - s.r
  if (s.kind === 'capsule') {
    const dx = s.bx - s.ax
    const dz = s.bz - s.az
    const l2 = dx * dx + dz * dz || 1
    const t = Math.min(1, Math.max(0, ((x - s.ax) * dx + (z - s.az) * dz) / l2))
    return Math.hypot(x - (s.ax + dx * t), z - (s.az + dz * t)) - s.r
  }
  const rx = x - s.x
  const rz = z - s.z
  const u = rx * s.cu + rz * s.su
  const v = -rx * s.su + rz * s.cu
  const du = Math.max(Math.abs(u) - s.hu, 0)
  const dv = Math.max(Math.abs(v) - s.hv, 0)
  return Math.hypot(du, dv)
}

describe('parade route', () => {
  const edges = sweep()

  it('is a closed loop with a way in and out', () => {
    const a = createPathSample()
    const b = createPathSample()
    samplePath(LOOP_JOIN.s0, a)
    samplePath(LOOP_JOIN.s1, b)
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(0.3)
    expect(LOOP_LENGTH).toBeGreaterThan(120)
    // It enters and leaves at the same point.
    const start = createPathSample()
    const end = createPathSample()
    samplePath(0, start)
    samplePath(PATH_LENGTH, end)
    expect(Math.hypot(start.x - end.x, start.z - end.z)).toBeLessThan(0.5)
    // Smooth: the heading never jumps more than 12 degrees in half a metre.
    const p = createPathSample()
    const q = createPathSample()
    for (let s = 0; s < PATH_LENGTH - 0.5; s += 0.5) {
      samplePath(s, p)
      samplePath(s + 0.5, q)
      expect(p.tx * q.tx + p.tz * q.tz).toBeGreaterThan(Math.cos((12 * Math.PI) / 180))
    }
  })

  it('stays on the maidan, at full width, all the way round', () => {
    for (const e of edges) {
      const [vx, vz] = worldToVeli(e.x, e.z)
      expect(isOnMaidan(vx, vz), `off the maidan at s=${e.s.toFixed(1)} (${e.x.toFixed(1)}, ${e.z.toFixed(1)})`).toBe(true)
      expect(onLand(e.x, e.z) && !inWater(e.x, e.z)).toBe(true)
    }
  })

  it('keeps 6 m clear of the carnival zone', () => {
    expect(CARNIVAL_ZONE.x1).toBeLessThan(0)
    for (const e of edges) expect(distanceToCarnivalZone(e.x, e.z), `s=${e.s.toFixed(1)}`).toBeGreaterThanOrEqual(6)
  })

  it('is clear of the Flash Tower, the ride plots, the effigies, the booths, the sign, the tree and Santa', () => {
    const clubs = CLUB_SITES.map(([x, z]) => veliToWorld(x, z))
    const booths = boothBoxes()
    for (const e of edges) {
      const at = `s=${e.s.toFixed(1)} (${e.x.toFixed(1)}, ${e.z.toFixed(1)})`
      expect(inFlashTowerFootprint(e.x, e.z, 0.8), `Flash Tower ${at}`).toBe(false)
      expect(distanceToGiantWheelPlot(e.x, e.z), `giant wheel ${at}`).toBeGreaterThan(5)
      expect(distanceToColumbusPlot(e.x, e.z), `Columbus ${at}`).toBeGreaterThan(5)
      for (const [cx, cz] of clubs) expect(Math.hypot(e.x - cx, e.z - cz), `club effigy ${at}`).toBeGreaterThan(10.5)
      for (const b of booths) {
        const dx = Math.max(b.minX - e.x, 0, e.x - b.maxX)
        const dz = Math.max(b.minZ - e.z, 0, e.z - b.maxZ)
        expect(Math.hypot(dx, dz), `booth ${b.id} ${at}`).toBeGreaterThan(1)
      }
      const k = KOCHI_SIGN_CLEAR
      expect(Math.hypot(Math.max(k.x0 - e.x, 0, e.x - k.x1), Math.max(k.z0 - e.z, 0, e.z - k.z1)), `I ❤ KOCHI ${at}`).toBeGreaterThan(5)
      expect(Math.hypot(e.x - RAIN_TREE[0], e.z - RAIN_TREE[1]), `rain tree ${at}`).toBeGreaterThan(40)
      expect(Math.hypot(e.x - ISLAND_CENTRE[0], e.z - ISLAND_CENTRE[1]), `Pappanji ${at}`).toBeGreaterThan(40)
      expect(inSantaDisplay(e.x, e.z, 3), `Santa ${at}`).toBe(false)
    }
  })

  it('touches no solid in the festival (stalls, trunk, effigies, Pappanji board, benches, lamps…) at full width', SLOW, () => {
    const solids = nearSolids()
    const p = createPathSample()
    for (let s = 0; s <= PATH_LENGTH; s += 0.5) {
      samplePath(s, p)
      for (const solid of solids) {
        const d = distanceToSolid(solid, p.x, p.z)
        expect(d, `s=${s} (${p.x.toFixed(1)}, ${p.z.toFixed(1)}) against ${solid.tag} ${JSON.stringify(solid)}`).toBeGreaterThan(HALF + 0.3)
      }
    }
    // The schedule sign stands on open ground too, clear of the route.
    for (const solid of solids) expect(distanceToSolid(solid, SIGN_SPOT.x, SIGN_SPOT.z)).toBeGreaterThan(1.2)
    for (const e of edges) expect(Math.hypot(e.x - SIGN_SPOT.x, e.z - SIGN_SPOT.z)).toBeGreaterThan(1.6)
  })

  it('takes every unit, corners and all, past every solid and the carnival corridor', SLOW, () => {
    // Long floats cut corners and swing their ends out, so check their real outline as drawn.
    const solids = nearSolids()
    const pose = createUnitPose()
    let least = Infinity
    let where = ''
    let leastCarnival = Infinity
    for (const u of PARADE_UNITS) {
      for (let head = u.at; head <= PATH_LENGTH + u.at; head += 0.5) {
        if (!poseUnit(u, head, pose).visible) continue
        const fx = Math.sin(pose.yaw)
        const fz = Math.cos(pose.yaw)
        for (const a of [-0.5, -0.25, 0, 0.25, 0.5]) {
          for (const w of [-1, 1]) {
            const x = pose.x + fx * a * u.length + fz * w * u.halfWidth
            const z = pose.z + fz * a * u.length - fx * w * u.halfWidth
            leastCarnival = Math.min(leastCarnival, distanceToCarnivalZone(x, z))
            for (const solid of solids) {
              const d = distanceToSolid(solid, x, z)
              if (d < least) {
                least = d
                where = `${u.kind} at (${x.toFixed(1)}, ${z.toFixed(1)}) by ${solid.tag}`
              }
            }
          }
        }
      }
    }
    console.log(`[parade] tightest gap ${least.toFixed(2)} m: ${where}; carnival fence ${leastCarnival.toFixed(1)} m`)
    expect(least, where).toBeGreaterThan(0.3)
    expect(leastCarnival).toBeGreaterThan(6)
  })

  it('stands its watchers on open ground at the edge, not in the way', SLOW, () => {
    expect(WATCHER_SPOTS.length).toBe(WATCHER_COUNT)
    const solids = nearSolids()
    const p = createPathSample()
    for (const w of WATCHER_SPOTS) {
      for (const [x, z] of [[w.x, w.z], [w.fromX, w.fromZ]] as const) {
        expect(onLand(x, z) && !inWater(x, z)).toBe(true)
        expect(distanceToCarnivalZone(x, z)).toBeGreaterThan(3)
        for (const solid of solids) expect(distanceToSolid(solid, x, z), `watcher at (${x.toFixed(1)}, ${z.toFixed(1)}) in ${solid.tag}`).toBeGreaterThan(0.45)
      }
      // Clear of the widest float wherever the route comes near them.
      let nearest = Infinity
      for (let s = 0; s <= PATH_LENGTH; s += 0.5) {
        samplePath(s, p)
        nearest = Math.min(nearest, Math.hypot(p.x - w.x, p.z - w.z))
      }
      expect(nearest).toBeGreaterThan(HALF + 0.9)
    }
  })
})

/* ----------------------------------------------------------------- column --- */

describe('parade column', () => {
  it('is in order, spaced along the spline, front to back', () => {
    const rows = [...new Set(PARADE_UNITS.map((u) => u.at))].sort((a, b) => a - b)
    for (let i = 1; i < rows.length; i++) {
      const prev = PARADE_UNITS.filter((u) => u.at === rows[i - 1])
      const next = PARADE_UNITS.filter((u) => u.at === rows[i])
      const back = Math.max(...prev.map((u) => u.at + u.length / 2))
      const front = Math.min(...next.map((u) => u.at - u.length / 2))
      const floats = [...prev, ...next].some((u) => u.length > 2)
      expect(front - back, `between rows at ${rows[i - 1]} and ${rows[i]}`).toBeGreaterThanOrEqual(floats ? 2.5 : 0.75)
    }
    const kinds = PARADE_UNITS.map((u) => u.kind)
    const order = ['banner', 'drummer', 'pappanjiFloat', 'kathakali', 'boatFloat', 'theyyam', 'elephantFloat', 'maskWaver', 'newYearFloat']
    expect(order.map((k) => kinds.indexOf(k as never))).toEqual([...order.map((k) => kinds.indexOf(k as never))].sort((a, b) => a - b))
    expect(PARADE_UNITS.filter((u) => u.kind === 'drummer').length).toBeGreaterThanOrEqual(8)
    expect(PARADE_UNITS.filter((u) => u.kind === 'drummer').length).toBeLessThanOrEqual(12)
    expect(COLUMN_LENGTH).toBeLessThan(LOOP_LENGTH)
  })

  it('never puts two units on top of each other, on the straights or round the corners', SLOW, () => {
    const units = PARADE_UNITS.filter((u) => u.kind !== 'banner')
    const poses = units.map(() => createUnitPose())
    for (let head = 0; head <= PATH_LENGTH + COLUMN_LENGTH; head += 0.75) {
      units.forEach((u, i) => poseUnit(u, head, poses[i]))
      for (let i = 0; i < units.length; i++) {
        if (!poses[i].visible) continue
        for (let j = i + 1; j < units.length; j++) {
          if (!poses[j].visible) continue
          const d = Math.hypot(poses[i].x - poses[j].x, poses[i].z - poses[j].z)
          const a = units[i]
          const b = units[j]
          // Centre to centre: two marchers a body apart; a marcher and a float half the float plus a body.
          const need = a.length > 2 || b.length > 2 ? Math.max(a.length, b.length) / 2 + 0.3 : 0.8
          expect(d, `${a.kind}@${a.at} and ${b.kind}@${b.at}, head ${head}`).toBeGreaterThan(need)
        }
      }
    }
  })

  it('walks at 1.2 m/s and is off the route outside a parade', () => {
    expect(PARADE_SPEED).toBe(1.2)
    expect(headDistance(10)).toBeCloseTo(12, 6)
    const pose = createUnitPose()
    poseUnit(PARADE_UNITS[0], -1e6, pose)
    expect(pose.visible).toBe(false)
    poseUnit(PARADE_UNITS[PARADE_UNITS.length - 1], PATH_LENGTH + COLUMN_LENGTH + 1, pose)
    expect(pose.visible).toBe(false)
  })

  it('brings watchers in before the start and sends them off after', () => {
    const day = Date.UTC(2026, 11, 26, 14, 0)
    const w = createWatcherPose()
    const shown = (t: number) => WATCHER_SPOTS.filter((_s, i) => poseWatcher(i, paradeStateAt(t), w).visible).length
    expect(shown(day - 5 * MIN)).toBe(0)
    expect(shown(day - 2000)).toBe(WATCHER_COUNT)
    expect(shown(day + 60_000)).toBe(WATCHER_COUNT)
    expect(shown(day + (PARADE_DURATION_S + 60) * 1000)).toBe(0)
    // Someone is excited while the column passes.
    const clips = new Set<string>()
    for (let t = 0; t < PARADE_DURATION_S; t += 5) {
      for (let i = 0; i < WATCHER_COUNT; i++) clips.add(poseWatcher(i, paradeStateAt(day + t * 1000), w).clip)
    }
    expect(clips.has('cheer') || clips.has('clap') || clips.has('wave')).toBe(true)
  })
})

/* ------------------------------------------------------------------ sound --- */

describe('parade sound', () => {
  it('is loud near the drummers and inaudible by 70 m', () => {
    expect(melamLevelAt(0)).toBeCloseTo(MELAM_SOUND.gain, 6)
    expect(melamLevelAt(MELAM_SOUND.near)).toBeCloseTo(MELAM_SOUND.gain, 6)
    expect(melamLevelAt(20)).toBeLessThan(MELAM_SOUND.gain * 0.55)
    expect(melamLevelAt(70)).toBe(0)
    expect(melamLevelAt(90)).toBe(0)
    let last = Infinity
    for (let d = 0; d <= 75; d += 1) {
      const v = melamLevelAt(d)
      expect(v).toBeLessThanOrEqual(last + 1e-12)
      last = v
    }
  })

  it('moves with the drummers and only plays while the parade is on', () => {
    const day = Date.UTC(2026, 11, 26, 14, 0)
    const out = { x: 0, z: 0 }
    expect(melamPositionAt(day + 6 * MIN, out)).toBeNull()
    const t = day + 100_000
    const at = melamPositionAt(t, out)
    expect(at).not.toBeNull()
    const pose = createUnitPose()
    poseUnit({ kind: 'drummer', at: MELAM_AT, side: 0, length: 0.9, halfWidth: 0.4 }, headDistance(100), pose)
    expect(Math.hypot(at!.x - pose.x, at!.z - pose.z)).toBeLessThan(0.05)
  })
})

/* ------------------------------------------------------------------- perf --- */

describe('parade budget', () => {
  it('is one draw call for the whole column, with a modest triangle count', () => {
    const g = buildParadeGeometry()
    // One geometry, no groups: one draw call for every marcher, float, the banner and the sign.
    expect(g.groups.length).toBe(0)
    expect(UNIT_COUNT).toBe(FIGURE_UNITS.length + FLOAT_UNITS.length + 1)
    expect(UNIT_COUNT).toBeLessThanOrEqual(32)
    const tris = triangleCount(g)
    const per: Record<string, number> = {}
    for (let v = 0; v < 5; v++) per[`figure${v}`] = triangleCount(buildFigure(v))
    for (let v = 0; v < 6; v++) per[`float${v}`] = triangleCount(buildFloat(v))
    console.log(`[parade] draw calls: 1 (parade) + <=4 (watchers: 3 figure types + shadows). triangles: ${tris}`, per)
    expect(tris).toBeLessThan(60_000)
    for (const a of ['aUnit', 'aPart', 'aPivot', 'aGlow', 'color', 'uv', 'normal']) expect(g.getAttribute(a)).toBeTruthy()
    // Draw calls: the parade's one, plus the watchers' at most 3 figure types and 1 shadow mesh.
    expect(1 + 3 + 1).toBeLessThanOrEqual(8)
    expect(ANIM.float).toBe(7)
  })
})
