import { describe, expect, it } from 'vitest'
import { PerspectiveCamera, Vector3 } from 'three'
import {
  OPENING_CAMERA_FOV,
  OPENING_CAMERA_POSITION,
  OPENING_CAMERA_TARGET,
  OPENING_FACING_GROUND,
} from '../../src/world/openingView'
import { BALL, BODY, FOOTPRINT, toWorld } from '../../src/world/flashtower/site'
import { BRIDGE, ISLAND_CENTRE, RAIN_TREE, TREE } from '../../src/world/marine/composition'
import { STAGE_WORLD } from '../../src/world/stage/site'
import { SANTA_DISPLAY } from '../../src/world/santa/site'
import { KOCHI_SIGN } from '../../src/world/kochisign/site'
import { GIANT_WHEEL_PLOT } from '../../src/world/giantwheel/plot'
import { RAIN_TREE_CENTRE, RIG_ORIGIN } from '../../src/world/veli/dj/danceZone'

/**
 * The opening shot, by projection: the Flash Tower stays out of the middle of
 * it, the festival stays in it, at a desktop 16:9 and a phone held upright.
 * `openingView.ts` has the story; App.tsx's `<Canvas camera>` has the fov.
 */

const LANDSCAPE = 16 / 9
const PORTRAIT = 9 / 19.5

function openingCamera(aspect: number): PerspectiveCamera {
  const cam = new PerspectiveCamera(OPENING_CAMERA_FOV, aspect, 0.1, 700)
  cam.position.set(...OPENING_CAMERA_POSITION)
  cam.lookAt(...OPENING_CAMERA_TARGET)
  cam.updateMatrixWorld()
  cam.updateProjectionMatrix()
  return cam
}

/** NDC of a world point; `z > 1` is behind the camera. */
const ndc = (cam: PerspectiveCamera, x: number, y: number, z: number) => new Vector3(x, y, z).project(cam)
const onScreen = (v: Vector3) => v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1

/**
 * The tower's whole silhouette, sampled in its own frame (`flashtower/site.ts`):
 * the lattice body and everything that rides up its face (seats, riders,
 * conservatively 1.5 m out from the face) from the ground to the top of the
 * ball; the platform, gate rail and stair in front to 3 m.
 */
const TOWER_TOP_Y = BALL.y + BALL.r
function towerBox(u0: number, u1: number, v0: number, v1: number, top: number): [number, number, number][] {
  const pts: [number, number, number][] = []
  for (let i = 0; i <= 8; i++) {
    for (let j = 0; j <= 4; j++) {
      const [x, z] = toWorld(u0 + ((u1 - u0) * i) / 8, v0 + ((v1 - v0) * j) / 4)
      for (let k = 0; k <= 12; k++) pts.push([x, (top * k) / 12, z])
    }
  }
  return pts
}
const TOWER_POINTS: [number, number, number][] = [
  ...towerBox(FOOTPRINT.u0, FOOTPRINT.u1, BODY.v0, 1.5, TOWER_TOP_Y),
  ...towerBox(FOOTPRINT.u0, FOOTPRINT.u1, BODY.v0, FOOTPRINT.v1, 3),
]
const TOWER_CENTRE: [number, number, number] = (() => {
  const [x, z] = toWorld(0, (BODY.v0 + BODY.v1) / 2)
  return [x, TOWER_TOP_Y / 2, z]
})()

/** World ground point of the DJ stage's rig origin (Veli frame + the tree offset). */
const DJ: [number, number] = [RIG_ORIGIN[0] - RAIN_TREE_CENTRE[0] + TREE[0], RIG_ORIGIN[1] - RAIN_TREE_CENTRE[1] + TREE[1]]

