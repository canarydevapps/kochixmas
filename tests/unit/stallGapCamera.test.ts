/**
 * THE GAPS BETWEEN THE STALLS UNDER THE RAIN TREE.
 *
 * The owner: "why some issues happening getting inside here in this gap,
 * sometimes only, somewhere". Three screenshots: a black screen with a sliver
 * of neck in it, the player standing in the pole gap between two ring stalls,
 * and every board behind them reading backwards.
 *
 * What was measured, and is asserted below so it cannot come back:
 *
 *  1. THE BLACK SCREEN WAS THE LENS INSIDE THE PLAYER'S CHEST. The camera's
 *     sphere cast inflated every box to a bigger SHARP box, which over-reaches
 *     a corner by radius * (sqrt 3 - 1). An aim point standing diagonally off a
 *     stall's corner — exactly where you stand to step into a gap — was inside
 *     that hull at t = 0, the cast reported a contact at zero distance, and the
 *     rig put the lens on the aim point: 1.2 m up, in the middle of the body.
 *     Facing away from the corner made no difference, hence "sometimes".
 *  2. THE GAP ITSELF WAS A TRAP. Ring pitches are turned 10.5 degrees from
 *     each other, so the 0.6 m pole gap is a wedge, 0.78 m at the back and
 *     0.46 m at the front. A 0.70 m body walked 0.36 m into it and jammed.
 *  3. THE BOARDS were single-sided textures on DoubleSide quads.
 */

import { describe, expect, it } from 'vitest'
import { ShaderLib, Vector4 } from 'three'

import {
  FOLLOW_CAMERA,
  createFollowCamera,
  orbitFollowCamera,
  updateFollowCamera,
} from '../../src/world/avatar/camera/followCamera'
import type { FollowCameraInput, FollowCameraState } from '../../src/world/avatar/camera/followCamera'
import {
  boxDistance,
  createObstacleIndex,
  cylinderDistance,
  mergeObstacles,
  obstacleDistance,
  offsetObstacles,
  prismDistance,
  sphereCast,
} from '../../src/world/avatar/camera/obstacles'
import type { CameraBox, CameraCylinder, CameraPrism, ObstacleSet } from '../../src/world/avatar/camera/obstacles'
import { buildVeliCameraObstacles } from '../../src/world/avatar/camera/festivalObstacles'
import { buildWorldCameraObstacles } from '../../src/world/avatar/camera/worldObstacles'
import { BODY_CUT, lensBodyClearance, nextBodyHidden } from '../../src/world/avatar/camera/bodyCut'
import {
  PLAYER_RADIUS,
  buildFestivalSolids,
  createPlayerMove,
  getPlayerNav,
  veliToWorld,
} from '../../src/world/navigation'
import { TREE as PARK_TREE } from '../../src/world/veli/park/site'
import { TREE as SITE_TREE } from '../../src/world/marine/composition'
import { runBackSeams, stallBasis, stallSites } from '../../src/world/shops/stallLayout'
import type { StallSite } from '../../src/world/shops/stallLayout'
import { createSignMesh } from '../../src/world/shops/signAtlas'
import type { SignAtlas } from '../../src/world/shops/signAtlas'
import { readableFromBehind } from '../../src/world/shops/bothSides'

/** Exactly what `ThirdPersonController` builds. */
function controllerObstacles(): ObstacleSet {
  return mergeObstacles(
    offsetObstacles(buildVeliCameraObstacles(), SITE_TREE[0] - PARK_TREE.x, SITE_TREE[1] - PARK_TREE.z),
    buildWorldCameraObstacles(buildFestivalSolids()),
  )
}

/* ------------------------------------------------------------------ the cast */

/** Ground truth: march the exact distance field in 1 mm steps. */
function bruteCast(
  distance: (x: number, y: number, z: number) => number,
  o: readonly [number, number, number],
  d: readonly [number, number, number],
  max: number,
  radius: number,
): number {
  for (let t = 0; t <= max; t += 0.001) {
    if (distance(o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t) <= radius) return t
  }
  return max
}

