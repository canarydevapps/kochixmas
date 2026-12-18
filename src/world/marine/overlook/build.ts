/**
 * Geometry for the bridgehead overlooks. Pure build: no React, no clock, no
 * camera, no DOM, so all of it runs and can be measured in plain Node.
 * `BridgeOverlook.tsx` only renders what comes out.
 *
 * NO three.js LIGHTS. Not one — the scene's budget is spent on the sun, the
 * hemisphere, the ambient and the rain tree, and this is the fourth module in
 * a row to be told so. What makes this area read as LIT after dusk is four
 * things, all of them geometry:
 *
 *   - a warm emissive floor on every surface, scaled by `night`;
 *   - an additive pool under every lamp, bollard and viewing bay — warm in the
 *     middle, pure black at the rim, so it needs no alpha and no sorting and
 *     two overlapping pools simply add;
 *   - festoon strings looped round all four aprons, ~0.95 m bulb pitch;
 *   - one additive Points cloud carrying every bulb, globe and lens.
 *
 * The one complaint that has followed this whole project is that the world
 * goes black at night. The wash here is deliberately set at the promenade's
 * level, not the park's lower one: these aprons are a place a visitor is meant
 * to STOP, and a bench you cannot see is not seating.
 *
 * DRAW CALLS: 9.
 *   1 stone    paving, kerbs, parapet walls, bay masonry, planter kerbs
 *   1 metal    lean-rail posts, bay balustrades, festoon wire
 *   1 planting the shrubs in the beds
 *   1 pools    additive discs       1 bulbs  one Points cloud
 *   1 lamps    1 bollards   1 benches   1 bins   (instanced)
 */

import { BufferAttribute, BufferGeometry } from 'three'
import { createRng } from '../../layout'
import { emptySurface, hexToRgb, quad, toGeometry, type Surface } from '../walkway/paving'
import { OVERLOOK_TUNING, lampById, type Apron, type OverlookSite } from './site'

/* -------------------------------------------------------------- palette --- */

const PALETTE = {
  /** Three paver tones, cycled by a position hash so no two neighbours match. */
  paver: ['#bcb4a5', '#b2a999', '#c4bcad'],
  kerb: '#d6cfc1',
  parapet: '#b0a799',
  /** The bastions are a shade darker, so they read as the bridge's masonry. */
  abutment: '#a39a8c',
  coping: '#8d5f36',
  timber: '#9a6336',
  steel: '#39414a',
  leaf: '#2f6b3a',
  leafLight: '#43834a',
  lantern: '#ffd9a0',
} as const

/** Warm white, and the bulb tint the Points cloud multiplies. */
const WARM = hexToRgb('#ffd9a0')

/* ----------------------------------------------------------- primitives --- */

/** An axis-aligned box. Six single-sided quads, winding checked by `quad`. */
function box(
  surface: Surface,
  cx: number,
  cy: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
  rgb: readonly [number, number, number],
): void {
  const x0 = cx - sx / 2
  const x1 = cx + sx / 2
  const y0 = cy - sy / 2
  const y1 = cy + sy / 2
  const z0 = cz - sz / 2
  const z1 = cz + sz / 2
  quad(surface, [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [0, 1, 0], rgb, 0.5)
  quad(surface, [x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [0, -1, 0], rgb, 0.5)
  quad(surface, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], rgb, 0.5)
  quad(surface, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], rgb, 0.5)
  quad(surface, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], rgb, 0.5)
  quad(surface, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], rgb, 0.5)
}

