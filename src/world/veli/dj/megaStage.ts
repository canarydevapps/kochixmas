import { BoxGeometry, BufferGeometry, Matrix4, PlaneGeometry, Vector3 } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { STAGE } from './danceZone'
import type { Painter } from './geometryKit'

/**
 * THE BIG STAGE: the headline structure the DJ rig now stands inside.
 *
 * "Here, a big, very big stage for the DJ." The old rig was a ground set: an
 * 8.8 m footprint and a 13.2 m wall, which from the aerial map was a dot. This
 * is a festival main-stage shell built round it:
 *
 *   - a 36 x 15 m deck, 1.8 m high, black-skirted, with two flights of steps at
 *     the back and one up each side;
 *   - a ground-supported truss roof: four 27 m legs, a full grid of truss runs
 *     and a white membrane over the back half, which is the big rectangle the
 *     aerial view sees;
 *   - two ground-stacked PA towers outside the roof legs, each with a twelve-box
 *     line array, and two sub arrays in the pit;
 *   - a 40 m front barrier.
 *
 * The existing rig is NOT replaced. `DjSetup` draws it at `STAGE.scale` inside
 * this shell, so its towers, header, wings, fixtures, video wall and lights
 * become the stage's own (the wall is 26.4 x 14.4 m); only the DJ booth --
 * platform, console and the DJ -- stays at life size, on the deck.
 *
 * Space: rig-local and UNSCALED. Origin on the ground at the rig origin, +x
 * forward (at the crowd), y up, +z the DJ's right. `buildStageGeometry` in
 * `rigGeometry` divides by the scale so all of this merges into the rig's one
 * draw call.
 *
 * Cost: boxes only (12 triangles each), no cylinders, no textures, no draw
 * calls of its own.
 */

const DECK_TOP_COLOUR = '#26282e'
const DECK_EDGE = '#c9ccd2'
const DRAPE = '#15161b'
const STEEL = '#8d939d'
const STEEL_DARK = '#5e646d'
const BALLAST = '#4b4d52'
const CAB = '#101014'
const GRILLE = '#26282f'
const ROOF_SKIN = '#d9dce3'
const FASCIA = '#1b1c22'
const BARRIER = '#9aa0a8'
const BARRIER_PANEL = '#6c727b'

/** A box between two points, the long axis along the segment. */
const scratchA = new Vector3()
const scratchB = new Vector3()
const scratchDir = new Vector3()
const scratchUp = new Vector3(0, 1, 0)
const scratchMatrix = new Matrix4()

function strut(painter: Painter, a: Vector3, b: Vector3, thickness: number, hex: string): void {
  scratchDir.subVectors(b, a)
  const length = scratchDir.length()
  if (length < 1e-4) return
  const geometry: BufferGeometry = new BoxGeometry(thickness, length, thickness)
  // Build along +y, then turn +y onto the segment.
  scratchDir.normalize()
  const axis = scratchB.crossVectors(scratchUp, scratchDir)
  const angle = Math.acos(Math.max(-1, Math.min(1, scratchUp.dot(scratchDir))))
  if (axis.lengthSq() > 1e-10) {
    geometry.applyMatrix4(scratchMatrix.makeRotationAxis(axis.normalize(), angle))
  } else if (scratchDir.y < 0) {
    geometry.applyMatrix4(scratchMatrix.makeRotationX(Math.PI))
  }
  const mid = scratchA.copy(a).add(b).multiplyScalar(0.5)
  painter.add(geometry, hex, [mid.x, mid.y, mid.z])
}

/**
 * One run of square box truss between two points: four box chords and a
 * zig-zag of braces on every face, so it reads as truss from the floor AND
 * from straight overhead. Box chords, not cylinders: at 0.6 m section and
 * twenty metres away a six-sided tube is twice the triangles for nothing.
 */
