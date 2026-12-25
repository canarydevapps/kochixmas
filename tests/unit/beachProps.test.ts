import { beforeEach, describe, expect, it } from 'vitest'

import * as server from '../../server/beachprops.mjs'
import { MSG as SERVER_MSG } from '../../server/protocol.mjs'
import { MSG } from '../../src/net/protocol'
import { BEACH_WATER_Y, SWIM_ZONE, planBeach, sandY } from '../../src/world/beach/plan'
import { buildCatalog, isPhysical, withoutToys } from '../../src/world/beach/props/catalog'
import {
  BALLOON_RESPAWN_MS,
  BALL_SPEC,
  DUCK_SPEC,
  MAX_AWAKE_MS,
  STEP_MS,
  advanceBody,
  effectivePosition,
  floatY,
  kickBody,
  makeBody,
  throwVelocity,
  wake,
  type Body,
} from '../../src/world/beach/props/physics'
import { decodePropFrame, encodePropFrame, type PropFrame } from '../../src/world/beach/props/wire'
import { SELF, ToyWorld } from '../../src/world/beach/props/world'

const catalog = buildCatalog()
const env = catalog.env
const SWIM_X = (SWIM_ZONE.minX + SWIM_ZONE.maxX) / 2 + 2
const SWIM_Z = (SWIM_ZONE.minZ + SWIM_ZONE.maxZ) / 2

/** Run a body until it sleeps (or a limit), recording the path. */
function run(b: Body, spec = BALL_SPEC(0.27), ms = 20_000) {
  const path: { t: number; x: number; y: number; z: number; vy: number }[] = []
  const end = b.t + ms
  while (b.awake && b.t < end) {
    advanceBody(b, spec, env, b.t + STEP_MS)
    path.push({ t: b.t, x: b.x, y: b.y, z: b.z, vy: b.vy })
  }
  return path
}

function dropped(x: number, y: number, z: number, t = 1_000_000): Body {
  const b = makeBody(x, y, z, t)
  wake(b, t)
  return b
}

describe('beach toys: catalog', () => {
  it('has one toy per ball, duck, balloon and kite in the plan, in index order', () => {
    const plan = planBeach()
    const balloons = plan.balloonPosts.reduce((n, p) => n + p.balloons.length, 0)
    expect(catalog.balls).toHaveLength(plan.balls.length)
    expect(catalog.ducks).toHaveLength(plan.ducks.length)
    expect(catalog.balloons).toHaveLength(balloons)
    expect(catalog.kites).toHaveLength(plan.kites.length)
    catalog.props.forEach((p, i) => expect(p.index).toBe(i))
    expect(catalog.props.length).toBeLessThanOrEqual(server.BP_MAX_PROPS)
  })

  it('leaves the live toys out of the merged static props', () => {
    const stripped = withoutToys(planBeach())
    expect(stripped.balls).toHaveLength(0)
    expect(stripped.ducks).toHaveLength(0)
    expect(stripped.kites).toHaveLength(0)
    for (const p of stripped.balloonPosts) expect(p.balloons).toHaveLength(0)
    // The posts themselves stay.
    expect(stripped.balloonPosts.length).toBe(planBeach().balloonPosts.length)
  })

  it('starts every ball and duck resting on the sand or afloat', () => {
    for (const def of catalog.props) {
      if (!isPhysical(def)) continue
      const onSand = sandY(def.home.x, def.home.z) + def.spec.r
      const afloat = floatY(env, def.spec)
      expect(Math.abs(def.home.y - Math.max(onSand, afloat))).toBeLessThan(1e-9)
    }
  })
})