/** A prism about the +y axis: a post, a bin body, a shrub mass. */
function tube(
  surface: Surface,
  cx: number,
  baseY: number,
  cz: number,
  r0: number,
  r1: number,
  height: number,
  sides: number,
  rgb: readonly [number, number, number],
  cap = true,
): void {
  const ring = (r: number, y: number): [number, number, number][] => {
    const out: [number, number, number][] = []
    for (let i = 0; i <= sides; i += 1) {
      const a = (i / sides) * Math.PI * 2
      out.push([cx + Math.cos(a) * r, y, cz + Math.sin(a) * r])
    }
    return out
  }
  const lower = ring(r0, baseY)
  const upper = ring(r1, baseY + height)
  for (let i = 0; i < sides; i += 1) {
    const a = lower[i]
    const b = lower[i + 1]
    const c = upper[i + 1]
    const d = upper[i]
    const nx = (a[0] + b[0]) / 2 - cx
    const nz = (a[2] + b[2]) / 2 - cz
    const length = Math.hypot(nx, nz) || 1
    quad(surface, a, b, c, d, [nx / length, 0, nz / length], rgb, 0.5)
  }
  if (cap) {
    const top = ring(r1, baseY + height)
    for (let i = 0; i < sides; i += 1) {
      quad(surface, [cx, baseY + height, cz], top[i], top[i + 1], top[i + 1], [0, 1, 0], rgb, 0.5)
    }
  }
}

/**
 * One pool of light: a two-ring disc, warm at the centre and pure black at the
 * rim, drawn additively. Lifted in shape (not in code) from the promenade's
 * `addPool`, which is the look this area has to match where the two meet.
 */
function addPool(
  surface: Surface,
  x: number,
  z: number,
  y: number,
  radius: number,
  brightness: number,
): void {
  const segments = 14
  const core = [WARM[0] * brightness, WARM[1] * brightness, WARM[2] * brightness] as const
  const mid = [core[0] * 0.42, core[1] * 0.42, core[2] * 0.42] as const
  const black = [0, 0, 0] as const
  const inner = radius * 0.34

  const tri = (
    p0: readonly [number, number, number],
    p1: readonly [number, number, number],
    p2: readonly [number, number, number],
    c0: readonly [number, number, number],
    c1: readonly [number, number, number],
    c2: readonly [number, number, number],
  ): void => {
    const pairs = [
      [p0, c0],
      [p1, c1],
      [p2, c2],
    ] as const
    for (const [p, c] of pairs) {
      surface.positions.push(p[0], p[1], p[2])
      surface.normals.push(0, 1, 0)
      surface.colors.push(c[0], c[1], c[2])
      surface.uvs.push(0, 0)
    }
  }

  for (let i = 0; i < segments; i += 1) {
    const a0 = (i / segments) * Math.PI * 2
    const a1 = ((i + 1) / segments) * Math.PI * 2
    const i0 = [x + Math.cos(a0) * inner, y, z + Math.sin(a0) * inner] as const
    const i1 = [x + Math.cos(a1) * inner, y, z + Math.sin(a1) * inner] as const
    const o0 = [x + Math.cos(a0) * radius, y, z + Math.sin(a0) * radius] as const
    const o1 = [x + Math.cos(a1) * radius, y, z + Math.sin(a1) * radius] as const
    tri([x, y, z], i1, i0, core, mid, mid)
    tri(i0, o0, o1, mid, black, black)
    tri(i0, o1, i1, mid, black, mid)
  }
}

/* ------------------------------------------------------ part geometries --- */

/**
 * A bench: two cast end frames, three seat slats, two back slats.
 *
 * Local +x runs along the seat and local -z is the way the sitter LOOKS, which
 * is the convention `site.BenchSpot.yaw` is written against — get that backwards
 * and four benches face the bank with their backs to the river, which is the
 * one thing the client asked this module not to do.
 */
function buildBenchGeometry(): BufferGeometry {
  const surface = emptySurface()
  const frame = hexToRgb(PALETTE.steel)
  const timber = hexToRgb(PALETTE.timber)
  for (const side of [-0.78, 0.78]) {
    box(surface, side, 0.22, 0, 0.09, 0.44, 0.56, frame)
    box(surface, side, 0.62, 0.22, 0.08, 0.84, 0.09, frame)
  }
  for (const z of [-0.2, 0, 0.2]) box(surface, 0, 0.45, z, 1.72, 0.06, 0.17, timber)
  for (const y of [0.72, 0.92]) box(surface, 0, y, 0.25, 1.72, 0.14, 0.05, timber)
  return toGeometry(surface)
}

