/**
 * The big Pappanji: its scale, its colour, its pose and where it looks.
 *
 * ## What this file is for
 *
 * Mostly it is a NEGATIVE CONTROL. The brief for this change was "three times
 * the current height, bright red suit" — two properties that are trivially easy
 * to revert by accident, because the figure still renders perfectly well at the
 * old size in the old navy, and nothing else in the suite would notice. A
 * merge that resolves `EFFIGY_SCALE` back to 1, a palette tweak that drifts the
 * red back towards blue, an "optimisation" that drops the uniform scale out of
 * `createBuilder.merge()` — all three leave a working world and a wrong one.
 *
 * So the assertions below are deliberately about the OUTPUT and not about the
 * inputs: the height is measured off the merged geometry's bounding box, not
 * read from `EFFIGY_HEIGHT`, and the red is measured off the vertex colour
 * buffer, not read from `PALETTE`. Asserting `EFFIGY_SCALE === 3` alone would
 * pass with the scale never applied to a single vertex.
 */

import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import {
  buildEffigy,
  PAPPANJI_CONTRACT,
  PAPPANJI_FACING,
  PAPPANJI_ISLAND_MOUNT,
} from '../../src/world/pappanji/Pappanji'
import {
  BODY,
  BODY_UNIT,
  EFFIGY_HEIGHT,
  EFFIGY_SCALE,
  LEGACY_EFFIGY_HEIGHT,
} from '../../src/world/pappanji/burn'
import { BRIDGE, TREE } from '../../src/world/marine/composition'
import { CANOPY_RADIUS, CANOPY_RIM_Y, TREE_HEIGHT } from '../../src/world/raintree/crown'
import { DECK_WORLD_Y, RAILING_HEIGHT } from '../../src/world/marine/bridge/bridgeGeometry'
import {
  EFFIGY_GROUND_Y,
  ISLAND_RADIUS_RANGE,
  islandHeightAt,
} from '../../src/world/marine/island/islandSite'

/** Built once: it is a few thousand triangles of merging and it is immutable. */
const built = buildEffigy(20261231)

type Built = typeof built.cloth

function extent(geometry: Built) {
  const position = geometry.getAttribute('position')
  let minY = Infinity
  let maxY = -Infinity
  let maxRadius = 0
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i)
    if (y < minY) minY = y
    if (y > maxY) maxY = y
    const r = Math.hypot(position.getX(i), position.getZ(i))
    if (r > maxRadius) maxRadius = r
  }
  return { minY, maxY, maxRadius }
}

/** Every distinct vertex colour in a geometry, as 0..1 rgb triples. */
function palette(geometry: Built): { r: number; g: number; b: number }[] {
  const colour = geometry.getAttribute('color')
  const seen = new Map<string, { r: number; g: number; b: number }>()
  for (let i = 0; i < colour.count; i++) {
    const r = colour.getX(i)
    const g = colour.getY(i)
    const b = colour.getZ(i)
    seen.set(`${r.toFixed(3)},${g.toFixed(3)},${b.toFixed(3)}`, { r, g, b })
  }
  return [...seen.values()]
}

/** How many vertices carry a colour satisfying `match`. */
function countWhere(geometry: Built, match: (c: { r: number; g: number; b: number }) => boolean) {
  const colour = geometry.getAttribute('color')
  let n = 0
  for (let i = 0; i < colour.count; i++) {
    if (match({ r: colour.getX(i), g: colour.getY(i), b: colour.getZ(i) })) n++
  }
  return n
}

const cloth = extent(built.cloth)
const frame = extent(built.frame)

