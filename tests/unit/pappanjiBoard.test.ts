/**
 * The Pappanji countdown board (src/world/pappanjiboard): what it says, that
 * it reads the HUD's clock, where it stands, what it costs, and that its
 * Malayalam is drawn whole.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Color } from 'three'
import { beforeAll, describe, expect, it } from 'vitest'

import { EVENT, FINALE_DURATION_MS } from '../../src/event'
import { countdownAt } from '../../src/hooks/useCountdown'
import { GREETING_MALAYALAM } from '../../src/world/pappanji/midnightSequence'
import { BASE_LAMPS, EFFIGY_SITE } from '../../src/world/pappanji/islandBurnSite'
import { PAPPANJI_CONTRACT, PAPPANJI_FACING, PAPPANJI_ISLAND_MOUNT, buildEffigy } from '../../src/world/pappanji/Pappanji'
import { FLOODLIGHT_SITES, WATER_Y, islandHeightAt } from '../../src/world/marine/island/islandSite'
import { OPENING_CAMERA_POSITION } from '../../src/world/openingView'
import { BRIDGE_NAV, buildFestivalSolids, type Solid } from '../../src/world/navigation/festivalSolids'
import { createGroundSample, getPlayerNav } from '../../src/world/navigation/playerNav'
import { formatDistance, planBankRail } from '../../src/world/marine/bankrail/bankRailPlan'
import { PAPPANJI_CAMERA_REACH, buildWorldCameraObstacles } from '../../src/world/avatar/camera/worldObstacles'
import {
  FINAL_MS,
  GREETING_EN,
  GREETING_ML,
  TITLE_EN,
  TITLE_ML,
  boardFace,
  finalPulse,
  formatBoard,
} from '../../src/world/pappanjiboard/face'
import { CANVAS_H, CANVAS_SCALE, CANVAS_W, CH, CW, FACE_H, drawBoard } from '../../src/world/pappanjiboard/draw'
import { buildBoardGeometry, bulbPositions } from '../../src/world/pappanjiboard/geometry'
import {
  BOARD_AHEAD,
  BOARD_TOP,
  BOARD_W,
  BOARD_Z_MAX,
  BOARD_Z_MIN,
  FOOT_H,
  FOOT_SIZE,
  FOOT_Y,
  FRAME_BAR,
  FRAME_DEPTH,
  FRAME_Z,
  PANEL_BACK_Z,
  PANEL_BOTTOM,
  PANEL_DEPTH,
  PANEL_H,
  PANEL_W,
  PAPPANJI_BOARD,
  PAPPANJI_BOARD_DRAW_CALLS,
  PAPPANJI_TOE_REACH,
  POST_FOOT_Y,
  POST_SIZE,
  POST_X,
  POST_Z,
  ROBE_HEM_WIDTH,
  TOE_GAP,
  boardForward,
  boardToWorld,
  pappanjiBoardSolids,
} from '../../src/world/pappanjiboard/site'

const sourceOf = (relative: string) =>
  readFileSync(fileURLToPath(new URL(`../../src/${relative}`, import.meta.url)), 'utf8')

const T = EVENT.target.getTime()
/** The countdown an ordinary visitor sees `msBefore` ms before midnight (negative: after). */
const at = (msBefore: number) => countdownAt(EVENT.target, T - msBefore, null, 0)
const s = (d: number, h: number, m: number, sec: number) => ((d * 24 + h) * 60 + m) * 60_000 + sec * 1000

/* ----------------------------------------------------------- formatting --- */

