import { beforeEach, describe, expect, it } from 'vitest'

import * as server from '../../server/parkplay.mjs'
import { MSG as SERVER_MSG } from '../../server/protocol.mjs'
import { MSG } from '../../src/net/protocol'
import { serverNow } from '../../src/net/serverClock'
import { createRideView } from '../../src/world/avatar/camera/rideView'
import {
  activeInteraction,
  interactionsHeld,
  resetInteractions,
  updateInteractions,
} from '../../src/world/interact/registry'
import { createGroundSample, createPlayerMove, getPlayerNav } from '../../src/world/navigation/playerNav'
import { pendulumOmega } from '../../src/world/veli/park/animation'
import { EQUIPMENT } from '../../src/world/veli/park/site'
import { parkRemotePose, parkBodyPose, parkBodySeated, resetParkNav, withParkPlay } from '../../src/world/veli/park/play/nav'
import {
  RIDE_SEESAW_TILT,
  RIDE_SWING_ARC,
  RIDE_TOT_ARC,
  RIDE_SPIN_RATE,
  createRidePose,
  pieceSeed,
  ridePose,
  riderRockerTilt,
  riderSeesawTilt,
  riderSpin,
  riderSwingAngle,
  swingSeatLocal,
} from '../../src/world/veli/park/play/rideMotion'
import { RIDE_SEAT, RIDE_SWING } from '../../src/world/people/rideClips'
import { occluded, showOccluders } from '../../src/world/veli/park/play/showAngle'
import {
  PLAY_AREA,
  PLAY_PIECES,
  PLAY_SLOTS,
  PLAY_SLOT_COUNT,
  RIDE_S,
  slotAtPoint,
  slotsOfPiece,
} from '../../src/world/veli/park/play/slots'
import {
  LAPSE_MS,
  SELF,
  bindParkSender,
  boardPiece,
  boardSlot,
  leaveRide,
  parkPlayerLeft,
  parkSlots,
  parkWelcome,
  pieceRidden,
  receiveParkFrame,
  resetParkPlay,
  ride,
  rideTimeLeft,
  slotFree,
  slotHeld,
  stepParkPlay,
} from '../../src/world/veli/park/play/store'
import { decodeParkFrame, encodeParkClaim, encodeParkRelease } from '../../src/world/veli/park/play/wire'
import { registerParkPrompts } from '../../src/components/park/ParkPlayHud'

beforeEach(() => {
  resetParkPlay()
  resetParkNav()
  resetInteractions()
})

/* ------------------------------------------------------------ every piece --- */

describe('park play: every piece of play kit is usable', () => {
  it('every piece in EQUIPMENT offers at least one slot, with a prompt', () => {
    expect([...PLAY_PIECES].sort()).toEqual(EQUIPMENT.map((p) => p.id).sort())
    for (const piece of EQUIPMENT) {
      const slots = slotsOfPiece(piece.id)
      expect(slots.length, piece.id).toBeGreaterThan(0)
      for (const s of slots) expect(s.label.length).toBeGreaterThan(3)
    }
    // Every swing bay and spring rider is its own slot; a seesaw has two ends.
    for (const piece of EQUIPMENT) {
      const n = slotsOfPiece(piece.id).length
      if (piece.kind === 'swings' || piece.kind === 'rockers') expect(n).toBe(piece.bays)
      if (piece.kind === 'seesaw') expect(n).toBe(2)
    }
  })

  it('walking up to each slot offers its pill, and using it gets you on', () => {
    const off = registerParkPrompts()
    for (const slot of PLAY_SLOTS) {
      resetParkPlay()
      updateInteractions(slot.prompt[0], slot.prompt[1])
      const prompt = activeInteraction()
      expect(prompt, `${slot.pieceId}#${slot.sub}`).not.toBeNull()
      expect(prompt!.id.startsWith('park-play:')).toBe(true)
    }
    // A swing bay, from in front of it.
    resetParkPlay()
    const bay = PLAY_SLOTS.find((s) => s.kind === 'swing')!
    updateInteractions(bay.exit[0], bay.exit[1])
    expect(activeInteraction()?.label).toBe('Swing (30 s)')
    off()
  })

  it('labels say what each does', () => {
    const kinds = new Map(PLAY_SLOTS.map((s) => [s.kind, s.label]))
    expect(kinds.get('swing')).toBe('Swing (30 s)')
    expect(kinds.get('seesaw')).toBe('Ride the seesaw')
    expect(kinds.get('slide')).toBe('Go down the slide')
    expect(kinds.get('roundabout')).toBe('Spin the merry-go-round')
    expect(kinds.get('rocker')).toMatch(/Bounce/)
  })
})