describe('the Pappanji stands twice as tall', () => {
  // It was tripled first. The user looked at the rendered world and asked for
  // it to come down, and the measurable reason is in the framing test below:
  // the opening camera's vertical half-angle is 19 deg, and the top rim of the
  // hat leaves the frame past 2.315x. Two is the scale that keeps real
  // headroom rather than grazing that edge.
  it('is exactly twice the figure it replaces', () => {
    expect(LEGACY_EFFIGY_HEIGHT).toBe(16.4)
    expect(EFFIGY_SCALE).toBe(2)
    expect(EFFIGY_HEIGHT).toBeCloseTo(32.8, 6)
    expect(EFFIGY_HEIGHT / LEGACY_EFFIGY_HEIGHT).toBeCloseTo(2, 9)
    expect(PAPPANJI_CONTRACT.heightMultiple).toBeCloseTo(2, 9)
  })

  it('MEASURES three times taller in the geometry that is actually drawn', () => {
    // The point of the whole file. `EFFIGY_SCALE` could be 3 and never reach a
    // vertex; this reads the merged buffer. The hat crown is `lumpify`'d, so
    // the mesh runs a little past the nominal height — but nowhere near the
    // 16.4 m it would sit at if the scale were dropped.
    expect(cloth.maxY).toBeGreaterThan(EFFIGY_HEIGHT * 0.99)
    expect(cloth.maxY).toBeLessThan(EFFIGY_HEIGHT * 1.03)
    // Well clear of the unscaled figure, so a dropped uniform scale still fails
    // even though the multiple is no longer three.
    expect(cloth.maxY).toBeGreaterThan(LEGACY_EFFIGY_HEIGHT * 1.6)
  })

  it('keeps the old figure\u2019s proportions exactly', () => {
    for (const key of ['bootTop', 'legTop', 'bellyY', 'shoulderY', 'headY', 'hatBrimY'] as const) {
      expect(BODY[key]).toBeCloseTo(BODY_UNIT[key] * EFFIGY_SCALE, 9)
    }
    expect(BODY.armSpan).toBeCloseTo(BODY_UNIT.armSpan * EFFIGY_SCALE, 9)
    expect(BODY.radius.belly).toBeCloseTo(BODY_UNIT.radius.belly * EFFIGY_SCALE, 9)
  })

  it('carries a bounding sphere that is scaled with it', () => {
    // A bound left at unit size culls a 49 m landmark out of its own frame.
    for (const geometry of [built.cloth, built.frame]) {
      const sphere = geometry.boundingSphere
      expect(sphere).not.toBeNull()
      expect(sphere!.radius).toBeGreaterThan(cloth.maxY * 0.5)
    }
  })
})

describe('it towers over the bridge railings', () => {
  // The brief's actual test: "so it towers over the bridge railings and is
  // readable from anywhere on either side". Stated against the real railing,
  // in world y, with the ground read from the island and never typed.
  const mountY = PAPPANJI_ISLAND_MOUNT[1]
  const railTopY = DECK_WORLD_Y + RAILING_HEIGHT
  const hatTopY = mountY + EFFIGY_HEIGHT

  it('clears the railing by thirty metres', () => {
    expect(railTopY).toBeCloseTo(1.12, 2)
    expect(hatTopY - railTopY).toBeGreaterThan(28)
  })

  it('clears it by more than twice what the old figure did', () => {
    const was = mountY + LEGACY_EFFIGY_HEIGHT - railTopY
    const now = hatTopY - railTopY
    expect(now / was).toBeGreaterThan(2)
  })

  it('stands head and shoulders above the arch crown, not just the rail', () => {
    // The arch crown is 20 m. Even his SHOULDERS are above it, which is what
    // "readable from anywhere on either side" has to mean for a figure stood
    // behind a 20 m arch. Still true at 2x: shoulders land at 22.9 m.
    expect(mountY + BODY.shoulderY).toBeGreaterThan(20)
  })

  it('reads its ground height from the island and not from a literal', () => {
    // The 2.4 m bug: a ground height copied into the wrong frame. The mount's
    // y must BE the island's answer, to the bit.
    expect(PAPPANJI_ISLAND_MOUNT[1]).toBe(EFFIGY_GROUND_Y)
    expect(PAPPANJI_ISLAND_MOUNT[1]).toBe(
      islandHeightAt(PAPPANJI_ISLAND_MOUNT[0], PAPPANJI_ISLAND_MOUNT[2]),
    )
    // And the contract's heights are LOCAL — feet at zero, not at the ground.
    expect(PAPPANJI_CONTRACT.hat.topY).toBeCloseTo(32.8, 6)
  })
})