describe('the sphere cast at a corner', () => {
  const box: CameraBox = { minX: 0, maxX: 2, minZ: 0, maxZ: 2, bottom: 0, top: 3, label: 'box' }

  it('does not report a contact for an origin standing diagonally off a corner', () => {
    // 0.25 m clear of the corner along the diagonal, so 0.25 m from the box —
    // but INSIDE the box inflated by 0.24 (which reaches 0.34 m out there).
    const k = 0.25 / Math.SQRT2
    const o = [-k, 1.2, -k] as const
    expect(boxDistance(box, ...o)).toBeCloseTo(0.25, 6)
    const away = [-Math.SQRT1_2, 0, -Math.SQRT1_2] as const
    expect(sphereCast({ boxes: [box], cylinders: [], prisms: [] }, ...o, ...away, 3.6, 0.24)).toBe(3.6)
    // And sideways past the corner, which grazes the rounded corner only if
    // it really comes within 0.24 m.
    const side = [Math.SQRT1_2, 0, -Math.SQRT1_2] as const
    const hit = sphereCast({ boxes: [box], cylinders: [], prisms: [] }, ...o, ...side, 3.6, 0.24)
    const truth = bruteCast((x, y, z) => boxDistance(box, x, y, z), o, side, 3.6, 0.24)
    expect(hit).toBeGreaterThan(truth - 0.005)
  })

  it('agrees with a brute-force march for boxes, prisms and cylinders, and is never late', () => {
    const prism: CameraPrism = {
      x: 0, z: 0, hu: 1.42, hv: 1.02, cu: Math.cos(0.4), su: Math.sin(0.4), bottom: -0.1, top: 2.7, label: 'p',
    }
    const cylinder: CameraCylinder = { x: 0, z: 0, radius: 0.3, bottom: 0, top: 2.7, label: 'c' }
    const shapes: { set: ObstacleSet; dist: (x: number, y: number, z: number) => number }[] = [
      { set: { boxes: [box], cylinders: [], prisms: [] }, dist: (x, y, z) => boxDistance(box, x, y, z) },
      { set: { boxes: [], cylinders: [], prisms: [prism] }, dist: (x, y, z) => prismDistance(prism, x, y, z) },
      { set: { boxes: [], cylinders: [cylinder], prisms: [] }, dist: (x, y, z) => cylinderDistance(cylinder, x, y, z) },
    ]
    let seed = 7
    const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296)
    let worstLate = 0
    let worstEarly = 0
    let early = 0
    let cases = 0
    for (const shape of shapes) {
      for (let n = 0; n < 600; n++) {
        const radius = 0.05 + rand() * 0.23
        const o = [-2 + rand() * 6, rand() * 3.2, -2 + rand() * 6] as const
        const clear = shape.dist(...o)
        if (!(clear > radius + 0.002)) continue
        const yaw = rand() * Math.PI * 2
        const pitch = (rand() - 0.5) * 1.2
        const d = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)] as const
        const max = 4
        const truth = bruteCast(shape.dist, o, d, max, radius)
        const hit = sphereCast(shape.set, ...o, ...d, max, radius)
        cases++
        worstLate = Math.max(worstLate, hit - truth)
        worstEarly = Math.max(worstEarly, truth - hit)
        if (truth - hit > 0.01) early++
      }
    }
    console.log(
      `  ${cases} casts: worst late ${(worstLate * 1000).toFixed(1)} mm, worst early ` +
        `${(worstEarly * 1000).toFixed(1)} mm, ${early} early by more than 1 cm`,
    )
    expect(cases).toBeGreaterThan(1000)
    // Never later than the truth beyond the two 1-1.5 mm march steps: a late
    // cast is a lens in a wall.
    expect(worstLate).toBeLessThan(0.0026)
    // And no phantom contacts: the old sharp hull was up to 0.2 m early.
    expect(early / cases).toBeLessThan(0.01)
  })
})

/* ----------------------------------------------------------------- the gaps */

type Gap = { a: StallSite; b: StallSite; x: number; z: number; inX: number; inZ: number }

/** Every pole gap in the ring under the tree, in WORLD metres, with its inward axis. */
function ringGaps(): Gap[] {
  const sites = stallSites(['veli'])
  const gaps: Gap[] = []
  for (let i = 0; i + 1 < sites.length; i++) {
    const a = sites[i]
    const b = sites[i + 1]
    if (a.ring !== 'veli-rain-tree' || a.runId !== b.runId) continue
    const mid = veliToWorld((a.position.x + b.position.x) / 2, (a.position.z + b.position.z) / 2)
    const ba = stallBasis(a.yaw)
    const bb = stallBasis(b.yaw)
    const fx = ba.forwardX + bb.forwardX
    const fz = ba.forwardZ + bb.forwardZ
    const fl = Math.hypot(fx, fz)
    gaps.push({ a, b, x: mid[0], z: mid[1], inX: fx / fl, inZ: fz / fl })
  }
  return gaps
}

