/**
 * THE WIRE FORMAT, WRITTEN DOWN AND ENFORCED.
 *
 * This file exists because the format was once documented from memory and the
 * memory was wrong — positions were taken for metres when they are decimetres,
 * the player's name was looked for in the wrong place, and the client's decoded
 * union was described by the wrong key. Prose in a header comment cannot stop
 * that happening again. A test that reads bytes off a real socket can.
 *
 * ===========================================================================
 * THE CONTRACT  (asserted below, not merely believed)
 * ===========================================================================
 *
 * UNITS
 *   Positions are DECIMETRES (0.1 m) as integers, in BOTH directions, in EVERY
 *   message that carries a position. 1500 on the wire is 150 metres.
 *   Yaw is WHOLE DEGREES, 0..359 — not radians.
 *   Timestamps are milliseconds since the epoch, from the SERVER's clock.
 *
 * CLIENT -> SERVER
 *   hello {t:'h', n:name, a:[cloth,skin,heightCm], v:3, x:dm, z:dm, k?:resumeKey,
 *          f?:personId}
 *   move  {t:'m', x:dm, z:dm, y:deg, s:state}
 *   ping  {t:'p', c:clientTimeMs}
 *   voice {t:'v', p:{to, type, ...}}
 *
 * SERVER -> CLIENT
 *   welcome {t:'w', i:yourId, r:roomId, c:capacity, p:[record,...],
 *                   k:resumeKey, d:0|1}
 *   pong    {t:'q', c:echoedClientTime, n:serverTimeMs}
 *   join    {t:'j', p:record}
 *   leave   {t:'l', i:id}
 *   snap    {t:'s', n:serverTimeMs, p:[[id, xDm, zDm, yawDeg, state], ...]}
 *   keep    {t:'k', n:serverTimeMs, c:livePlayerCount}
 *   error   {t:'e', c:code, m:text}
 *   voice   {t:'v', p:signal}
 *
 *   record  {i:id, n:NAME, a:[cloth,skin,heightCm], x:dm, z:dm, y:deg, s:state,
 *            f?:personId}
 *           `f` is the real person the player chose: one of PERSON_IDS, and
 *           ABSENT (not null) for a player who sent none or sent nonsense.
 *           >>> THE NAME IS `n` ON THE RECORD, reached as `m.p.n` on a join and
 *               `m.p[i].n` in a welcome roster. Not `name`, not `payload.name`.
 *
 * SNAPSHOT ROWS ARE ARRAYS, not objects, in a fixed order:
 *   [id, x, z, yaw, state]
 * A snapshot NEVER contains the receiver's own row: the client knows where it
 * is, and echoing it back would fight local prediction.
 *
 * CLIENT-SIDE DECODE (src/net/protocol.ts)
 *   decodeServerMessage() returns a union discriminated on `kind`:
 *     'welcome' | 'pong' | 'join' | 'leave' | 'snapshot' | 'keepalive'
 *     | 'error' | 'voice'
 *   >>> THE DISCRIMINATOR IS `kind`. Not `type`, and NOT `payload.type`.
 *   It also converts units on the way in: positions come out in METRES and yaw
 *   in RADIANS. Decimetres and degrees exist on the wire and nowhere above it.
 *
 * HTTP
 *   GET /healthz  -> {ok, protocol, rooms, players, uptime}
 *   GET /time?c=  -> {c:echo, n:serverTimeMs}      (clock sync without a socket)
 *   GET /metrics  -> counters; see server/index.mjs
 */

import { createJiti } from 'jiti'

import {
  check,
  equal,
  exitWithSummary,
  note,
  openClient,
  section,
  sleep,
  startServer,
} from './harness.mjs'

// The REAL client codec, the one the browser ships. Everything above asserts
// what the server puts on the wire; this asserts that the client agrees about
// it, which is the half that was actually got wrong last time.
const jiti = createJiti(import.meta.url)
const clientProtocol = await jiti.import('../../src/net/protocol.ts')

const server = await startServer()