/** Lamp post: plinth, collar, tapered shaft, crossarm and two arm stubs. */
function buildLampGeometry(height: number, arm: number): BufferGeometry {
  const surface = emptySurface()
  const steel = hexToRgb(PALETTE.steel)
  box(surface, 0, 0.17, 0, 0.46, 0.34, 0.46, steel)
  box(surface, 0, 0.5, 0, 0.32, 0.32, 0.32, steel)
  tube(surface, 0, 0.66, 0, 0.105, 0.07, height - 0.66, 8, steel, false)
  box(surface, 0, height, 0, arm * 2, 0.07, 0.07, steel)
  for (const side of [-1, 1]) {
    box(surface, side * arm, height - 0.12, 0, 0.1, 0.24, 0.1, steel)
  }
  return toGeometry(surface)
}

/** A bollard light: a short tapered post with a hooded cap. */
function buildBollardGeometry(): BufferGeometry {
  const surface = emptySurface()
  const steel = hexToRgb(PALETTE.steel)
  tube(surface, 0, 0, 0, 0.11, 0.085, 0.78, 8, steel, false)
  tube(surface, 0, 0.78, 0, 0.13, 0.13, 0.07, 8, steel, false)
  tube(surface, 0, 0.87, 0, 0.14, 0.1, 0.06, 8, steel)
  return toGeometry(surface)
}

/** A litter bin: a tapered body, a yellow rim and a mounting post. */
function buildBinGeometry(): BufferGeometry {
  const surface = emptySurface()
  const steel = hexToRgb(PALETTE.steel)
  const rim = hexToRgb('#c9a13a')
  tube(surface, 0, 0.12, 0, 0.19, 0.24, 0.6, 10, steel, false)
  tube(surface, 0, 0.72, 0, 0.26, 0.26, 0.05, 10, rim)
  tube(surface, 0, 0, 0, 0.05, 0.05, 0.14, 6, steel)
  return toGeometry(surface)
}

/* ---------------------------------------------------------- the pieces --- */

/** Paving for one apron, cut round the bay footprints that stand on it. */
function addApron(
  stone: Surface,
  site: OverlookSite,
  apron: Apron,
  rng: () => number,
): void {
  const tones = PALETTE.paver.map(hexToRgb)
  const kerb = hexToRgb(PALETTE.kerb)
  // ~1.1 m pavers, so the grid lands on whole cells however wide the apron
  // came out of `dryReach` — the east aprons are clipped by the backwaters and
  // are 3 m narrower than the west ones.
  const cols = Math.max(1, Math.round((apron.x1 - apron.x0) / 1.1))
  const rows = Math.max(1, Math.round((apron.z1 - apron.z0) / 1.1))
  const dx = (apron.x1 - apron.x0) / cols
  const dz = (apron.z1 - apron.z0) / rows

  for (let c = 0; c < cols; c += 1) {
    for (let r = 0; r < rows; r += 1) {
      const x0 = apron.x0 + c * dx
      const z0 = apron.z0 + r * dz
      const x1 = x0 + dx
      const z1 = z0 + dz
      // The bastions are solid masonry from the ground up and sit ON the apron;
      // paving under them is geometry nobody will ever see.
      let hidden = false
      for (const bay of site.bays) {
        if (x1 > bay.x0 && x0 < bay.x1 && z1 > bay.z0 && z0 < bay.z1) hidden = true
      }
      if (hidden) continue
      const hash = Math.imul((c * 73856093) ^ (r * 19349663), 0x45d9f3b) >>> 0
      quad(
        stone,
        [x0, 0.02, z0],
        [x0, 0.02, z1],
        [x1, 0.02, z1],
        [x1, 0.02, z0],
        [0, 1, 0],
        tones[hash % tones.length],
        0.35,
      )
    }
  }

  // A kerb round the two edges that are not the water and not the bridge: it
  // is what makes this read as a built apron rather than paint on a field.
  const outX = apron.xSign < 0 ? apron.x0 : apron.x1
  const farZ = apron.zSign < 0 ? apron.z0 : apron.z1
  // ...unless that edge carries a parapet, which the east aprons' does: a kerb
  // inside a wall is geometry nobody sees and a seam where they z-fight.
  if (!apron.hasFlank) {
    box(stone, outX, 0.06, (apron.z0 + apron.z1) / 2, 0.26, 0.12, apron.z1 - apron.z0, kerb)
  }
  box(stone, (apron.x0 + apron.x1) / 2, 0.06, farZ, apron.x1 - apron.x0, 0.12, 0.26, kerb)
  // A little tonal noise in the kerb keeps a 14 m run from reading as plastic.
  if (rng() > 0.5) box(stone, outX, 0.13, farZ, 0.4, 0.14, 0.4, kerb)
}