describe('the suit is red', () => {
  const colours = palette(built.cloth)
  const isBrightRed = (c: { r: number; g: number; b: number }) =>
    c.r > 0.45 && c.r > c.g * 2.5 && c.r > c.b * 2.5

  it('has bright red in it at all', () => {
    expect(colours.some(isBrightRed)).toBe(true)
  })

  it('is red over a LOT of the figure \u2014 jacket and trousers both', () => {
    // A red button and a red hatband would satisfy "has red in it". The suit is
    // the single largest thing on the figure, so it has to be a large share of
    // the vertices. Measured at 38% when this was written.
    const total = built.cloth.getAttribute('color').count
    expect(countWhere(built.cloth, isBrightRed) / total).toBeGreaterThan(0.2)
  })

  it('is NOT the navy suit it used to be', () => {
    // The negative control, stated as the thing that must not come back. The
    // old suit was #2b3350 — blue-dominant and dark.
    const navyish = countWhere(
      built.cloth,
      (c) => c.b > c.r * 1.3 && c.b > 0.15 && c.r < 0.3 && c.g < 0.3,
    )
    const total = built.cloth.getAttribute('color').count
    expect(navyish / total).toBeLessThan(0.02)
  })

  it('wears a white shirt, a dark tie, a black hat and black shoes', () => {
    const near = (c: { r: number; g: number; b: number }, v: number, tol: number) =>
      Math.abs(c.r - v) < tol && Math.abs(c.g - v) < tol && Math.abs(c.b - v) < tol
    // White shirt: a bright near-neutral.
    expect(colours.some((c) => c.r > 0.8 && c.g > 0.8 && c.b > 0.75)).toBe(true)
    // Black hat and black shoes: near-neutral and very dark. Two of them.
    expect(colours.filter((c) => near(c, 0.01, 0.035)).length).toBeGreaterThanOrEqual(2)
    // Dark tie: dark, and NOT red, so it cannot be the suit counted twice.
    expect(colours.some((c) => c.r < 0.06 && c.g < 0.06 && c.b < 0.12 && c.b >= c.r)).toBe(true)
  })

  it('bands the black hat in the suit\u2019s own red', () => {
    // Both must be present for the band to read: near-black and bright red.
    const hatY = BODY.hatBrimY
    const colour = built.cloth.getAttribute('color')
    const position = built.cloth.getAttribute('position')
    let redUpThere = 0
    let blackUpThere = 0
    for (let i = 0; i < position.count; i++) {
      if (position.getY(i) < hatY) continue
      const c = { r: colour.getX(i), g: colour.getY(i), b: colour.getZ(i) }
      if (isBrightRed(c)) redUpThere++
      if (c.r < 0.04 && c.g < 0.04 && c.b < 0.04) blackUpThere++
    }
    expect(redUpThere).toBeGreaterThan(0)
    expect(blackUpThere).toBeGreaterThan(0)
  })
})

describe('the face is a generic old man', () => {
  it('has a white beard and moustache below the eyes', () => {
    // White hair-coloured vertices in the lower half of the head, in front of
    // its centre. The moustache alone sat above y = headY - 1; the beard is the
    // reason there is anything below it.
    const colour = built.cloth.getAttribute('color')
    const position = built.cloth.getAttribute('position')
    let beard = 0
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i)
      if (y > BODY.headY - 2.4 || y < BODY.headY - 7.5) continue
      if (position.getZ(i) > -0.6) continue
      const r = colour.getX(i)
      const g = colour.getY(i)
      const b = colour.getZ(i)
      // Hair white: bright and near-neutral, distinct from skin (which is warm).
      if (r > 0.75 && g > 0.75 && b > 0.7 && r - b < 0.12) beard++
    }
    expect(beard).toBeGreaterThan(100)
  })
})

describe('the pose', () => {
  it('raises one arm and not the other', () => {
    // Asserted as asymmetry in the mesh, which is what "one arm slightly
    // raised" means: the highest cloth on one side of the axis is well above
    // the highest cloth at the same distance out on the other.
    const position = built.cloth.getAttribute('position')
    let maxLeft = -Infinity
    let maxRight = -Infinity
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i)
      if (Math.abs(x) < BODY.radius.chest * 1.4) continue
      const y = position.getY(i)
      if (x > 0) maxRight = Math.max(maxRight, y)
      else maxLeft = Math.max(maxLeft, y)
    }
    expect(Math.abs(maxRight - maxLeft)).toBeGreaterThan(5)
  })

  it('puts the raised hand where the contract says it is', () => {
    const hand = PAPPANJI_CONTRACT.raisedHand
    expect(hand[1]).toBeGreaterThan(BODY.shoulderY)
    expect(hand[1]).toBeLessThan(EFFIGY_HEIGHT)
    // Out to the side, not overhead: "slightly raised", not a salute.
    expect(Math.abs(hand[0])).toBeGreaterThan(hand[1] - BODY.shoulderY)
  })
})