function truss(
  painter: Painter,
  from: readonly [number, number, number],
  to: readonly [number, number, number],
  section: number,
  pitch: number,
): void {
  const a = new Vector3(...from)
  const b = new Vector3(...to)
  const dir = new Vector3().subVectors(b, a)
  const length = dir.length()
  dir.normalize()
  // Two unit vectors across the run.
  const ref = Math.abs(dir.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0)
  const u = new Vector3().crossVectors(dir, ref).normalize()
  const v = new Vector3().crossVectors(dir, u).normalize()
  const half = section / 2
  const corners: Vector3[] = []
  for (const [su, sv] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const) {
    corners.push(new Vector3().addScaledVector(u, su * half).addScaledVector(v, sv * half))
  }
  for (const c of corners) {
    strut(painter, a.clone().add(c), b.clone().add(c), 0.07, STEEL)
  }
  const steps = Math.max(2, Math.round(length / pitch))
  for (let face = 0; face < 4; face++) {
    const c0 = corners[face]
    const c1 = corners[(face + 1) % 4]
    for (let i = 0; i < steps; i++) {
      const t0 = (i / steps) * length
      const t1 = ((i + 1) / steps) * length
      const p0 = a.clone().addScaledVector(dir, t0).add(i % 2 === 0 ? c0 : c1)
      const p1 = a.clone().addScaledVector(dir, t1).add(i % 2 === 0 ? c1 : c0)
      strut(painter, p0, p1, 0.04, STEEL_DARK)
    }
  }
}

/** The deck: top, front nosing, skirt on all four sides. */
function addDeck(painter: Painter): void {
  const depth = STAGE.deckFront - STAGE.deckBack
  const width = STAGE.deckHalfWidth * 2
  const midF = (STAGE.deckFront + STAGE.deckBack) / 2
  const top = STAGE.deckTop

  painter.add(new BoxGeometry(depth, 0.14, width), DECK_TOP_COLOUR, [midF, top - 0.07, 0])
  // Seams every three metres across the deck: a stage deck is hired in 2 x 1 m
  // plates and this is the cheapest way to say so from above.
  for (let l = -STAGE.deckHalfWidth + 3; l < STAGE.deckHalfWidth - 1; l += 3) {
    painter.add(new BoxGeometry(depth - 0.2, 0.01, 0.04), '#3a3d44', [midF, top + 0.002, l])
  }
  // A pale nosing along the front edge: the line the eye reads as the lip.
  painter.add(new BoxGeometry(0.12, 0.16, width + 0.04), DECK_EDGE, [STAGE.deckFront, top - 0.08, 0])
  // Skirt.
  const skirtH = top - 0.14
  painter.add(new BoxGeometry(0.04, skirtH, width), DRAPE, [STAGE.deckFront - 0.02, skirtH / 2, 0])
  painter.add(new BoxGeometry(0.04, skirtH, width), DRAPE, [STAGE.deckBack + 0.02, skirtH / 2, 0])
  for (const s of [-1, 1]) {
    painter.add(
      new BoxGeometry(depth, skirtH, 0.04),
      DRAPE,
      [midF, skirtH / 2, s * (STAGE.deckHalfWidth - 0.02)],
    )
  }
}

/** Five solid treads from the ground to the deck, with a rail either side. */
function addFlight(
  painter: Painter,
  /** Where the flight meets the deck edge, and which way it runs down. */
  at: readonly [number, number],
  down: readonly [number, number],
  width: number,
): void {
  const run = 0.45
  const rise = STAGE.deckTop / 6
  const across: [number, number] = [-down[1], down[0]]
  for (let i = 0; i < 5; i++) {
    const height = STAGE.deckTop - rise * (i + 1)
    const f = at[0] + down[0] * run * (i + 0.5)
    const l = at[1] + down[1] * run * (i + 0.5)
    const sx = Math.abs(down[0]) > 0.5 ? run : width
    const sz = Math.abs(down[0]) > 0.5 ? width : run
    painter.add(new BoxGeometry(sx, height, sz), STEEL_DARK, [f, height / 2, l])
    painter.add(new BoxGeometry(sx, 0.03, sz), DECK_EDGE, [f, height + 0.015, l])
  }
  // Handrails: a sloped bar and two posts each side.
  const length = run * 5
  for (const s of [-1, 1]) {
    const offF = across[0] * s * (width / 2)
    const offL = across[1] * s * (width / 2)
    const topA = new Vector3(at[0] + offF, STAGE.deckTop + 1.0, at[1] + offL)
    const topB = new Vector3(
      at[0] + down[0] * length + offF,
      1.0,
      at[1] + down[1] * length + offL,
    )
    strut(painter, topA, topB, 0.06, STEEL)
    strut(painter, new Vector3(topA.x, STAGE.deckTop, topA.z), topA.clone(), 0.06, STEEL)
    strut(painter, new Vector3(topB.x, 0, topB.z), topB.clone(), 0.06, STEEL)
  }
}