describe('the pole gaps in the ring', () => {
  const gaps = ringGaps()

  it('has a back seam across every gap, published as a solid', () => {
    expect(gaps.length).toBe(13)
    const seams = runBackSeams(stallSites(['veli']))
    const solids = buildFestivalSolids().filter((s) => s.tag === 'stall' && s.kind === 'capsule')
    for (const gap of gaps) {
      const seam = seams.find((s) => {
        const m = veliToWorld((s.ax + s.bx) / 2, (s.az + s.bz) / 2)
        return Math.hypot(m[0] - gap.x, m[1] - gap.z) < 1.2
      })
      expect(seam, `seam at ${gap.a.kind}/${gap.b.kind}`).toBeDefined()
      const a = veliToWorld(seam!.ax, seam!.az)
      const b = veliToWorld(seam!.bx, seam!.bz)
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
      const solid = solids.some(
        (s) => s.kind === 'capsule' && Math.hypot((s.ax + s.bx) / 2 - m[0], (s.az + s.bz) / 2 - m[1]) < 0.05,
      )
      expect(solid, `seam solid at ${gap.a.kind}/${gap.b.kind}`).toBe(true)
    }
  })

  it('cannot be walked into, and never holds a body that tries', () => {
    const nav = getPlayerNav()
    const move = createPlayerMove()
    const seams = runBackSeams(stallSites(['veli']))
    let deepest = -Infinity
    let worstEscape = Infinity
    for (const gap of gaps) {
      // Where the cloth is, along this gap's inward axis.
      let seamDepth = Infinity
      for (const s of seams) {
        const m = veliToWorld((s.ax + s.bx) / 2, (s.az + s.bz) / 2)
        if (Math.hypot(m[0] - gap.x, m[1] - gap.z) > 1.2) continue
        seamDepth = (m[0] - gap.x) * gap.inX + (m[1] - gap.z) * gap.inZ
      }
      expect(seamDepth).toBeLessThan(-0.5)
      for (const off of [-0.3, -0.15, 0, 0.15, 0.3]) {
        const rx = -gap.inZ
        const rz = gap.inX
        let px = gap.x - gap.inX * 3 + rx * off
        let pz = gap.z - gap.inZ * 3 + rz * off
        // Walk at the gap for two seconds, as hard as a player would.
        for (let f = 0; f < 120; f++) {
          nav.move(px, pz, gap.inX * 0.06, gap.inZ * 0.06, PLAYER_RADIUS, move)
          px = move.x
          pz = move.z
          // Inside the wedge: on the tree side of the cloth, between the two
          // frames. (Sliding off along a stall's back is legitimate and goes
          // deeper only because the ring curves; it is not in the gap.)
          const depth = (px - gap.x) * gap.inX + (pz - gap.z) * gap.inZ
          const lateral = Math.abs((px - gap.x) * -gap.inZ + (pz - gap.z) * gap.inX)
          if (lateral < 0.5) deepest = Math.max(deepest, depth - (seamDepth - PLAYER_RADIUS))
        }
        // Then turn round and walk out: one second must be well over a metre.
        const sx = px
        const sz = pz
        for (let f = 0; f < 60; f++) {
          nav.move(px, pz, -gap.inX * 0.04, -gap.inZ * 0.04, PLAYER_RADIUS, move)
          px = move.x
          pz = move.z
        }
        worstEscape = Math.min(worstEscape, Math.hypot(px - sx, pz - sz))
      }
    }
    console.log(
      `  nearest a body's centre gets to a gap's back seam: ${(PLAYER_RADIUS - deepest).toFixed(3)} m ` +
        `(never on the tree side); worst walk-out ${worstEscape.toFixed(2)} m in 1 s`,
    )
    // The body's centre stays well outside the cloth: never nearer than 0.25 m
    // to it inside the gap (nav radius 0.35; the solver's slide lets a few cm
    // of that go at the seam ends), so it is never in the wedge.
    expect(deepest).toBeLessThan(PLAYER_RADIUS - 0.25)
    expect(worstEscape).toBeGreaterThan(2.2)
  })
})

/* --------------------------------------------------------------- the camera */

type Sample = { state: FollowCameraState; feet: [number, number, number] }

/**
 * Drive the rig the way the controller does — nav-stepped body, windowed
 * obstacle table refreshed before each update, the player dragging the view —
 * and hand every frame to `check`.
 */