describe('what the board says', () => {
  it('counts down to IST midnight, 1 Jan 2027', () => {
    expect(EVENT.target.toISOString()).toBe(new Date('2027-01-01T00:00:00+05:30').toISOString())
  })

  it('reads DD days HH:MM:SS, zero padded', () => {
    expect(formatBoard(at(s(6, 0, 40, 43)))).toBe('06 days 00:40:43')
    expect(formatBoard(at(s(13, 4, 22, 10) + 400))).toBe('13 days 04:22:10')
    expect(boardFace(at(s(6, 0, 40, 43))).mode).toBe('countdown')
  })

  it('rolls the days over at exactly 24 h', () => {
    expect(formatBoard(at(s(1, 0, 0, 0)))).toBe('01 days 00:00:00')
    expect(formatBoard(at(s(1, 0, 0, 0) - 1000))).toBe('00 days 23:59:59')
    expect(formatBoard(at(s(2, 0, 0, 0) + 999))).toBe('02 days 00:00:00')
  })

  it('switches to the big seconds for the last minute, and not before', () => {
    expect(boardFace(at(FINAL_MS)).mode).toBe('countdown')
    expect(formatBoard(at(FINAL_MS))).toBe('00 days 00:01:00')
    expect(boardFace(at(FINAL_MS - 1)).mode).toBe('final')
    expect(formatBoard(at(59_500))).toBe('59')
    expect(formatBoard(at(10_000))).toBe('10')
    expect(formatBoard(at(500))).toBe('00')
  })

  it('pulses gently in the last minute: smooth, zero at each turn-over, never outside 0..1', () => {
    expect(finalPulse(at(s(0, 0, 5, 0)))).toBe(0)
    for (let ms = 59_999; ms > 0; ms -= 37) {
      const p = finalPulse(at(ms))
      expect(p).toBeGreaterThanOrEqual(0)
      expect(p).toBeLessThanOrEqual(1)
    }
    // No step at a turn-over: either side of a second boundary is near zero.
    expect(finalPulse(at(30_001))).toBeLessThan(0.01)
    expect(finalPulse(at(29_999))).toBeLessThan(0.01)
    expect(finalPulse(at(29_500))).toBeCloseTo(1, 5)
  })

  it('greets the New Year at 00:00, and celebrates through the finale', () => {
    const zero = boardFace(at(0))
    expect(zero.mode).toBe('greeting')
    expect(zero.celebrating).toBe(true)
    expect(formatBoard(at(0))).toBe(`HAPPY NEW YEAR 2027 \u00B7 ${GREETING_ML}`)
    expect(boardFace(at(-(FINALE_DURATION_MS - 1000))).celebrating).toBe(true)
    const later = boardFace(at(-(FINALE_DURATION_MS + 1000)))
    expect(later.mode).toBe('greeting')
    expect(later.celebrating).toBe(false)
    expect(finalPulse(at(-5000))).toBe(0)
  })

  it('changes its key exactly when the displayed second changes (the 1 Hz repaint)', () => {
    const keys = new Set<string>()
    let changes = 0
    let last = ''
    // (2:10, 2:00]: the displayed seconds 2:09 down to 2:00, ten of them.
    for (let ms = s(0, 0, 2, 10) - 50; ms > s(0, 0, 2, 0); ms -= 50) {
      const key = boardFace(at(ms)).key
      keys.add(key)
      if (key !== last) changes++
      last = key
    }
    expect(keys.size).toBe(10)
    expect(changes).toBe(10)
    // And it holds still through the greeting.
    expect(boardFace(at(-61_000)).key).toBe(boardFace(at(-62_000)).key)
  })
})

/* ------------------------------------------------------- same as the HUD --- */

