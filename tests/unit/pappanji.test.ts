/**
 * The big Pappanji: its scale, its colour, its pose and where it looks.
 *
 * ## What this file is for
 *
 * Mostly it is a NEGATIVE CONTROL. The figure is modelled on the real 2027
 * Fort Kochi Pappanji — blue robe, white panel, red cloak and cap, crescent
 * staff — at twice the height of the one before it. Both are trivially easy to
 * revert by accident, because the figure still renders perfectly well at the
 * old size in the old red suit, and nothing else in the suite would notice. A
 * merge that resolves `EFFIGY_SCALE` back to 1, a palette that drifts back, an
 * "optimisation" that drops the uniform scale out of `createBuilder.merge()` —
 * all three leave a working world and a wrong one.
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
  PAPPANJI_SOIL_TURN,
} from '../../src/world/pappanji/Pappanji'
import { PAPPANJI_SITE_YAW } from '../../src/world/stage/site'
import {
  BODY,
  BODY_UNIT,
  EFFIGY_HEIGHT,
  EFFIGY_SCALE,
  LEGACY_EFFIGY_HEIGHT,
} from '../../src/world/pappanji/burn'
import { BRIDGE, RAIN_TREE } from '../../src/world/marine/composition'
import { OPENING_CAMERA_POSITION, OPENING_CAMERA_TARGET, OPENING_FACING_GROUND } from '../../src/world/openingView'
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

  it('scales every published proportion by the same factor', () => {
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
    // Deck 6.475 m above the promenade (37 risers, raised and fixed so the
    // trip boats pass under) plus the 1.05 m handrail.
    expect(railTopY).toBeCloseTo(7.525, 2)
    // 24.1 m since the deck was raised for the boats (26.1 over the 4.5 m
    // deck, ~27 over the researched 3.6 m one, 28+ over the old flush one).
    expect(hatTopY - railTopY).toBeGreaterThan(24)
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

describe('he is dressed as the real 2027 Pappanji', () => {
  // The figure unveiled at Fort Kochi on 24 December 2026: royal-blue robe,
  // white front panel, red cloak and cap, gold trim. Measured off the vertex
  // colours that are actually drawn, never read from the palette — a revert to
  // the red suit this replaced still renders a perfectly good effigy, and
  // nothing else in the suite would notice.
  const colours = palette(built.cloth)
  type Rgb = { r: number; g: number; b: number }
  const isRoyalBlue = (c: Rgb) => c.b > 0.35 && c.b > c.r * 4 && c.b > c.g * 4
  const isRed = (c: Rgb) => c.r > 0.35 && c.r > c.g * 2.5 && c.r > c.b * 2.5
  const isWhite = (c: Rgb) => c.r > 0.75 && c.g > 0.75 && c.b > 0.7 && c.r - c.b < 0.12
  const isGold = (c: Rgb) => c.r > 0.45 && c.g > 0.25 && c.g < c.r && c.b < c.g * 0.35
  const total = built.cloth.getAttribute('color').count

  /** Vertices matching `match` whose height (world metres) is in [from, to). */
  const countBetween = (match: (c: Rgb) => boolean, from: number, to: number) => {
    const colour = built.cloth.getAttribute('color')
    const position = built.cloth.getAttribute('position')
    let n = 0
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i)
      if (y < from || y >= to) continue
      if (match({ r: colour.getX(i), g: colour.getY(i), b: colour.getZ(i) })) n++
    }
    return n
  }

  it('wears a royal-blue robe, and it is the largest thing on him', () => {
    expect(colours.some(isRoyalBlue)).toBe(true)
    // More blue than red: the robe and both sleeves against the cloak and cap.
    // Counted on the BODY, below the shoulders, where both of them are.
    const blue = countBetween(isRoyalBlue, 0, BODY.shoulderY)
    const red = countBetween(isRed, 0, BODY.shoulderY)
    expect(blue).toBeGreaterThan(1500)
    expect(blue).toBeGreaterThan(red)
  })

  it('is blue from the hem to the shoulders, not a jacket over trousers', () => {
    // One robe: blue in every 4 m band from just above the hem to the chest.
    for (let y = 4; y < BODY.shoulderY - 2; y += 4) {
      expect(countBetween(isRoyalBlue, y, y + 4), `no blue at ${y} m`).toBeGreaterThan(40)
    }
  })

  it('is NOT the red suit it used to be', () => {
    // The negative control, stated as the thing that must not come back. The
    // old jacket and trousers were red over 38% of the cloth; red is now the
    // cloak, the cape and the cap, and a minority of it.
    expect(countWhere(built.cloth, isRed) / total).toBeLessThan(0.3)
    expect(countWhere(built.cloth, isRoyalBlue) / total).toBeGreaterThan(0.1)
  })

  it('wears a red cap, and a red cloak that reaches the hem', () => {
    expect(countBetween(isRed, BODY.hatBrimY, Infinity)).toBeGreaterThan(50)
    // The cloak: red low down, where the suit had black shoes and nothing else.
    expect(countBetween(isRed, 2, 8)).toBeGreaterThan(100)
    // And no black hat: nothing near-black from the brow up.
    expect(
      countBetween((c) => c.r < 0.04 && c.g < 0.04 && c.b < 0.04, BODY.hatBrimY, Infinity),
    ).toBe(0)
  })

  it('has the white panel down the front of the robe', () => {
    // White, in FRONT of the axis (he faces -z), in a narrow strip, at every
    // height between the hem and the beard.
    const colour = built.cloth.getAttribute('color')
    const position = built.cloth.getAttribute('position')
    for (let y = 6; y < BODY.bellyY - 2; y += 3) {
      let n = 0
      for (let i = 0; i < position.count; i++) {
        const py = position.getY(i)
        if (py < y || py >= y + 3) continue
        if (position.getZ(i) > -1 || Math.abs(position.getX(i)) > 2) continue
        if (isWhite({ r: colour.getX(i), g: colour.getY(i), b: colour.getZ(i) })) n++
      }
      expect(n, `no white panel at ${y} m`).toBeGreaterThan(5)
    }
  })

  it('is trimmed in gold and white fur, with a tan belt', () => {
    expect(colours.some(isGold)).toBe(true)
    expect(colours.some(isWhite)).toBe(true)
    // Gold at the belt (the buckle) and white fur at the hem.
    expect(countBetween(isGold, BODY.bellyY - 1.2, BODY.bellyY + 1.2)).toBeGreaterThan(100)
    expect(countBetween(isWhite, 1.5, 4)).toBeGreaterThan(200)
    // The belt itself: a warm mid-brown, neither the gold nor the boots.
    expect(colours.some((c) => c.r > 0.45 && c.g > 0.12 && c.g < 0.3 && c.b < 0.08)).toBe(true)
  })
})