describe('beach toys: physics', () => {
  it('bounces on dry sand, lower each time, and comes to rest on it', () => {
    const dry = catalog.balls.find((b) => b.home.y > BEACH_WATER_Y + 1)!
    const spec = dry.spec
    const b = dropped(dry.home.x, dry.home.y + 2, dry.home.z)
    const path = run(b, spec)
    // Find the apexes after each bounce.
    const apex: number[] = []
    for (let i = 1; i + 1 < path.length; i++) {
      if (path[i].vy <= 0 && path[i - 1].vy > 0) apex.push(path[i].y)
    }
    expect(apex.length).toBeGreaterThanOrEqual(1)
    for (let i = 1; i < apex.length; i++) expect(apex[i]).toBeLessThan(apex[i - 1])
    expect(b.awake).toBe(false)
    expect(b.y - (sandY(b.x, b.z) + spec.r)).toBeLessThan(0.02)
    expect(b.afloat).toBe(false)
  })

  it('floats: a ball and a duck dropped in the swim zone settle at their waterline', () => {
    for (const spec of [BALL_SPEC(0.3), DUCK_SPEC(1)]) {
      const b = dropped(SWIM_X, BEACH_WATER_Y + 2, SWIM_Z)
      const path = run(b, spec)
      // It plunged under the float line, then came back up.
      const lowest = Math.min(...path.map((p) => p.y))
      expect(lowest).toBeLessThan(floatY(env, spec))
      expect(b.awake).toBe(false)
      expect(b.afloat).toBe(true)
      expect(Math.abs(b.y - floatY(env, spec))).toBeLessThan(1e-9)
    }
  })

  it('a sleeper afloat drifts, slowly and boundedly, and stays inside the rope', () => {
    const spec = DUCK_SPEC(1)
    const b = makeBody(SWIM_ZONE.maxX - 0.6, floatY(env, spec), SWIM_Z, 0)
    b.afloat = true
    b.awake = false
    const out = { x: 0, y: 0, z: 0 }
    let moved = 0
    for (let t = 0; t <= 600_000; t += 5_000) {
      effectivePosition(b, spec, env, 1.3, t, out)
      moved = Math.max(moved, Math.hypot(out.x - b.x, out.z - b.z))
      expect(out.x).toBeLessThanOrEqual(SWIM_ZONE.maxX)
      expect(Number.isFinite(out.y)).toBe(true)
    }
    expect(moved).toBeGreaterThan(0.2)
    expect(moved).toBeLessThan(2.5)
  })

  it('the buoy rope and the beach ends are bounds: a hard throw seaward stays in', () => {
    const spec = BALL_SPEC(0.3)
    const b = dropped(SWIM_X, BEACH_WATER_Y + 1.2, SWIM_Z)
    b.vx = 14
    b.vy = 3
    const path = run(b, spec)
    for (const p of path) expect(p.x).toBeLessThan(SWIM_ZONE.maxX + 0.05)
    // And along the shore past the end of the beach.
    const c = dropped(SWIM_X - 8, 1, (SWIM_ZONE.minZ + SWIM_ZONE.maxZ) / 2)
    c.vz = -30
    c.vy = 4
    const p2 = run(c, spec)
    const minZ = Math.min(...p2.map((p) => p.z))
    expect(minZ).toBeGreaterThan(env.bounds.minZ - 1.5)
  })

  it('forces sleep MAX_AWAKE_MS after the last event', () => {
    const spec = BALL_SPEC(0.3)
    const b = dropped(SWIM_X, BEACH_WATER_Y + 1, SWIM_Z, 0)
    advanceBody(b, spec, env, MAX_AWAKE_MS + 10_000)
    expect(b.awake).toBe(false)
    expect(b.t).toBeLessThanOrEqual(MAX_AWAKE_MS)
  })

  it('a running kick sends a ball flying and lofts it; a wade nudges a duck', () => {
    const dry = catalog.balls.find((b) => b.home.y > BEACH_WATER_Y + 1)!
    const ball = dropped(dry.home.x, dry.home.y, dry.home.z)
    const run6 = { x: dry.home.x - 0.5, y: sandY(dry.home.x, dry.home.z) - 0.1, z: dry.home.z, vx: 6, vz: 0, r: 0.32, h: 1.75 }
    const closing = kickBody(ball, dry.spec, env, run6)
    expect(closing).toBeCloseTo(6, 5)
    expect(ball.vx).toBeGreaterThan(9)
    expect(ball.vy).toBeGreaterThan(1.5)
    // Pushed clear of the runner.
    expect(Math.hypot(ball.x - run6.x, ball.z - run6.z)).toBeGreaterThanOrEqual(0.32 + dry.spec.r - 1e-9)

    // A walk: no loft, a gentle push.
    const walkBall = dropped(dry.home.x, dry.home.y, dry.home.z)
    kickBody(walkBall, dry.spec, env, { ...run6, vx: 1.2 })
    expect(walkBall.vy).toBe(0)
    expect(walkBall.vx).toBeGreaterThan(1.2)
    expect(walkBall.vx).toBeLessThan(2.2)

    const duck = catalog.ducks[0]
    const d = dropped(duck.home.x, duck.home.y, duck.home.z)
    kickBody(d, duck.spec, env, { x: duck.home.x, y: BEACH_WATER_Y - 1, z: duck.home.z - 0.4, vx: 0, vz: 1, r: 0.32, h: 1.75 })
    expect(d.vz).toBeGreaterThan(1)
    expect(d.vz).toBeLessThan(1.3)

    // Out of reach: nothing.
    const far = dropped(dry.home.x, dry.home.y, dry.home.z)
    expect(kickBody(far, dry.spec, env, { ...run6, x: dry.home.x - 3 })).toBe(0)
  })

  it('throws in an arc along the aim: up, over and down', () => {
    const spec = BALL_SPEC(0.3)
    const v = throwVelocity(-1, 0, 0, spec.throwSpeed, 0, 0, { vx: 0, vy: 0, vz: 0 })
    expect(v.vx).toBeLessThan(0)
    expect(v.vy).toBeGreaterThan(2)
    expect(Math.hypot(v.vx, v.vy, v.vz)).toBeCloseTo(spec.throwSpeed, 6)
    // Looking well down still throws up a little.
    expect(throwVelocity(0, -1, 1, 10, 0, 0, { vx: 0, vy: 0, vz: 0 }).vy).toBeGreaterThan(-1)
    // Thrown from chest height on the dry sand, towards the land.
    const dry = catalog.balls.find((b) => b.home.y > BEACH_WATER_Y + 1)!
    const b = dropped(dry.home.x, sandY(dry.home.x, dry.home.z) + 1.2, dry.home.z)
    b.vx = v.vx
    b.vy = v.vy
    b.vz = v.vz
    const path = run(b, spec)
    const apex = Math.max(...path.map((p) => p.y))
    expect(apex).toBeGreaterThan(sandY(dry.home.x, dry.home.z) + 1.5)
    const firstLanding = path.findIndex((p, i) => i > 0 && p.vy >= 0 && path[i - 1].vy < 0)
    const range = Math.abs(path[firstLanding].x - dry.home.x)
    expect(range).toBeGreaterThan(4)
    expect(range).toBeLessThan(16)
  })
})