describe('it agrees with the HUD', () => {
  it('shows the very fields the HUD shows, at any moment', () => {
    const pad = (n: number) => String(n).padStart(2, '0')
    for (const ms of [s(6, 0, 40, 43), s(0, 23, 59, 59), 61_234, 59_001, 1, s(12, 7, 3, 9) + 777]) {
      const hud = at(ms)
      const face = boardFace(hud)
      expect(face.days).toBe(pad(hud.days))
      expect(face.hours).toBe(pad(hud.hours))
      expect(face.minutes).toBe(pad(hud.minutes))
      expect(face.seconds).toBe(pad(hud.seconds))
    }
  })

  it('reads the HUD hook\u2019s own reading, server clock and rehearsal included', () => {
    const hook = sourceOf('hooks/useCountdown.ts')
    expect(hook).toMatch(/export function readCountdown\(target: Date\): Countdown \{\s*return read\(target\)\s*\}/)
    const board = sourceOf('world/pappanjiboard/PappanjiBoard.tsx')
    expect(board).toMatch(/readCountdown\(EVENT\.target\)/)
    const code = board.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    expect(code).not.toMatch(/Date\.now\(\)/)
    expect(code).not.toMatch(/new Date\(/)
  })
})

/* --------------------------------------------------------------- placement --- */

/** Points over the board's whole plan footprint, world (x, z). */
function footprint(step = 0.1): [number, number][] {
  const out: [number, number][] = []
  for (let lx = -BOARD_W / 2; lx <= BOARD_W / 2 + 1e-9; lx += step) {
    for (let lz = BOARD_Z_MIN; lz <= BOARD_Z_MAX + 1e-9; lz += step) {
      const [x, z] = boardToWorld(lx, lz)
      out.push([x, z])
    }
  }
  return out
}

function distanceToSolid(sd: Solid, x: number, z: number): number {
  if (sd.kind === 'circle') return Math.hypot(x - sd.x, z - sd.z) - sd.r
  if (sd.kind === 'capsule') {
    const dx = sd.bx - sd.ax
    const dz = sd.bz - sd.az
    const len2 = dx * dx + dz * dz
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - sd.ax) * dx + (z - sd.az) * dz) / len2)) : 0
    return Math.hypot(x - (sd.ax + dx * t), z - (sd.az + dz * t)) - sd.r
  }
  const rx = x - sd.x
  const rz = z - sd.z
  const u = rx * sd.cu + rz * sd.su
  const v = -rx * sd.su + rz * sd.cu
  const qu = Math.abs(u) - sd.hu
  const qv = Math.abs(v) - sd.hv
  return Math.hypot(Math.max(qu, 0), Math.max(qv, 0)) + Math.min(Math.max(qu, qv), 0)
}

const bearing = (fromX: number, fromZ: number, toX: number, toZ: number) => Math.atan2(toX - fromX, toZ - fromZ)
const angleBetween = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))

/** His forward, world (x, z): the -z-forward model turned by his facing. */
const HIS_FORWARD: [number, number] = [-Math.sin(PAPPANJI_FACING), -Math.cos(PAPPANJI_FACING)]

/**
 * The figure as drawn, in his own frame (feet at y = 0, front toward -z,
 * metres): every vertex of the merged cloth and frame, with its colour.
 */
type Vertex = { x: number; y: number; z: number; r: number; g: number; b: number; cloth: boolean }
let figure: Vertex[] | null = null
function figureVertices(): Vertex[] {
  if (figure) return figure
  const built = buildEffigy(20261231)
  const out: Vertex[] = []
  for (const [geometry, cloth] of [[built.cloth, true], [built.frame, false]] as const) {
    const p = geometry.getAttribute('position')
    const c = geometry.getAttribute('color')
    for (let i = 0; i < p.count; i++) {
      out.push({ x: p.getX(i), y: p.getY(i), z: p.getZ(i), r: c.getX(i), g: c.getY(i), b: c.getZ(i), cloth })
    }
    geometry.dispose()
  }
  figure = out
  return out
}

/** The front-most thing he has near the ground (boot toes, toe boards), metres in front of his feet. */
function measuredToeReach(): number {
  let reach = 0
  for (const v of figureVertices()) if (v.y < 3.2 && -v.z > reach) reach = -v.z
  return reach
}

/** The blue robe's half-width at the hem, measured off the drawn vertices. */
function measuredHemHalfWidth(): number {
  const robe = new Color('#2b2fc4')
  let half = 0
  for (const v of figureVertices()) {
    if (!v.cloth || v.y < 2.2 || v.y > 3.2) continue
    if (Math.abs(v.r - robe.r) > 1e-3 || Math.abs(v.g - robe.g) > 1e-3 || Math.abs(v.b - robe.b) > 1e-3) continue
    half = Math.max(half, Math.abs(v.x))
  }
  return half
}

