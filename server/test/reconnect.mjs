/**
 * RECONNECTION, tested by actually dropping connections.
 *
 * Phones sleep, wifi hands over to 5G, tabs get backgrounded and killed. None
 * of that can be reasoned about convincingly, so every case here destroys a
 * real socket against a real server and then asks an INDEPENDENT OBSERVER —
 * another client in the same room — what it saw. The observer is the point: the
 * requirement is not "the player comes back", it is "the player comes back
 * without a second body of them standing in everyone else's world", and only a
 * third party can testify to that.
 *
 * The two drop modes are genuinely different and both matter:
 *
 *   close()  a clean WebSocket close — a tab closing, a page reload. The server
 *            learns immediately.
 *   kill()   the connection destroyed with no close frame — a phone losing its
 *            radio. THE SERVER HAS NO IDEA. It will not find out until a
 *            heartbeat fails, up to 50 seconds later, and that gap is exactly
 *            where a naive reconnect leaves a duplicate.
 */

import {
  check,
  equal,
  exitWithSummary,
  note,
  openClient,
  section,
  sleep,
  startBlackholeProxy,
  startServer,
} from './harness.mjs'

// A short grace window so expiry can be tested without waiting 45 s a case.
const GRACE_MS = 2500
const server = await startServer({ env: { RESUME_GRACE_MS: String(GRACE_MS) } })
// Clients that need to die SILENTLY connect through here. See the proxy's own
// comment for why terminate() is not good enough.
const proxy = await startBlackholeProxy(server.port)

/** Rows an observer has seen for a given id across all its snapshots. */
function rowsFor(observer, id) {
  return observer
    .of('s')
    .flatMap((s) => s.p)
    .filter((r) => r[0] === id)
}

/** The worst duplication any single snapshot showed: how many rows one person
 *  occupied at once. 1 is correct; 2 is the bug we are hunting. */
function worstDuplication(observer) {
  let worst = 0
  for (const snap of observer.of('s')) {
    const counts = new Map()
    for (const row of snap.p) counts.set(row[0], (counts.get(row[0]) ?? 0) + 1)
    for (const n of counts.values()) worst = Math.max(worst, n)
  }
  return worst
}