describe('beach toys: shared events', () => {
  let a: ToyWorld
  let b: ToyWorld
  let outA: PropFrame[]

  beforeEach(() => {
    a = new ToyWorld(buildCatalog())
    b = new ToyWorld(buildCatalog())
    outA = []
    a.setSender((f) => outA.push(f))
  })

  /** Through the wire both ways, as a server would relay it. */
  const relay = (f: PropFrame, by = 'alice'): PropFrame => {
    const inbound = JSON.parse(encodePropFrame(f))
    const read = server.readBeachProp(inbound)
    expect(read).not.toBeNull()
    return decodePropFrame(server.encodeBeachProp({ ...read, b: by }))!
  }

  it('a throw lands in the same place for the thrower and for a late, laggy watcher', () => {
    const ball = catalog.balls[0]
    const t0 = 5_000_000
    expect(a.take(ball.index, t0)).toBe(true)
    expect(a.held()).toBe(ball.index)
    a.letGo({ x: ball.home.x + 0.123456, y: ball.home.y + 1.2, z: ball.home.z }, { vx: -6.789, vy: 4.321, vz: 1.5 }, t0 + 500)
    expect(outA.map((f) => f.k)).toEqual(['h', 's'])
    // The thrower runs on, frame by frame, at an odd frame rate.
    for (let t = t0 + 500; t < t0 + 12_000; t += 16.7) a.advance(t)
    // The watcher hears about it 300 ms late and catches up in one go.
    for (const f of outA) b.receive(relay(f))
    b.advance(t0 + 12_000)
    a.advance(t0 + 12_000)
    const pa = a.position(ball.index, t0 + 12_000, { x: 0, y: 0, z: 0 })
    const pb = b.position(ball.index, t0 + 12_000, { x: 0, y: 0, z: 0 })
    expect(pb).toEqual(pa)
    // A newcomer a minute later replays the same event.
    const c = new ToyWorld(buildCatalog())
    for (const f of outA) c.receive(relay(f))
    c.advance(t0 + 60_000)
    a.advance(t0 + 60_000)
    expect(c.position(ball.index, t0 + 60_000, { x: 0, y: 0, z: 0 })).toEqual(a.position(ball.index, t0 + 60_000, { x: 0, y: 0, z: 0 }))
  })

  it('a kick is the same for everyone: the kicker sends its quantised state', () => {
    const duck = catalog.ducks[1]
    const t0 = 7_000_000
    a.advance(t0)
    const p = a.position(duck.index, t0, { x: 0, y: 0, z: 0 })
    const walker = { x: p.x - 0.5, y: BEACH_WATER_Y - 0.9, z: p.z, vx: 1.5, vz: 0.2, r: 0.32, h: 1.75 }
    a.touch(walker, t0 + 3)
    a.flush(t0 + 3)
    expect(outA).toHaveLength(1)
    for (let t = t0; t < t0 + 30_000; t += 16) a.advance(t)
    for (const f of outA) b.receive(relay(f))
    b.advance(t0 + 30_000)
    a.advance(t0 + 30_000)
    expect(b.position(duck.index, t0 + 30_000, { x: 0, y: 0, z: 0 })).toEqual(a.position(duck.index, t0 + 30_000, { x: 0, y: 0, z: 0 }))
    // And it moved.
    expect(b.position(duck.index, t0 + 30_000, { x: 0, y: 0, z: 0 }).x).toBeGreaterThan(p.x + 0.3)
  })

  it('ignores a stale kick; keeps its own hold against an earlier set', () => {
    const ball = catalog.balls[2]
    b.receive({ k: 's', i: ball.index, n: 2000, b: 'x', p: [ball.home.x, ball.home.y + 1, ball.home.z], v: [1, 0, 0] })
    expect(b.receive({ k: 's', i: ball.index, n: 1000, b: 'y', p: [0, 0, 0], v: [0, 0, 0] })).toBe(false)
    a.take(ball.index, 3000)
    expect(a.receive({ k: 's', i: ball.index, n: 3500, b: 'y', p: [0, 0, 0], v: [0, 0, 0] })).toBe(false)
    expect(a.held()).toBe(ball.index)
    // A correction from the server is obeyed: somebody else had it first.
    a.receive({ k: 'h', i: ball.index, n: 2900, b: 'bob', c: true })
    expect(a.held()).toBe(-1)
    expect(a.toys[ball.index].holder).toBe('bob')
  })

  it('sends home what a leaver held; a let-go balloon rises and is back later', () => {
    const kite = catalog.kites[0]
    b.receive({ k: 'h', i: kite.index, n: 100, b: 'carol' })
    expect(b.toys[kite.index].mode).toBe('held')
    b.playerLeft('carol', 200)
    expect(b.toys[kite.index].mode).toBe('home')

    const balloon = catalog.balloons[3]
    a.take(balloon.index, 10_000)
    a.letGo({ x: balloon.tie.x, y: balloon.tie.y + 1, z: balloon.tie.z }, { vx: 0, vy: 0.5, vz: 0 }, 10_000)
    expect(a.toys[balloon.index].mode).toBe('loose')
    const early = a.loosePosition(balloon.index, 12_000, { x: 0, y: 0, z: 0 })!
    const later = a.loosePosition(balloon.index, 30_000, { x: 0, y: 0, z: 0 })!
    expect(later.y).toBeGreaterThan(early.y + 15)
    expect(later.x).toBeLessThan(early.x) // the sea breeze carries it inland
    a.advance(10_000 + BALLOON_RESPAWN_MS)
    expect(a.toys[balloon.index].mode).toBe('home')
    expect(a.canTake(balloon.index)).toBe(true)
  })

  it('offers the nearest toy within reach', () => {
    const ball = catalog.balls[0]
    const near = a.nearest(ball.home.x + 1, ball.home.y - ball.spec.r, ball.home.z, 2.2, 0)
    expect(near.index).toBeGreaterThanOrEqual(0)
    expect(near.distance).toBeLessThanOrEqual(2.2)
    expect(a.nearest(ball.home.x + 500, 0, ball.home.z, 2.2, 0).index).toBe(-1)
  })
})