/**
 * The board's solid parts as boxes in its model frame (which shares his
 * height datum: both stand on the soil at his feet).
 */
function boardBoxes(): { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }[] {
  const out = [
    // Panel and frame together.
    {
      x0: -BOARD_W / 2,
      x1: BOARD_W / 2,
      y0: PANEL_BOTTOM - FRAME_BAR,
      y1: BOARD_TOP + FRAME_BAR * 1.4,
      z0: Math.min(-PANEL_DEPTH / 2, FRAME_Z - FRAME_DEPTH / 2),
      z1: FRAME_Z + FRAME_DEPTH / 2,
    },
  ]
  for (const sx of [-1, 1]) {
    out.push({ x0: sx * POST_X - POST_SIZE / 2, x1: sx * POST_X + POST_SIZE / 2, y0: POST_FOOT_Y, y1: BOARD_TOP, z0: POST_Z - POST_SIZE / 2, z1: POST_Z + POST_SIZE / 2 })
    out.push({ x0: sx * POST_X - FOOT_SIZE / 2, x1: sx * POST_X + FOOT_SIZE / 2, y0: FOOT_Y - FOOT_H / 2, y1: FOOT_Y + FOOT_H / 2, z0: POST_Z - FOOT_SIZE / 2, z1: POST_Z + FOOT_SIZE / 2 })
  }
  return out
}

