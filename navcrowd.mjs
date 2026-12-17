/* Does adding the player's collision world cost the crowd anything? */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const layout = require('./data/marine-drive-layout.json')

const beh = await import('./crowdbundle.mjs')
const f = (v, n = 3) => v.toFixed(n)

const world = beh.createCrowd({ count: 880, centerX: beh.DEFAULT_CENTER[0], centerZ: beh.DEFAULT_CENTER[1], seed: 31122026 })
let active = 0
for (const a of world.agents ?? []) if (a) active += 1
console.log('crowd agents: ' + (world.agents ? world.agents.length : '?'))

const dt = 1 / 60
for (let i = 0; i < 600; i += 1) beh.stepCrowd(world, dt)   // warm
const N = 3000
const t = performance.now()
for (let i = 0; i < N; i += 1) beh.stepCrowd(world, dt)
const ms = (performance.now() - t) / N
console.log('stepCrowd(880 agents) ' + f(ms, 4) + ' ms/frame over ' + N + ' frames')
void layout
