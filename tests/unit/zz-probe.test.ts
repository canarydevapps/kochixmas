import { it } from 'vitest'
import {
  EQUIPMENT, BENCHES, CANOPIES, LAMPS, ENTRANCES, PATHS, PATH_ROUTES,
  isInsidePark, distanceToFort, GATE, APPROACH_PATHS, hedgeRuns,
  PARK_CORNERS, WALKWAY_SPINE, CANAL_WALK, PARK_CORNER,
} from '../../src/world/veli/park/site'
import { distanceToOutline } from '../../src/world/veli/park/outline'

it('measure', () => {
  const rep = (what: string, x: number, z: number) =>
    `${what} (${x.toFixed(1)},${z.toFixed(1)}) ${isInsidePark(x, z) ? 'in' : 'OUT'} d=${distanceToOutline(x, z).toFixed(2)}`
  console.log('EQUIPMENT\n' + EQUIPMENT.map((p) => rep(p.id, p.x, p.z)).join('\n'))
  console.log('BENCHES\n' + BENCHES.map((b) => rep(b.id, b.x, b.z)).join('\n'))
  console.log('CANOPIES\n' + CANOPIES.map((c) => rep(c.id, c.x, c.z) + ` r=${c.radius}`).join('\n'))
  console.log('LAMPS\n' + LAMPS.map((l, i) => rep(`L${i}@${l.height}`, l.x, l.z)).join('\n'))
  console.log('ENTRANCES\n' + ENTRANCES.map((e) => rep(e.id, e.x, e.z) + ` into=${e.into.toFixed(2)} step2=${isInsidePark(e.x + Math.cos(e.into) * 2, e.z + Math.sin(e.into) * 2)}`).join('\n'))
  console.log('ROUTES ' + PATH_ROUTES.length + ' runs ' + PATHS.length)
  PATH_ROUTES.forEach((r, i) => {
    console.log(`route ${i} w=${r.width} ` + r.line.map((p) => `(${p[0].toFixed(1)},${p[1].toFixed(1)})${isInsidePark(p[0], p[1]) ? '' : 'OUT'}`).join(' '))
  })
  // fort clearance along routes
  let worst = Infinity, at = ''
  for (const r of PATH_ROUTES) {
    for (let i = 0; i + 1 < r.line.length; i++) {
      const [ax, az] = r.line[i], [bx, bz] = r.line[i + 1]
      const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5)
      for (let k = 0; k <= n; k++) {
        const x = ax + (bx - ax) * k / n, z = az + (bz - az) * k / n
        const d = distanceToFort(x, z)
        if (d < worst) { worst = d; at = `(${x.toFixed(1)},${z.toFixed(1)})` }
      }
    }
  }
  console.log('worst route-to-fort', worst.toFixed(2), at)
  console.log('GATE at', GATE.at, 'approach', APPROACH_PATHS.map((r) => `${r.from}->${r.to}`).join(' | '))
  const runs = hedgeRuns()
  let planted = 0
  for (const r of runs) planted += Math.hypot(r.to[0] - r.from[0], r.to[1] - r.from[1])
  let per = 0
  for (let i = 0; i < PARK_CORNERS.length; i++) {
    const a = PARK_CORNERS[i], b = PARK_CORNERS[(i + 1) % PARK_CORNERS.length]
    per += Math.hypot(b[0] - a[0], b[1] - a[1])
  }
  console.log(`hedge ${runs.length} runs, ${planted.toFixed(0)}/${per.toFixed(0)} = ${(planted / per).toFixed(2)}`)
  console.log('spine', WALKWAY_SPINE.map((p) => `(${p[0].toFixed(1)},${p[1].toFixed(1)})`).join(' '))
  console.log('canalwalk', CANAL_WALK.map((p) => `(${p[0].toFixed(1)},${p[1].toFixed(1)})`).join(' '), 'corner', PARK_CORNER)
})
