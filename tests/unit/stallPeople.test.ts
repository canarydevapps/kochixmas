import { describe, expect, it } from 'vitest'
import { Group, Vector3, type InstancedMesh } from 'three'
import { BRIDGE, TREE, WALKWAY } from '../../src/world/marine/composition'
import { TREE as TREE_VELI } from '../../src/world/veli/park/site'
import { worldToVeli } from '../../src/world/veli/frame'
import { buildStalls } from '../../src/world/shops/stallBuild'
import { stallSites } from '../../src/world/shops/stallLayout'
import {
  CUSTOMER_STALLS,
  FIGURE_BUDGET,
  PEOPLE_CUT,
  VENDOR_STALLS,
  cameraInStallFrame,
  createStallPeople,
  drawStallPeople,
} from '../../src/world/shops/stallPeople'
import { createVendorFrame } from '../../src/world/shops/vendorWork'

/**
 * NOBODY WAS EVER DRAWN AT THE MARKET.
 *
 * `Stalls.tsx` ranked its pitches by distance from `state.camera.position`,
 * which is composed WORLD metres, against `site.position`, which is VELI SURVEY
 * metres. The two frames are 1.70 km apart, so every pitch came out ~1700 m
 * away, the `distances[stall] > cut` guard fired at rank 0, and not one vendor
 * and not one customer was posed at any pitch, at any camera position, for the
 * whole life of the module. Both typechecks and the whole suite were green
 * throughout: nothing in the tree had ever counted the bodies.
 *
 * So these tests count them. `drawStallPeople` returns what it put in the
 * instance buffers and the buffers themselves are asserted on, because
 * arithmetic that merely CHANGED is not evidence that anybody is on screen.
 */

const SEED = 3112
const sites = stallSites(undefined, SEED)
const market = buildStalls(sites, SEED)

/** The mount `Scene.tsx` makes: the stalls group inside the cluster offset. */
function mountedStalls(): Group {
  const cluster = new Group()
  cluster.position.set(TREE[0] - TREE_VELI.x, 0, TREE[1] - TREE_VELI.z)
  const stalls = new Group()
  cluster.add(stalls)
  cluster.updateMatrixWorld(true)
  return stalls
}