/** A parapet run: wall, coping, and the steel lean-rail along its top. */
function addParapet(
  stone: Surface,
  metal: Surface,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  baseY: number,
): void {
  const { PARAPET_HEIGHT, PARAPET_THICKNESS } = OVERLOOK_TUNING
  const along = Math.hypot(x1 - x0, z1 - z0)
  if (along < 0.2) return
  const horizontal = Math.abs(x1 - x0) > Math.abs(z1 - z0)
  const sx = horizontal ? along : PARAPET_THICKNESS
  const sz = horizontal ? PARAPET_THICKNESS : along
  const cx = (x0 + x1) / 2
  const cz = (z0 + z1) / 2
  const wallTop = PARAPET_HEIGHT - 0.09

  box(stone, cx, baseY + wallTop / 2, cz, sx, wallTop, sz, hexToRgb(PALETTE.parapet))
  // The coping oversails the wall by 6 cm each side: that shadow line is most
  // of what tells you this is masonry and not a painted box.
  box(
    stone,
    cx,
    baseY + wallTop + 0.045,
    cz,
    horizontal ? along : PARAPET_THICKNESS + 0.12,
    0.09,
    horizontal ? PARAPET_THICKNESS + 0.12 : along,
    hexToRgb(PALETTE.coping),
  )
  // A rail 25 cm above the coping. Together they give 1.3 m — elbow height for
  // someone leaning out to watch a boat, and over the 1.1 m a guard rail needs.
  box(
    stone,
    cx,
    baseY + PARAPET_HEIGHT + 0.25,
    cz,
    horizontal ? along : 0.07,
    0.07,
    horizontal ? 0.07 : along,
    hexToRgb(PALETTE.timber),
  )
  const posts = Math.max(2, Math.round(along / 1.8))
  for (let i = 0; i <= posts; i += 1) {
    const t = i / posts
    box(
      metal,
      x0 + (x1 - x0) * t,
      baseY + PARAPET_HEIGHT + 0.14,
      z0 + (z1 - z0) * t,
      0.05,
      0.34,
      0.05,
      hexToRgb(PALETTE.steel),
    )
  }
}

/**
 * One viewing bay.
 *
 * TWO SHAPES, picked by `bay.raised`, which is itself derived from the deck
 * height — see `site.ViewingBay.raised`. A deck standing clear of the bank gets
 * a masonry BASTION corbelled off the abutment, walled on three sides and
 * entered from the footway. A deck flush with the bank — which is this
 * composition, by the pin `DEFAULT_DECK_HEIGHT = SEA_WALL_DROP` — gets a kerbed
 * BELVEDERE TERRACE level with the apron, entered from it, with the parapet only
 * where there is water to lean over.
 *
 * Writing only the first shape is what floated four bastions in the air when the
 * deck was re-levelled; writing only the second buries them if it is raised
 * again. Both are short, so both are here.
 */