try {
  // =========================================================================
  section('A phone whose radio dies mid-walk — SILENTLY, server unaware')
  // =========================================================================
  // The hard case. The connection goes quiet with no FIN and no RST: the server
  // still has an ESTABLISHED socket and still believes Priya is standing there,
  // and will go on believing it for up to two heartbeats. A reconnect during
  // that window is where a duplicate body comes from.
  const observer = await openClient(server.url, { room: 'drop', label: 'obs' })
  observer.hello({ name: 'Observer', appearance: [5, 1, 175], x: 100, z: 100 })
  await observer.waitFor('w')

  let phone = await openClient(proxy.url, { room: 'drop', label: 'phone' })
  phone.hello({ name: 'Priya', appearance: [4, 2, 163], x: 110, z: 100 })
  const firstWelcome = await phone.waitFor('w')
  const originalId = firstWelcome.i
  const firstKey = firstWelcome.k

  // Walk a little, so there is a position worth preserving.
  phone.move(180, 140, 90, 1)
  await sleep(300)
  equal('observer sees the walker before the drop', rowsFor(observer, originalId).length > 0, true)

  observer.clearFrames()
  // Into the tunnel. Nothing is sent, nothing is closed, nobody is told.
  proxy.blackhole()
  await sleep(300)
  equal(
    'the server still believes the dead phone is connected',
    (await server.health()).players,
    2,
  )

  // Reconnect immediately, as a phone that has switched to mobile data does,
  // replaying the resume key and its own idea of where it is standing.
  phone = await openClient(server.url, { room: 'drop', label: 'phone2' })
  phone.hello({ name: 'Priya', appearance: [4, 2, 163], x: 180, z: 140, resumeKey: firstKey })
  const resumedWelcome = await phone.waitFor('w')

  check('the reconnect is accepted', resumedWelcome !== null)
  equal('the server reports it as a resume (d=1)', resumedWelcome.d, 1)
  equal('THE PLAYER KEEPS THEIR ID', resumedWelcome.i, originalId)
  const resumedRecord = resumedWelcome.p.find((p) => p.i === originalId)
  equal('NAME survives the drop', resumedRecord.n, 'Priya')
  equal('AVATAR survives the drop (cloth)', resumedRecord.a[0], 4)
  equal('AVATAR survives the drop (skin)', resumedRecord.a[1], 2)
  equal('AVATAR survives the drop (height)', resumedRecord.a[2], 163)
  equal('POSITION survives the drop (x)', resumedRecord.x, 180)
  equal('POSITION survives the drop (z)', resumedRecord.z, 140)
  check('a fresh resume key is issued', typeof resumedWelcome.k === 'string')
  check('...and it is a different key', resumedWelcome.k !== firstKey)

  await sleep(400)
  // THE WHOLE POINT. In the takeover case nobody else should have seen
  // anything at all: no leave, no join, and never two bodies.
  equal('observer saw NO leave', observer.of('l').length, 0)
  equal('observer saw NO duplicate join', observer.of('j').length, 0)
  equal('observer never saw two bodies for one person', worstDuplication(observer), 1)
  equal(
    'the room holds one player besides the observer',
    (await server.health()).players,
    2,
  )

  // The superseded socket should have been hung up on, not left dangling.
  await sleep(300)
  const metricsAfterTakeover = await server.metrics()
  equal('counted as a takeover resume', metricsAfterTakeover.sessions.resumesTakeover, 1)
  // The superseded socket is asked to close, but its peer is behind the
  // blackhole and will never answer the handshake, so it lingers in CLOSING
  // until the server hangs up on it a second later. Without that second step it
  // would sit there holding a file descriptor until a heartbeat failed.
  await sleep(1300)
  const afterHangup = await server.metrics()
  equal(
    'the superseded socket is hung up on, not left in CLOSING',
    afterHangup.sockets,
    2,
  )
  note('sockets still open', afterHangup.sockets)

  // =========================================================================
  section('A connection RESET (an OS killing a backgrounded tab)')
  // =========================================================================
  // The easy case, kept because it is a different code path: the server learns
  // at once, so everyone else sees a leave and then a join. What must still
  // hold is that there is never a moment with two bodies.
  observer.clearFrames()
  const resetKey = resumedWelcome.k
  phone.move(190, 150, 45, 1)
  await sleep(250)
  phone.kill()
  await sleep(250)
  equal('the reset is noticed immediately', (await server.health()).players, 1)

  phone = await openClient(server.url, { room: 'drop', label: 'phoneReset' })
  phone.hello({ name: 'Priya', appearance: [4, 2, 163], x: 190, z: 150, resumeKey: resetKey })
  const resetWelcome = await phone.waitFor('w')
  equal('resumed after a reset', resetWelcome.d, 1)
  equal('...with the same id', resetWelcome.i, originalId)
  equal('...and the position it had walked to', resetWelcome.p.find((p) => p.i === originalId).x, 190)
  await sleep(400)
  equal('one leave and one join, in that order', observer.of('l').length, 1)
  equal('...exactly one join', observer.of('j').length, 1)
  equal('never two bodies even across a reset', worstDuplication(observer), 1)

  // =========================================================================
  section('A tab that closes cleanly and comes back (graceful close)')
  // =========================================================================
  observer.clearFrames()
  const cleanKey = resetWelcome.k
  phone.move(200, 160, 180, 0)
  await sleep(250)
  phone.close()
  await sleep(250)

  equal('observer is told they left', observer.of('l').length, 1)
  equal('...for the right id', observer.of('l')[0].i, originalId)
  equal('a held record is NOT counted as a player', (await server.health()).players, 1)
  const holding = await server.metrics()
  equal('...but IS counted as holding', holding.holding, 1)

  observer.clearFrames()
  phone = await openClient(server.url, { room: 'drop', label: 'phone3' })
  phone.hello({ name: 'Priya', appearance: [4, 2, 163], x: 200, z: 160, resumeKey: cleanKey })
  const backWelcome = await phone.waitFor('w')
  equal('resumed after a clean close', backWelcome.d, 1)
  equal('still the same id', backWelcome.i, originalId)
  equal('position still theirs', backWelcome.p.find((p) => p.i === originalId).x, 200)

  await sleep(400)
  equal('observer sees exactly one join back', observer.of('j').length, 1)
  equal('...for the same id, not a new one', observer.of('j')[0].p.i, originalId)
  equal('and still never two bodies', worstDuplication(observer), 1)

  // =========================================================================
  section('A key cannot be replayed twice')
  // =========================================================================
  // `cleanKey` has now been spent. A second client offering it must not be
  // handed Priya's identity.
  const thief = await openClient(server.url, { room: 'drop', label: 'thief' })
  thief.hello({ name: 'Thief', resumeKey: cleanKey })
  const thiefWelcome = await thief.waitFor('w')
  equal('a spent key does not resume', thiefWelcome.d, 0)
  check('the thief gets an id of their own', thiefWelcome.i !== originalId)
  thief.close()
  await sleep(200)

  // =========================================================================
  section('Away too long: the grace window expires')
  // =========================================================================
  const expiringKey = backWelcome.k
  observer.clearFrames()
  phone.kill()
  // Wait out the grace window (plus the heartbeat-free margin the tick needs).
  await sleep(GRACE_MS + 700)

  const afterExpiry = await server.metrics()
  equal('the held record is dropped', afterExpiry.holding, 0)
  check('expiry is counted', afterExpiry.sessions.holdsExpired >= 1)

  phone = await openClient(server.url, { room: 'drop', label: 'phone4' })
  phone.hello({ name: 'Priya', appearance: [4, 2, 163], x: 200, z: 160, resumeKey: expiringKey })
  const lateWelcome = await phone.waitFor('w')
  check('an expired key still lets you in', lateWelcome !== null)
  equal('...but as a new player', lateWelcome.d, 0)
  check('...with a new id', lateWelcome.i !== originalId)
  equal(
    '...and back in the SAME ROOM, because the client replays ?room=',
    lateWelcome.r,
    'drop',
  )
  // 0 here means the observer received no snapshots at all while alone, which
  // is correct; what must never happen is 2.
  check(
    'observer never saw a duplicate across the whole episode',
    worstDuplication(observer) <= 1,
    `worst was ${worstDuplication(observer)}`,
  )

  phone.close()
  observer.close()
  await sleep(300)

  // =========================================================================
  section('A held slot is kept in a FULL room')
  // =========================================================================
  // The failure this guards against: your phone sleeps for ten seconds in a
  // room of fifty, someone else takes the last slot, and you come back as a
  // stranger in a different room from your friends.
  const crowd = []
  for (let i = 0; i < 50; i++) {
    const client = await openClient(server.url, { room: 'packed', label: `p${i}` })
    client.hello({ name: `P${i}`, x: i * 10, z: 0 })
    crowd.push(client)
  }
  await Promise.all(crowd.map((c) => c.waitFor('w')))
  const lastWelcome = crowd[49].frames.find((f) => f.t === 'w')
  equal('the room filled to capacity', lastWelcome.p.length, 50)

  const sleeper = crowd[7]
  const sleeperId = sleeper.selfId
  const sleeperKey = sleeper.resumeKey
  sleeper.kill()
  await sleep(300)

  // Someone new tries for the freed-looking slot. It is not free.
  const latecomer = await openClient(server.url, { room: 'packed', label: 'late' })
  latecomer.hello({ name: 'Late', x: 0, z: 0 })
  const lateResult = await latecomer.waitFor('e', 1500)
  check('the latecomer is refused the held slot', lateResult !== null, 'expected a `full` error')
  if (lateResult !== null) equal('...with the `full` code', lateResult.c, 'full')

  // And the sleeper gets their place back.
  const woken = await openClient(server.url, { room: 'packed', label: 'woken' })
  woken.hello({ name: 'P7', x: 70, z: 0, resumeKey: sleeperKey })
  const wokenWelcome = await woken.waitFor('w')
  equal('the sleeper resumes into the packed room', wokenWelcome.d, 1)
  equal('...keeping their id', wokenWelcome.i, sleeperId)

  woken.close()
  latecomer.close()
  for (const client of crowd) client.close()
  await sleep(400)

  const finalMetrics = await server.metrics()
  note('resumes after close', finalMetrics.sessions.resumesAfterClose)
  note('resumes by takeover', finalMetrics.sessions.resumesTakeover)
  note('resumes rejected', finalMetrics.sessions.resumesRejected)
  note('holds expired', finalMetrics.sessions.holdsExpired)
} finally {
  await proxy.stop()
  await server.stop()
}

exitWithSummary()