/** One frame from a camera given in WORLD metres, the way the component runs. */
function frameFromWorld(camera: readonly [number, number]) {
  const people = createStallPeople(sites, market, SEED)
  const cam = cameraInStallFrame(
    mountedStalls(),
    new Vector3(camera[0], 2.4, camera[1]),
    new Vector3(),
  )
  const drawn = drawStallPeople(people, cam.x, cam.z, 12.5, createVendorFrame())
  /*
   * The three instanced meshes the rig draws people with, in the order
   * `createFigureParts` adds them: cylinders (limbs, torso), spheres (head,
   * joints), boxes. `FigureParts` exposes only the group, and `humanRig` is
   * another agent's file, so they are read off the group rather than by adding
   * an accessor to it. A mesh whose `count` is 0 issues NO draw call at all --
   * which is exactly what the market has been doing.
   */
  const meshes = people.figureParts.group.children as InstancedMesh[]
  const counts = {
    cylinders: meshes[0].count,
    spheres: meshes[1].count,
    boxes: meshes[2].count,
    triangles: meshes.reduce(
      (t, m) => t + ((m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3) * m.count,
      0,
    ),
    drawCalls: meshes.filter((m) => m.count > 0).length,
  }
  // Distances of the ranked pitches, in metres, for the assertions below.
  const ranked = people.order.map((i) => Math.sqrt(people.distances[i]))
  people.figureParts.dispose()
  return { drawn, counts, ranked }
}

/** Where the camera sits, in world metres. */
const UNDER_THE_TREE: readonly [number, number] = [TREE[0], TREE[1]]
/** On the promenade, abreast of the maidan food frontage. */
const PROMENADE = WALKWAY[Math.floor(WALKWAY.length / 2)]
/** The south foot of the arch bridge. */
const BRIDGE_FOOT: readonly [number, number] = [BRIDGE[0], BRIDGE[1] + 27.5]

describe('the camera has to be in the stalls own frame', () => {
  it('the scene graph agrees with the published veli<->world transform', () => {
    const stalls = mountedStalls()
    for (const p of [UNDER_THE_TREE, PROMENADE, BRIDGE_FOOT, [0, 0] as const]) {
      const viaGraph = cameraInStallFrame(stalls, new Vector3(p[0], 2.4, p[1]), new Vector3())
      const [vx, vz] = worldToVeli(p[0], p[1])
      expect(viaGraph.x).toBeCloseTo(vx, 6)
      expect(viaGraph.z).toBeCloseTo(vz, 6)
    }
  })

  it('and the two frames really are 1.7 km apart', () => {
    const [vx, vz] = worldToVeli(TREE[0], TREE[1])
    expect(Math.hypot(vx - TREE[0], vz - TREE[1])).toBeGreaterThan(1600)
  })
})

describe('people are drawn at the market', () => {
  /*
   * MEASURED, from the real placed market (38 pitches: 25 in the bazaar ring
   * round the rain tree, 13 on the maidan food frontage), seed 3112.
   *
   *   under the rain tree  9 pitches, 9 vendors, 13 customers
   *   promenade            9 pitches, 9 vendors, 15 customers  (the full budget)
   *   bridge foot          5 pitches, 5 vendors, 14 customers
   *
   * Every one of these was 0 / 0 / 0 before the frame fix, at every camera.
   */
  it.each([
    ['under the rain tree', UNDER_THE_TREE, 9, 9, 13],
    ['on the promenade', PROMENADE, 9, 9, 15],
    ['at the bridge foot', BRIDGE_FOOT, 5, 5, 14],
  ] as const)('%s', (_name, camera, stalls, vendors, customers) => {
    const { drawn, counts } = frameFromWorld(camera)
    expect(drawn).toEqual({ stalls, vendors, customers })
    // And they reached the instance buffers, which is the only thing a renderer
    // reads. Three draw calls; zero when nothing is posed.
    expect(counts.cylinders).toBeGreaterThan(0)
    expect(counts.spheres).toBeGreaterThan(0)
    expect(counts.boxes).toBeGreaterThan(0)
    expect(counts.drawCalls).toBe(3)
  })

  it('poses the full figure budget and never more', () => {
    const { drawn, counts } = frameFromWorld(PROMENADE)
    expect(drawn.vendors + drawn.customers).toBe(FIGURE_BUDGET)
    expect(drawn.vendors).toBe(VENDOR_STALLS)
    // Three stations a pitch at the five nearest, less the pitches that have no
    // queue built on them.
    expect(drawn.customers).toBeLessThanOrEqual(CUSTOMER_STALLS * 3)
    // 24 figures plus their props, inside the capacity createStallPeople asked
    // for: 24*11+72 cylinders, 24*10+48 spheres, 24*3+24 boxes.
    expect(counts.cylinders).toBeLessThanOrEqual(FIGURE_BUDGET * 11 + FIGURE_BUDGET * 3)
    expect(counts.spheres).toBeLessThanOrEqual(FIGURE_BUDGET * 10 + FIGURE_BUDGET * 2)
    expect(counts.boxes).toBeLessThanOrEqual(FIGURE_BUDGET * 3 + FIGURE_BUDGET * 1)
  })

  it('prints the cost of the people nobody was ever shown', () => {
    for (const [name, p] of [
      ['under the rain tree', UNDER_THE_TREE],
      ['promenade', PROMENADE],
      ['bridge foot', BRIDGE_FOOT],
    ] as const) {
      const { drawn, counts, ranked } = frameFromWorld(p)
      console.log(
        name.padEnd(20),
        `stalls ${drawn.stalls} vendors ${drawn.vendors} customers ${drawn.customers}`,
        `| cyl ${counts.cylinders} sph ${counts.spheres} box ${counts.boxes}`,
        `| ${counts.triangles} tris, ${counts.drawCalls} draw calls`,
        `| nearest ${ranked[0].toFixed(1)} m  9th ${ranked[8].toFixed(1)} m`,
      )
    }
  })
})

describe('the cut radius, applied in the right frame at last', () => {
  /*
   * PEOPLE_CUT was tuned against distances that were always ~1700 m, so it had
   * never once decided anything. Applied in the survey frame it binds where it
   * should and nowhere else: inside the market the count cap of nine binds
   * first, and only out at the bridge does the radius start dropping pitches.
   */
  it('does not bind inside the market -- the count cap does', () => {
    for (const camera of [UNDER_THE_TREE, PROMENADE]) {
      const { drawn, ranked } = frameFromWorld(camera)
      expect(drawn.stalls).toBe(VENDOR_STALLS)
      expect(ranked[VENDOR_STALLS - 1]).toBeLessThan(PEOPLE_CUT)
    }
  })

  it('binds at the bridge, and exactly at the rank it should', () => {
    const { drawn, ranked } = frameFromWorld(BRIDGE_FOOT)
    // The rank that survives: the last pitch drawn is inside the radius and the
    // next one is outside it. This is the assertion the old code could never
    // have passed -- it broke at rank 0.
    expect(ranked[drawn.stalls - 1]).toBeLessThan(PEOPLE_CUT)
    expect(ranked[drawn.stalls]).toBeGreaterThan(PEOPLE_CUT)
    expect(drawn.stalls).toBeGreaterThan(0)
    expect(drawn.stalls).toBeLessThan(VENDOR_STALLS)
  })
})

describe('NEGATIVE CONTROL: the bug itself', () => {
  /*
   * Feed `drawStallPeople` a camera in WORLD metres -- precisely what
   * `state.camera.position` is, and precisely what the old code subtracted from
   * a survey-frame pitch. If anyone ever drops the conversion in `Stalls.tsx`,
   * or writes a fourth copy of the offset with the sign the wrong way round,
   * this is what the market goes back to.
   */
  it('a world-frame camera draws NOBODY, at any of the three positions', () => {
    for (const camera of [UNDER_THE_TREE, PROMENADE, BRIDGE_FOOT]) {
      const people = createStallPeople(sites, market, SEED)
      const drawn = drawStallPeople(people, camera[0], camera[1], 12.5, createVendorFrame())
      const meshes = people.figureParts.group.children as InstancedMesh[]
      expect(drawn).toEqual({ stalls: 0, vendors: 0, customers: 0 })
      // Nothing in the buffers, so three.js issues no draw call for any of the
      // three meshes. Nobody is on screen. This was the shipped behaviour.
      expect(meshes.map((m) => m.count)).toEqual([0, 0, 0])
      expect(Math.sqrt(people.distances[people.order[0]])).toBeGreaterThan(1600)
      people.figureParts.dispose()
    }
  })

  it('and converting the wrong way is just as dead', () => {
    // Veli -> world applied to a camera that is already in world metres: the
    // silent double-shift the brief warns about.
    const people = createStallPeople(sites, market, SEED)
    const [wrongX, wrongZ] = worldToVeli(...(worldToVeli(TREE[0], TREE[1]) as [number, number]))
    const drawn = drawStallPeople(people, wrongX, wrongZ, 12.5, createVendorFrame())
    expect(drawn.stalls).toBe(0)
    people.figureParts.dispose()
  })
})