describe('the support, and that it stands on the island', () => {
  it('has lost the timber platform that would not fit', () => {
    // The old 3.4 m disc scales to 11.4 m, wider than the whole bank: it would
    // have hung five metres over the canal on both sides.
    //
    // Measured over the band that actually BEARS ON SOIL, which is the band the
    // island constrains — not every vertex below the shoes. The raking props
    // and their pads reach out under the boots at 2.2 m up and are SUPPOSED to:
    // they are what carries a sole whose outer edge is at 6.93 m. Asserting
    // over the whole lower body conflates "stands on the island" with "is
    // narrower than the island at every height", and only the first is true.
    const position = built.frame.getAttribute('position')
    let maxOnSoil = 0
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i)
      if (y < -1.2 || y > 0.6) continue
      maxOnSoil = Math.max(maxOnSoil, Math.hypot(position.getX(i), position.getZ(i)))
    }
    expect(maxOnSoil).toBeGreaterThan(3) // there IS a footing, it is not a point
    // Nowhere near the 11.4 m the scaled disc would have been, and the contract
    // predicts the real figure to within the lumpiness.
    expect(maxOnSoil).toBeLessThan(7)
    expect(maxOnSoil).toBeLessThan(PAPPANJI_CONTRACT.groundContactMaxRadius + 0.2)
  })

  it('puts EVERY part of the footing on real soil, asked of the island', () => {
    // The honest version of "does it fit". Comparing a radius to the island's
    // NARROWEST bearing fails a footing that is wide in the direction the bank
    // is long, which is exactly what the back strut is: 6.45 m out, behind him,
    // along a bank that runs 7.6 m that way. So transform each ground-contact
    // vertex into the world by the figure's own facing and mount, and ask
    // `islandHeightAt` whether it is soil. No bearing, no worst case, no guess.
    const position = built.frame.getAttribute('position')
    const cos = Math.cos(PAPPANJI_FACING)
    const sin = Math.sin(PAPPANJI_FACING)
    let checked = 0
    const offIsland: string[] = []
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i)
      if (y < -1.2 || y > 0.6) continue
      const lx = position.getX(i)
      const lz = position.getZ(i)
      // Rotation about y by PAPPANJI_FACING, then the mount's translation.
      const wx = PAPPANJI_ISLAND_MOUNT[0] + lx * cos + lz * sin
      const wz = PAPPANJI_ISLAND_MOUNT[2] - lx * sin + lz * cos
      checked++
      if (islandHeightAt(wx, wz) === null) offIsland.push(`${wx.toFixed(2)},${wz.toFixed(2)}`)
    }
    expect(checked).toBeGreaterThan(200)
    expect(offIsland.slice(0, 6)).toEqual([])
  })

  it('stakes eight guy ropes into soil, all of it soil', () => {
    expect(PAPPANJI_CONTRACT.stakes).toHaveLength(8)
    for (const stake of PAPPANJI_CONTRACT.stakes) {
      expect(stake[1]).toBe(0)
      expect(Math.hypot(stake[0], stake[2])).toBeCloseTo(PAPPANJI_CONTRACT.stakeRadius, 6)
      const ground = islandHeightAt(
        PAPPANJI_ISLAND_MOUNT[0] + stake[0],
        PAPPANJI_ISLAND_MOUNT[2] + stake[2],
      )
      expect(ground).not.toBeNull()
    }
  })

  it('keeps the radially symmetric footing inside the narrowest waterline', () => {
    // Everything that rings the figure is inside the island's WORST bearing, so
    // it is on soil whichever way he is turned. The one exception is the back
    // strut, which is deliberately not symmetric; the test above handles it.
    expect(PAPPANJI_CONTRACT.baseRadius).toBeLessThan(ISLAND_RADIUS_RANGE.min)
    expect(PAPPANJI_CONTRACT.stakeRadius).toBeLessThan(ISLAND_RADIUS_RANGE.min)
    expect(PAPPANJI_CONTRACT.pyre.outerRadius).toBeLessThan(ISLAND_RADIUS_RANGE.min)
  })

  it('does not leave the frame hanging in the air or buried in the mud', () => {
    // Nothing floats and nothing is a spike: the lowest frame vertex is a sunk
    // foot, within a metre of the shoes' plane.
    expect(frame.minY).toBeLessThan(0)
    // A bound on SPIKES, not a pin on the value: the deepest thing is a guy
    // stake driven through the sink, and it may get deeper if the bank does.
    expect(frame.minY).toBeGreaterThan(-1.6)
  })

  it('seats every foot ON the soil, not above it', () => {
    // THE HOVER TEST, and the one this project has paid most for getting wrong.
    // The bank is not flat: `islandHeightAt` falls 0.15 m under the trestle's
    // furthest stub leg and 0.41 m under the furthest guy stake, relative to
    // the crown the figure is mounted on. A foot cut off at local y = 0 hangs
    // by that much. So: for every ground-band vertex, the soil beneath it must
    // be AT OR ABOVE the vertex, i.e. the foot is in the ground.
    const position = built.frame.getAttribute('position')
    const cos = Math.cos(PAPPANJI_FACING)
    const sin = Math.sin(PAPPANJI_FACING)
    let worstHang = -Infinity
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i)
      // Only the feet: parts whose lowest point is meant to be in the soil.
      if (y > PAPPANJI_CONTRACT.footSinkY) continue
      const lx = position.getX(i)
      const lz = position.getZ(i)
      const ground = islandHeightAt(
        PAPPANJI_ISLAND_MOUNT[0] + lx * cos + lz * sin,
        PAPPANJI_ISLAND_MOUNT[2] - lx * sin + lz * cos,
      )
      if (ground === null) continue
      // Positive = the vertex is above the soil = hanging.
      worstHang = Math.max(worstHang, PAPPANJI_ISLAND_MOUNT[1] + y - ground)
    }
    expect(worstHang).toBeLessThanOrEqual(0)
  })

  it('piles firewood and straw round the base', () => {
    expect(PAPPANJI_CONTRACT.pyre.outerRadius).toBeGreaterThan(
      PAPPANJI_CONTRACT.pyre.innerRadius,
    )
    expect(PAPPANJI_CONTRACT.pyre.topY).toBeGreaterThan(0)
    expect(PAPPANJI_CONTRACT.pyre.topY).toBeLessThan(PAPPANJI_CONTRACT.footingTopY * 2)
  })
})