function sweep(
  world: ObstacleSet,
  start: [number, number],
  dir: [number, number],
  speed: number,
  orbitRate: number,
  seconds: number,
  check: (sample: Sample) => void,
): void {
  const nav = getPlayerNav()
  const move = createPlayerMove()
  const index = createObstacleIndex(world)
  let [px, pz] = start
  const heading = Math.atan2(-dir[0], -dir[1])
  const cam = createFollowCamera(FOLLOW_CAMERA, heading)
  const input: FollowCameraInput = {
    x: px, y: 0, z: pz, groundY: 0, heading, speed: 0, topSpeed: 13.5, zoom: 0, time: 0,
  }
  index.refresh(px, pz, 14)
  updateFollowCamera(cam, FOLLOW_CAMERA, input, 0, index.active)
  const dt = 1 / 60
  let t = 0
  for (let f = 0; f < seconds * 60; f++) {
    t += dt
    nav.move(px, pz, dir[0] * speed * dt, dir[1] * speed * dt, PLAYER_RADIUS, move)
    const moved = Math.hypot(move.x - px, move.z - pz)
    px = move.x
    pz = move.z
    input.x = px
    input.z = pz
    input.speed = moved / dt
    input.time = t
    orbitFollowCamera(cam, FOLLOW_CAMERA, orbitRate * dt, 0, t)
    if (f % 15 === 0) index.refresh(px, pz, 14)
    updateFollowCamera(cam, FOLLOW_CAMERA, input, dt, index.active)
    check({ state: cam, feet: [px, 0, pz] })
  }
}

describe('the camera in and around the stall gaps', () => {
  const world = controllerObstacles()
  const gaps = ringGaps()

  it('never puts the lens in a solid, never in a visible body, never on its own look-at', () => {
    let worstSolid = Infinity
    let worstVisibleBody = Infinity
    let worstLook = Infinity
    let collapses = 0
    let frames = 0
    let toggles = 0
    let where = ''
    for (const gap of gaps) {
      for (const off of [-0.2, 0, 0.2]) {
        // Orbit still, slow and fast: the boom is swung into the stalls from
        // every bearing, including straight at the back seam.
        for (const orbit of [0, 1.3, -2.6]) {
          const rx = -gap.inZ
          const rz = gap.inX
          let hidden = false
          let last = false
          sweep(
            world,
            [gap.x - gap.inX * 3 + rx * off, gap.z - gap.inZ * 3 + rz * off],
            [gap.inX, gap.inZ],
            2.4,
            orbit,
            3,
            ({ state, feet }) => {
              frames++
              const solid = obstacleDistance(world, state.x, state.y, state.z)
              if (solid < worstSolid) {
                worstSolid = solid
                where = `${gap.a.kind}/${gap.b.kind} off ${off} orbit ${orbit}`
              }
              const body = lensBodyClearance(state.x, state.y, state.z, ...feet, 1.7)
              hidden = nextBodyHidden(hidden, body)
              if (hidden !== last) toggles++
              last = hidden
              if (body < BODY_CUT.hideAt) collapses++
              if (!hidden) worstVisibleBody = Math.min(worstVisibleBody, body)
              worstLook = Math.min(
                worstLook,
                Math.hypot(state.lookX - state.x, state.lookY - state.y, state.lookZ - state.z),
              )
            },
          )
        }
      }
    }
    console.log(
      `  ${frames} frames at the ring gaps: lens ${(worstSolid * 1000).toFixed(0)} mm clear of ` +
        `the nearest solid at worst (${where}); ${collapses} frames close enough to cut the body, ` +
        `${toggles} cut toggles; a VISIBLE body never nearer than ${(worstVisibleBody * 1000).toFixed(0)} mm; ` +
        `look-at never nearer than ${worstLook.toFixed(2)} m`,
    )
    expect(worstSolid).toBeGreaterThan(-0.005)
    // The body is either clear of the lens or not drawn.
    expect(worstVisibleBody).toBeGreaterThan(BODY_CUT.hideAt - 1e-9)
    expect(worstLook).toBeGreaterThan(0.6 - 1e-6)
  })

  it('walking the gaps from outside with the view behind, the lens stays out of the body', () => {
    // The owner's exact case: nobody is steering the camera, it is simply
    // following them up to the stalls. Before the fix this put the lens 0.30 m
    // INSIDE the body (its axis) at 4 of the 13 gaps.
    let worst = Infinity
    for (const gap of gaps) {
      for (const off of [-0.2, -0.1, 0, 0.1, 0.2]) {
        const rx = -gap.inZ
        const rz = gap.inX
        sweep(
          world,
          [gap.x - gap.inX * 3 + rx * off, gap.z - gap.inZ * 3 + rz * off],
          [gap.inX, gap.inZ],
          2.4,
          0,
          4,
          ({ state, feet }) => {
            worst = Math.min(worst, lensBodyClearance(state.x, state.y, state.z, ...feet, 1.7))
          },
        )
      }
    }
    console.log(`  following into the gaps: lens never nearer the body than ${worst.toFixed(2)} m`)
    expect(worst).toBeGreaterThan(1)
  })

  it('circling the rain tree trunk, the lens stays out of it and out of the body', () => {
    // The trunk where the controller's camera table puts it.
    const tx = SITE_TREE[0]
    const tz = SITE_TREE[1]
    let worstSolid = Infinity
    let worstBody = Infinity
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2
      // Start just outside the trunk keep-out and walk round it, tangentially,
      // pressing slightly inwards so the body rides the trunk.
      const r = 5.2
      const sx = tx + Math.cos(a) * r
      const sz = tz + Math.sin(a) * r
      const dir: [number, number] = [-Math.sin(a) - Math.cos(a) * 0.3, Math.cos(a) - Math.sin(a) * 0.3]
      const l = Math.hypot(dir[0], dir[1])
      for (const orbit of [0, 1.7]) {
        let hidden = false
        sweep(world, [sx, sz], [dir[0] / l, dir[1] / l], 2.4, orbit, 2, ({ state, feet }) => {
          worstSolid = Math.min(worstSolid, obstacleDistance(world, state.x, state.y, state.z))
          const body = lensBodyClearance(state.x, state.y, state.z, ...feet, 1.7)
          hidden = nextBodyHidden(hidden, body)
          if (!hidden) worstBody = Math.min(worstBody, body)
        })
      }
    }
    console.log(
      `  round the trunk: lens ${(worstSolid * 1000).toFixed(0)} mm clear of the nearest solid, ` +
        `visible body never nearer than ${(worstBody * 1000).toFixed(0)} mm`,
    )
    expect(worstSolid).toBeGreaterThan(-0.005)
    expect(worstBody).toBeGreaterThan(BODY_CUT.hideAt - 1e-9)
  })
})

