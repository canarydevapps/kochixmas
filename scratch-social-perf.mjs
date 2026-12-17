import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url)
const N = await jiti.import('./src/world/social/nameTags.ts')

const VIEW_W = 1280, VIEW_H = 720, FOV = 38
const f = 1 / Math.tan((FOV * Math.PI) / 360)
const aspect = VIEW_W / VIEW_H
const project = (x, y, z, out) => {
  const w = -(z - 0)
  if (w <= 0.1) return false
  out.x = (f / aspect) * x / w
  out.y = f * (y - 1.7) / w
  out.z = 0.5
  return true
}

const planner = new N.NameTagPlanner()
const out = []

function bench(label, candidates, iterations = 4000) {
  const base = { candidates, count: candidates.length, cameraX: 0, cameraY: 1.7, cameraZ: 0,
    project, viewportWidth: VIEW_W, viewportHeight: VIEW_H }
  for (let i = 0; i < 400; i++) planner.plan(base, out)   // warm the JIT
  const times = new Float64Array(iterations)
  let drawn = 0
  for (let i = 0; i < iterations; i++) {
    const t0 = process.hrtime.bigint()
    drawn = planner.plan(base, out)
    times[i] = Number(process.hrtime.bigint() - t0) / 1e6
  }
  times.sort()
  const p = (q) => times[Math.min(iterations - 1, Math.floor(iterations * q))]
  console.log(
    `${label.padEnd(34)} drawn ${String(drawn).padStart(2)} · ` +
    `median ${p(0.5).toFixed(4)} ms · p99 ${p(0.99).toFixed(4)} ms · max ${times[iterations-1].toFixed(4)} ms`,
  )
}

const mk = (n, place) => Array.from({ length: n }, (_, i) => ({
  id: `p${i}`, name: `player${i % 100}`, ...place(i), priority: 0,
}))

bench('50 in a room (real capacity)', mk(50, (i) => ({ x: (i % 10) * 2 - 10, y: 1.8, z: -4 - Math.floor(i / 10) * 3 })))
bench('880 on a line at 30 m', mk(880, (i) => ({ x: (i - 440) * 0.6, y: 1.8, z: -30 })))
bench('880 packed 0.8 m', mk(880, (i) => ({ x: ((i % 30) - 15) * 0.8, y: 1.8, z: -4 - Math.floor(i / 30) * 0.8 })))
bench('880 all inside tag range', mk(880, (i) => {
  const a = (i / 880) * Math.PI * 2, r = 4 + (i % 40) * 1.0
  return { x: Math.cos(a) * r, y: 1.8, z: -Math.abs(Math.sin(a)) * r - 2 }
}))
bench('880 all far away (all rejected)', mk(880, (i) => ({ x: i, y: 1.8, z: -500 - i })))
bench('5000 candidates (absurd)', mk(5000, (i) => ({ x: ((i % 70) - 35) * 0.8, y: 1.8, z: -4 - Math.floor(i / 70) * 0.8 })))
