import { describe, expect, it, beforeEach } from 'vitest'

import * as server from '../../server/photospots.mjs'
import * as serverProtocol from '../../server/protocol.mjs'
import * as clientProtocol from '../../src/net/protocol'
import { getPlayerNav } from '../../src/world/navigation'
import { buildPhotoSpotGeometries } from '../../src/world/photospots/geometry'
import { groupShot, clearGroupShot } from '../../src/world/photospots/groupShot'
import { GroupPhotoSession } from '../../src/world/photospots/session'
import { createShotPose, solveGroupShot } from '../../src/world/photospots/shot'
import {
  FRAME_HALF_WIDTH,
  FRAME_OFFSET,
  FRAME_TOP,
  PHOTO_SPOTS,
  SPOT_RADIUS,
  framePost,
  photoSpotSolids,
  spotIndexAt,
} from '../../src/world/photospots/sites'
import * as wire from '../../src/world/photospots/wire'
import { WISH_BOX } from '../../src/world/activities/sites'
import { resetInteractions } from '../../src/world/interact/registry'
import { socialBus } from '../../src/world/social/bus'

describe('photo spots: placement', () => {
  const nav = getPlayerNav()

  it('has the four spots, in wire order', () => {
    expect(PHOTO_SPOTS.map((s) => s.id)).toEqual(['bridge', 'pappanji', 'tree', 'stage'])
    PHOTO_SPOTS.forEach((s, i) => expect(s.index).toBe(i))
  })

  it('stands every group, frame post and camera line on open ground', () => {
    for (const s of PHOTO_SPOTS) {
      // The standing area, across its width.
      const sideX = s.fz
      const sideZ = -s.fx
      for (let t = -1.5; t <= 1.5; t += 0.5) {
        expect(nav.canStand(s.x + sideX * t, s.z + sideZ * t, 0.3), `${s.id} stand ${t}`).toBe(true)
      }
      // From behind the group out to the camera.
      for (let d = -1; d <= 8; d += 0.5) {
        expect(nav.canStand(s.x + s.fx * d, s.z + s.fz * d, 0.3), `${s.id} line ${d}`).toBe(true)
      }
      for (const side of [-1, 1] as const) {
        const p = framePost(s, side)
        // The posts are in the collision table (festivalSolids), so the
        // player is kept out of them.
        expect(nav.canStand(p.x, p.z), `${s.id} post ${side}`).toBe(false)
      }
    }
  })

  it('keeps spots apart, clear of the jetty kiosk and the wish box', () => {
    for (let i = 0; i < PHOTO_SPOTS.length; i++) {
      for (let j = i + 1; j < PHOTO_SPOTS.length; j++) {
        const a = PHOTO_SPOTS[i]
        const b = PHOTO_SPOTS[j]
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(20)
      }
    }
    const pappanji = PHOTO_SPOTS[1]
    expect(Math.hypot(pappanji.x - WISH_BOX.x, pappanji.z - WISH_BOX.z)).toBeGreaterThan(SPOT_RADIUS + WISH_BOX.radius)
    // Faces the island, which moved to grid E7 (-70, -178): 15 m east of his axis.
    expect(pappanji.x).toBeCloseTo(-55, 6)
  })

  it('reports two post solids per stand, the posts the right width apart', () => {
    const solids = photoSpotSolids()
    expect(solids).toHaveLength(PHOTO_SPOTS.length * 2)
    for (let i = 0; i < PHOTO_SPOTS.length; i++) {
      const a = solids[i * 2]
      const b = solids[i * 2 + 1]
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeCloseTo(FRAME_HALF_WIDTH * 2, 5)
    }
  })

  it('finds the spot a player stands on', () => {
    const s = PHOTO_SPOTS[2]
    expect(spotIndexAt(s.x + 1, s.z)).toBe(2)
    expect(spotIndexAt(s.x + 10, s.z)).toBe(-1)
  })
})