describe('where the board stands: at his feet, touching him', () => {
  let solids: Solid[]
  beforeAll(() => {
    solids = buildFestivalSolids()
  })

  it('faces exactly where he faces, so it stands square across his front', () => {
    const [fx, fz] = boardForward()
    expect(angleBetween(Math.atan2(fx, fz), Math.atan2(HIS_FORWARD[0], HIS_FORWARD[1]))).toBeLessThan(1e-9)
    // On his own axis, in front of him.
    const dx = PAPPANJI_BOARD.x - EFFIGY_SITE.x
    const dz = PAPPANJI_BOARD.z - EFFIGY_SITE.z
    expect(dx * HIS_FORWARD[0] + dz * HIS_FORWARD[1]).toBeCloseTo(BOARD_AHEAD, 9)
    expect(Math.abs(dx * HIS_FORWARD[1] - dz * HIS_FORWARD[0])).toBeLessThan(1e-9)
    // Standing on the soil his feet stand on.
    expect(PAPPANJI_BOARD.y).toBe(PAPPANJI_ISLAND_MOUNT[1])
    // And it turns its face to the opening shot: well within readable.
    const toCamera = bearing(PAPPANJI_BOARD.x, PAPPANJI_BOARD.z, OPENING_CAMERA_POSITION[0], OPENING_CAMERA_POSITION[2])
    expect((angleBetween(Math.atan2(fx, fz), toCamera) * 180) / Math.PI).toBeLessThan(30)
    // From the opening camera it is at his feet: within 8 degrees of him.
    const cam: [number, number] = [OPENING_CAMERA_POSITION[0], OPENING_CAMERA_POSITION[2]]
    const toBoard = bearing(cam[0], cam[1], PAPPANJI_BOARD.x, PAPPANJI_BOARD.z)
    const toHim = bearing(cam[0], cam[1], EFFIGY_SITE.x, EFFIGY_SITE.z)
    expect((angleBetween(toBoard, toHim) * 180) / Math.PI).toBeLessThan(8)
  })

  it('touches his toes: its back is a hand\u2019s breadth off the front of his boots, measured off the mesh', () => {
    const reach = measuredToeReach()
    expect(Math.abs(reach - PAPPANJI_TOE_REACH)).toBeLessThan(0.1)
    const back = BOARD_AHEAD + PANEL_BACK_Z
    expect(back - reach).toBeGreaterThan(0)
    expect(back - reach).toBeLessThan(0.15)
    expect(back).toBeCloseTo(PAPPANJI_TOE_REACH + TOE_GAP, 9)
  })

  it('passes through no part of him: not a vertex of the figure is inside the board', () => {
    const boxes = boardBoxes()
    let inside = 0
    for (const v of figureVertices()) {
      // His frame to the board's: his -z is the board's +z (minus how far ahead it stands), his x its -x.
      const lx = -v.x
      const ly = v.y
      const lz = -v.z - BOARD_AHEAD
      for (const b of boxes) {
        if (lx > b.x0 && lx < b.x1 && ly > b.y0 && ly < b.y1 && lz > b.z0 && lz < b.z1) inside++
      }
    }
    expect(inside).toBe(0)
  })

  it('is about as wide as the bottom of his robe, and he still frames it', () => {
    const hem = measuredHemHalfWidth() * 2
    expect(Math.abs(hem - ROBE_HEM_WIDTH)).toBeLessThan(0.5)
    expect(BOARD_W / hem).toBeGreaterThan(0.8)
    expect(BOARD_W / hem).toBeLessThan(1)
    expect(BOARD_W).toBeGreaterThan(11)
    // The face keeps the canvas's aspect, so the layout is not stretched.
    expect(PANEL_W / PANEL_H).toBeCloseTo(CW / FACE_H, 6)
    // And the canvas is painted at twice the layout, so the big face stays crisp.
    expect(CANVAS_SCALE).toBeGreaterThanOrEqual(2)
    expect(CANVAS_W).toBe(CW * CANVAS_SCALE)
    expect(CANVAS_H).toBe(CH * CANVAS_SCALE)
    expect(CANVAS_W / PANEL_W).toBeGreaterThan(150) // px a metre
    // A screen, not a sign: tall enough to fill the view from his feet...
    expect(BOARD_TOP - PANEL_BOTTOM).toBeGreaterThan(6)
    // ...hiding the shoes behind it ("under here")...
    expect(PANEL_BOTTOM).toBeLessThan(PAPPANJI_CONTRACT.footingTopY)
    // ...and still well under his waist: he towers over it.
    expect(BOARD_TOP).toBeLessThan(EFFIGY_SITE.height * 0.3)
    // Clear of the water.
    expect(PAPPANJI_BOARD.y + PANEL_BOTTOM - FRAME_BAR - WATER_Y).toBeGreaterThan(1.5)
  })

  it('stands at the island\u2019s front waterline on piles, clear of his footing, lights and stakes', () => {
    for (const sx of [-1, 1]) {
      const [x, z] = boardToWorld(sx * POST_X, POST_Z)
      const bed = Math.min(WATER_Y, islandHeightAt(x, z) ?? WATER_Y)
      // The pile goes on down into the bed, under the water: it does not stand on air.
      expect(PAPPANJI_BOARD.y + POST_FOOT_Y).toBeLessThan(bed - 0.3)
    }
    const cos = Math.cos(PAPPANJI_FACING)
    const sin = Math.sin(PAPPANJI_FACING)
    const frame = PAPPANJI_CONTRACT.scaffold.uprights.map(([lx, , lz]) => [
      PAPPANJI_ISLAND_MOUNT[0] + lx * cos + lz * sin,
      PAPPANJI_ISLAND_MOUNT[2] - lx * sin + lz * cos,
    ])
    const stakes = PAPPANJI_CONTRACT.stakes.map(([lx, , lz]) => [PAPPANJI_ISLAND_MOUNT[0] + lx, PAPPANJI_ISLAND_MOUNT[2] + lz])
    const lights = FLOODLIGHT_SITES.map((f) => [f.x, f.z])
    const lamps = BASE_LAMPS.map((l) => [l.x, l.z])
    for (const [x, z] of footprint(0.1)) {
      expect(Math.hypot(x - EFFIGY_SITE.x, z - EFFIGY_SITE.z)).toBeGreaterThan(PAPPANJI_CONTRACT.baseRadius)
      for (const [fx, fz] of frame) expect(Math.hypot(x - fx, z - fz)).toBeGreaterThan(4)
      for (const [fx, fz] of [...stakes, ...lights, ...lamps]) expect(Math.hypot(x - fx, z - fz)).toBeGreaterThan(0.5)
    }
  })

  it('overlaps no other solid in the world, with a body\u2019s width to spare', () => {
    const own = pappanjiBoardSolids()
    expect(own).toHaveLength(1)
    const others = solids.filter((sd) => !own.some((o) => JSON.stringify(o) === JSON.stringify(sd)))
    expect(others.length).toBe(solids.length - 1)
    let nearest = Infinity
    for (const [x, z] of footprint(0.1)) {
      for (const sd of others) nearest = Math.min(nearest, distanceToSolid(sd, x, z))
    }
    expect(nearest).toBeGreaterThan(0.8)
  })

  it('registers its own footprint as a solid that covers every part of it', () => {
    const [box] = pappanjiBoardSolids()
    for (const [x, z] of footprint(0.1)) expect(distanceToSolid(box, x, z)).toBeLessThanOrEqual(1e-6)
  })

  it('takes no walkable ground: the walks round the bay stay open', () => {
    const nav = getPlayerNav()
    const g = createGroundSample()
    const [box] = pappanjiBoardSolids()
    if (box.kind !== 'box') throw new Error('the board registers a box')
    // Every standable point within 12 m of the board is more than 3 m from it:
    // it stands in the bay, off every path, and narrows none of them.
    let standable = 0
    let nearest = Infinity
    for (let x = box.x - 14; x <= box.x + 14; x += 0.5) {
      for (let z = box.z - 14; z <= box.z + 14; z += 0.5) {
        const d = distanceToSolid(box, x, z)
        if (d > 12) continue
        nav.groundAt(x, z, g)
        if (!g.standable) continue
        standable++
        nearest = Math.min(nearest, d)
      }
    }
    expect(standable).toBeGreaterThan(50) // the bay's east railing walk and the landing are there
    expect(nearest).toBeGreaterThan(3)
  })

  it('is readable across the canal from the Tree Side promenade', () => {
    expect(Math.abs(PAPPANJI_BOARD.z - -145)).toBeGreaterThan(20)
    expect(Math.abs(PAPPANJI_BOARD.z - -145)).toBeLessThan(35)
  })

  it('does not cover the "Thoppumpady Bridge 100 m" fingerpost from the opening shot', () => {
    const signs = planBankRail(BRIDGE_NAV as never).signs
    const post = signs
      .filter((sg) =>
        sg.arms.some((a) => a.primary.name === 'Thoppumpady Bridge' && formatDistance(a.primary.distance) === '100 m'),
      )
      .sort((a, b) => Math.hypot(a.x - PAPPANJI_BOARD.x, a.z - PAPPANJI_BOARD.z) - Math.hypot(b.x - PAPPANJI_BOARD.x, b.z - PAPPANJI_BOARD.z))[0]
    expect(post).toBeDefined()
    const cam: [number, number] = [OPENING_CAMERA_POSITION[0], OPENING_CAMERA_POSITION[2]]
    const [wx0, wz0] = boardToWorld(-BOARD_W / 2, 0)
    const [wx1, wz1] = boardToWorld(BOARD_W / 2, 0)
    const b0 = bearing(cam[0], cam[1], wx0, wz0)
    const b1 = bearing(cam[0], cam[1], wx1, wz1)
    const bp = bearing(cam[0], cam[1], post.x, post.z)
    const lo = Math.min(b0, b1)
    const hi = Math.max(b0, b1)
    expect(bp < lo - 0.002 || bp > hi + 0.002).toBe(true)
  })
})