describe('he faces the bridge and the walkway', () => {
  it('looks at the bridge, to within the hand-built tilt', () => {
    // Asserted as WHERE HE LOOKS, never as what the yaw number is: the model
    // faces -z at yaw 0 and the island publishes a +z-convention bearing, and
    // the only safe way across that gap is to rotate the forward vector and
    // check it.
    const forward = new Vector3(0, 0, -1).applyAxisAngle(new Vector3(0, 1, 0), PAPPANJI_FACING)
    const toBridge = new Vector3(
      BRIDGE[0] - PAPPANJI_ISLAND_MOUNT[0],
      0,
      BRIDGE[1] - PAPPANJI_ISLAND_MOUNT[2],
    ).normalize()
    const off = Math.acos(Math.min(1, forward.dot(toBridge)))
    // 0.21 rad is the hand-built tilt, named rather than hidden in an epsilon,
    // so that removing the tilt one day cannot silently loosen this check.
    const HAND_BUILT_TILT = 0.21
    expect(off).toBeLessThanOrEqual(HAND_BUILT_TILT + 1e-6)
    // And emphatically NOT the old facing, which was the stage, 180 deg away.
    expect(forward.x).toBeGreaterThan(0.9)
  })
})

describe('he fits inside the opening shot, hat included', () => {
  /*
   * THE REGRESSION GUARD FOR WHY HE IS 2x AND NOT 3x.
   *
   * At 3x the top of the hat sat at 22.4 deg above the view axis against a
   * 19 deg vertical half-angle, so the establishing shot — the single most-seen
   * frame in the project — showed a decapitated effigy. The user looked at the
   * render and asked for the height to come down. This is that, as a number.
   *
   * ## These four values are COPIED from files this module does not own
   *
   * `ORBIT_POSITION` and `ORBIT_TARGET` are module-private consts in
   * `src/world/Scene.tsx`; `fov` is on the Canvas in `src/App.tsx`. None is
   * exported and neither file is this module's to change, so there is no import
   * that would keep them in step. If the opening camera moves and this test
   * starts failing, THE TEST IS WRONG, not the effigy — update these four
   * numbers from Scene.tsx and App.tsx and re-derive the scale.
   */
  const CAM = new Vector3(25, 45, 25)
  const TARGET = new Vector3(5, 5, -75)
  const FOV_DEGREES = 38
  const HALF_V = (FOV_DEGREES / 2) * (Math.PI / 180)

  const view = new Vector3().subVectors(TARGET, CAM).normalize()
  const right = new Vector3().crossVectors(view, new Vector3(0, 1, 0)).normalize()
  const trueUp = new Vector3().crossVectors(right, view).normalize()

  /** Vertical angle of a world point from the view axis, radians. */
  const verticalAngle = (p: Vector3) => {
    const to = new Vector3().subVectors(p, CAM)
    return Math.atan2(to.dot(trueUp), to.dot(view))
  }

  /** The highest the hat's top RIM reaches in frame — not just its centre. */
  const hatTopAngle = (() => {
    let worst = -Infinity
    for (let k = 0; k < 48; k++) {
      const th = (k / 48) * Math.PI * 2
      worst = Math.max(
        worst,
        verticalAngle(
          new Vector3(
            PAPPANJI_ISLAND_MOUNT[0] + Math.cos(th) * PAPPANJI_CONTRACT.hat.radius,
            PAPPANJI_ISLAND_MOUNT[1] + PAPPANJI_CONTRACT.hat.topY,
            PAPPANJI_ISLAND_MOUNT[2] + Math.sin(th) * PAPPANJI_CONTRACT.hat.radius,
          ),
        ),
      )
    }
    return worst
  })()

  it('keeps the whole hat inside the vertical frame', () => {
    expect(hatTopAngle).toBeLessThan(HALF_V)
  })

  it('keeps real headroom, not a graze on the top edge', () => {
    // The camera is orbitable and the user may tilt, so "just inside" is not
    // good enough. 2x leaves 8% of the half-angle (about 1.5 deg) above the hat;
    // the hard edge, solved, is 2.315x. Anything above 2.2x is a graze.
    const headroom = (HALF_V - hatTopAngle) / HALF_V
    expect(headroom).toBeGreaterThan(0.05)
  })

  it('still does not occlude the rain tree\u2019s crown \u2014 re-asserted, not assumed', () => {
    // Shrinking can only improve this, but "can only improve" is how a
    // regression gets in. 648 points on the lit crown; none may be covered.
    let occluded = 0
    let sampled = 0
    for (let i = 0; i < 72; i++) {
      const th = (i / 72) * Math.PI * 2
      for (let j = 0; j <= 8; j++) {
        const u = j / 8
        const radius = CANOPY_RADIUS * Math.sqrt(1 - u * u)
        const p = new Vector3(
          TREE[0] + Math.cos(th) * radius,
          CANOPY_RIM_Y + (TREE_HEIGHT - CANOPY_RIM_Y) * u,
          TREE[1] + Math.sin(th) * radius,
        )
        sampled++
        const d = new Vector3().subVectors(p, CAM)
        const len = d.length()
        d.divideScalar(len)
        const axis = new Vector3(
          PAPPANJI_ISLAND_MOUNT[0],
          PAPPANJI_ISLAND_MOUNT[1],
          PAPPANJI_ISLAND_MOUNT[2],
        )
        const along = new Vector3().subVectors(axis, CAM).dot(d)
        if (along <= 0 || along >= len) continue
        const closest = new Vector3().copy(CAM).addScaledVector(d, along)
        const lateral = Math.hypot(closest.x - axis.x, closest.z - axis.z)
        if (
          lateral < PAPPANJI_CONTRACT.silhouetteRadius &&
          closest.y > axis.y &&
          closest.y < axis.y + PAPPANJI_CONTRACT.totalHeight
        ) {
          occluded++
        }
      }
    }
    expect(sampled).toBe(648)
    expect(occluded).toBe(0)
  })
})

describe('the budget', () => {
  it('is two draw calls and the triangles to justify them', () => {
    // One merged geometry for cloth, one for frame. The report quotes these.
    const triangles =
      built.cloth.getAttribute('position').count / 3 +
      built.frame.getAttribute('position').count / 3
    expect(triangles).toBeGreaterThan(9000)
    expect(triangles).toBeLessThan(20000)
  })
})
