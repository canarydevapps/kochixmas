/**
 * THE WIRE CONTRACT, ACROSS BOTH HALVES.
 *
 * `src/net/protocol.ts` and `server/protocol.mjs` are duplicated by design (the
 * server has no build step) and the header of each says "change one, change the
 * other in the same commit". Nothing enforced that. This file does: it imports
 * BOTH halves into the same process, compares the constants, and feeds frames
 * produced by the SERVER'S OWN ENCODER to the CLIENT'S OWN DECODER.
 *
 * `server/test/protocol-contract.mjs` already asserts the server's side against
 * a real socket. What it cannot see is whether the client agrees, and that is
 * the half that has gone wrong before: positions read as metres when they are
 * decimetres, the name looked for in the wrong place, the decoded union
 * described by the wrong key. Those are all client-side misreadings of a
 * correct server, so they are tested here, on the client's decoder, with the
 * server's bytes.
 */

import { describe, expect, it } from 'vitest'

import * as client from '../../src/net/protocol'
import * as server from '../../server/protocol.mjs'

describe('client and server protocol halves agree', () => {
  it('shares one protocol version', () => {
    expect(client.PROTOCOL_VERSION).toBe(server.PROTOCOL_VERSION)
  })

  it('shares every message tag, with no tag on one side only', () => {
    expect(client.MSG).toEqual(server.MSG)
    // Guard against a silent drift where both objects happen to be equal
    // because one of them is empty.
    expect(Object.keys(client.MSG).length).toBeGreaterThanOrEqual(11)
  })

  it('shares the pose codes', () => {
    expect(client.STATE).toEqual(server.STATE)
  })

  it('shares the quantisation and room constants', () => {
    expect(client.POS_SCALE).toBe(server.POS_SCALE)
    expect(client.ROOM_CAPACITY).toBe(server.ROOM_CAPACITY)
    expect(client.INTEREST_RADIUS).toBe(server.INTEREST_RADIUS)
    expect(client.TICK_HZ).toBe(server.TICK_HZ)
    expect(client.MAX_NAME_LENGTH).toBe(server.MAX_NAME_LENGTH)
    expect(client.RESUME_GRACE_MS).toBe(server.RESUME_GRACE_MS)
  })

  it('agrees that a position on the wire is decimetres, not metres', () => {
    // 150 metres is 1500 on the wire. If either half ever treats this as
    // metres the crowd lands 1350 m out to sea.
    expect(client.quantPos(150)).toBe(1500)
    expect(server.quantPos(150)).toBe(1500)
    expect(client.dequantPos(1500)).toBe(150)
    expect(server.dequantPos(1500)).toBe(150)
  })

  it('agrees that yaw on the wire is whole degrees, not radians', () => {
    expect(client.quantYaw(Math.PI)).toBe(180)
    expect(server.quantYaw(Math.PI)).toBe(180)
    // Negative headings must land in 0..359, never -90.
    expect(client.quantYaw(-Math.PI / 2)).toBe(270)
    expect(server.quantYaw(-Math.PI / 2)).toBe(270)
  })

  it('sanitises names identically on both sides', () => {
    const nasty = '  <script>\u0007Ravi\u0000   Menon</script>  padded past sixteen '
    expect(client.sanitizeName(nasty)).toBe(server.sanitizeName(nasty))
    // And the shared cap really is the cap.
    expect(client.sanitizeName('x'.repeat(40)).length).toBe(client.MAX_NAME_LENGTH)
  })
})