/** What the establishing shot is for, with a height on each that matters. */
const FESTIVAL: [string, number, number, number][] = [
  ['rain tree', RAIN_TREE[0], 12, RAIN_TREE[1]],
  ['Christmas tree', TREE[0], 12, TREE[1]],
  ['Rainbow Bridge', BRIDGE[0], 8, BRIDGE[1]],
  ['Pappanji, feet', ISLAND_CENTRE[0], 0, ISLAND_CENTRE[1]],
  ['Pappanji, hat', ISLAND_CENTRE[0], 30, ISLAND_CENTRE[1]],
  ['main stage', STAGE_WORLD[0], 15, STAGE_WORLD[1]],
  ['giant wheel', GIANT_WHEEL_PLOT.x, 30, GIANT_WHEEL_PLOT.z],
  ['DJ stage', DJ[0], 15, DJ[1]],
  ['Santa sleigh', SANTA_DISPLAY.x, 2, SANTA_DISPLAY.z],
  ['I ❤ KOCHI sign', KOCHI_SIGN.x, 2, KOCHI_SIGN.z],
]

describe('the opening camera and the Flash Tower', () => {
  it('keeps the tower out of the middle at 16:9: its centre at |x_ndc| > 0.55, or off-screen', () => {
    const c = ndc(openingCamera(LANDSCAPE), ...TOWER_CENTRE)
    console.log(`  tower centre at 16:9: x_ndc ${c.x.toFixed(2)}, y_ndc ${c.y.toFixed(2)}`)
    expect(Math.abs(c.x) > 0.55 || !onScreen(c)).toBe(true)
  })

  it('shows none of the tower, ball included, at 16:9 or in phone portrait (9:19.5)', () => {
    for (const aspect of [LANDSCAPE, PORTRAIT]) {
      const cam = openingCamera(aspect)
      const seen = TOWER_POINTS.filter((p) => onScreen(ndc(cam, ...p)))
      const highest = Math.max(...TOWER_POINTS.map((p) => ndc(cam, ...p).y))
      console.log(`  aspect ${aspect.toFixed(2)}: tower top edge at y_ndc ${highest.toFixed(2)}, ${seen.length} points on screen`)
      expect(seen).toEqual([])
      // Under the bottom edge with room to spare, not grazing it.
      expect(highest).toBeLessThan(-1.15)
    }
  })

  it('frames the festival at 16:9, everything inside the frame with a margin', () => {
    const cam = openingCamera(LANDSCAPE)
    for (const [name, x, y, z] of FESTIVAL) {
      const v = ndc(cam, x, y, z)
      expect(v.z, name).toBeLessThan(1)
      expect(Math.abs(v.x), `${name} x_ndc`).toBeLessThan(0.95)
      expect(Math.abs(v.y), `${name} y_ndc`).toBeLessThan(0.95)
    }
  })

  it('stands in open air: above the ground and well over the tower crown', () => {
    expect(OPENING_CAMERA_POSITION[1]).toBeGreaterThan(TOWER_TOP_Y + 15)
    // Looks down, at the same kind of angle as before (20-30 degrees).
    const [px, py, pz] = OPENING_CAMERA_POSITION
    const [tx, ty, tz] = OPENING_CAMERA_TARGET
    const dip = (Math.atan2(py - ty, Math.hypot(tx - px, tz - pz)) * 180) / Math.PI
    expect(dip).toBeGreaterThan(20)
    expect(dip).toBeLessThan(30)
  })

  it('leaves the set pieces, squared to OPENING_FACING_GROUND, within 5 degrees of square to the camera', () => {
    const facers: [string, number, number][] = [
      ['Pappanji', ISLAND_CENTRE[0], ISLAND_CENTRE[1]],
      ['main stage', STAGE_WORLD[0], STAGE_WORLD[1]],
      ['giant wheel', GIANT_WHEEL_PLOT.x, GIANT_WHEEL_PLOT.z],
      ['DJ stage', DJ[0], DJ[1]],
      ['Santa sleigh', SANTA_DISPLAY.x, SANTA_DISPLAY.z],
    ]
    for (const [name, x, z] of facers) {
      const toAnchor = Math.atan2(OPENING_FACING_GROUND[0] - x, OPENING_FACING_GROUND[1] - z)
      const toCamera = Math.atan2(OPENING_CAMERA_POSITION[0] - x, OPENING_CAMERA_POSITION[2] - z)
      const off = (Math.abs(Math.atan2(Math.sin(toAnchor - toCamera), Math.cos(toAnchor - toCamera))) * 180) / Math.PI
      expect(off, name).toBeLessThan(5)
    }
  })
})