/* -------------------------------------------------------------- the camera --- */

describe('the camera stays outside him', () => {
  it('mirrors his published silhouette', () => {
    expect(PAPPANJI_CAMERA_REACH).toBeCloseTo(PAPPANJI_CONTRACT.silhouetteRadius, 6)
  })

  it('turns his solid into a hull as wide as his cloak, feet to hat, round him and the board', () => {
    const solids = buildFestivalSolids()
    const world = buildWorldCameraObstacles(solids)
    const hull = world.cylinders.filter((c) => Math.hypot(c.x - EFFIGY_SITE.x, c.z - EFFIGY_SITE.z) < 0.5)
    expect(hull).toHaveLength(1)
    const [h] = hull
    expect(h.radius).toBeGreaterThanOrEqual(PAPPANJI_CONTRACT.silhouetteRadius)
    expect(h.bottom).toBeLessThanOrEqual(0)
    expect(h.top).toBeGreaterThanOrEqual(PAPPANJI_CONTRACT.totalHeight)
    // The lens cannot get in between the board and him.
    for (const [x, z] of footprint(0.25)) expect(Math.hypot(x - h.x, z - h.z)).toBeLessThan(h.radius)
    // Only his entry grew: every other circle is its solid plus the clearance.
    const circles = solids.filter((s): s is Extract<Solid, { kind: 'circle' }> => s.kind === 'circle')
    for (const c of world.cylinders) {
      if (c === h) continue
      const src = circles.find((s) => Math.abs(s.x - c.x) < 1e-9 && Math.abs(s.z - c.z) < 1e-9)
      if (src) expect(c.radius).toBeLessThan(src.r + 0.5)
    }
  })

  it('takes no ground anyone stands on: the whole hull is island and bay', () => {
    const solids = buildFestivalSolids()
    const [h] = buildWorldCameraObstacles(solids).cylinders.filter(
      (c) => Math.hypot(c.x - EFFIGY_SITE.x, c.z - EFFIGY_SITE.z) < 0.5,
    )
    const nav = getPlayerNav()
    const g = createGroundSample()
    for (let r = 0.5; r <= h.radius; r += 0.5) {
      for (let i = 0; i < 96; i++) {
        const a = (i / 96) * Math.PI * 2
        nav.groundAt(h.x + Math.cos(a) * r, h.z + Math.sin(a) * r, g)
        expect(g.standable).toBe(false)
      }
    }
  })
})

