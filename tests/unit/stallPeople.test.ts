import { describe, expect, it } from 'vitest'
import { Group, Vector3, type InstancedMesh } from 'three'
import { BRIDGE, RAIN_TREE, TREE, WALKWAY } from '../../src/world/marine/composition'
import { TREE as TREE_VELI } from '../../src/world/veli/park/site'
import { veliToWorld, worldToVeli } from '../../src/world/veli/frame'
import { buildStalls } from '../../src/world/shops/stallBuild'
import { STALL_STATIONS, stallSites, stallToWorld } from '../../src/world/shops/stallLayout'
import {
  CUSTOMER_STALLS,
  FIGURE_BUDGET,
  LEAVER_CIRCUIT,
  PEOPLE_CUT,
  VENDOR_STALLS,
  cameraInStallFrame,
  createStallPeople,
  drawStallPeople,
  leaverDistance,
} from '../../src/world/shops/stallPeople'
import {
  STALL_CAST_SIZE,
  STALL_REAL_RADIUS,
  createRealStallPeople,
  customerClip,
  vendorClip,
} from '../../src/world/shops/stallRealPeople'
import { createVendorFrame, phoneIsOut } from '../../src/world/shops/vendorWork'
import {
  BOXES_PER_FIGURE,
  CYLINDERS_PER_FIGURE,
  SPHERES_PER_FIGURE,
} from '../../src/world/stage/humanRig'
import { clipAtRow, fakePeople, readPeopleIndex } from '../helpers/fakePeople'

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
const UNDER_THE_TREE: readonly [number, number] = [RAIN_TREE[0], RAIN_TREE[1]]
/**
 * On the promenade, abreast of the maidan food frontage: the WALKWAY vertex
 * nearest the frontage's pitches, read off the placed market.
 *
 * WAS `WALKWAY[Math.floor(WALKWAY.length / 2)]`, which only meant "abreast of
 * the frontage" while the path had six vertices. The south frontage
 * (2026-12-24) added eleven at the south end, so the middle index landed on
 * the corner at (47, 6) -- 47 m from the nearest food stall, past PEOPLE_CUT --
 * and the camera quietly left the market it was meant to be watching.
 */
const PROMENADE = (() => {
  const frontage = sites
    .filter((site) => site.ring.startsWith('veli-maidan'))
    .map((site) => veliToWorld(site.position.x, site.position.z))
  const cx = frontage.reduce((sum, p) => sum + p[0], 0) / frontage.length
  const cz = frontage.reduce((sum, p) => sum + p[1], 0) / frontage.length
  let best = WALKWAY[0]
  for (const p of WALKWAY) {
    if (Math.hypot(p[0] - cx, p[1] - cz) < Math.hypot(best[0] - cx, best[1] - cz)) best = p
  }
  return best
})()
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
    expect(Math.hypot(vx - RAIN_TREE[0], vz - RAIN_TREE[1])).toBeGreaterThan(1600)
  })
})