describe('beach toys: the room server', () => {
  const makeRoom = () => {
    const sent: Record<string, string[]> = { alice: [], bob: [] }
    const players = new Map<string, Record<string, unknown>>()
    for (const id of ['alice', 'bob']) {
      players.set(id, { id, x: 60, z: -215, offline: false, send: (t: string) => sent[id].push(t) })
    }
    return { room: { players } as Record<string, unknown>, sent, players }
  }

  it('shares the message tag with the client', () => {
    expect(SERVER_MSG.BEACH_PROPS).toBe(server.BP)
    expect(MSG.BEACH_PROPS).toBe(server.BP)
  })

  it('relays a hold, refuses a second taker with a correction, and lets the holder throw', () => {
    const { room, sent, players } = makeRoom()
    const alice = players.get('alice')!
    const bob = players.get('bob')!
    expect(server.applyBeachProp(room, alice, server.readBeachProp({ k: 'h', i: 4, n: 1000 }), 1000)).toBe('ok')
    expect(sent.bob).toHaveLength(1)
    expect(decodePropFrame(sent.bob[0])).toMatchObject({ k: 'h', i: 4, b: 'alice' })
    expect(server.applyBeachProp(room, bob, server.readBeachProp({ k: 'h', i: 4, n: 1010 }), 1010)).toBe('taken')
    expect(decodePropFrame(sent.bob[1])).toMatchObject({ k: 'h', i: 4, b: 'alice', c: true })
    const s = server.readBeachProp({ k: 's', i: 4, n: 1500, p: [6000, -200, -21500], v: [-300, 400, 0] })
    expect(server.applyBeachProp(room, alice, s, 1500)).toBe('ok')
    expect(decodePropFrame(sent.bob[2])).toMatchObject({ k: 's', i: 4, n: 1500, p: [60, -2, -215], v: [-3, 4, 0] })
    // A stale kick is refused and corrected.
    const stale = server.readBeachProp({ k: 's', i: 4, n: 1200, p: [6000, -200, -21500], v: [0, 0, 0] })
    expect(server.applyBeachProp(room, bob, stale, 1600)).toBe('stale')
    // A newcomer is sent the toy's last event; a hold by somebody gone comes home.
    expect(server.beachPropBacklog(room, 2000).map((f: string) => decodePropFrame(f)!.k)).toEqual(['s'])
    server.applyBeachProp(room, bob, server.readBeachProp({ k: 'h', i: 7, n: 2100 }), 2100)
    bob.offline = true
    const backlog = server.beachPropBacklog(room, 3000).map((f: string) => decodePropFrame(f)!)
    expect(backlog.find((f) => f.i === 7)).toMatchObject({ k: 'r' })
  })

  it('rejects malformed frames and far throws', () => {
    expect(server.readBeachProp({ k: 'x', i: 1, n: 1 })).toBeNull()
    expect(server.readBeachProp({ k: 'h', i: 999, n: 1 })).toBeNull()
    expect(server.readBeachProp({ k: 's', i: 1, n: 1, p: [1, 2], v: [0, 0, 0] })).toBeNull()
    expect(server.readBeachProp({ k: 's', i: 1, n: 1, p: [1.5, 2, 3], v: [0, 0, 0] })).toBeNull()
    const { room, players } = makeRoom()
    const far = server.readBeachProp({ k: 's', i: 1, n: 10, p: [100000, 0, 0], v: [0, 0, 0] })
    expect(server.applyBeachProp(room, players.get('alice')!, far, 10)).toBe('far')
  })

  it('rate-limits a chatty client', () => {
    const { room, players } = makeRoom()
    const alice = players.get('alice')!
    let refused = 0
    for (let k = 0; k < server.BP_RATE + 10; k++) {
      const f = server.readBeachProp({ k: 's', i: 1, n: 100 + k, p: [6000, 0, -21500], v: [0, 0, 0] })
      if (server.applyBeachProp(room, alice, f, 100) === 'rate') refused++
    }
    expect(refused).toBe(10)
  })

  it('the client frame is what the server reads', () => {
    const f: PropFrame = { k: 's', i: 3, n: 123456, p: [60.12, -2.3, -210.55], v: [1.234, -0.5, 9.999] }
    const read = server.readBeachProp(JSON.parse(encodePropFrame(f)))
    expect(read).toEqual({ k: 's', i: 3, n: 123456, p: [6012, -230, -21055], v: [123, -50, 1000] })
    expect(SELF).toBe(':self')
  })
})