function addBay(
  stone: Surface,
  metal: Surface,
  bulbs: { positions: number[]; colors: number[] },
  pools: Surface,
  bay: OverlookSite['bays'][number],
  glow: number,
): void {
  const { PARAPET_THICKNESS } = OVERLOOK_TUNING
  const cx = (bay.x0 + bay.x1) / 2
  const cz = (bay.z0 + bay.z1) / 2
  const width = bay.x1 - bay.x0
  const depth = bay.z1 - bay.z0
  const half = PARAPET_THICKNESS / 2
  const outerX = bay.xSign < 0 ? bay.x0 + half : bay.x1 - half
  // Which z end faces the channel — by distance, not identity: both banks come
  // out of the same code with zSign flipped, so neither end is reliably `z0`.
  const waterIsZ0 = Math.abs(bay.waterZ - bay.z0) < Math.abs(bay.waterZ - bay.z1)
  const waterEnd = waterIsZ0 ? bay.z0 + half : bay.z1 - half
  const bankEnd = waterIsZ0 ? bay.z1 - half : bay.z0 + half

  if (bay.raised) {
    // The mass, from the ground to just under the floor, battered 8 cm a side
    // so it reads as a corbelled bastion and not a pillar dropped on the bank.
    const shaft = bay.floorY - 0.5
    const abutment = hexToRgb(PALETTE.abutment)
    box(stone, cx, shaft / 2, cz, width - 0.16, shaft, depth - 0.16, abutment)
    box(stone, cx, bay.floorY - 0.32, cz, width, 0.36, depth, abutment)
  }

  // The floor. On a raised bay it is the slab over the mass; on a flush one it
  // is a distinct band of paving 3 cm proud of the apron, which is what marks
  // the terrace out without putting a step anywhere.
  box(
    stone,
    cx,
    bay.raised ? bay.floorY - 0.06 : bay.floorY + 0.025,
    cz,
    width,
    bay.raised ? 0.14 : 0.05,
    depth,
    hexToRgb(PALETTE.paver[2]),
  )

  // Parapets. The water-facing end always, the outer face always; the
  // bank-facing end only on a raised bay, whose ground behind is a drop.
  addParapet(stone, metal, outerX, bay.z0 + half, outerX, bay.z1 - half, bay.floorY)
  addParapet(stone, metal, outerX, waterEnd, bay.kerbX, waterEnd, bay.floorY)
  if (bay.raised) {
    addParapet(stone, metal, outerX, bankEnd, bay.kerbX, bankEnd, bay.floorY)
  } else {
    // A kerb instead, so the terrace still reads as edged where it is open.
    box(stone, cx, bay.floorY + 0.06, bankEnd, width, 0.12, 0.2, hexToRgb(PALETTE.kerb))
  }

  // Two lanterns on the water-facing parapet, which is the rail people lean on
  // and the only light this module puts within reach of the deck.
  for (const x of [outerX + bay.xSign * -0.35, bay.kerbX - bay.xSign * 0.35]) {
    tube(metal, x, bay.floorY + 1.05, waterEnd, 0.055, 0.045, 0.72, 6, hexToRgb(PALETTE.steel), false)
    bulbs.positions.push(x, bay.floorY + 1.86, waterEnd)
    bulbs.colors.push(WARM[0], WARM[1], WARM[2])
  }

  // A pool on the floor, and — only when the bay is raised and therefore casts
  // one — a second on the apron at its feet, so it does not stand in a hole.
  addPool(pools, cx, cz, bay.floorY + 0.06, Math.max(width, depth) * 0.9, glow * 0.85)
  if (bay.raised) addPool(pools, cx + bay.xSign * 1.6, cz, 0.05, 3.4, glow * 0.4)
}