function addSteps(painter: Painter): void {
  // Two flights off the back edge, for the crew and the artists.
  for (const s of [-1, 1]) {
    addFlight(painter, [STAGE.deckBack, s * 12], [-1, 0], 2.4)
  }
  // And one off each side, towards the back where the wings are.
  for (const s of [-1, 1]) {
    addFlight(painter, [-3.5, s * STAGE.deckHalfWidth], [0, s], 2.2)
  }
}

/** Ballast and base plate at the foot of a ground-supported tower. */
function addFoot(painter: Painter, f: number, l: number, size: number): void {
  painter.add(new BoxGeometry(size, 0.08, size), STEEL_DARK, [f, 0.04, l])
  painter.add(new BoxGeometry(size * 0.8, 0.5, size * 0.8), BALLAST, [f, 0.33, l])
}

/** The roof: four legs, a truss grid, the membrane and the front fascia. */
function addRoof(painter: Painter): void {
  const y = STAGE.roofTop
  const section = 0.6
  const span = STAGE.roofHalfSpan
  const [back, front] = STAGE.roofLegForward

  for (const f of [back, front]) {
    for (const s of [-1, 1]) {
      addFoot(painter, f, s * span, 1.6)
      truss(painter, [f, 0.6, s * span], [f, y, s * span], section, 1.6)
      // Head block where the leg meets the grid.
      painter.add(new BoxGeometry(0.9, 0.5, 0.9), STEEL_DARK, [f, y, s * span])
    }
    // Lateral runs across the full width, front and back.
    truss(painter, [f, y, -span], [f, y, span], section, 1.6)
  }
  // Forward runs: the two edges and three in between.
  for (const l of [-span, -span / 2, 0, span / 2, span]) {
    truss(painter, [back, y, l], [front, y, l], section, 1.6)
  }
  // A mid run across, under the membrane's front edge.
  truss(painter, [STAGE.roofSkinFront, y, -span], [STAGE.roofSkinFront, y, span], section, 1.6)

  // The membrane over the back half: the white rectangle that is "the stage"
  // from the air. The front half is left open so the DJ is still seen.
  const skinDepth = STAGE.roofSkinFront - (back - 0.6)
  painter.add(
    new BoxGeometry(skinDepth, 0.18, span * 2 + 1.2),
    ROOF_SKIN,
    [(STAGE.roofSkinFront + back - 0.6) / 2, y + section / 2 + 0.1, 0],
  )
  // Front fascia: a dark header board right across the front of the roof,
  // which carries the chase strip in `createLedGeometry`.
  painter.add(new BoxGeometry(0.16, 1.8, span * 2 + 1.2), FASCIA, [front + 0.45, y - 0.3, 0])
}

/** One ground-stacked PA tower with its hung line array. */
function addPaTower(painter: Painter, s: number): void {
  const f = STAGE.paForward
  const l = s * STAGE.paLateral
  const top = STAGE.paHeight
  addFoot(painter, f, l, 1.8)
  truss(painter, [f, 0.6, l], [f, top, l], 0.6, 1.5)
  // Head block and a short outrigger the array hangs from.
  painter.add(new BoxGeometry(1.6, 0.35, 0.9), STEEL_DARK, [f + 0.5, top, l])
  painter.add(new BoxGeometry(1.4, 0.14, 1.3), STEEL_DARK, [f + 0.9, top - 0.45, l])
  // Twelve boxes, curving down towards the front rows.
  let y = top - 0.8
  for (let i = 0; i < 12; i++) {
    const tilt = -(0.02 + i * 0.035)
    painter.add(new BoxGeometry(1.15, 0.5, 1.3), CAB, [f + 0.9, y, l], [0, 0, tilt])
    painter.add(new BoxGeometry(0.04, 0.44, 1.2), GRILLE, [f + 1.48, y, l], [0, 0, tilt])
    y -= 0.52
  }
  // A ground stack of subs at the tower's foot, facing the floor.
  for (let row = 0; row < 3; row++) {
    painter.add(
      new BoxGeometry(1.1, 0.78, 1.4),
      CAB,
      [f + 1.4, 0.39 + row * 0.8, l],
    )
    painter.add(new BoxGeometry(0.04, 0.7, 1.3), GRILLE, [f + 1.96, 0.39 + row * 0.8, l])
  }
}