describe('photo spots: the shot', () => {
  it('fits the whole frame stand, feet to header, at any screen shape', () => {
    const pose = createShotPose()
    for (const s of PHOTO_SPOTS) {
      for (const aspect of [16 / 9, 4 / 3, 1, 9 / 16, 9 / 19.5]) {
        solveGroupShot(s, aspect, 0, pose)
        for (const v of Object.values(pose)) expect(Number.isFinite(v)).toBe(true)
        expect(pose.posY).toBeGreaterThan(0.5)

        // The camera looks back along -F.
        const toFrame = Math.hypot(pose.posX - s.x, pose.posZ - s.z) - FRAME_OFFSET
        expect(toFrame).toBeGreaterThan(2.5)
        const vHalf = ((pose.fov * Math.PI) / 180) / 2
        const hHalf = Math.atan(Math.tan(vHalf) * aspect)
        expect(Math.atan2(FRAME_HALF_WIDTH + 0.1, toFrame)).toBeLessThan(hHalf)

        const ax = pose.aimX - pose.posX
        const ay = pose.aimY - pose.posY
        const az = pose.aimZ - pose.posZ
        const elevation = Math.atan2(ay, Math.hypot(ax, az))
        const feet = Math.atan2(-pose.posY, toFrame)
        const top = Math.atan2(FRAME_TOP - pose.posY, toFrame)
        expect(feet, `${s.id} ${aspect} feet`).toBeGreaterThan(elevation - vHalf)
        expect(top, `${s.id} ${aspect} top`).toBeLessThan(elevation + vHalf)
      }
    }
  })

  it('builds the stands in four merged geometries', () => {
    const g = buildPhotoSpotGeometries(PHOTO_SPOTS)
    for (const part of [g.wood, g.bulbs, g.board, g.marker]) {
      expect(part.getAttribute('position').count).toBeGreaterThan(0)
    }
    expect(g.wood.getAttribute('color')).toBeDefined()
    expect(g.board.getAttribute('position').count).toBe(PHOTO_SPOTS.length * 4)
    expect(g.marker.getAttribute('position').count).toBe(PHOTO_SPOTS.length * 4)
    expect(g.bulbs.getAttribute('position').count).toBeLessThan(20_000)
  })
})

describe('photo spots: wire lockstep', () => {
  it('matches the server on tag, timings and positions', () => {
    expect(server.GROUP_PHOTO_TAG).toBe(wire.GROUP_PHOTO_TAG)
    expect(serverProtocol.MSG.GROUP_PHOTO).toBe(wire.GROUP_PHOTO_TAG)
    expect(clientProtocol.MSG.GROUP_PHOTO).toBe(wire.GROUP_PHOTO_TAG)
    expect(server.GROUP_PHOTO_COUNTDOWN_MS).toBe(wire.GROUP_PHOTO_COUNTDOWN_MS)
    expect(server.GROUP_PHOTO_COOLDOWN_MS).toBe(wire.GROUP_PHOTO_COOLDOWN_MS)
    expect(server.PHOTO_SPOT_POSITIONS).toHaveLength(PHOTO_SPOTS.length)
    PHOTO_SPOTS.forEach((s, i) => {
      const [x, z] = server.PHOTO_SPOT_POSITIONS[i]
      expect(Math.hypot(x - s.x, z - s.z), s.id).toBeLessThan(0.25)
    })
  })

  it('round-trips a server frame and rejects junk', () => {
    const text = server.encodeGroupPhoto(2, 1234, 'p7')
    expect(wire.isGroupPhotoFrame(text)).toBe(true)
    expect(wire.parseGroupPhotoFrame(text, PHOTO_SPOTS.length)).toEqual({
      kind: 'groupPhoto',
      spot: 2,
      startedAt: 1234,
      from: 'p7',
    })
    expect(wire.isGroupPhotoFrame('{"t":"p","c":1}')).toBe(false)
    expect(wire.parseGroupPhotoFrame('{"t":"ph","s":9,"n":1,"i":"a"}', 4)).toBeNull()
    expect(wire.parseGroupPhotoFrame('{"t":"ph","s":1.5,"n":1,"i":"a"}', 4)).toBeNull()
    expect(wire.parseGroupPhotoFrame('{"t":"ph","s":1,"n":"x","i":"a"}', 4)).toBeNull()
    expect(wire.parseGroupPhotoFrame('{"t":"ph"', 4)).toBeNull()
    expect(JSON.parse(wire.encodeGroupPhoto(3))).toEqual({ t: 'ph', s: 3 })
  })
})