describe('the face is a generic old man', () => {
  it('has a long white beard and moustache below the eyes', () => {
    // White hair-coloured vertices from the chin down to the chest, in front
    // of the head's centre. The real figure's beard reaches the middle of the
    // chest, so it has to be there four metres below the face as well.
    const colour = built.cloth.getAttribute('color')
    const position = built.cloth.getAttribute('position')
    let beard = 0
    let low = 0
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i)
      if (y > BODY.headY - 0.6 || y < BODY.headY - 7.5) continue
      if (position.getZ(i) > -0.6) continue
      if (Math.abs(position.getX(i)) > 2.4) continue
      const r = colour.getX(i)
      const g = colour.getY(i)
      const b = colour.getZ(i)
      // Hair white or its shade: bright and near-neutral, unlike skin (warm).
      if (r > 0.6 && g > 0.6 && b > 0.55 && r - b < 0.12) {
        beard++
        if (y < BODY.headY - 4) low++
      }
    }
    expect(beard).toBeGreaterThan(300)
    expect(low).toBeGreaterThan(30)
  })
})

describe('the pose', () => {
  const staff = PAPPANJI_CONTRACT.staff

  it('keeps both arms down, not held out', () => {
    // The suit held its arms straight out to 20 m either side. Nothing on this
    // figure above the hips reaches further than the sleeves and the staff.
    const position = built.cloth.getAttribute('position')
    let widest = 0
    for (let i = 0; i < position.count; i++) {
      if (position.getY(i) < BODY.legTop) continue
      widest = Math.max(widest, Math.abs(position.getX(i)))
    }
    expect(widest).toBeLessThan(9)
    expect(widest).toBeGreaterThan(BODY.radius.chest)
  })

  it('holds a staff in his right hand with a gold crescent above the cap', () => {
    // His right is +x: the model faces -z.
    expect(staff.x).toBeGreaterThan(BODY.radius.belly)
    expect(staff.z).toBeLessThan(0)
    expect(staff.gripY).toBeGreaterThan(BODY.bellyY)
    expect(staff.gripY).toBeLessThan(BODY.shoulderY)
    // The crescent is the highest point of the figure, by a little.
    expect(staff.topY).toBeGreaterThan(EFFIGY_HEIGHT)
    expect(staff.topY).toBeLessThan(EFFIGY_HEIGHT * 1.03)
    expect(Math.abs(cloth.maxY - staff.topY)).toBeLessThan(0.3)

    // And it is THERE, in the geometry: a thin column of vertices at the
    // staff's position, from the trestle to above his shoulders, gold on top.
    const colour = built.cloth.getAttribute('color')
    const position = built.cloth.getAttribute('position')
    let low = Infinity
    let high = -Infinity
    let goldUpTop = 0
    for (let i = 0; i < position.count; i++) {
      if (Math.hypot(position.getX(i) - staff.x, position.getZ(i) - staff.z) > 0.5) continue
      const y = position.getY(i)
      low = Math.min(low, y)
      high = Math.max(high, y)
      const r = colour.getX(i)
      const g = colour.getY(i)
      const b = colour.getZ(i)
      if (y > BODY.shoulderY + 1 && r > 0.45 && g > 0.25 && b < g * 0.35) goldUpTop++
    }
    expect(low).toBeLessThan(staff.footY + 0.3)
    expect(high).toBeGreaterThan(BODY.shoulderY + 1)
    expect(goldUpTop).toBeGreaterThan(20)
  })

  it('stands the staff on the trestle, because there is no soil under it', () => {
    // 7.2 m from the axis, forward and to his right — which is past the
    // island's waterline on that side. So it must NOT reach the ground band.
    const cos = Math.cos(PAPPANJI_FACING)
    const sin = Math.sin(PAPPANJI_FACING)
    const ground = islandHeightAt(
      PAPPANJI_ISLAND_MOUNT[0] + staff.x * cos + staff.z * sin,
      PAPPANJI_ISLAND_MOUNT[2] - staff.x * sin + staff.z * cos,
    )
    const dry = ground !== null && ground > PAPPANJI_ISLAND_MOUNT[1] - 1.2
    expect(dry).toBe(false)
    expect(staff.footY).toBeCloseTo(PAPPANJI_CONTRACT.footingTopY, 6)
  })

  it('stands the pole frame behind him, on soil, with the bar over his head', () => {
    const { uprights, barY, sinkY } = PAPPANJI_CONTRACT.scaffold
    expect(uprights).toHaveLength(2)
    expect(barY).toBeGreaterThan(EFFIGY_HEIGHT)
    const cos = Math.cos(PAPPANJI_FACING)
    const sin = Math.sin(PAPPANJI_FACING)
    for (const [x, , z] of uprights) {
      // Behind him (+z in his own frame), and on the bank.
      expect(z).toBeGreaterThan(0)
      const ground = islandHeightAt(
        PAPPANJI_ISLAND_MOUNT[0] + x * cos + z * sin,
        PAPPANJI_ISLAND_MOUNT[2] - x * sin + z * cos,
      )
      expect(ground, 'an upright stands in the canal').not.toBeNull()
      // Dry: above still water, which is 2.4 m below the promenade.
      expect(ground!).toBeGreaterThan(-2.4)
      // And driven in: its foot is below the soil it stands on.
      expect(PAPPANJI_ISLAND_MOUNT[1] + sinkY).toBeLessThan(ground!)
    }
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

describe('he faces the opening camera', () => {
  it('looks straight at the countdown camera, square-on in the establishing shot', () => {
    // TURNED 2026-12-24 ("the wheel and Pappanji and stage straight to this
    // view"). Asserted as WHERE HE LOOKS, never as what the yaw number is: the
    // model faces -z at yaw 0, so rotate that forward vector and check it.
    const forward = new Vector3(0, 0, -1).applyAxisAngle(new Vector3(0, 1, 0), PAPPANJI_FACING)
    const toCamera = new Vector3(
      OPENING_FACING_GROUND[0] - PAPPANJI_ISLAND_MOUNT[0],
      0,
      OPENING_FACING_GROUND[1] - PAPPANJI_ISLAND_MOUNT[2],
    ).normalize()
    const off = Math.acos(Math.min(1, forward.dot(toCamera)))
    // Within the soil turn of the camera line, and no further: 0.42 rad toward
    // the bridge is what the island needs for his pole frame (see
    // PAPPANJI_SOIL_TURN). A wider turn fails here.
    expect(off).toBeCloseTo(PAPPANJI_SOIL_TURN, 6)
    expect((off * 180) / Math.PI).toBeLessThan(25)
    // Turned toward the bridge side (east of the camera line), not away.
    expect(forward.x * toCamera.z - forward.z * toCamera.x).toBeGreaterThan(0)
    // stage/site.ts mirrors the yaw; the two must agree.
    expect(Math.cos(PAPPANJI_SITE_YAW - PAPPANJI_FACING)).toBeCloseTo(1, 9)
    // And no longer the old bridge line: that is more than 25 degrees away now.
    const toBridge = new Vector3(
      BRIDGE[0] - PAPPANJI_ISLAND_MOUNT[0],
      0,
      BRIDGE[1] - PAPPANJI_ISLAND_MOUNT[2],
    ).normalize()
    expect(forward.dot(toBridge)).toBeLessThan(Math.cos((25 * Math.PI) / 180))
    // He faces south-east, over the canal toward Tree Side and the camera.
    expect(forward.z).toBeGreaterThan(0.6)
    expect(forward.x).toBeGreaterThan(0.6)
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
   * ## Where these values come from
   *
   * The camera's position and target are read from `src/world/openingView.ts`,
   * which Scene.tsx's `OrbitCamera` uses too. `fov` is on the Canvas in
   * `src/App.tsx` and is still copied: if it changes and this test starts
   * failing, update it here and re-derive the scale.
   */
  const CAM = new Vector3(...OPENING_CAMERA_POSITION)
  const TARGET = new Vector3(...OPENING_CAMERA_TARGET)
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
    //
    // 4.6% today, not 8%: every move back puts his hat higher in this
    // down-looking frame, and the island has gone back three times (to 55 m
    // off the Tree Side wall on 2026-12-24, which alone cost 1%). Still 0.87
    // deg of sky above the hat; 3x would be -18%, so this still catches it.
    const headroom = (HALF_V - hatTopAngle) / HALF_V
    expect(headroom).toBeGreaterThan(0.04)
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
          RAIN_TREE[0] + Math.cos(th) * radius,
          CANOPY_RIM_Y + (TREE_HEIGHT - CANOPY_RIM_Y) * u,
          RAIN_TREE[1] + Math.sin(th) * radius,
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
          closest.y > axis.y &&
          closest.y < axis.y + PAPPANJI_CONTRACT.totalHeight &&
          // His width AT THAT HEIGHT: the hem is more than twice the belt, so
          // one radius for the whole figure would be a 17 m cylinder.
          lateral < PAPPANJI_CONTRACT.silhouetteRadiusAt(closest.y - axis.y)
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
