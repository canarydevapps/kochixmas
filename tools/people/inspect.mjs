// Inspect a Rocketbox FBX: node tools/people/inspect.mjs <file.fbx>
import { readFileSync } from 'node:fs'
globalThis.document = { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }) }
globalThis.window = globalThis
const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js')
const file = process.argv[2]
const buf = readFileSync(file)
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
const root = new FBXLoader().parse(ab, '')
let bones = 0
const boneNames = []
root.traverse((o) => {
  if (o.isBone) { bones++; boneNames.push(o.name) }
  if (o.isMesh) {
    const g = o.geometry
    const tris = (g.index ? g.index.count : g.attributes.position.count) / 3
    const mats = (Array.isArray(o.material) ? o.material : [o.material]).map((m) => `${m.name}${m.map ? '[map]' : ''}${m.transparent ? '[T]' : ''}`)
    console.log(`${o.isSkinnedMesh ? 'SKIN' : 'mesh'} ${o.name}  verts ${g.attributes.position.count}  tris ${tris}  groups ${g.groups.length}  bones ${o.skeleton ? o.skeleton.bones.length : 0}  attrs ${Object.keys(g.attributes).join(',')}  mats ${mats.join(' | ')}`)
  }
})
console.log('root scale', root.scale.toArray(), 'children', root.children.map((c) => `${c.type}:${c.name}`).join(', '))
console.log('bones', bones)
console.log(boneNames.join(' '))
for (const clip of root.animations) {
  console.log(`clip "${clip.name}" duration ${clip.duration.toFixed(3)}s tracks ${clip.tracks.length}`)
  console.log(clip.tracks.slice(0, 6).map((t) => `${t.name}(${t.times.length})`).join(' '))
}