/* -------------------------------------------------------------- the budget --- */

describe('what it costs to draw', () => {
  it('is two draw calls: one merged board and one instanced set of bulbs, and no lights', () => {
    expect(PAPPANJI_BOARD_DRAW_CALLS).toBe(2)
    const board = buildBoardGeometry()
    expect(board.groups.length).toBe(0) // one material, one draw
    for (const name of ['position', 'normal', 'uv']) expect(board.getAttribute(name)).toBeDefined()
    expect(board.getAttribute('position').count).toBeLessThan(400)
    board.dispose()
    const bulbs = bulbPositions()
    expect(bulbs.length).toBeGreaterThan(30)
    expect(bulbs.length).toBeLessThan(80)
    const src = sourceOf('world/pappanjiboard/PappanjiBoard.tsx')
    expect(src.match(/<mesh\b/g) ?? []).toHaveLength(1)
    expect(src.match(/new InstancedMesh\(/g) ?? []).toHaveLength(1)
    expect(src).not.toMatch(/Light\b|<pointLight|<spotLight/)
  })

  it('rings the frame with evenly spaced bulbs, none doubled', () => {
    const bulbs = bulbPositions()
    for (let i = 0; i < bulbs.length; i++) {
      for (let k = i + 1; k < bulbs.length; k++) {
        expect(Math.hypot(bulbs[i][0] - bulbs[k][0], bulbs[i][1] - bulbs[k][1])).toBeGreaterThan(0.2)
      }
    }
  })
})

/* ---------------------------------------------------------------- Malayalam --- */

type Call = { text: string; x: number; y: number; font: string }

/** A 2D context that records what is written and ignores everything else. */
function recorder(): { g: CanvasRenderingContext2D; calls: Call[] } {
  const calls: Call[] = []
  const state: Record<string, unknown> = { font: '' }
  const gradient = { addColorStop: () => {} }
  const g = new Proxy(state, {
    get(target, prop: string) {
      if (prop === 'fillText') return (text: string, x: number, y: number) => calls.push({ text, x, y, font: String(target.font) })
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => gradient
      if (prop in target) return target[prop]
      return () => {}
    },
    set(target, prop: string, value) {
      target[prop] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { g, calls }
}

const isMalayalam = (text: string) => /[\u0D00-\u0D7F]/.test(text)
const codePoints = (text: string) => [...text].map((ch) => ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0'))

describe('the Malayalam', () => {
  it('spells \u201cPappanji kathikkan\u201d in the right code-point order', () => {
    expect(TITLE_ML).toBe('പപ്പാഞ്ഞി കത്തിക്കാൻ')
    expect(codePoints(TITLE_ML)).toEqual([
      '0D2A', '0D2A', '0D4D', '0D2A', '0D3E', '0D1E', '0D4D', '0D1E', '0D3F', '0020',
      '0D15', '0D24', '0D4D', '0D24', '0D3F', '0D15', '0D4D', '0D15', '0D3E', '0D7B',
    ])
    expect(TITLE_ML.normalize('NFC')).toBe(TITLE_ML)
  })

  it('spells the greeting as the midnight sequence does', () => {
    expect(GREETING_ML).toBe('പുതുവത്സരാശംസകൾ')
    expect(codePoints(GREETING_ML)).toEqual([
      '0D2A', '0D41', '0D24', '0D41', '0D35', '0D24', '0D4D', '0D38', '0D30', '0D3E', '0D36', '0D02', '0D38', '0D15', '0D7E',
    ])
    expect(GREETING_MALAYALAM.startsWith(GREETING_ML)).toBe(true)
    expect(GREETING_EN).toBe('HAPPY NEW YEAR 2027')
  })

  it('draws every Malayalam line whole, in a Malayalam font, never a character at a time', () => {
    for (const ms of [s(6, 0, 40, 43), 30_000, -1000]) {
      const { g, calls } = recorder()
      drawBoard(g, boardFace(at(ms)))
      const ml = calls.filter((c) => isMalayalam(c.text))
      expect(ml.length).toBe(1)
      expect([TITLE_ML, GREETING_ML]).toContain(ml[0].text)
      expect(ml[0].font).toMatch(/'Nirmala UI', 'Kartika', 'Noto Sans Malayalam', sans-serif/)
    }
  })

  it('draws the title, the footer and the greeting as written, the flame as a shape', () => {
    const count = recorder()
    drawBoard(count.g, boardFace(at(s(6, 0, 40, 43))))
    const texts = count.calls.map((c) => c.text)
    expect(texts).toContain(TITLE_EN)
    expect(texts).toContain('31 Dec \u00B7 Midnight \u00B7 Fort Kochi')
    const greet = recorder()
    drawBoard(greet.g, boardFace(at(-1000)))
    expect(greet.calls.map((c) => c.text)).toContain(GREETING_EN)
    // No emoji anywhere: the flame is a path.
    for (const c of [...count.calls, ...greet.calls]) expect(c.text).not.toMatch(/\p{Extended_Pictographic}/u)
  })

  it('draws the digits one per fixed cell, so the row never jitters', () => {
    const a = recorder()
    const b = recorder()
    drawBoard(a.g, boardFace(at(s(11, 11, 11, 11))))
    drawBoard(b.g, boardFace(at(s(0, 0, 8, 8))))
    const digits = (calls: Call[]) => calls.filter((c) => /^\d$/.test(c.text))
    expect(digits(a.calls)).toHaveLength(8)
    expect(digits(a.calls).map((c) => [c.x, c.y])).toEqual(digits(b.calls).map((c) => [c.x, c.y]))
    expect(CW / CH).toBeGreaterThan(1.5)
  })
})