/** The pit sub arrays: four boxes across, two high, each side. */
function addSubs(painter: Painter): void {
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      for (let row = 0; row < 2; row++) {
        const l = s * STAGE.subLateral + (i - 1.5) * 1.3
        const y = 0.37 + row * 0.75
        painter.add(new BoxGeometry(1.0, 0.72, 1.25), CAB, [STAGE.subForward, y, l])
        painter.add(new BoxGeometry(0.03, 0.62, 1.15), GRILLE, [STAGE.subForward + 0.51, y, l])
      }
    }
  }
}

/** The front barrier: a continuous mojo line with its crowd-side foot plate. */
function addBarrier(painter: Painter): void {
  const f = STAGE.barrierForward
  const width = STAGE.barrierHalfWidth * 2
  painter.add(new BoxGeometry(0.05, 0.95, width), BARRIER_PANEL, [f, 0.62, 0])
  painter.add(new BoxGeometry(0.12, 0.08, width), BARRIER, [f, 1.12, 0])
  painter.add(new BoxGeometry(0.9, 0.05, width), BARRIER, [f + 0.45, 0.025, 0])
  // A frame every two metres, sloping out onto the plate.
  for (let l = -STAGE.barrierHalfWidth; l <= STAGE.barrierHalfWidth + 1e-6; l += 2) {
    strut(painter, new Vector3(f, 1.12, l), new Vector3(f + 0.85, 0.05, l), 0.06, BARRIER)
    painter.add(new BoxGeometry(0.06, 1.1, 0.06), BARRIER, [f, 0.57, l])
  }
}

/**
 * A ground truss tower behind each side screen, with two arms to its back.
 * The screens sit outboard of the roof legs now, so nothing else holds them.
 */
function addSideScreenTowers(painter: Painter): void {
  const top = STAGE.sideScreenCentreY + STAGE.sideScreenHeight / 2 + 0.6
  const f = STAGE.sideScreenForward - 1.1
  for (const s of [-1, 1]) {
    const l = s * STAGE.sideScreenLateral
    addFoot(painter, f, l, 1.5)
    truss(painter, [f, 0.6, l], [f, top, l], 0.5, 1.5)
    // Two arms from the tower to the back of the screen, top and bottom.
    for (const y of [top - 1.2, STAGE.sideScreenCentreY - STAGE.sideScreenHeight / 2 + 1]) {
      strut(painter, new Vector3(f, y, l), new Vector3(STAGE.sideScreenForward - 0.15, y, l), 0.14, STEEL_DARK)
    }
  }
}

/** Everything above, painted in unscaled rig-local metres. */
export function addMegaStage(painter: Painter): void {
  addDeck(painter)
  // BIGGER WALL: the 44 m main wall now fills the span the side screens
  // stood in, so their towers are retired with them (kept for reference).
  void addSideScreenTowers
  addSteps(painter)
  addRoof(painter)
  // GIANT SPEAKERS (2026-12-25): the 18 m PA towers in front of the wall's
  // edges are retired; `speakerTowers.ts` stands a 25 m tower outboard of
  // each roof leg instead (kept for reference).
  void addPaTower
  addSubs(painter)
  addBarrier(painter)
}

/**
 * The two side screens, either side of the main wall, as one geometry in
 * unscaled rig-local metres. Each is toed in towards the floor's centre line.
 * Drawn with the video wall's own material, so they show the same picture and
 * cost one draw call between them.
 */
export function createSideScreenGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = []
  for (const s of [-1, 1]) {
    const g = new PlaneGeometry(STAGE.sideScreenWidth, STAGE.sideScreenHeight)
    // Authored in XY facing +z; stand it up facing +x, as the main wall is.
    g.rotateY(Math.PI / 2)
    // Toe in: the screen on the DJ's right (+z) turns its face towards -z.
    g.rotateY(s * STAGE.sideScreenToe)
    g.translate(STAGE.sideScreenForward, STAGE.sideScreenCentreY, s * STAGE.sideScreenLateral)
    parts.push(g)
  }
  const merged = mergeGeometries(parts, false)
  for (const g of parts) g.dispose()
  if (!merged) throw new Error('createSideScreenGeometry: nothing to merge')
  merged.computeBoundingSphere()
  return merged
}