/* ---------------------------------------------------------- the 30 s go --- */

describe('park play: the 30 second go', () => {
  it('lasts RIDE_S, then puts you down; "Get off" ends it early', () => {
    expect(RIDE_S).toBe(30)
    const t0 = 1_000_000
    expect(boardSlot(3, t0)).toBe(true)
    expect(ride.slot).toBe(3)
    expect(interactionsHeld()).toBe(true)
    expect(rideTimeLeft(t0 + 10_000)).toBeCloseTo(20)
    stepParkPlay(t0 + 29_999)
    expect(ride.slot).toBe(3)
    stepParkPlay(t0 + 30_000)
    expect(ride.slot).toBe(-1)
    expect(ride.pending).toBe('leave')
    expect(slotFree(3, t0 + 30_000)).toBe(true)
    expect(interactionsHeld()).toBe(false)

    resetParkPlay()
    boardSlot(5, t0)
    leaveRide()
    expect(ride.slot).toBe(-1)
    expect(ride.pendingSlot).toBe(5)
    expect(slotFree(5, t0 + 1)).toBe(true)
  })

  it('one go at a time, and a taken slot cannot be boarded', () => {
    const t0 = 5_000
    expect(boardSlot(1, t0)).toBe(true)
    expect(boardSlot(2, t0)).toBe(false)
    resetParkPlay()
    receiveParkFrame(JSON.stringify({ t: 'pp', k: 'c', i: 1, b: 'bob', n: t0 }), t0)
    expect(boardSlot(1, t0 + 10)).toBe(false)
    // A shared piece seats you on the next free place.
    const round = PLAY_SLOTS.filter((s) => s.kind === 'roundabout')
    receiveParkFrame(JSON.stringify({ t: 'pp', k: 'c', i: round[0].index, b: 'bob2', n: t0 }), t0)
    expect(boardPiece(round[0].pieceId, t0 + 10)).toBe(true)
    expect(ride.slot).toBe(round[1].index)
  })

  it('a claim that never released lapses after the go and its grace', () => {
    receiveParkFrame(JSON.stringify({ t: 'pp', k: 'c', i: 4, b: 'bob', n: 0 }), 0)
    expect(slotHeld(4, LAPSE_MS)).toBe(true)
    expect(slotHeld(4, LAPSE_MS + 1)).toBe(false)
    expect(LAPSE_MS).toBe(server.PP_RIDE_MS + server.PP_GRACE_MS)
  })
})

/* ------------------------------------------------------------- the nav --- */