try {
  // -------------------------------------------------------------------------
  section('hello / welcome')
  // -------------------------------------------------------------------------
  const a = await openClient(server.url, { room: 'contract', label: 'A' })
  // 1500 dm = 150 m. Were these metres, 1500/2000 would be outside WORLD_BOUNDS
  // and the move would be rejected outright — which is how the unit was
  // originally got wrong without anything appearing to break.
  a.hello({ name: 'Alpha<script>', appearance: [3, 2, 181], x: 1500, z: 2000 })
  const welcome = await a.waitFor('w')
  check('welcome arrives', welcome !== null)
  equal("welcome type tag is 'w'", welcome.t, 'w')
  equal('welcome carries your id at `i`', typeof welcome.i, 'string')
  equal('welcome carries the room id at `r`', welcome.r, 'contract')
  equal('welcome carries capacity at `c`', welcome.c, 50)
  check('welcome roster is an array at `p`', Array.isArray(welcome.p))
  equal('roster includes the joiner', welcome.p.length, 1)

  const record = welcome.p[0]
  equal('RECORD: name lives at `n`', record.n, 'Alphascript')
  check('RECORD: name sanitised (angle brackets stripped)', !record.n.includes('<'))
  equal('RECORD: id at `i`', record.i, welcome.i)
  check('RECORD: appearance is an array at `a`', Array.isArray(record.a))
  equal('RECORD: height passed through in centimetres', record.a[2], 181)
  equal('UNITS: hello x comes back as decimetres, unchanged', record.x, 1500)
  equal('UNITS: hello z comes back as decimetres, unchanged', record.z, 2000)
  equal('RECORD: yaw in whole degrees at `y`', record.y, 0)
  equal('RECORD: state at `s`', record.s, 0)
  check('RESUME: welcome issues a key at `k`', typeof welcome.k === 'string')
  equal('RESUME: the key is a uuid', welcome.k.length, 36)
  equal('RESUME: a fresh join reports d=0', welcome.d, 0)

  // -------------------------------------------------------------------------
  section('ping / pong (clock sync over the socket)')
  // -------------------------------------------------------------------------
  const sentAt = Date.now()
  a.ping(sentAt)
  const pong = await a.waitFor('q')
  const receivedAt = Date.now()
  check('pong arrives', pong !== null)
  equal("pong type tag is 'q'", pong.t, 'q')
  equal('pong echoes the client stamp verbatim at `c`', pong.c, sentAt)
  check('pong carries the server clock at `n`', typeof pong.n === 'number' && pong.n > 0)
  check(
    'server clock is plausibly now (same machine, so within 5 s)',
    Math.abs(pong.n - receivedAt) < 5000,
    `server said ${pong.n}, we read ${receivedAt}`,
  )

  // A ping BEFORE hello must be answered: the countdown is read on the entry
  // screen, before anyone has chosen a name.
  const early = await openClient(server.url, { label: 'early' })
  early.ping(Date.now())
  check('a ping is answered before hello', (await early.waitFor('q', 2000)) !== null)
  early.close()

  // -------------------------------------------------------------------------
  section('clock sync over HTTP (no socket at all)')
  // -------------------------------------------------------------------------
  const httpSent = Date.now()
  const timeRes = await fetch(`${server.http}/time?c=${httpSent}`)
  const httpBody = await timeRes.json()
  check('/time responds', timeRes.ok)
  equal('/time echoes the client stamp at `c`', httpBody.c, httpSent)
  check('/time carries the server clock at `n`', typeof httpBody.n === 'number')
  equal(
    '/time is readable cross-origin (the world is served elsewhere)',
    timeRes.headers.get('access-control-allow-origin'),
    '*',
  )
  equal('/time is never cached', timeRes.headers.get('cache-control'), 'no-store')

  // -------------------------------------------------------------------------
  section('join / snapshot / leave')
  // -------------------------------------------------------------------------
  a.clearFrames()
  const b = await openClient(server.url, { room: 'contract', label: 'B' })
  b.hello({ name: 'Bravo', appearance: [1, 1, 160], x: 1520, z: 2010 })
  await b.waitFor('w')

  const join = await a.waitFor('j')
  check('an existing player is told about the new one', join !== null)
  equal("join type tag is 'j'", join.t, 'j')
  equal('JOIN RECORD: the name is at `p.n`', join.p.n, 'Bravo')
  equal('JOIN RECORD: position in decimetres', join.p.x, 1520)

  b.move(1530, 2020, 90, 1)
  await sleep(250)

  const snaps = b.of('s')
  check('snapshots are flowing', snaps.length > 0)
  const snap = snaps[snaps.length - 1]
  equal("snapshot type tag is 's'", snap.t, 's')
  check('snapshot carries server time at `n`', typeof snap.n === 'number')
  check('snapshot rows are at `p`', Array.isArray(snap.p))
  const row = snap.p[0]
  check('ROW IS AN ARRAY, not an object', Array.isArray(row))
  equal('ROW[0] is the id', row[0], a.selfId)
  equal('ROW[1] is x in decimetres', row[1], 1500)
  equal('ROW[2] is z in decimetres', row[2], 2000)
  equal('ROW[3] is yaw in whole degrees', row[3], 0)
  equal('ROW[4] is the state code', row[4], 0)
  check(
    'a snapshot never contains the receiver',
    snaps.every((s) => s.p.every((r) => r[0] !== b.selfId)),
  )

  const aSnaps = a.of('s')
  const aLatest = aSnaps[aSnaps.length - 1]
  equal("the mover's position reaches the other client, in decimetres", aLatest.p[0][1], 1530)
  equal("the mover's yaw reaches the other client, in degrees", aLatest.p[0][3], 90)
  equal("the mover's state reaches the other client", aLatest.p[0][4], 1)

  a.clearFrames()
  b.close()
  const leave = await a.waitFor('l')
  check('a departure is announced', leave !== null)
  equal("leave type tag is 'l'", leave.t, 'l')
  equal('leave carries the id at `i`', leave.i, b.selfId)

  // -------------------------------------------------------------------------
  section('keepalive when alone')
  // -------------------------------------------------------------------------
  a.clearFrames()
  await sleep(1800)
  const keep = a.of('k')
  check('a lone player still hears from the server', keep.length > 0)
  equal("keepalive type tag is 'k'", keep[0].t, 'k')
  check('keepalive carries server time at `n`', typeof keep[0].n === 'number')
  equal('keepalive carries the LIVE player count at `c`', keep[0].c, 1)

  // -------------------------------------------------------------------------
  section('a motionless player is still heard from')
  // -------------------------------------------------------------------------
  // Unchanged rows are not resent (see FORCED_REFRESH_MS in protocol.mjs), and
  // the client prunes any track it has not heard about for 3 seconds. A crowd
  // standing still watching the effigy must therefore still be refreshed, or
  // fifty people would quietly vanish from each other at exactly the wrong
  // moment. This is the test that keeps that bargain honest.
  const stander = await openClient(server.url, { room: 'still', label: 'stander' })
  stander.hello({ name: 'Still', x: 500, z: 500 })
  await stander.waitFor('w')
  const watcher = await openClient(server.url, { room: 'still', label: 'watcher' })
  watcher.hello({ name: 'Watcher', x: 505, z: 500 })
  await watcher.waitFor('w')

  // Stand perfectly still, but keep publishing at 10 Hz as a real client does.
  const standTimer = setInterval(() => stander.move(500, 500, 0, 0), 100)
  await sleep(600)
  watcher.clearFrames()
  await sleep(4000) // longer than the client's 3 s stale cutoff
  clearInterval(standTimer)

  const standRows = watcher
    .of('s')
    .flatMap((snap) => snap.p.filter((row) => row[0] === stander.selfId))
  check(
    'a motionless player keeps being refreshed',
    standRows.length >= 2,
    `only ${standRows.length} rows in 4 s — they would be pruned as stale`,
  )
  // And the traffic really is suppressed: ~0.8 refreshes a second, not 10.
  check(
    '...but not resent ten times a second',
    standRows.length < 20,
    `${standRows.length} rows in 4 s — suppression is not working`,
  )
  note('rows for a motionless player over 4 s', standRows.length)

  // The longest gap must stay inside the client's 3 s stale window.
  const standSnapshots = watcher
    .of('s')
    .filter((snap) => snap.p.some((row) => row[0] === stander.selfId))
  let worstGap = 0
  for (let i = 1; i < standSnapshots.length; i++) {
    worstGap = Math.max(worstGap, standSnapshots[i].n - standSnapshots[i - 1].n)
  }
  check(
    'the longest refresh gap stays well inside the 3 s stale cutoff',
    worstGap < 2000,
    `worst gap was ${worstGap} ms`,
  )
  note('worst refresh gap', `${worstGap} ms`)
  stander.close()
  watcher.close()
  await sleep(200)

  // -------------------------------------------------------------------------
  section('data off a public socket')
  // -------------------------------------------------------------------------
  a.clearFrames()
  a.move(99_999_999, 99_999_999, 0, 1)
  a.send({ t: 'm', x: 'banana', z: null, y: {}, s: 'nope' })
  a.send({ t: 'zzz-from-a-newer-build' })
  a.send('not json at all')
  await sleep(300)
  const afterGarbage = await server.health()
  equal('garbage frames do not take the session down', afterGarbage.players, 1)

  const extreme = await openClient(server.url, { room: 'contract', label: 'extreme' })
  extreme.hello({ name: 'a'.repeat(200), appearance: [999, -5, 9999], x: 0, z: 0 })
  const extremeWelcome = await extreme.waitFor('w')
  const mine = extremeWelcome.p.find((p) => p.i === extremeWelcome.i)
  equal('name capped at 16 characters', mine.n.length, 16)
  check('appearance indices clamped', mine.a[0] <= 31 && mine.a[1] >= 0, JSON.stringify(mine.a))
  check('height clamped to a human range', mine.a[2] >= 140 && mine.a[2] <= 200, `got ${mine.a[2]}`)
  extreme.close()

  // A forged resume key must be refused, not honoured.
  const forger = await openClient(server.url, { room: 'contract', label: 'forger' })
  forger.hello({ name: 'Forger', resumeKey: '00000000-0000-0000-0000-000000000000' })
  const forgedWelcome = await forger.waitFor('w')
  check('an unknown resume key still lets you in', forgedWelcome !== null)
  equal('...but as a NEW player, not a resumed one', forgedWelcome.d, 0)
  check('...with an id of its own', forgedWelcome.i !== a.selfId)
  forger.close()

  const malformed = await openClient(server.url, { room: 'contract', label: 'malformed' })
  malformed.hello({ name: 'Malformed', resumeKey: 'not-a-uuid-at-all' })
  const malformedWelcome = await malformed.waitFor('w')
  check('a malformed resume key is ignored rather than fatal', malformedWelcome !== null)
  equal('...and yields a fresh player', malformedWelcome.d, 0)
  malformed.close()

  // -------------------------------------------------------------------------
  section('the chosen figure (`f`)')
  // -------------------------------------------------------------------------
  // The harness's own hello() is a v2 client: it sends no `f` at all. `a` was
  // opened with it, so `a` is the OLD CLIENT in this room for what follows.
  a.clearFrames()
  const chooser = await openClient(server.url, { room: 'contract', label: 'chooser' })
  chooser.send({ t: 'h', n: 'Chooser', a: [1, 1, 174], v: 3, x: 1500, z: 2000, f: 'male-09' })
  const chooserWelcome = await chooser.waitFor('w')
  check('a hello that names a figure is welcomed', chooserWelcome !== null)
  const chooserRecord = chooserWelcome.p.find((p) => p.i === chooserWelcome.i)
  equal('RECORD: the chosen figure is relayed at `f`', chooserRecord.f, 'male-09')

  await sleep(150)
  const chooserJoin = a.of('j').find((frame) => frame.p.i === chooserWelcome.i)
  equal('...and announced to everyone already here', chooserJoin?.p?.f, 'male-09')
  const oldClientRecord = chooserWelcome.p.find((p) => p.i === a.selfId)
  check('an older client is in the same roster', oldClientRecord !== undefined)
  check(
    'OLD CLIENT: its record carries no `f` key at all',
    oldClientRecord !== undefined && !('f' in oldClientRecord),
    JSON.stringify(oldClientRecord),
  )
  const decodedChooser = clientProtocol.decodeServerMessage(JSON.stringify(chooserJoin))
  equal('the client decodes the figure', decodedChooser.player.person, 'male-09')
  const decodedOld = clientProtocol.decodeServerMessage(
    JSON.stringify({ t: 'j', p: oldClientRecord }),
  )
  equal('the client decodes an older client as "no figure"', decodedOld.player.person, null)

  // Whatever else arrives where a figure id belongs is dropped at the door, and
  // the player still gets in.
  const junk = ['male-99', '', 7, null, ['male-09'], { id: 'male-09' }, '__proto__', 'x'.repeat(300)]
  for (const value of junk) {
    const liar = await openClient(server.url, { room: 'contract', label: 'liar' })
    liar.send({ t: 'h', n: 'Liar', a: [1, 1, 170], v: 3, x: 0, z: 0, f: value })
    const liarWelcome = await liar.waitFor('w')
    const liarRecord = liarWelcome?.p.find((p) => p.i === liarWelcome.i)
    check(
      `an unknown figure (${JSON.stringify(value).slice(0, 24)}) is not relayed`,
      liarRecord !== undefined && !('f' in liarRecord),
      JSON.stringify(liarRecord),
    )
    liar.close()
  }

  // The emote codes added with it survive the relay.
  chooser.clearFrames()
  a.move(1500, 2000, 0, 4)
  await sleep(450)
  const waveRow = chooser
    .of('s')
    .flatMap((frame) => frame.p)
    .find((row) => row[0] === a.selfId)
  equal('a WAVE pose code is relayed as sent', waveRow?.[4], 4)
  chooser.close()
  await sleep(200)

  // -------------------------------------------------------------------------
  section('interest management')
  // -------------------------------------------------------------------------
  // INTEREST_RADIUS is 80 m. Two players 300 m apart know OF each other (the
  // roster is room-wide, so name tags and counts stay right) but do not receive
  // each other's movement.
  const near = await openClient(server.url, { room: 'interest', label: 'near' })
  near.hello({ name: 'Near', x: 0, z: 0 })
  await near.waitFor('w')
  const far = await openClient(server.url, { room: 'interest', label: 'far' })
  far.hello({ name: 'Far', x: 3000, z: 0 }) // 300 m away
  const farWelcome = await far.waitFor('w')
  equal('identity is room-wide: the roster holds both', farWelcome.p.length, 2)
  near.clearFrames()
  near.move(0, 0, 0, 1)
  far.move(3000, 0, 0, 1)
  await sleep(400)
  const nearRows = near.of('s').flatMap((s) => s.p)
  check(
    'movement 300 m away is not relayed',
    nearRows.length === 0,
    `got ${nearRows.length} rows for someone outside the 80 m radius`,
  )
  // And moving back into range restores it, so the filter is not one-way.
  far.move(100, 0, 0, 1) // 10 m away
  await sleep(400)
  check(
    'movement inside the radius IS relayed',
    near.of('s').flatMap((s) => s.p).length > 0,
  )
  near.close()
  far.close()

  // -------------------------------------------------------------------------
  section('the real client codec, against the real server')
  // -------------------------------------------------------------------------
  // src/net/protocol.ts and server/protocol.mjs are deliberate duplicates (the
  // server has no build step). Duplicates drift. This is the test that catches
  // it: the client's own encoder talks to the server, and the client's own
  // decoder reads what comes back.
  const codecClient = await openClient(server.url, { room: 'codec', label: 'codec' })
  // 212.7 m east, 455.3 m north — deliberately not round, so a factor-of-ten
  // unit error cannot pass by luck.
  codecClient.send(
    JSON.parse(clientProtocol.encodeHello('Meera', [2, 3, 168], 212.7, 455.3, null)),
  )
  const rawWelcome = await codecClient.waitFor('w')
  check('the client encoder produces a hello the server accepts', rawWelcome !== null)

  const decodedWelcome = clientProtocol.decodeServerMessage(JSON.stringify(rawWelcome))
  check('the client decoder reads the welcome', decodedWelcome !== null)
  equal('THE DISCRIMINATOR IS `kind`', decodedWelcome.kind, 'welcome')
  check('...and there is no `type` field pretending to be it', !('type' in decodedWelcome))
  equal('the name survives the round trip', decodedWelcome.players[0].name, 'Meera')
  equal('the avatar survives the round trip', decodedWelcome.players[0].appearance[2], 168)
  // The client sends metres, the wire carries decimetres, the client reads
  // metres back. A factor of ten anywhere in that chain shows up here.
  check(
    'UNITS: metres in, metres out, decimetres only on the wire',
    Math.abs(decodedWelcome.players[0].x - 212.7) < 0.05 &&
      Math.abs(decodedWelcome.players[0].z - 455.3) < 0.05,
    `got x=${decodedWelcome.players[0].x}, z=${decodedWelcome.players[0].z}`,
  )
  equal('the wire really did carry decimetres', rawWelcome.p[0].x, 2127)
  check('the client reads the resume key', typeof decodedWelcome.resumeKey === 'string')
  equal('...and knows this was not a resume', decodedWelcome.resumed, false)

  // Movement: the client's own encoder, and radians <-> degrees.
  codecClient.clearFrames()
  const witness = await openClient(server.url, { room: 'codec', label: 'witness' })
  witness.hello({ name: 'Witness', x: 2130, z: 4555 })
  await witness.waitFor('w')
  witness.clearFrames()
  codecClient.send(
    JSON.parse(clientProtocol.encodeMove(213.4, 456.1, Math.PI / 2, clientProtocol.STATE.RUN)),
  )
  await sleep(300)
  const rawSnap = witness.of('s').pop()
  check('the client encoder produces a move the server relays', rawSnap !== undefined)
  equal('yaw went out as whole degrees', rawSnap.p[0][3], 90)
  const decodedSnap = clientProtocol.decodeServerMessage(JSON.stringify(rawSnap))
  equal("snapshot decodes to kind 'snapshot'", decodedSnap.kind, 'snapshot')
  equal('row 0 is the id', decodedSnap.rows[0][0], codecClient.selfId)
  // Rows stay quantised in the decoded union — useRoom dequantises per row in
  // the hot path, so this is the one place units are still decimetres above the
  // socket, and it is worth pinning down.
  equal('decoded rows are still decimetres', decodedSnap.rows[0][1], 2134)
  equal('decoded rows carry the state code', decodedSnap.rows[0][4], clientProtocol.STATE.RUN)
  check(
    'dequantPos turns a row back into metres',
    Math.abs(clientProtocol.dequantPos(decodedSnap.rows[0][1]) - 213.4) < 0.05,
  )
  check(
    'dequantYaw turns a row back into radians',
    Math.abs(clientProtocol.dequantYaw(decodedSnap.rows[0][3]) - Math.PI / 2) < 0.01,
  )

  // Ping/pong through the client's own encoder.
  codecClient.clearFrames()
  const pingAt = Date.now()
  codecClient.send(JSON.parse(clientProtocol.encodePing(pingAt)))
  const rawPong = await codecClient.waitFor('q')
  const decodedPong = clientProtocol.decodeServerMessage(JSON.stringify(rawPong))
  equal("pong decodes to kind 'pong'", decodedPong.kind, 'pong')
  equal('...echoing our own stamp', decodedPong.clientTime, pingAt)
  check('...and carrying the server clock', decodedPong.serverTime > 0)

  equal(
    'both halves agree on the protocol version',
    clientProtocol.PROTOCOL_VERSION,
    (await server.health()).protocol,
  )
  equal('both halves agree on room capacity', clientProtocol.ROOM_CAPACITY, rawWelcome.c)
  codecClient.close()
  witness.close()
  await sleep(200)

  a.close()
  await sleep(250)

  const metrics = await server.metrics()
  equal('server reports protocol v3', metrics.protocol, 3)
  note('pings answered', metrics.sessions.pings)
  note('bytes out', metrics.traffic.bytesOut)
} finally {
  await server.stop()
}

exitWithSummary()