/** Festoon string between two lamp heads: sagging wire and the bulbs on it. */
function addFestoon(
  metal: Surface,
  bulbs: { positions: number[]; colors: number[] },
  from: readonly [number, number, number],
  to: readonly [number, number, number],
  rng: () => number,
  palette: readonly (readonly [number, number, number])[],
): void {
  const dx = to[0] - from[0]
  const dz = to[2] - from[2]
  const span = Math.hypot(dx, dz)
  if (span < 1) return
  const count = Math.max(4, Math.round(span / 0.95))
  // Parabolic sag, clamped so no bulb ever drops below head height. A real
  // festoon is tensioned harder on a long span for the same reason.
  const lowest = Math.min(from[1], to[1])
  const depth = Math.min(0.085 * span, Math.max(0.15, lowest - 2.6))
  const wire = hexToRgb('#241f1b')

  let previous: [number, number, number] | null = null
  for (let i = 0; i <= count; i += 1) {
    const t = i / count
    const point: [number, number, number] = [
      from[0] + dx * t,
      from[1] + (to[1] - from[1]) * t - depth * 4 * t * (1 - t),
      from[2] + dz * t,
    ]
    if (previous) {
      // One short box per link, placed at the midpoint and aimed down the
      // chord: eight quads a metre, and it reads as a slack cable.
      const sx = point[0] - previous[0]
      const sy = point[1] - previous[1]
      const sz = point[2] - previous[2]
      const mx = previous[0] + sx / 2
      const my = previous[1] + sy / 2
      const mz = previous[2] + sz / 2
      // Axis-aligned stand-in oriented by its dominant component: at 3.5 cm
      // thick the difference from a true swept tube is under a pixel, and a
      // rotated box here would need a matrix the Surface format cannot carry.
      box(metal, mx, my, mz, Math.abs(sx) + 0.035, Math.abs(sy) + 0.035, Math.abs(sz) + 0.035, wire)
    }
    if (i > 0 && i < count) {
      const colored = rng() > 0.68
      const rgb = colored ? palette[Math.floor(rng() * palette.length)] : WARM
      bulbs.positions.push(point[0], point[1] - 0.12, point[2])
      bulbs.colors.push(rgb[0], rgb[1], rgb[2])
    }
    previous = point
  }
}

/* -------------------------------------------------------------- the build --- */

export type OverlookBuild = {
  stoneGeometry: BufferGeometry
  metalGeometry: BufferGeometry
  plantingGeometry: BufferGeometry
  poolGeometry: BufferGeometry
  bulbGeometry: BufferGeometry
  lampGeometry: BufferGeometry
  bollardGeometry: BufferGeometry
  benchGeometry: BufferGeometry
  binGeometry: BufferGeometry
  /**
   * Every warm light here, offered to the water as a reflector. The channel
   * runs right past these parapets, so these are the lights whose columns lie
   * on the water a visitor is leaning out to look at.
   */
  reflectors: readonly { x: number; y: number; z: number; color: string; intensity: number }[]
  /** A point on each apron, for the renderer's detail-range test. */
  probes: readonly (readonly [number, number])[]
  /** Triangles actually submitted, instances included. */
  triangles: number
}

const LAMP_ARM = 0.52