describe('the client decodes frames the server actually sends', () => {
  const samplePlayer = {
    id: 'p-7',
    name: 'Ravi',
    appearance: [2, 3, 168] as const,
    // Real survey coordinates: the rain tree at Veli.
    x: 294.9,
    z: 1576.8,
    // The server stores yaw in DEGREES (rooms.mjs assigns move.yaw straight
    // through and index.mjs seeds it with quantYaw(0)), so the record carries
    // degrees and the client's dequantYaw turns them back into radians.
    yaw: 90,
    state: server.STATE.WALK,
  }

  it('welcome: roster, ids, capacity and resume key all survive the trip', () => {
    const record = server.playerRecord(samplePlayer)
    const frame = server.encodeWelcome('p-7', 'room-1', [record], 'resume-abc', true)

    const decoded = client.decodeServerMessage(frame)
    expect(decoded).not.toBeNull()
    if (decoded === null || decoded.kind !== 'welcome') throw new Error('not a welcome')

    expect(decoded.selfId).toBe('p-7')
    expect(decoded.roomId).toBe('room-1')
    expect(decoded.capacity).toBe(server.ROOM_CAPACITY)
    expect(decoded.resumeKey).toBe('resume-abc')
    expect(decoded.resumed).toBe(true)
    expect(decoded.players).toHaveLength(1)

    const player = decoded.players[0]
    if (player === undefined) throw new Error('no player in roster')
    // THE NAME IS `n` ON THE RECORD. A decoder that looks for `name` returns
    // the fallback 'guest' here and the bug shows up as every name tag in the
    // world reading "guest".
    expect(player.name).toBe('Ravi')
    expect(player.id).toBe('p-7')
    expect(player.appearance).toEqual([2, 3, 168])
    // Decimetres on the wire, metres in the world, to the 0.1 m the wire keeps.
    expect(player.x).toBeCloseTo(294.9, 6)
    expect(player.z).toBeCloseTo(1576.8, 6)
    // 90 degrees on the wire is PI/2 radians in the world.
    expect(player.yaw).toBeCloseTo(Math.PI / 2, 9)
    expect(player.state).toBe(server.STATE.WALK)
  })

  it('welcome: a server too old to issue a resume key decodes as null, not a crash', () => {
    const frame = server.encodeWelcome('p-1', 'room-1', [], null, false)
    const decoded = client.decodeServerMessage(frame)
    if (decoded === null || decoded.kind !== 'welcome') throw new Error('not a welcome')
    expect(decoded.resumeKey).toBeNull()
    expect(decoded.resumed).toBe(false)
  })

  it('join: the name is reached through p.n', () => {
    const frame = server.encodeJoin(server.playerRecord(samplePlayer))
    const decoded = client.decodeServerMessage(frame)
    if (decoded === null || decoded.kind !== 'join') throw new Error('not a join')
    expect(decoded.player.name).toBe('Ravi')
    expect(decoded.player.x).toBeCloseTo(294.9, 6)
  })

  it('leave: carries the id', () => {
    const decoded = client.decodeServerMessage(server.encodeLeave('p-7'))
    if (decoded === null || decoded.kind !== 'leave') throw new Error('not a leave')
    expect(decoded.id).toBe('p-7')
  })

  it('snapshot: rows stay [id, xDm, zDm, yawDeg, state] and are NOT pre-converted', () => {
    const rows = [
      ['p-7', server.quantPos(294.9), server.quantPos(1576.8), 90, server.STATE.RUN],
      ['p-8', server.quantPos(-12.5), server.quantPos(3.25), 359, server.STATE.CHEER],
    ]
    const decoded = client.decodeServerMessage(server.encodeSnapshot(1_700_000_000_123, rows))
    if (decoded === null || decoded.kind !== 'snapshot') throw new Error('not a snapshot')

    expect(decoded.serverTime).toBe(1_700_000_000_123)
    expect(decoded.rows).toHaveLength(2)
    // The decoder deliberately leaves snapshot rows quantised — the hot path
    // dequantises per-field. If it ever starts converting here, the
    // interpolator will divide by ten a second time.
    expect(decoded.rows[0]).toEqual(['p-7', 2949, 15768, 90, server.STATE.RUN])
    expect(client.dequantPos(decoded.rows[0]?.[1] ?? 0)).toBeCloseTo(294.9, 6)
  })

  it('snapshot: a row with a non-string id is dropped, not turned into undefined', () => {
    const decoded = client.decodeServerMessage(
      server.encodeSnapshot(1, [[null, 1, 2, 3, 0], ['ok', 1, 2, 3, 0]]),
    )
    if (decoded === null || decoded.kind !== 'snapshot') throw new Error('not a snapshot')
    expect(decoded.rows).toHaveLength(1)
    expect(decoded.rows[0]?.[0]).toBe('ok')
  })

  it('keepalive: serverTime is n and the head count is c', () => {
    const decoded = client.decodeServerMessage(server.encodeKeepalive(1234, 17))
    if (decoded === null || decoded.kind !== 'keepalive') throw new Error('not a keepalive')
    expect(decoded.serverTime).toBe(1234)
    expect(decoded.playerCount).toBe(17)
  })

  it('pong: both clocks survive, and a pong missing one is rejected', () => {
    const decoded = client.decodeServerMessage(server.encodePong(999, 1_700_000_000_000))
    if (decoded === null || decoded.kind !== 'pong') throw new Error('not a pong')
    expect(decoded.clientTime).toBe(999)
    expect(decoded.serverTime).toBe(1_700_000_000_000)

    // A zero folded in for a missing clock would poison the offset and with it
    // the moment Pappanji burns, so these must be null.
    expect(client.decodeServerMessage(JSON.stringify({ t: 'q', c: 1 }))).toBeNull()
    expect(client.decodeServerMessage(JSON.stringify({ t: 'q', n: 1 }))).toBeNull()
    expect(client.decodeServerMessage(JSON.stringify({ t: 'q', c: 1, n: Infinity }))).toBeNull()
  })

  it('error: code is c and text is m — not kind/message', () => {
    const decoded = client.decodeServerMessage(server.encodeError('full', 'room is full'))
    if (decoded === null || decoded.kind !== 'error') throw new Error('not an error')
    expect(decoded.code).toBe('full')
    expect(decoded.text).toBe('room is full')
  })

  it('voice: the payload is forwarded verbatim under p', () => {
    const signal = { to: 'p-9', from: 'p-7', type: 'voice/desc', sdp: 'v=0...' }
    const decoded = client.decodeServerMessage(server.encodeVoice(signal))
    if (decoded === null || decoded.kind !== 'voice') throw new Error('not a voice frame')
    expect(decoded.signal).toEqual(signal)
  })

  it('never throws on anything a public socket can deliver', () => {
    const hostile = [
      '',
      'not json',
      '{',
      'null',
      '[]',
      '"a string"',
      '123',
      JSON.stringify({ t: 42 }),
      JSON.stringify({ t: 'zzz-from-a-future-build' }),
      JSON.stringify({ t: 's' }),
      JSON.stringify({ t: 's', p: 'not an array' }),
      JSON.stringify({ t: 'w' }),
      JSON.stringify({ t: 'w', i: 'a', r: 'b', p: [null, 7, { nope: true }] }),
      JSON.stringify({ t: 'j', p: null }),
    ]
    for (const frame of hostile) {
      expect(() => client.decodeServerMessage(frame)).not.toThrow()
    }
    // And a welcome with a junk roster still yields a usable welcome.
    const survived = client.decodeServerMessage(
      JSON.stringify({ t: 'w', i: 'a', r: 'b', p: [null, 7, { i: 'real' }] }),
    )
    if (survived === null || survived.kind !== 'welcome') throw new Error('not a welcome')
    expect(survived.players).toHaveLength(1)
  })
})

