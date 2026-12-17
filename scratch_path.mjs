import { createJiti } from 'jiti'
const jiti = createJiti(import.meta.url, { interopDefault: true, jsx: true, fsCache: false, moduleCache: false })
const p = await jiti.import('./src/world/crowd/promenade.ts')
const path = p.promenadePath()
console.log('stations', path.xs.length, 'length', path.length, 'limit', path.limit, 'clearHalf', path.clearHalfWidth)
console.log('window', JSON.stringify(p.promenadeFlowWindow(path)))
const b = p.promenadeBands(path)
console.log('bands', JSON.stringify(b))