describe('people are drawn at the market', () => {
  /*
   * MEASURED, from the real placed market (38 pitches: 25 in the bazaar ring
   * round the rain tree, 13 on the maidan food frontage), seed 3112.
   *
   *   under the rain tree  9 pitches, 9 vendors, 13 customers
   *   promenade            9 pitches, 9 vendors, 13 customers  (15 before kulfi
   *                        took the chai pitches: queue lengths are drawn from
   *                        the layout's rng, which each trade's kit also uses)
   *   bridge foot          5 pitches, 5 vendors, 14 customers
   *
   * Every one of these was 0 / 0 / 0 before the frame fix, at every camera.
   */
  it.each([
    ['under the rain tree', UNDER_THE_TREE, 9, 9, 13],
    ['on the promenade', PROMENADE, 9, 9, 13],
    ['at the bridge foot', BRIDGE_FOOT, 5, 5, 14],
  ] as const)('%s', (_name, camera, stalls, vendors, customers) => {
    const { drawn, counts } = frameFromWorld(camera)
    // No real people were handed in -- they are still loading, or they failed
    // to -- so every one of these is a jointed figure.
    expect(drawn).toEqual({ stalls, vendors, customers, real: 0 })
    // And they reached the instance buffers, which is the only thing a renderer
    // reads. Three draw calls; zero when nothing is posed.
    expect(counts.cylinders).toBeGreaterThan(0)
    expect(counts.spheres).toBeGreaterThan(0)
    expect(counts.boxes).toBeGreaterThan(0)
    expect(counts.drawCalls).toBe(3)
  })

  it('poses the full figure budget and never more', () => {
    const { drawn, counts } = frameFromWorld(PROMENADE)
    // Within two of the whole budget (queues are two or three long, by rng).
    expect(drawn.vendors + drawn.customers).toBeLessThanOrEqual(FIGURE_BUDGET)
    expect(drawn.vendors + drawn.customers).toBeGreaterThanOrEqual(FIGURE_BUDGET - 2)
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
      expect(drawn).toEqual({ stalls: 0, vendors: 0, customers: 0, real: 0 })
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

/* -------------------------------------------------------------------------- */
/* Real people                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * NEAR THE CAMERA, THE PEOPLE AT A STALL ARE REAL PEOPLE.
 *
 * `drawStallPeople` takes the scanned, motion-captured set (`stallRealPeople`)
 * once it has loaded. Everybody within `STALL_REAL_RADIUS` is then one of them
 * and is NOT also written as a jointed figure. These tests read both sets of
 * instance buffers after one frame -- the real people's and the jointed
 * figures' -- because "a real person was submitted" and "the old figure was
 * left out" are two separate claims and either can be false on its own.
 */

const PEOPLE = fakePeople()

type Stood = { avatar: string; x: number; y: number; z: number; yaw: number; clip: string | null }

/** One frame with the real people available, camera in the stalls' own frame. */
function frameWithReal(camX: number, camZ: number, time = 12.5) {
  const people = createStallPeople(sites, market, SEED)
  const real = createRealStallPeople(PEOPLE, market)
  const drawn = drawStallPeople(people, camX, camZ, time, createVendorFrame(), real)

  // Everybody the real set put in its buffers this frame, decoded back out of
  // the instance matrices: where they stand, which way they face, what clip.
  const stood: Stood[] = []
  real.set.avatars.forEach((avatar, a) => {
    const mesh = real.set.group.children[a] as InstancedMesh
    const pose = mesh.geometry.getAttribute('aPose')
    for (let i = 0; i < mesh.count; i++) {
      const m = mesh.instanceMatrix.array
      const o = i * 16
      stood.push({
        avatar: avatar.id,
        x: m[o + 12],
        y: m[o + 13],
        z: m[o + 14],
        yaw: Math.atan2(m[o + 8], m[o + 10]),
        // Row B is the clip being shown (row A is what it is blending out of).
        clip: clipAtRow(avatar, pose.getY(i)),
      })
    }
  })

  const figures = people.figureParts.group.children as InstancedMesh[]
  const parts = { cylinders: figures[0].count, spheres: figures[1].count, boxes: figures[2].count }
  /** Where every jointed figure's pelvis ball is, if any were written. */
  const figureSpheres: [number, number][] = []
  for (let i = 0; i < figures[1].count; i++) {
    const m = figures[1].instanceMatrix.array
    figureSpheres.push([m[i * 16 + 12], m[i * 16 + 14]])
  }
  const result = { drawn, stood, parts, figureSpheres, real, people }
  return result
}

/** The same frame with nobody real, for what the figures alone would write. */
function frameWithout(camX: number, camZ: number, time = 12.5) {
  const people = createStallPeople(sites, market, SEED)
  const drawn = drawStallPeople(people, camX, camZ, time, createVendorFrame())
  const figures = people.figureParts.group.children as InstancedMesh[]
  const parts = { cylinders: figures[0].count, spheres: figures[1].count, boxes: figures[2].count }
  people.figureParts.dispose()
  return { drawn, parts }
}

/** Standing where a customer would, four metres out from the first tea stall. */
const AT_A_COUNTER = stallToWorld(sites[0], 0, 4)
/** Out on the open ground: pitches in view, none within the real radius. */
const BRIDGE_FOOT_VELI = worldToVeli(BRIDGE_FOOT[0], BRIDGE_FOOT[1])

const angleBetween = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))

describe('near the camera the people at a stall are real people', () => {
  it('stands a real person at the counter in front of you, and at the ones beside it', () => {
    const { drawn, stood } = frameWithReal(AT_A_COUNTER.x, AT_A_COUNTER.z)
    // MEASURED at this camera, seed 3112: nine pitches posed, nine vendors and
    // fourteen customers, and all twenty-three of them inside 28 m.
    expect(drawn).toEqual({ stalls: 9, vendors: 9, customers: 14, real: 23 })
    expect(stood).toHaveLength(drawn.real)
    // The vendor of the stall you are standing at is one of them, behind the
    // counter you are facing, on the ground.
    const vendor = market.vendors[0]
    const here = stood.filter((p) => Math.hypot(p.x - vendor.x, p.z - vendor.z) < 1e-4)
    expect(here).toHaveLength(1)
    expect(here[0].y).toBe(0)
  })

  it('does not ALSO draw the jointed figure where a real person stands', () => {
    const withReal = frameWithReal(AT_A_COUNTER.x, AT_A_COUNTER.z)
    const without = frameWithout(AT_A_COUNTER.x, AT_A_COUNTER.z)
    // Everybody posed at this camera is real, so the figure meshes are EMPTY:
    // not one limb, not one head, and not one prop left hanging in the air
    // where a hand used to be. Three draw calls gone.
    expect(withReal.drawn.real).toBe(withReal.drawn.vendors + withReal.drawn.customers)
    expect(withReal.parts).toEqual({ cylinders: 0, spheres: 0, boxes: 0 })
    // And that is a real difference: without them the same frame writes 23
    // figures' worth of parts.
    expect(without.parts.cylinders).toBeGreaterThanOrEqual(23 * CYLINDERS_PER_FIGURE)
    expect(without.parts.spheres).toBeGreaterThanOrEqual(23 * SPHERES_PER_FIGURE)
    expect(without.parts.boxes).toBeGreaterThanOrEqual(23 * BOXES_PER_FIGURE)
    withReal.people.figureParts.dispose()
  })

  it('part real, part jointed: each person is exactly one of the two', () => {
    // Walk the camera away from the market until the radius splits the posed
    // people, then check the split in the buffers.
    let seen = false
    for (let out = 4; out <= 60; out += 2) {
      const cam = stallToWorld(sites[0], 0, out)
      const withReal = frameWithReal(cam.x, cam.z)
      const without = frameWithout(cam.x, cam.z)
      const { drawn, stood, parts, figureSpheres } = withReal
      const posed = drawn.vendors + drawn.customers
      expect(stood).toHaveLength(drawn.real)
      // Every figure is 11 cylinders, 10 spheres and 3 boxes plus at most 3, 2
      // and 1 of props, so the parts the real people removed bound their count
      // from both sides.
      const figures = posed - drawn.real
      expect(parts.spheres).toBeGreaterThanOrEqual(figures * SPHERES_PER_FIGURE)
      expect(parts.spheres).toBeLessThanOrEqual(figures * (SPHERES_PER_FIGURE + 2))
      expect(parts.boxes).toBeGreaterThanOrEqual(figures * BOXES_PER_FIGURE)
      expect(parts.boxes).toBeLessThanOrEqual(figures * (BOXES_PER_FIGURE + 1))
      expect(without.parts.spheres - parts.spheres).toBeGreaterThanOrEqual(
        drawn.real * SPHERES_PER_FIGURE,
      )
      // Nobody real is further than the radius, and no jointed figure's parts
      // sit on a real person's spot.
      for (const p of stood) {
        expect(Math.hypot(p.x - cam.x, p.z - cam.z)).toBeLessThanOrEqual(STALL_REAL_RADIUS)
        for (const [sx, sz] of figureSpheres) {
          expect(Math.hypot(sx - p.x, sz - p.z)).toBeGreaterThan(0.12)
        }
      }
      if (drawn.real > 0 && figures > 0) seen = true
      withReal.people.figureParts.dispose()
    }
    // The sweep really did pass through a mixed frame, or this proved nothing.
    expect(seen).toBe(true)
  })

  it('keeps everybody where they stood and facing the way they faced', () => {
    const { stood, people } = frameWithReal(AT_A_COUNTER.x, AT_A_COUNTER.z)
    // Vendors: on their PersonSpec spot, facing out over the counter.
    for (let rank = 0; rank < VENDOR_STALLS; rank++) {
      const stall = people.order[rank]
      const vendor = market.vendors[people.vendorByStall[stall]]
      const match = stood.filter((p) => Math.hypot(p.x - vendor.x, p.z - vendor.z) < 1e-4)
      expect(match).toHaveLength(1)
      expect(angleBetween(match[0].yaw, vendor.yaw)).toBeLessThan(1e-4)
      expect(angleBetween(match[0].yaw, sites[stall].yaw)).toBeLessThan(1e-4)
    }
    // The queue: on their spots, facing the counter (within the shoulder of
    // turn the builder gave them), except whoever is walking the circuit.
    let standing = 0
    for (let rank = 0; rank < CUSTOMER_STALLS; rank++) {
      const stall = people.order[rank]
      for (const index of people.customersByStall.get(stall) ?? []) {
        const customer = market.customers[index]
        const leaves = customer.station === 2 && stall % 3 === 0
        if (leaves) continue
        const match = stood.filter((p) => Math.hypot(p.x - customer.x, p.z - customer.z) < 1e-4)
        expect(match).toHaveLength(1)
        expect(angleBetween(match[0].yaw, customer.yaw)).toBeLessThan(1e-4)
        expect(angleBetween(match[0].yaw, sites[stall].yaw + Math.PI)).toBeLessThan(0.16)
        standing++
      }
    }
    expect(standing).toBeGreaterThan(8)
    people.figureParts.dispose()
  })

  it('nobody stands next to their own copy', () => {
    const real = createRealStallPeople(PEOPLE, market)
    const idOf = (who: { avatar: number }) => real.set.avatars[who.avatar].id
    const customersOf = (stall: number) =>
      market.customers.map((c, i) => (c.stall === stall ? i : -1)).filter((i) => i >= 0)
    market.vendors.forEach((vendor, v) => {
      // A pitch: its vendor and its whole queue are different figures.
      const here = [idOf(real.vendors[v]), ...customersOf(vendor.stall).map((i) => idOf(real.customers[i]))]
      expect(new Set(here).size).toBe(here.length)
      // And so are the vendor and queue of the pitch next door.
      const next = market.vendors.findIndex((other) => other.stall === vendor.stall + 1)
      if (next < 0) return
      const both = [
        ...here,
        idOf(real.vendors[next]),
        ...customersOf(vendor.stall + 1).map((i) => idOf(real.customers[i])),
      ]
      expect(new Set(both).size).toBe(both.length)
    })
    // No children behind a counter, and the cast is not one sex.
    const used = new Set([...real.vendors, ...real.customers].map(idOf))
    for (const id of used) expect(id).not.toMatch(/child/)
    expect([...used].some((id) => id.startsWith('female'))).toBe(true)
    expect([...used].some((id) => id.startsWith('male'))).toBe(true)
    real.set.dispose()
  })

  it('and no two neighbours are in step', () => {
    // Same avatar, same clip, same frame is what a copy looks like. Two people
    // within three metres of each other never show the same baked row.
    const { stood, real } = frameWithReal(AT_A_COUNTER.x, AT_A_COUNTER.z)
    const rows: { x: number; z: number; key: string }[] = []
    real.set.avatars.forEach((avatar, a) => {
      const mesh = real.set.group.children[a] as InstancedMesh
      const pose = mesh.geometry.getAttribute('aPose')
      for (let i = 0; i < mesh.count; i++) {
        const m = mesh.instanceMatrix.array
        rows.push({ x: m[i * 16 + 12], z: m[i * 16 + 14], key: `${avatar.id}:${pose.getY(i)}` })
      }
    })
    expect(rows).toHaveLength(stood.length)
    for (let i = 0; i < rows.length; i++) {
      for (let j = i + 1; j < rows.length; j++) {
        if (Math.hypot(rows[i].x - rows[j].x, rows[i].z - rows[j].z) > 3) continue
        expect(rows[i].key).not.toBe(rows[j].key)
      }
    }
  })

  it('draws one mesh per avatar type in use, and none when nobody is near', () => {
    const near = frameWithReal(AT_A_COUNTER.x, AT_A_COUNTER.z)
    const inUse = near.real.set.counts().filter((count) => count > 0).length
    // Eight figure types at the very most, however many public/people ships,
    // plus one mesh for the contact shadows.
    const adults = PEOPLE.avatars.filter((avatar) => !avatar.child).length
    expect(inUse).toBeGreaterThan(0)
    expect(inUse).toBeLessThanOrEqual(STALL_CAST_SIZE)
    expect(near.real.set.avatars).toHaveLength(Math.min(STALL_CAST_SIZE, adults))
    expect(near.real.set.group.children).toHaveLength(Math.min(STALL_CAST_SIZE, adults) + 1)
    const visible = near.real.set.group.children.filter((child) => child.visible).length
    expect(visible).toBe(inUse + 1)
    near.people.figureParts.dispose()

    // At the bridge foot five pitches are still posed (see above), but the
    // nearest is far outside the real radius: nobody is real, every mesh of the
    // real set is switched off, and the figures are written exactly as before.
    const far = frameWithReal(BRIDGE_FOOT_VELI[0], BRIDGE_FOOT_VELI[1])
    const farWithout = frameWithout(BRIDGE_FOOT_VELI[0], BRIDGE_FOOT_VELI[1])
    expect(far.drawn).toEqual({ stalls: 5, vendors: 5, customers: 14, real: 0 })
    expect(far.stood).toHaveLength(0)
    expect(far.real.set.group.children.filter((child) => child.visible)).toHaveLength(0)
    expect(far.parts).toEqual(farWithout.parts)
    far.people.figureParts.dispose()
  })

  it('a world-frame camera makes nobody real either', () => {
    // The frame bug, one layer up: the real radius is measured in the same
    // survey frame as the pitch ranking and dies the same way.
    const { drawn, stood, people } = frameWithReal(RAIN_TREE[0], RAIN_TREE[1])
    expect(drawn.real).toBe(0)
    expect(stood).toHaveLength(0)
    people.figureParts.dispose()
  })
})

describe('what the real people at a stall are doing', () => {
  const index = readPeopleIndex()
  const shipped = (sex: string) => new Set(index.clips.filter((c) => c.sex === sex).map((c) => c.name))

  it('only ever asks for clips that were shipped, for men and for women', () => {
    const asked = new Set<string>()
    for (let key = 0; key < 40; key++) {
      for (let t = 0; t < 120; t += 0.25) {
        asked.add(vendorClip(t, key * 0.7, key, 2.8))
        for (const role of ['served', 'waiting', 'leaving'] as const) {
          asked.add(customerClip(role, t, key * 0.7, key))
        }
      }
    }
    // The whole repertoire turns up over two minutes of forty people.
    expect([...asked].sort()).toEqual(['idle', 'idle2', 'phone', 'talk', 'walk', 'wave'])
    for (const name of asked) {
      expect(shipped('m').has(name)).toBe(true)
      expect(shipped('f').has(name)).toBe(true)
    }
  })

  it('a vendor talks while they take the money, and is on their feet otherwise', () => {
    // poseVendor's own loop: 7.5 s at the work, 3.2 s taking money. Phase 0,
    // so the loop starts at time 0.
    for (let key = 0; key < 38; key++) {
      for (let t = 0; t < 10.7 * 6; t += 0.1) {
        const clock = t % 10.7
        // Not on the two instants the activity changes: which side of a
        // boundary a rounded float falls is not what this is checking.
        if (Math.abs(clock - 7.5) < 1e-6 || clock < 1e-6 || 10.7 - clock < 1e-6) continue
        const clip = vendorClip(t, 0, key, 2.8)
        if (clock > 7.5) expect(clip).toBe('talk')
        else expect(['idle', 'idle2', 'wave']).toContain(clip)
      }
    }
  })

  it('calls out to the lane in some loops and not in others, and not all vendors at once', () => {
    let waving = 0
    let loops = 0
    for (let key = 0; key < 38; key++) {
      for (let pass = 0; pass < 20; pass++) {
        loops++
        if (vendorClip(pass * 10.7 + 2.5, 0, key, 2.8) === 'wave') waving++
      }
    }
    expect(waving / loops).toBeGreaterThan(0.2)
    expect(waving / loops).toBeLessThan(0.5)
  })

  it('a waiting customer has the phone clip exactly while their phone is out', () => {
    for (let key = 0; key < 20; key++) {
      for (let t = 0; t < 40; t += 0.2) {
        const phase = key * 0.9
        const clip = customerClip('waiting', t, phase, key)
        expect(clip === 'phone').toBe(phoneIsOut('waiting', t, phase))
      }
    }
  })

  it('shows the clip it chose: the row in the buffer belongs to that clip', () => {
    const { stood, people } = frameWithReal(AT_A_COUNTER.x, AT_A_COUNTER.z)
    for (const p of stood) expect(p.clip).not.toBeNull()
    // The vendor in front of you, at this instant.
    const vendor = market.vendors[0]
    const mine = stood.find((p) => Math.hypot(p.x - vendor.x, p.z - vendor.z) < 1e-4)
    const wave = PEOPLE.avatars.find((a) => a.id === mine?.avatar)?.clips.get('wave')
    expect(mine?.clip).toBe(vendorClip(12.5, vendor.phase, 0, wave?.duration ?? 0))
    people.figureParts.dispose()
  })
})

describe('the customer who walks away, as a real person', () => {
  it('the circuit is the ellipse the jointed leaver walks: about ten and a half metres', () => {
    // Ramanujan's perimeter for semi-axes 2.0 and 1.3.
    const a = 2.0
    const b = 1.3
    const ramanujan = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)))
    expect(LEAVER_CIRCUIT).toBeCloseTo(ramanujan, 2)
    expect(leaverDistance(0)).toBe(0)
    expect(leaverDistance(1)).toBeCloseTo(LEAVER_CIRCUIT, 9)
    expect(leaverDistance(2.5)).toBeCloseTo(2.5 * LEAVER_CIRCUIT, 1)
  })

  it('never walks backwards, and covers the long side faster than the ends', () => {
    let last = -1
    for (let laps = 0; laps < 3; laps += 0.001) {
      const d = leaverDistance(laps)
      expect(d).toBeGreaterThan(last)
      last = d
    }
    // A hundredth of a lap at the middle of a long side (angle 0) against the
    // same at an end (a quarter of the way round).
    const long = leaverDistance(0.005) - leaverDistance(-0.005 + 1) + LEAVER_CIRCUIT
    const end = leaverDistance(0.255) - leaverDistance(0.245)
    expect(long / end).toBeCloseTo(2.0 / 1.3, 1)
  })

  it('their feet keep pace with the ground: the stride advances by the distance covered', () => {
    // Find a pitch that sends its third customer round the circuit, stand at
    // it, and read the walker's baked row at two instants a tenth of a second
    // apart. The rows a walk clip advances by must be the rows that cover the
    // ground walked in between, at that person's own stride.
    const stall = sites.findIndex(
      (_site, i) => i % 3 === 0 && market.customers.some((c) => c.stall === i && c.station === 2),
    )
    expect(stall).toBeGreaterThanOrEqual(0)
    const cam = stallToWorld(sites[stall], 0, 5)
    const which = market.customers.findIndex((c) => c.stall === stall && c.station === 2)
    const real = createRealStallPeople(PEOPLE, market)
    const who = real.customers[which]
    const avatar = real.set.avatars[who.avatar]
    const walk = avatar.clips.get('walk')!
    const people = createStallPeople(sites, market, SEED)

    const spots: { x: number; z: number; row: number }[] = []
    for (const t of [20, 20.1]) {
      drawStallPeople(people, cam.x, cam.z, t, createVendorFrame(), real)
      const mesh = real.set.group.children[who.avatar] as InstancedMesh
      const pose = mesh.geometry.getAttribute('aPose')
      // The walker is whoever on this mesh is showing a walk row.
      let found = -1
      for (let i = 0; i < mesh.count; i++) {
        if (clipAtRow(avatar, pose.getY(i)) === 'walk') found = i
      }
      expect(found).toBeGreaterThanOrEqual(0)
      const m = mesh.instanceMatrix.array
      spots.push({ x: m[found * 16 + 12], z: m[found * 16 + 14], row: pose.getY(found) - walk.row })
    }
    const moved = Math.hypot(spots[1].x - spots[0].x, spots[1].z - spots[0].z)
    // Between 0.87 and 1.34 m/s round the ellipse: 9 to 13 cm in a tenth.
    expect(moved).toBeGreaterThan(0.08)
    expect(moved).toBeLessThan(0.14)
    const framesPerMetre = walk.frames / (walk.speed * who.scale * walk.duration)
    const rows = (spots[1].row - spots[0].row + walk.frames) % walk.frames
    expect(Math.abs(rows - moved * framesPerMetre)).toBeLessThanOrEqual(1.01)
    people.figureParts.dispose()
    real.set.dispose()
  })

  it('walks the same circuit the jointed leaver walks', () => {
    // With and without real people, the third customer of a leaving pitch is
    // in the same place: the real walker's spot is a spot the figure's pelvis
    // would have been drawn at.
    expect(STALL_STATIONS[2].role).toBe('waiting')
    const stall = sites.findIndex(
      (_site, i) => i % 3 === 0 && market.customers.some((c) => c.stall === i && c.station === 2),
    )
    const cam = stallToWorld(sites[stall], 0, 5)
    const { stood, people } = frameWithReal(cam.x, cam.z, 20)
    const walkers = stood.filter((p) => p.clip === 'walk')
    expect(walkers.length).toBeGreaterThan(0)
    const figures = createStallPeople(sites, market, SEED)
    drawStallPeople(figures, cam.x, cam.z, 20, createVendorFrame())
    const spheres = figures.figureParts.group.children[1] as InstancedMesh
    for (const walker of walkers) {
      let nearest = Infinity
      for (let i = 0; i < spheres.count; i++) {
        const m = spheres.instanceMatrix.array
        nearest = Math.min(nearest, Math.hypot(m[i * 16 + 12] - walker.x, m[i * 16 + 14] - walker.z))
      }
      // The pelvis ball sways a few centimetres about the figure's own origin.
      expect(nearest).toBeLessThan(0.1)
    }
    people.figureParts.dispose()
    figures.figureParts.dispose()
  })
})