describe('park play: the body, the exit and the lens', () => {
  const nav = getPlayerNav()

  it('every exit is walkable ground beside its piece', () => {
    for (const s of PLAY_SLOTS) {
      expect(nav.canStand(s.exit[0], s.exit[1], 0.35), `${s.pieceId}#${s.sub} exit`).toBe(true)
      expect(Math.hypot(s.exit[0] - s.anchor[0], s.exit[1] - s.anchor[1])).toBeLessThan(7)
    }
  })

  it('anchors are inside the piece colliders (nobody walks onto a seat), sand aside', () => {
    for (const s of PLAY_SLOTS) {
      if (s.kind === 'sandpit') continue
      expect(nav.canStand(s.anchor[0], s.anchor[1], 0.2), `${s.pieceId}#${s.sub} anchor`).toBe(false)
    }
  })

  it('the colliders still stop a walker at every piece', () => {
    for (const s of PLAY_SLOTS) {
      if (s.kind === 'sandpit') continue
      const move = createPlayerMove()
      const dx = s.anchor[0] - s.exit[0]
      const dz = s.anchor[1] - s.exit[1]
      nav.move(s.exit[0], s.exit[1], dx, dz, 0.35, move)
      expect(Math.hypot(move.x - s.anchor[0], move.z - s.anchor[1]), `${s.pieceId}#${s.sub}`).toBeGreaterThan(0.3)
    }
  })

  it('board puts the body on the anchor and holds it; leaving puts it at the exit', () => {
    const wrapped = withParkPlay(nav)
    const slot = PLAY_SLOTS.find((s) => s.kind === 'seesaw')!
    boardSlot(slot.index, serverNow())
    const out = { x: 0, z: 0 }
    expect(wrapped.carry!(slot.exit[0], slot.exit[1], out)).toBe(true)
    expect([out.x, out.z]).toEqual([slot.anchor[0], slot.anchor[1]])
    expect(parkBodySeated()).toBe(true)
    // The feet do not move; the ground is standable.
    const move = createPlayerMove()
    wrapped.move(out.x, out.z, 1, 1, 0.35, move)
    expect([move.x, move.z]).toEqual([out.x, out.z])
    expect(wrapped.groundAt(out.x, out.z, createGroundSample()).standable).toBe(true)
    // The lens: a chase view on the piece.
    const view = createRideView()
    expect(wrapped.rideView!(view)).toBe(true)
    expect(view.aboard && view.boarded).toBe(true)
    expect(view.chase).not.toBeNull()
    // A figure pose.
    const pose = parkBodyPose(1.7)!
    // Astride the plank (rideClips.ts), not a chair sit with its shins through the ground.
    expect(pose.clip).toBe('ride-perch')
    leaveRide()
    expect(wrapped.carry!(out.x, out.z, out)).toBe(true)
    expect([out.x, out.z]).toEqual([slot.exit[0], slot.exit[1]])
    expect(parkBodySeated()).toBe(false)
    expect(wrapped.rideView!(view)).toBe(true)
    expect(view.left).toBe(true)
  })

  it('being teleported away (a reset) ends the go', () => {
    const wrapped = withParkPlay(nav)
    const slot = PLAY_SLOTS[0]
    const sent: string[] = []
    bindParkSender((t) => {
      sent.push(t)
      return true
    })
    boardSlot(slot.index, serverNow())
    const out = { x: 0, z: 0 }
    wrapped.carry!(slot.exit[0], slot.exit[1], out)
    wrapped.carry!(slot.anchor[0] + 40, slot.anchor[1], out)
    expect(parkBodySeated()).toBe(false)
    expect(ride.slot).toBe(-1)
    expect(sent.map((t) => JSON.parse(t).k)).toEqual(['c', 'r'])
  })

  it('the ride lens sits above and outside the piece', () => {
    for (const s of PLAY_SLOTS) {
      const wrapped = withParkPlay(nav)
      resetParkPlay()
      boardSlot(s.index, serverNow())
      const out = { x: 0, z: 0 }
      wrapped.carry!(s.exit[0], s.exit[1], out)
      const view = createRideView()
      wrapped.rideView!(view)
      const c = view.chase!
      // Behind the aim, along the home yaw, at the resting pitch.
      const fx = -Math.sin(view.homeYaw)
      const fz = -Math.cos(view.homeYaw)
      const lx = c.aimX - fx * c.distance * Math.cos(c.pitch)
      const lz = c.aimZ - fz * c.distance * Math.cos(c.pitch)
      const ly = c.aimY + c.distance * Math.sin(c.pitch)
      expect(ly, `${s.pieceId}#${s.sub} lens height`).toBeGreaterThan(1.6)
      // On open ground, or up over the kit (none of the low kit stands 2.2 m tall) and in nothing tall.
      const clear = nav.canStand(lx, lz, 0.25) || ly > 6 || (ly > 2.2 && !occluded(lx, ly, lz, showOccluders()))
      expect(clear, `${s.pieceId}#${s.sub} lens at ${lx.toFixed(1)},${lz.toFixed(1)}`).toBe(true)
      leaveRide()
      wrapped.carry!(out.x, out.z, out)
    }
  })
})

/* ---------------------------------------------------------- the motion --- */