describe('photo spots: server', () => {
  type P = { id: string; x: number; z: number; offline: boolean; sent: string[]; send: (t: string) => void }
  const player = (id: string, x: number, z: number): P => {
    const p: P = { id, x, z, offline: false, sent: [], send: (t) => p.sent.push(t) }
    return p
  }
  const [bx, bz] = server.PHOTO_SPOT_POSITIONS[0]

  it('validates, relays to people near the spot, and rate-limits per spot and player', () => {
    const limiter = server.createGroupPhotoLimiter()
    const starter = player('a', bx, bz)
    const friend = player('b', bx + 2, bz)
    const far = player('c', bx + 200, bz)
    const away = player('d', bx + 1, bz)
    away.offline = true
    const room = { players: new Map([starter, friend, far, away].map((p) => [p.id, p])) }

    expect(server.handleGroupPhoto(room, starter, { t: 'ph', s: 99 }, 0, limiter)).toBe(-1)
    expect(server.handleGroupPhoto(room, starter, { t: 'ph', s: '0' }, 0, limiter)).toBe(-1)
    expect(server.handleGroupPhoto(room, far, { t: 'ph', s: 0 }, 0, limiter)).toBe(-1)

    expect(server.handleGroupPhoto(room, starter, { t: 'ph', s: 0 }, 1000, limiter)).toBe(1)
    expect(friend.sent).toHaveLength(1)
    expect(JSON.parse(friend.sent[0])).toEqual({ t: 'ph', s: 0, n: 1000, i: 'a' })
    expect(starter.sent).toHaveLength(0)
    expect(far.sent).toHaveLength(0)
    expect(away.sent).toHaveLength(0)

    // Same spot inside 10 s: refused, even from someone else.
    expect(server.handleGroupPhoto(room, friend, { t: 'ph', s: 0 }, 5000, limiter)).toBe(-1)
    // After 10 s it opens again.
    expect(server.handleGroupPhoto(room, friend, { t: 'ph', s: 0 }, 11_000, limiter)).toBe(1)

    // A player cannot hop to another spot inside their own 10 s.
    const [tx, tz] = server.PHOTO_SPOT_POSITIONS[2]
    friend.x = tx
    friend.z = tz
    expect(server.handleGroupPhoto(room, friend, { t: 'ph', s: 2 }, 12_000, limiter)).toBe(-1)
  })
})

describe('photo spots: session', () => {
  let serverTime = 0
  let perfTime = 0
  const clock = { server: () => serverTime, perf: () => perfTime }

  beforeEach(() => {
    serverTime = 100_000
    perfTime = 0
    resetInteractions()
    socialBus.reset()
    clearGroupShot()
  })

  it('counts 3-2-1 for the starter and frames the shot at zero', () => {
    const session = new GroupPhotoSession(clock)
    const sent: number[] = []
    session.bindSender((spot) => {
      sent.push(spot)
      return true
    })
    const s = PHOTO_SPOTS[0]
    expect(session.promptLabel(0)).toBe('Take a group photo')
    expect(session.startLocal(0)).toBe(true)
    expect(sent).toEqual([0])
    expect(session.view().phase).toBe('countdown')
    expect(session.view().count).toBe(3)
    expect(session.promptEnabled(0)).toBe(false)

    serverTime += 1200
    session.tick(s.x, s.z)
    expect(session.view().count).toBe(2)

    serverTime += 1900
    session.tick(s.x, s.z)
    expect(session.view().phase).toBe('framing')
    expect(groupShot.spot).toBe(0)
    expect(socialBus.photo.active).toBe(true)

    // Esc before the shutter: back to idle, camera handed back.
    socialBus.closePhoto()
    expect(session.view().phase).toBe('idle')
    expect(groupShot.spot).toBe(-1)
    expect(session.promptLabel(0)).toMatch(/^Next group photo in \d+ s$/)
    expect(session.startLocal(0)).toBe(false)
  })

  it('joins a friend’s countdown only while on the spot, and drops late ones', () => {
    const session = new GroupPhotoSession(clock)
    const s = PHOTO_SPOTS[1]
    session.receiveRemote(1, serverTime - 2800)
    session.tick(s.x, s.z)
    expect(session.view().phase).toBe('idle')

    session.receiveRemote(1, serverTime - 500)
    session.tick(s.x + 30, s.z)
    expect(session.view().phase).toBe('idle')
    session.tick(s.x, s.z)
    expect(session.view().phase).toBe('countdown')
    expect(session.view().spot).toBe(1)

    // Walking off before zero: not photographed.
    serverTime += 3000
    session.tick(s.x + 30, s.z)
    expect(session.view().phase).toBe('idle')
    expect(groupShot.spot).toBe(-1)
  })

  it('leaves someone already in photo mode alone', () => {
    const session = new GroupPhotoSession(clock)
    const s = PHOTO_SPOTS[3]
    session.receiveRemote(3, serverTime)
    socialBus.openPhoto()
    serverTime += 3100
    session.tick(s.x, s.z)
    expect(session.view().phase).toBe('idle')
    expect(groupShot.spot).toBe(-1)
  })

  it('gives up if the shutter never fires', () => {
    const session = new GroupPhotoSession(clock)
    const s = PHOTO_SPOTS[2]
    session.startLocal(2)
    serverTime += 3100
    session.tick(s.x, s.z)
    expect(session.view().phase).toBe('framing')
    perfTime += 10_000
    session.tick(s.x, s.z)
    expect(session.view().phase).toBe('idle')
    expect(session.view().notice).not.toBeNull()
    expect(socialBus.photo.active).toBe(false)
    session.reset()
  })
})