describe('beach toys: the render layer', () => {
  it('runs frames on the beach without hanging, draws every toy, and carries and throws one', async () => {
    const { ToyLayer } = await import('../../src/world/beach/props/BeachToys')
    const { localPose } = await import('../../src/player/localPose')
    const { Vector3, Matrix4 } = await import('three')
    const world = new ToyWorld(buildCatalog())
    const layer = new ToyLayer(world)
    const ball = world.catalog.balls[0]
    localPose.x = ball.home.x - 1.2
    localPose.z = ball.home.z
    localPose.heading = -Math.PI / 2
    const dir = new Vector3(1, -0.2, 0).normalize()
    for (let i = 0; i < 120; i++) layer.frame(1 / 60, i / 60, dir)
    const m = new Matrix4()
    layer.meshes.balls.getMatrixAt(ball.slot, m)
    const p = new Vector3().setFromMatrixPosition(m)
    expect(p.distanceTo(new Vector3(ball.home.x, ball.home.y, ball.home.z))).toBeLessThan(2.5)
    expect(m.determinant()).not.toBe(0)
    // The prompt offers it; using it picks it up, using it again throws it.
    expect(layer.spot.enabled).toBe(true)
    layer.use()
    expect(world.held()).toBeGreaterThanOrEqual(0)
    for (let i = 0; i < 10; i++) layer.frame(1 / 60, 2 + i / 60, dir)
    layer.use()
    expect(world.held()).toBe(-1)
    for (let i = 0; i < 300; i++) layer.frame(1 / 60, 3 + i / 60, dir)
    expect(layer.meshes.strings.count).toBeGreaterThan(world.catalog.kites.length)
    layer.dispose()
  })
})