describe('park play: how the rides move', () => {
  it('a ridden swing starts and ends at rest, keeps to its arc and keeps pendulum time', () => {
    for (const [rope, tot] of [
      [2.2, false],
      [1.5, true],
    ] as const) {
      const arc = tot ? RIDE_TOT_ARC : RIDE_SWING_ARC
      expect(riderSwingAngle(0, rope, tot)).toBe(0)
      expect(Math.abs(riderSwingAngle(RIDE_S - 0.01, rope, tot))).toBeLessThan(0.01)
      let max = 0
      let crossings = 0
      let prev = riderSwingAngle(6, rope, tot)
      for (let t = 6; t < 26; t += 0.005) {
        const a = riderSwingAngle(t, rope, tot)
        max = Math.max(max, Math.abs(a))
        if (Math.sign(a) !== Math.sign(prev) && prev !== 0) crossings++
        prev = a
      }
      expect(max).toBeLessThanOrEqual(arc + 1e-9)
      expect(max).toBeGreaterThan(arc * 0.95)
      // Two crossings per period.
      const period = (2 * Math.PI) / pendulumOmega(rope)
      expect(crossings).toBeGreaterThanOrEqual(Math.floor((20 / period) * 2) - 1)
      expect(crossings).toBeLessThanOrEqual(Math.ceil((20 / period) * 2) + 1)
    }
  })

  it('the seesaw rocks within its stroke, the two ends always opposite', () => {
    const seesaw = EQUIPMENT.find((p) => p.kind === 'seesaw')!
    const [a, b] = slotsOfPiece(seesaw.id)
    const pa = createRidePose()
    const pb = createRidePose()
    let upA = 0
    let upB = 0
    for (let t = 0; t < 10_000; t += 37) {
      const tilt = riderSeesawTilt(1e12 + t, pieceSeed(seesaw.id))
      expect(Math.abs(tilt)).toBeLessThanOrEqual(RIDE_SEESAW_TILT + 1e-9)
      ridePose(a, 1e12 + t, 1e12, 1.7, pa)
      ridePose(b, 1e12 + t, 1e12, 1.7, pb)
      if (Math.abs(tilt) > 0.05) {
        // One rider high, the other low.
        expect(Math.sign(pa.y - pb.y)).not.toBe(0)
        if (pa.y > pb.y) upA++
        else upB++
      }
    }
    expect(upA).toBeGreaterThan(10)
    expect(upB).toBeGreaterThan(10)
  })

  it('every client draws the same shared motion from the same clock', () => {
    const now = 1_766_000_000_000
    expect(riderSeesawTilt(now, 7)).toBe(riderSeesawTilt(now, 7))
    expect(riderSpin(now, 7)).toBe(riderSpin(now, 7))
    // The merry-go-round turns at its ridden rate.
    const d = riderSpin(now + 100, 7) - riderSpin(now, 7)
    const step = Math.atan2(Math.sin(d), Math.cos(d))
    expect(Math.abs(step)).toBeCloseTo(RIDE_SPIN_RATE * 0.1, 3)
  })

  it('spring riders bounce, gently, and settle', () => {
    expect(riderRockerTilt(0)).toBe(0)
    let max = 0
    for (let t = 0; t < RIDE_S; t += 0.01) max = Math.max(max, Math.abs(riderRockerTilt(t)))
    expect(max).toBeGreaterThan(0.15)
    expect(max).toBeLessThan(0.3)
  })

  it('every slot poses a figure on or by its piece for the whole go', () => {
    const pose = createRidePose()
    for (const s of PLAY_SLOTS) {
      for (let t = 0; t <= RIDE_S; t += 0.25) {
        ridePose(s, 1e12 + t * 1000, 1e12, 1.7, pose)
        for (const v of [pose.x, pose.y, pose.z, pose.heading, pose.pitch]) expect(Number.isFinite(v)).toBe(true)
        expect(Math.hypot(pose.x - s.anchor[0], pose.z - s.anchor[1]), `${s.pieceId} t=${t}`).toBeLessThan(9)
        expect(pose.y).toBeGreaterThan(-0.8)
        expect(pose.y).toBeLessThan(3.2)
      }
    }
  })

  it('the swing rider sits on the seat', () => {
    const s = PLAY_SLOTS.find((x) => x.kind === 'swing' && x.p.toddler === 0)!
    const pose = createRidePose()
    ridePose(s, 1e12, 1e12, 1.7, pose)
    // The seat's top, 0.52 m up at rest; the figure's own seat is RIDE_SEAT of its height over its origin
    // (it was sat by its hip joint, 0.345, and sank 17 cm into the seat: parkPoses.test.ts).
    const seatY = swingSeatLocal(s.p.rope, false, s.p.pivotY, 0).y
    const under = pose.y + RIDE_SEAT * 1.7 * Math.cos(pose.pitch)
    expect(Math.abs(under - seatY)).toBeLessThan(0.01)
    expect(pose.clip).toBe(RIDE_SWING)
  })
})