export function buildOverlook(site: OverlookSite, seed = 20261218): OverlookBuild {
  const rng = createRng(seed)
  const stone = emptySurface()
  const metal = emptySurface()
  const planting = emptySurface()
  const pools = emptySurface()
  const bulbs = { positions: [] as number[], colors: [] as number[] }
  // Warm bulbs with a few festival colours mixed in, as every other string in
  // this world has. Kept deliberately pale: these read at 80 m.
  const festive: readonly (readonly [number, number, number])[] = [
    hexToRgb('#ffb55c'),
    hexToRgb('#ff7a6a'),
    hexToRgb('#6fd0ff'),
    hexToRgb('#8ef2a6'),
  ]

  for (const apron of site.aprons) addApron(stone, site, apron, rng)

  for (const parapet of site.parapets) {
    addParapet(stone, metal, parapet.x0, parapet.z0, parapet.x1, parapet.z1, parapet.baseY)
  }

  for (const bay of site.bays) addBay(stone, metal, bulbs, pools, bay, 1)

  for (const planter of site.planters) {
    const cx = (planter.x0 + planter.x1) / 2
    const cz = (planter.z0 + planter.z1) / 2
    const sx = planter.x1 - planter.x0
    const sz = planter.z1 - planter.z0
    // Kerb as four low walls, so the bed reads as planted and not as a lid.
    box(stone, cx, 0.19, planter.z0, sx, 0.38, 0.14, hexToRgb(PALETTE.kerb))
    box(stone, cx, 0.19, planter.z1, sx, 0.38, 0.14, hexToRgb(PALETTE.kerb))
    box(stone, planter.x0, 0.19, cz, 0.14, 0.38, sz, hexToRgb(PALETTE.kerb))
    box(stone, planter.x1, 0.19, cz, 0.14, 0.38, sz, hexToRgb(PALETTE.kerb))
    box(stone, cx, 0.2, cz, sx - 0.2, 0.36, sz - 0.2, hexToRgb('#4a3f33'))
    for (let i = 0; i < 3; i += 1) {
      const px = planter.x0 + 0.35 + (sx - 0.7) * (i / 2)
      tube(
        planting,
        px,
        0.34,
        cz + (rng() - 0.5) * (sz - 0.5),
        0.34,
        0.12,
        0.55 + rng() * 0.3,
        6,
        hexToRgb(i % 2 === 0 ? PALETTE.leaf : PALETTE.leafLight),
      )
    }
  }

  for (const lamp of site.lamps) {
    addPool(pools, lamp.x, lamp.z, 0.04, 5.2, 1)
    // Two globes per post, under the arm stubs. These are the brightest things
    // on the apron and the ones the water picks up.
    for (const side of [-1, 1]) {
      bulbs.positions.push(lamp.x + side * LAMP_ARM, lamp.height - 0.3, lamp.z)
      bulbs.colors.push(WARM[0] * 1.15, WARM[1] * 1.1, WARM[2])
    }
  }
  for (const bollard of site.bollards) {
    addPool(pools, bollard.x, bollard.z, 0.04, 1.5, 0.7)
    bulbs.positions.push(bollard.x, 0.93, bollard.z)
    bulbs.colors.push(WARM[0] * 0.8, WARM[1] * 0.75, WARM[2] * 0.7)
  }

  for (const span of site.festoons) {
    const a = lampById(site, span[0])
    const b = lampById(site, span[1])
    addFestoon(
      metal,
      bulbs,
      [a.x, a.height - 0.18, a.z],
      [b.x, b.height - 0.18, b.z],
      rng,
      festive,
    )
  }

  const bulbGeometry = new BufferGeometry()
  bulbGeometry.setAttribute('position', new BufferAttribute(new Float32Array(bulbs.positions), 3))
  bulbGeometry.setAttribute('color', new BufferAttribute(new Float32Array(bulbs.colors), 3))
  bulbGeometry.computeBoundingSphere()

  const reflectors = site.lamps.map((lamp) => ({
    x: lamp.x,
    y: lamp.height - 0.3,
    z: lamp.z,
    color: PALETTE.lantern,
    intensity: 0.85,
  }))

  const stoneGeometry = toGeometry(stone)
  const metalGeometry = toGeometry(metal)
  const plantingGeometry = toGeometry(planting)
  const poolGeometry = toGeometry(pools)
  const lampGeometry = buildLampGeometry(OVERLOOK_TUNING.LAMP_HEIGHT, LAMP_ARM)
  const bollardGeometry = buildBollardGeometry()
  const benchGeometry = buildBenchGeometry()
  const binGeometry = buildBinGeometry()

  const tris = (geometry: BufferGeometry): number =>
    geometry.getAttribute('position').count / 3
  const triangles =
    tris(stoneGeometry) +
    tris(metalGeometry) +
    tris(plantingGeometry) +
    tris(poolGeometry) +
    tris(lampGeometry) * site.lamps.length +
    tris(bollardGeometry) * site.bollards.length +
    tris(benchGeometry) * site.benches.length +
    tris(binGeometry) * site.bins.length

  return {
    stoneGeometry,
    metalGeometry,
    plantingGeometry,
    poolGeometry,
    bulbGeometry,
    lampGeometry,
    bollardGeometry,
    benchGeometry,
    binGeometry,
    reflectors,
    probes: site.aprons.map(
      (apron) => [(apron.x0 + apron.x1) / 2, (apron.z0 + apron.z1) / 2] as const,
    ),
    triangles,
  }
}

/** Bulb and pool brightness from the scene's dusk. Never from a clock. */
export function overlookGlow(night: number): number {
  return 0.06 + 0.94 * Math.min(1, Math.max(0, night))
}
