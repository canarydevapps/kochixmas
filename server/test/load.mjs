/**
 * LOAD: what actually happens with 50, then 100, real clients.
 *
 *   node test/load.mjs              # 50 and 100, 20 s each
 *   node test/load.mjs 200 30       # 200 clients for 30 s
 *   node test/load.mjs 50 20 1      # force a single client process
 *
 * ===========================================================================
 * WHAT IS BEING MEASURED, AND WHY EACH NUMBER
 * ===========================================================================
 * server CPU      from the server's own process.cpuUsage, as a share of one
 *                 core. The free boxes this can run on have one or two.
 * server RSS      and RSS per player, because a free tier is memory-capped long
 *                 before it is CPU-capped.
 * downstream B/s  per client. This is the one that costs a visitor money and
 *                 the one that decides whether the world works on festival
 *                 mobile data.
 * tick lateness   how far past its due time the 10 Hz broadcast loop ran. THIS
 *                 IS WHAT BREAKS FIRST. The loop is O(players^2) within a room,
 *                 and when it stops fitting in 100 ms every client's
 *                 interpolation buffer starts running dry at once.
 * snapshot gaps   the same thing seen from a client: is 10 Hz actually arriving.
 * round trips     measured with the clock probe, which rides the same path as
 *                 everything else.
 *
 * ===========================================================================
 * HOW THE TEST AVOIDS LYING
 * ===========================================================================
 * The clients live in SEPARATE PROCESSES. A hundred WebSocket clients parsing a
 * hundred snapshot streams on the same thread as the measurement will saturate
 * that thread long before the server notices anything, and the result reads as
 * "the server died at eighty" when the harness died instead. Numbers about the
 * server come only from the server's own /metrics; numbers about the experience
 * come from the client workers, and are marked as possibly harness-bound.
 *
 * Every client is placed inside ONE 80 m neighbourhood and kept walking. That is
 * the worst case for interest management and exactly what the Parade Ground
 * looks like at midnight; a crowd spread over the whole 1700 m world would
 * flatter the server by letting the interest filter discard almost everything.
 */

import { fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

import { check, exitWithSummary, note, section, sleep, startServer } from './harness.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const WORKER = resolve(HERE, 'load-worker.mjs')

const totalsArg = process.argv[2]
const TOTALS = totalsArg === undefined ? [50, 100] : [Number(totalsArg)]
const DURATION_S = Number(process.argv[3] ?? 20)
const FORCED_WORKERS = process.argv[4] === undefined ? null : Number(process.argv[4])

/** Keep each worker to a manageable number of sockets so the harness is never
 *  the bottleneck. 25 per process is comfortable. */
function workerCountFor(total) {
  if (FORCED_WORKERS !== null) return FORCED_WORKERS
  return Math.max(1, Math.min(8, Math.ceil(total / 25)))
}

async function runScenario(total, roomsExpected, mode = 'walk') {
  section(`=== ${total} clients, ${DURATION_S}s, crowd ${mode}ing ===`)

  // ROOM_CAPACITY is 50, so clients beyond that spill into further rooms. Left
  // unnamed on purpose: that spill is the real behaviour on the night, and it
  // is also what keeps the cost linear — the quadratic term is bounded by the
  // room, not by the crowd.
  const server = await startServer()
  const workerCount = workerCountFor(total)
  const perWorker = Math.ceil(total / workerCount)
  const workers = []

  try {
    let started = 0
    for (let w = 0; w < workerCount; w++) {
      const count = Math.min(perWorker, total - started)
      if (count <= 0) break
      const child = fork(WORKER, [
        JSON.stringify({
          url: server.url,
          // Unnamed rooms: let the server pack them as it would on the night.
          room: '',
          count,
          startIndex: started,
          moveHz: 10,
          spreadMetres: 60,
          mode,
        }),
        ],
        { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] },
      )
      started += count
      workers.push(child)
      await new Promise((done) => child.once('message', done))
    }

    // Let everyone connect, then measure only the steady state: connection
    // storms and steady running are different problems and mixing them hides
    // both.
    await sleep(3000)
    const baseline = await server.metrics()
    const baselineAt = Date.now()
    note('connected at steady state', `${baseline.players} players in ${baseline.rooms} rooms`)

    await sleep(DURATION_S * 1000)

    const after = await server.metrics()
    const windowS = (Date.now() - baselineAt) / 1000

    const reports = await Promise.all(
      workers.map(
        (child) =>
          new Promise((done) => {
            child.once('message', done)
            child.send('report')
          }),
      ),
    )

    const client = reports.reduce(
      (acc, r) => ({
        connected: acc.connected + r.connected,
        welcomed: acc.welcomed + r.welcomed,
        failed: acc.failed + r.failed,
        closedEarly: acc.closedEarly + r.closedEarly,
        framesIn: acc.framesIn + r.framesIn,
        bytesIn: acc.bytesIn + r.bytesIn,
        snapshots: acc.snapshots + r.snapshots,
        snapshotRows: acc.snapshotRows + r.snapshotRows,
        movesSent: acc.movesSent + r.movesSent,
        gapMax: Math.max(acc.gapMax, r.gapMax),
        avgGap: acc.avgGap + r.avgGapMs * r.gapCount,
        gapCount: acc.gapCount + r.gapCount,
        rttMin: Math.min(acc.rttMin, r.rttMin || Infinity),
        rttMedian: Math.max(acc.rttMedian, r.rttMedian),
        rttP95: Math.max(acc.rttP95, r.rttP95),
        rttMax: Math.max(acc.rttMax, r.rttMax),
        errors: [...acc.errors, ...r.errors],
      }),
      {
        connected: 0, welcomed: 0, failed: 0, closedEarly: 0, framesIn: 0, bytesIn: 0,
        snapshots: 0, snapshotRows: 0, movesSent: 0, gapMax: 0, avgGap: 0, gapCount: 0,
        rttMin: Infinity, rttMedian: 0, rttP95: 0, rttMax: 0, errors: [],
      },
    )

    // ---- server-side, trustworthy ----------------------------------------
    const deltaBytesOut = after.traffic.bytesOut - baseline.traffic.bytesOut
    const deltaFramesOut = after.traffic.framesOut - baseline.traffic.framesOut
    const deltaFramesIn = after.traffic.framesIn - baseline.traffic.framesIn
    const players = after.players

    console.log('\n  -- server (its own measurements) --')
    note('players', players)
    note('rooms', after.rooms)
    note('CPU, share of one core', after.cpu.cores.toFixed(3))
    note('RSS', `${after.memory.rssMb} MB`)
    note('RSS per player', `${after.memory.rssKbPerPlayer} KB`)
    note('heap used', `${after.memory.heapUsedMb} MB`)
    note('frames out/s', Math.round(deltaFramesOut / windowS))
    note('frames in/s', Math.round(deltaFramesIn / windowS))
    note(
      'DOWNSTREAM per client',
      `${Math.round(deltaBytesOut / windowS / Math.max(1, players))} B/s ` +
        `(${((deltaBytesOut / windowS / Math.max(1, players) * 3600) / 1048576).toFixed(1)} MB/hour)`,
    )
    note(
      'UPSTREAM per client',
      `${Math.round((after.traffic.bytesIn - baseline.traffic.bytesIn) / windowS / Math.max(1, players))} B/s`,
    )
    note('total downstream', `${(deltaBytesOut / windowS / 1024).toFixed(1)} KB/s`)
    note('tick achieved Hz', after.tick.achievedHz)
    note('tick work, avg / max', `${after.tick.avgWorkMs} / ${after.tick.maxWorkMs} ms`)
    note('TICK LATENESS, avg / max', `${after.tick.avgLatenessMs} / ${after.tick.maxLatenessMs} ms`)
    note('tick overruns (> one whole period late)', after.tick.overruns)
    note('upgrades rejected', after.sessions.rejectedUpgrades)
    note('rate-limit closures', after.sessions.rateClosures)

    console.log('\n  -- clients (may be harness-bound, read with care) --')
    note('welcomed', `${client.welcomed} of ${total}`)
    note('socket errors', client.failed)
    note('closed early', client.closedEarly)
    note('snapshot gap avg / max', `${(client.avgGap / Math.max(1, client.gapCount)).toFixed(1)} / ${client.gapMax} ms`)
    note('rows per snapshot', (client.snapshotRows / Math.max(1, client.snapshots)).toFixed(1))
    note(
      'round trip min / median / p95 / max',
      `${client.rttMin === Infinity ? '-' : client.rttMin} / ${client.rttMedian} / ${client.rttP95} / ${client.rttMax} ms`,
    )
    if (client.errors.length > 0) note('errors seen', client.errors.slice(0, 5).join(', '))

    // ---- the assertions that matter --------------------------------------
    console.log('')
    check(
      `all ${total} clients got into a room`,
      client.welcomed === total,
      `${client.welcomed} welcomed`,
    )
    check('nobody was dropped mid-run', client.closedEarly === 0, `${client.closedEarly} closed`)
    check('no rate-limit closures', after.sessions.rateClosures === 0)
    check(
      'the broadcast loop kept up (mean lateness under 20 ms)',
      after.tick.avgLatenessMs < 20,
      `${after.tick.avgLatenessMs} ms`,
    )
    check(
      'no tick was more than a whole period late',
      after.tick.overruns === 0,
      `${after.tick.overruns} overruns, worst ${after.tick.maxLatenessMs} ms late`,
    )
    check(
      'broadcast rate held at ~10 Hz',
      after.tick.achievedHz > 9,
      `${after.tick.achievedHz} Hz`,
    )
    check(
      'downstream stays under 4 KB/s per client',
      deltaBytesOut / windowS / Math.max(1, players) < 4096,
      `${Math.round(deltaBytesOut / windowS / Math.max(1, players))} B/s`,
    )
    check(
      'server CPU under half a core',
      after.cpu.cores < 0.5,
      `${after.cpu.cores} cores`,
    )
    check(
      'rooms packed as expected',
      after.rooms === roomsExpected,
      `${after.rooms} rooms for ${players} players`,
    )

    return { after, client, windowS, deltaBytesOut, players }
  } finally {
    for (const child of workers) {
      child.send('stop')
    }
    await sleep(600)
    for (const child of workers) child.kill('SIGKILL')
    await server.stop()
  }
}

const results = []
for (const total of TOTALS) {
  const rooms = Math.max(1, Math.ceil(total / 50))
  results.push([`${total} walking`, await runScenario(total, rooms, 'walk')])
  await sleep(500)
  results.push([`${total} standing`, await runScenario(total, rooms, 'stand')])
  await sleep(500)
}

section('=== summary ===')
for (const [total, result] of results) {
  console.log(
    `  ${String(total).padStart(13)}: ` +
      `cpu ${result.after.cpu.cores.toFixed(3)} cores, ` +
      `rss ${result.after.memory.rssMb} MB, ` +
      `${Math.round(result.deltaBytesOut / result.windowS / Math.max(1, result.players))} B/s per client, ` +
      `tick lateness avg ${result.after.tick.avgLatenessMs} ms / max ${result.after.tick.maxLatenessMs} ms, ` +
      `${result.after.tick.overruns} overruns`,
  )
}

exitWithSummary()