/* -------------------------------------------------- the room and the wire --- */

describe('park play: the room server', () => {
  const makeRoom = () => {
    const sent: Record<string, string[]> = { alice: [], bob: [], carol: [] }
    const players = new Map<string, Record<string, unknown>>()
    for (const id of ['alice', 'bob', 'carol']) {
      players.set(id, { id, x: PLAY_AREA.x + 2, z: PLAY_AREA.z - 3, offline: false, send: (t: string) => sent[id].push(t) })
    }
    return { room: { players } as Record<string, unknown>, sent, players }
  }
  const frame = (text: string) => server.readParkFrame(JSON.parse(text))

  it('shares its tag and its numbers with the client', () => {
    expect(SERVER_MSG.PARK_PLAY).toBe(server.PP)
    expect(MSG.PARK_PLAY).toBe(server.PP)
    expect(server.PP_SLOTS).toBe(PLAY_SLOT_COUNT)
    expect(server.PP_RIDE_MS).toBe(RIDE_S * 1000)
    expect(Math.abs(server.PP_CENTRE[0] - PLAY_AREA.x)).toBeLessThan(0.5)
    expect(Math.abs(server.PP_CENTRE[1] - PLAY_AREA.z)).toBeLessThan(0.5)
    expect(server.PP_REACH_M).toBeGreaterThanOrEqual(PLAY_AREA.radius + 10)
  })

  it('first claim wins; the second is refused and told who has it', () => {
    const { room, sent, players } = makeRoom()
    expect(server.applyParkFrame(room, players.get('alice'), frame(encodeParkClaim(4)), 1000)).toBe('ok')
    expect(decodeParkFrame(sent.alice[0])).toEqual({ k: 'c', i: 4, b: 'alice', n: 1000, mine: true })
    expect(decodeParkFrame(sent.bob[0])).toEqual({ k: 'c', i: 4, b: 'alice', n: 1000, mine: false })
    expect(server.applyParkFrame(room, players.get('bob'), frame(encodeParkClaim(4)), 1001)).toBe('taken')
    expect(decodeParkFrame(sent.bob[1])).toEqual({ k: 'x', i: 4, b: 'alice' })
  })

  it('one slot each; only the holder lets it go; leaving frees it', () => {
    const { room, sent, players } = makeRoom()
    const alice = players.get('alice')
    server.applyParkFrame(room, alice, frame(encodeParkClaim(1)), 1000)
    server.applyParkFrame(room, alice, frame(encodeParkClaim(2)), 1001)
    expect(server.parkSlotOf(room, 'alice')).toBe(2)
    expect(sent.bob.map((t) => decodeParkFrame(t)?.k)).toEqual(['c', 'r', 'c'])
    expect(server.applyParkFrame(room, players.get('bob'), frame(encodeParkRelease(2)), 1002)).toBe('not-yours')
    server.parkPlayerGone(room, alice)
    expect(server.parkSlotOf(room, 'alice')).toBe(-1)
    expect(decodeParkFrame(sent.bob.at(-1)!)).toEqual({ k: 'r', i: 2, b: 'alice' })
  })

  it('two players share a seesaw, one end each', () => {
    const { room, players } = makeRoom()
    const [a, b] = slotsOfPiece('seesaw-north')
    expect(server.applyParkFrame(room, players.get('alice'), frame(encodeParkClaim(a.index)), 1000)).toBe('ok')
    expect(server.applyParkFrame(room, players.get('bob'), frame(encodeParkClaim(b.index)), 1100)).toBe('ok')
  })

  it('a late joiner gets every live go; a lapsed one is free to take', () => {
    const { room, players } = makeRoom()
    server.applyParkFrame(room, players.get('alice'), frame(encodeParkClaim(7)), 1000)
    expect(server.parkBacklog(room, 2000).map((t: string) => decodeParkFrame(t))).toEqual([
      { k: 'c', i: 7, b: 'alice', n: 1000, mine: false },
    ])
    const later = 1000 + server.PP_RIDE_MS + server.PP_GRACE_MS + 1
    expect(server.parkBacklog(room, later)).toEqual([])
    expect(server.applyParkFrame(room, players.get('bob'), frame(encodeParkClaim(7)), later)).toBe('ok')
  })

  it('refuses claims from outside the park, malformed frames and floods', () => {
    const { room, players } = makeRoom()
    const far = { ...players.get('carol'), x: PLAY_AREA.x + 500 }
    expect(server.applyParkFrame(room, far, frame(encodeParkClaim(0)), 1000)).toBe('far')
    expect(server.readParkFrame({ t: 'pp', k: 'c', i: PLAY_SLOT_COUNT })).toBeNull()
    expect(server.readParkFrame({ t: 'pp', k: 'z', i: 0 })).toBeNull()
    expect(server.handleParkMessage(room, players.get('alice'), { t: 'pp', k: 'c', i: -1 }, 1000)).toBe(false)
    const bob = players.get('bob')
    let rated = 0
    for (let k = 0; k < 20; k++) if (server.applyParkFrame(room, bob, frame(encodeParkRelease(3)), 5000) === 'rate') rated++
    expect(rated).toBe(20 - server.PP_RATE)
  })

  it('end to end: the client store follows the server', () => {
    const { room, sent, players } = makeRoom()
    const out: string[] = []
    bindParkSender((t) => {
      out.push(t)
      return true
    })
    // Real shared-clock times: the remote pose reads serverNow().
    const t0 = serverNow()
    // You (alice) get on swing 2; the server answers.
    expect(boardSlot(2, t0)).toBe(true)
    expect(ride.confirmed).toBe(false)
    server.handleParkMessage(room, players.get('alice'), JSON.parse(out[0]), t0 + 5)
    receiveParkFrame(sent.alice[0], t0 + 10)
    expect(ride.confirmed).toBe(true)
    expect(ride.startMs).toBe(t0 + 5)
    // Bob gets on the seesaw: you see it.
    const end = slotsOfPiece('seesaw-south')[0]
    server.handleParkMessage(room, players.get('bob'), JSON.parse(encodeParkClaim(end.index)), t0 + 100)
    receiveParkFrame(sent.alice.at(-1)!, t0 + 100)
    expect(parkSlots()[end.index].holder).toBe('bob')
    expect(pieceRidden('seesaw-south', t0 + 200)).toBe(true)
    // Bob drawn on it, from where he stands.
    const pose = createRidePose()
    expect(parkRemotePose(end.anchor[0], end.anchor[1], 1.7, pose)).toBe(true)
    expect(parkRemotePose(end.exit[0], end.exit[1], 1.7, pose)).toBe(false)
    expect(slotAtPoint(end.anchor[0], end.anchor[1])).toBe(end.index)
    // Bob leaves the room.
    parkPlayerLeft('bob')
    expect(pieceRidden('seesaw-south', t0 + 200)).toBe(false)
    // A refused claim puts you down with a notice.
    resetParkPlay()
    bindParkSender(() => true)
    boardSlot(9, 2000)
    receiveParkFrame(JSON.stringify({ t: 'pp', k: 'x', i: 9, b: 'carol' }), 2001)
    expect(ride.slot).toBe(-1)
    expect(ride.pending).toBe('leave')
    expect(ride.notice).toMatch(/first/)
    expect(parkSlots()[9].holder).toBe('carol')
  })

  it('a reconnect claims your slot again and forgets the others', () => {
    const out: string[] = []
    bindParkSender((t) => {
      out.push(t)
      return true
    })
    receiveParkFrame(JSON.stringify({ t: 'pp', k: 'c', i: 0, b: 'bob', n: 1 }), 1)
    boardSlot(3, 10)
    parkWelcome()
    expect(parkSlots()[0].holder).toBeNull()
    expect(parkSlots()[3].holder).toBe(SELF)
    expect(out.map((t) => JSON.parse(t))).toEqual([
      { t: 'pp', k: 'c', i: 3 },
      { t: 'pp', k: 'c', i: 3 },
    ])
  })
})