describe('the body cut', () => {
  it('hides inside the body, shows outside, and cannot flicker on the threshold', () => {
    expect(lensBodyClearance(0, 1.2, 0, 0, 0, 0, 1.7)).toBeLessThan(0)
    expect(lensBodyClearance(0, 1.9, -3.6, 0, 0, 0, 1.7)).toBeGreaterThan(3)
    let hidden = false
    let toggles = 0
    // Dither the lens across the hide threshold by +-5 cm, 200 times.
    for (let i = 0; i < 200; i++) {
      const next = nextBodyHidden(hidden, BODY_CUT.hideAt + (i % 2 ? 0.05 : -0.05))
      if (next !== hidden) toggles++
      hidden = next
    }
    expect(toggles).toBe(1)
  })
})

/* --------------------------------------------------------------- the boards */

describe('boards read the right way round from both sides', () => {
  it('the instanced board shader flips u on the back face, in the same draw call', () => {
    const atlas = { texture: null, rects: [new Vector4(0, 0, 0.5, 0.2)], aspect: 5, dispose() {} }
    const signs = createSignMesh(atlas as unknown as SignAtlas, [
      { sign: 0, position: [0, 2, 0], yaw: 0, width: 2.3, glow: 1 },
    ])
    const material = signs.mesh.material as unknown as { fragmentShader: string; side: number }
    expect(material.fragmentShader).toContain('gl_FrontFacing')
    expect(material.fragmentShader).toMatch(/1\.0 - vLocal\.x/)
    signs.dispose()
  })

  it('the stock-material hook rewrites the map and emissive lookups', () => {
    const shader = { fragmentShader: ShaderLib.standard.fragmentShader }
    readableFromBehind(shader)
    expect(shader.fragmentShader).toContain('sidedUv( vMapUv )')
    expect(shader.fragmentShader).toContain('sidedUv( vEmissiveMapUv )')
    expect(shader.fragmentShader).not.toContain('#include <map_fragment>')
    expect(shader.fragmentShader).toContain('gl_FrontFacing')
  })
})