describe('client encoders produce frames the server can decode', () => {
  it('hello carries decimetres and omits the resume key when there is none', () => {
    const first = server.decode(client.encodeHello('Ravi', [1, 2, 170], 294.9, 1576.8, null))
    expect(first).not.toBeNull()
    expect(first?.t).toBe(server.MSG.HELLO)
    expect(first?.n).toBe('Ravi')
    expect(first?.v).toBe(server.PROTOCOL_VERSION)
    expect(first?.x).toBe(2949)
    expect(first?.z).toBe(15768)
    expect('k' in (first as Record<string, unknown>)).toBe(false)

    const resumed = server.decode(client.encodeHello('Ravi', [1, 2, 170], 0, 0, 'key-1'))
    expect(resumed?.k).toBe('key-1')
  })

  it('move carries decimetres, degrees and a pose code', () => {
    const frame = server.decode(client.encodeMove(-12.34, 56.78, Math.PI, client.STATE.RUN))
    expect(frame?.t).toBe(server.MSG.MOVE)
    expect(frame?.x).toBe(-123)
    expect(frame?.z).toBe(568)
    expect(frame?.y).toBe(180)
    expect(frame?.s).toBe(server.STATE.RUN)
    // Integers only: the server rounds anyway, but a float here wastes bytes
    // at 10 Hz per player.
    expect(Number.isInteger(frame?.x)).toBe(true)
    expect(Number.isInteger(frame?.y)).toBe(true)
  })

  it('ping sends the wall clock, which is the clock the countdown reads', () => {
    const frame = server.decode(client.encodePing(1_700_000_000_000))
    expect(frame?.t).toBe(server.MSG.PING)
    expect(frame?.c).toBe(1_700_000_000_000)
  })
})

describe('pose codes narrow safely', () => {
  it('maps anything unrecognised to idle rather than to undefined', () => {
    expect(client.toPlayerState(99)).toBe(client.STATE.IDLE)
    expect(client.toPlayerState(-1)).toBe(client.STATE.IDLE)
    expect(client.toPlayerState(NaN)).toBe(client.STATE.IDLE)
    expect(client.toPlayerState(1.4)).toBe(client.STATE.WALK)
    for (const code of Object.values(client.STATE)) {
      expect(client.toPlayerState(code)).toBe(code)
    }
  })

  it('every server state code is a state the client renders', () => {
    for (const code of Object.values(server.STATE)) {
      expect(client.toPlayerState(code)).toBe(code)
    }
    // MAX_STATE on the server must not exceed what the client knows about.
    expect(server.MAX_STATE).toBe(Math.max(...Object.values(client.STATE)))
  })
})
