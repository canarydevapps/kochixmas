/*
 * Convert Microsoft Rocketbox avatars and animations (MIT licence, see
 * public/people/LICENSE-rocketbox.md) into the small files the world loads.
 *
 *     node tools/people/convert.mjs
 *
 * Reads   assets-src/rocketbox/avatars/<Name>/<Name>.fbx
 *         assets-src/rocketbox/anims/<clip>.fbx
 * Writes  public/people/<id>.bin      one person's mesh + skeleton
 *         public/people/anims.bin     every clip, sampled
 *         public/people/people.json   the index of both
 *
 * Textures are made separately by tools/people/textures.py (Pillow), which
 * packs body, head and hair into ONE atlas per person. This script rewrites the
 * UVs to match that atlas, so the two files must agree on `ATLAS` below.
 *
 * WHY OUR OWN FORMAT AND NOT GLB. The crowd is drawn with instanced GPU
 * skinning from a baked animation texture, not with three's SkinnedMesh, so
 * none of what a GLB carries beyond raw buffers would be used, and the loader
 * for it (plus the FBX one) would be several hundred kB in the bundle. What is
 * written here is exactly the typed arrays the runtime uploads.
 *
 * Units stay in CENTIMETRES, y up, facing +z, as Rocketbox ships them. The
 * runtime scales by 0.01 and turns the figure; keeping the source units means
 * there is no conversion in here to get subtly wrong.
 */

import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

// FBXLoader asks for an <img> for every texture it finds. Nothing here needs
// the pixels, so hand it an inert element.
globalThis.document = {
  createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }),
}
globalThis.window = globalThis

const THREE = await import('three')
const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js')
const { mergeVertices } = await import('three/examples/jsm/utils/BufferGeometryUtils.js')

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = join(ROOT, 'assets-src', 'rocketbox')
const OUT = join(ROOT, 'public', 'people')
mkdirSync(OUT, { recursive: true })

/** Atlas layout in pixels. MUST match tools/people/textures.py. */
export const ATLAS = {
  width: 1536,
  height: 1024,
  body: { x: 0, y: 0, w: 1024, h: 1024 },
  head: { x: 1024, y: 0, w: 512, h: 512 },
  opacity: { x: 1024, y: 512, w: 512, h: 512 },
}

/** Frames per second the clips are sampled at. */
const FPS = 24

/**
 * The clips the world uses: runtime name -> source file (without .fbx) and
 * whether it is a locomotion cycle that already loops. `m` clips drive male
 * figures, `f` clips female ones.
 */
const CLIPS = [
  // name, male source, female source, kind
  ['idle', 'm_idle_neutral_01', 'f_idle_neutral_01', 'pose'],
  ['idle2', 'm_idle_breathe_01', 'f_idle_breathe_01', 'pose'],
  ['walk', 'm_walk_neutral', 'f_walk_neutral', 'cycle'],
  ['stroll', 'm_walk_stroll_01', 'f_walk_stroll_01', 'cycle'],
  ['run', 'm_run_neutral', 'f_run_neutral', 'cycle'],
  ['dance', 'm_dancing_neutral', 'f_dancing_neutral', 'pose'],
  ['dance2', 'm_dancing_cool', 'f_dancing_cool', 'pose'],
  ['dance3', 'm_dancing_silly', 'f_dancing_silly', 'pose'],
  ['cheer', 'm_cheer_01', 'f_cheer_01', 'pose'],
  ['cheer2', 'm_cheer_04', 'f_cheer_04', 'pose'],
  ['clap', 'm_claphands_01', 'f_claphands_01', 'pose'],
  ['wave', 'm_wave_01', 'f_wave_01', 'pose'],
  ['talk', 'm_gestic_talk_neutral_01', 'f_gestic_talk_neutral_01', 'pose'],
  ['laugh', 'm_gestic_laugh_loud', 'f_gestic_laugh_loud', 'pose'],
  ['phone', 'm_cell_phone_textmessage', 'f_cell_phone_textmessage', 'pose'],
  ['photo', 'm_take_picture', 'f_take_picture', 'pose'],
  ['sit', 'm_sit_chair_idle_neutral_01', 'f_sit_chair_idle_neutral_01', 'pose'],
]

/** Longest stretch of a non-cyclic clip that is kept, seconds. */
const MAX_POSE_SECONDS = 8
/** Tail of a non-cyclic clip that is eased back to its first frame, seconds. */
const LOOP_BLEND_SECONDS = 0.6

function loadFbx(path) {
  const buf = readFileSync(path)
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  const root = new FBXLoader().parse(ab, '')
  // The children were rigged on a biped called Bip02. Same rig, same bones:
  // give them the adults' names so one set of clips drives everyone.
  root.traverse((o) => {
    o.name = o.name.replace(/^Bip0\d/, 'Bip01')
  })
  return root
}

/* ------------------------------------------------------------------ *
 * Avatars
 * ------------------------------------------------------------------ */

function isUnder(bone, ancestorName) {
  for (let p = bone.parent; p; p = p.parent) if (p.name === ancestorName) return true
  return false
}

/** Thigh + shin, from the bone offsets: the measure clips are rescaled by. */
function legLength(root) {
  const calf = root.getObjectByName('Bip01_L_Calf')
  const foot = root.getObjectByName('Bip01_L_Foot')
  return calf.position.length() + foot.position.length()
}

function convertAvatar(name) {
  const root = loadFbx(join(SRC, 'avatars', name, `${name}.fbx`))
  root.updateMatrixWorld(true)
  let mesh = null
  root.traverse((o) => {
    if (o.isSkinnedMesh && (!mesh || o.name.includes('hipoly'))) mesh = o
  })
  if (!mesh) throw new Error(`${name}: no skinned mesh`)

  const skeleton = mesh.skeleton
  // The skin lists only the bones that carry weight. `Bip01`, the node the
  // clips move the whole figure with, carries none, so it is put back in front
  // of them: without it the figure has no root to animate.
  const rootNode = root.getObjectByName('Bip01')
  if (!rootNode) {
    const tops = root.children.map((c) => `${c.type}:${c.name}`).join(', ')
    throw new Error(`${name}: no Bip01 root (scene holds ${tops})`)
  }
  const hasRoot = skeleton.bones.includes(rootNode)
  const srcBones = hasRoot ? skeleton.bones : [rootNode, ...skeleton.bones]
  const srcInverses = hasRoot
    ? skeleton.boneInverses
    : [rootNode.matrixWorld.clone().invert(), ...skeleton.boneInverses]
  const shift = hasRoot ? 0 : 1

  // Face bones (everything under the head) are never animated by the body
  // clips, so they are folded into the head: a bone that keeps its bind pose
  // relative to its parent skins exactly as the parent does.
  // Kept bones are written parents-first, children in name order. That makes
  // the order the same for every avatar whatever order its skin listed them in
  // (the clips are stored once, against this order), and lets the runtime walk
  // the hierarchy in a single pass.
  const keep = []
  const remap = new Array(srcBones.length)
  const headIndexSrc = srcBones.findIndex((b) => b.name === 'Bip01_Head')
  const wanted = new Set(srcBones.filter((bone) => !isUnder(bone, 'Bip01_Head')))
  const walk = (bone) => {
    const i = srcBones.indexOf(bone)
    remap[i] = keep.length
    keep.push(i)
    bone.children
      .filter((child) => wanted.has(child))
      .sort((x, y) => (x.name < y.name ? -1 : 1))
      .forEach(walk)
  }
  walk(rootNode)
  if (keep.length !== wanted.size) {
    throw new Error(`${name}: ${wanted.size - keep.length} bones are not under Bip01`)
  }
  srcBones.forEach((bone, i) => {
    if (remap[i] === undefined) remap[i] = remap[headIndexSrc]
  })

  const bones = keep.map((i) => srcBones[i])
  const boneNames = bones.map((b) => b.name)
  const parents = bones.map((b) => boneNames.indexOf(b.parent ? b.parent.name : ''))

  // Rest pose (local) and inverse bind (as a rigid transform: quat + pos).
  const rest = new Float32Array(bones.length * 7)
  const bind = new Float32Array(bones.length * 7)
  const q = new THREE.Quaternion()
  const p = new THREE.Vector3()
  const s = new THREE.Vector3()
  bones.forEach((bone, k) => {
    rest.set([bone.position.x, bone.position.y, bone.position.z], k * 7)
    rest.set([bone.quaternion.x, bone.quaternion.y, bone.quaternion.z, bone.quaternion.w], k * 7 + 3)
    if (Math.abs(bone.scale.x - 1) > 1e-3 || Math.abs(bone.scale.y - 1) > 1e-3) {
      throw new Error(`${name}: bone ${bone.name} is scaled ${bone.scale.toArray()}`)
    }
    srcInverses[keep[k]].decompose(p, q, s)
    if (Math.abs(s.x - 1) > 1e-3 || Math.abs(s.y - 1) > 1e-3 || Math.abs(s.z - 1) > 1e-3) {
      throw new Error(`${name}: inverse bind of ${bone.name} is scaled ${s.toArray()}`)
    }
    bind.set([p.x, p.y, p.z, q.x, q.y, q.z, q.w], k * 7)
  })
  // The root bone hangs off the FBX scene root; anything above it must be identity.
  const rootBone = bones[parents.indexOf(-1)]
  const above = rootBone.parent ? rootBone.parent.matrixWorld : new THREE.Matrix4()
  if (!above.equals(new THREE.Matrix4())) {
    console.warn(`  ! ${name}: transform above the root bone is not identity`)
  }

  // Geometry, baked through the bind matrix so skinning is boneWorld * boneInverse.
  const geometry = mesh.geometry.clone()
  geometry.applyMatrix4(mesh.bindMatrix)
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
  const tileOf = materials.map((m) => {
    const n = m.name.toLowerCase()
    if (n.includes('opacity')) return 'opacity'
    if (n.includes('head')) return 'head'
    if (n.includes('body')) return 'body'
    throw new Error(`${name}: unknown material ${m.name}`)
  })

  const uv = geometry.attributes.uv
  const groups = geometry.groups.length
    ? geometry.groups
    : [{ start: 0, count: uv.count, materialIndex: 0 }]
  const tris = { body: 0, head: 0, opacity: 0 }
  for (const group of groups) {
    const tile = ATLAS[tileOf[group.materialIndex]]
    tris[tileOf[group.materialIndex]] += group.count / 3
    for (let i = group.start; i < group.start + group.count; i++) {
      // Keep a half-texel margin so neighbouring tiles do not bleed in.
      const u = Math.min(Math.max(uv.getX(i), 0), 1)
      const v = Math.min(Math.max(uv.getY(i), 0), 1)
      const px = tile.x + 0.5 + u * (tile.w - 1)
      const py = tile.y + 0.5 + (1 - v) * (tile.h - 1)
      uv.setXY(i, px / ATLAS.width, 1 - py / ATLAS.height)
    }
  }

  // Fold the face bones into the head and renormalise.
  const si = geometry.attributes.skinIndex
  const sw = geometry.attributes.skinWeight
  const outIndex = new Float32Array(si.count * 4)
  const outWeight = new Float32Array(si.count * 4)
  for (let i = 0; i < si.count; i++) {
    const acc = new Map()
    for (let c = 0; c < 4; c++) {
      const w = sw.getComponent(i, c)
      if (w <= 0) continue
      const b = remap[si.getComponent(i, c) + shift]
      acc.set(b, (acc.get(b) ?? 0) + w)
    }
    const top = [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4)
    const total = top.reduce((sum, e) => sum + e[1], 0) || 1
    for (let c = 0; c < 4; c++) {
      outIndex[i * 4 + c] = top[c] ? top[c][0] : 0
      // Quantised to 8 bits here so that vertices which will weld compare equal.
      outWeight[i * 4 + c] = top[c] ? Math.round((top[c][1] / total) * 255) : 0
    }
    // Make the four bytes sum to exactly 255.
    let sum = 0
    for (let c = 0; c < 4; c++) sum += outWeight[i * 4 + c]
    outWeight[i * 4] += 255 - sum
  }
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(outIndex, 4))
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(outWeight, 4))
  geometry.clearGroups()
  for (const key of Object.keys(geometry.attributes)) {
    if (!['position', 'normal', 'uv', 'skinIndex', 'skinWeight'].includes(key)) {
      geometry.deleteAttribute(key)
    }
  }

  const welded = mergeVertices(geometry, 1e-3)
  const count = welded.attributes.position.count
  const index = welded.index.array
  if (count > 65535) throw new Error(`${name}: ${count} vertices will not fit a 16-bit index`)

  const position = new Float32Array(welded.attributes.position.array)
  const normal = new Int8Array(count * 4)
  const uvOut = new Uint16Array(count * 2)
  const skinIndex = new Uint8Array(count * 4)
  const skinWeight = new Uint8Array(count * 4)
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i < count; i++) {
    const nx = welded.attributes.normal.getX(i)
    const ny = welded.attributes.normal.getY(i)
    const nz = welded.attributes.normal.getZ(i)
    const len = Math.hypot(nx, ny, nz) || 1
    normal[i * 4] = Math.round((nx / len) * 127)
    normal[i * 4 + 1] = Math.round((ny / len) * 127)
    normal[i * 4 + 2] = Math.round((nz / len) * 127)
    uvOut[i * 2] = Math.round(welded.attributes.uv.getX(i) * 65535)
    uvOut[i * 2 + 1] = Math.round(welded.attributes.uv.getY(i) * 65535)
    for (let c = 0; c < 4; c++) {
      skinIndex[i * 4 + c] = welded.attributes.skinIndex.getComponent(i, c)
      skinWeight[i * 4 + c] = welded.attributes.skinWeight.getComponent(i, c)
    }
    minY = Math.min(minY, position[i * 3 + 1])
    maxY = Math.max(maxY, position[i * 3 + 1])
  }

  // One .bin: sections are 4-byte aligned, in the order listed in `layout`.
  const sections = [
    ['position', position],
    ['rest', rest],
    ['bind', bind],
    ['index', new Uint16Array(index)],
    ['uv', uvOut],
    ['normal', normal],
    ['skinIndex', skinIndex],
    ['skinWeight', skinWeight],
  ]
  const layout = {}
  let offset = 0
  for (const [key, array] of sections) {
    layout[key] = { offset, length: array.length }
    offset += Math.ceil(array.byteLength / 4) * 4
  }
  const bin = Buffer.alloc(offset)
  for (const [key, array] of sections) {
    Buffer.from(array.buffer, array.byteOffset, array.byteLength).copy(bin, layout[key].offset)
  }

  const id = name.toLowerCase().replace(/_adult_/, '_').replace(/_/g, '-')
  writeFileSync(join(OUT, `${id}.bin`), bin)

  const hip = bones[boneNames.indexOf('Bip01')].position.y
  console.log(
    `${id.padEnd(18)} verts ${String(count).padStart(5)}  tris ${String(index.length / 3).padStart(5)} ` +
      `(body ${tris.body} head ${tris.head} hair ${tris.opacity})  bones ${bones.length}  ` +
      `height ${(maxY - minY).toFixed(0)} cm  hip ${hip.toFixed(1)}  ${(bin.length / 1024).toFixed(0)} kB`,
  )

  return {
    id,
    source: name,
    sex: name.startsWith('Female') ? 'f' : 'm',
    child: name.includes('Child'),
    file: `${id}.bin`,
    texture: `${id}.webp`,
    vertices: count,
    triangles: index.length / 3,
    height: +(maxY - minY).toFixed(2),
    footY: +minY.toFixed(2),
    hipHeight: +hip.toFixed(3),
    leg: +legLength(root).toFixed(3),
    bones: boneNames,
    parents,
    layout,
  }
}

/* ------------------------------------------------------------------ *
 * Animations
 * ------------------------------------------------------------------ */

function convertClip(runtimeName, source, kind, boneNames) {
  const path = join(SRC, 'anims', `${source}.fbx`)
  if (!existsSync(path)) return null
  const root = loadFbx(path)
  const clip = root.animations[0]
  if (!clip) throw new Error(`${source}: no animation`)
  const mixer = new THREE.AnimationMixer(root)
  mixer.clipAction(clip).play()

  const nodes = boneNames.map((n) => root.getObjectByName(n) ?? null)
  const rootNode = root.getObjectByName('Bip01')

  const duration = kind === 'cycle' ? clip.duration : Math.min(clip.duration, MAX_POSE_SECONDS)
  // A cycle's last key equals its first, so it is sampled over [0, duration).
  const frames = Math.max(2, Math.round(duration * FPS))
  const quats = new Float32Array(frames * boneNames.length * 4)
  const rootPos = new Float32Array(frames * 3)

  for (let f = 0; f < frames; f++) {
    mixer.setTime((f / frames) * duration)
    nodes.forEach((node, b) => {
      const o = (f * boneNames.length + b) * 4
      if (node) {
        quats[o] = node.quaternion.x
        quats[o + 1] = node.quaternion.y
        quats[o + 2] = node.quaternion.z
        quats[o + 3] = node.quaternion.w
      } else {
        quats[o + 3] = 2 // marker: no track, use the figure's rest rotation
      }
    })
    rootPos.set([rootNode.position.x, rootNode.position.y, rootNode.position.z], f * 3)
  }

  // Take the travel out of the root so the clip plays in place; keep the speed
  // so the world can match playback rate to how fast the figure really moves.
  mixer.setTime(duration - 1e-4)
  const end = rootNode.position.clone()
  mixer.setTime(0)
  const start = rootNode.position.clone()
  const travel = Math.hypot(end.x - start.x, end.z - start.z)
  const speed = kind === 'cycle' ? travel / duration : 0
  for (let f = 0; f < frames; f++) {
    const t = f / frames
    if (kind === 'cycle') {
      rootPos[f * 3] -= start.x + (end.x - start.x) * t
      rootPos[f * 3 + 2] -= start.z + (end.z - start.z) * t
    } else {
      rootPos[f * 3] -= start.x
      rootPos[f * 3 + 2] -= start.z
    }
  }

  // A clip that was not authored as a loop is eased back into its first frame
  // over its tail, so it can repeat without a snap.
  if (kind !== 'cycle') {
    const blend = Math.min(Math.round(LOOP_BLEND_SECONDS * FPS), frames - 1)
    const qa = new THREE.Quaternion()
    const qb = new THREE.Quaternion()
    for (let k = 0; k < blend; k++) {
      const f = frames - blend + k
      const w = (k + 1) / (blend + 1)
      const ease = w * w * (3 - 2 * w)
      for (let b = 0; b < boneNames.length; b++) {
        const o = (f * boneNames.length + b) * 4
        if (quats[o + 3] === 2) continue
        qa.fromArray(quats, o)
        qb.fromArray(quats, b * 4)
        qa.slerp(qb, ease).toArray(quats, o)
      }
      for (let c = 0; c < 3; c++) {
        rootPos[f * 3 + c] += (rootPos[c] - rootPos[f * 3 + c]) * ease
      }
    }
  }

  const packed = new Int16Array(quats.length)
  for (let i = 0; i < quats.length; i += 4) {
    if (quats[i + 3] === 2) {
      packed[i] = packed[i + 1] = packed[i + 2] = 0
      packed[i + 3] = -32768 // marker survives quantisation
    } else {
      for (let c = 0; c < 4; c++) packed[i + c] = Math.round(Math.max(-1, Math.min(1, quats[i + c])) * 32767)
    }
  }

  const hip = rootPos[1]
  console.log(
    `  ${runtimeName.padEnd(8)} ${source.padEnd(30)} ${duration.toFixed(2)} s  ${String(frames).padStart(3)} frames  ` +
      `speed ${(speed / 100).toFixed(2)} m/s  hip ${hip.toFixed(1)}`,
  )
  return {
    frames,
    duration: +duration.toFixed(4),
    speed: +speed.toFixed(2),
    leg: +legLength(root).toFixed(3),
    packed,
    rootPos,
  }
}

/* ------------------------------------------------------------------ *
 * Run
 * ------------------------------------------------------------------ */

const avatarNames = readdirSync(join(SRC, 'avatars')).filter((n) =>
  existsSync(join(SRC, 'avatars', n, `${n}.fbx`)),
)
console.log(`avatars: ${avatarNames.length}`)
const avatars = avatarNames.map(convertAvatar)

// Every avatar must present the same bones in the same order, because the
// clips are stored once against that order.
const boneNames = avatars[0].bones
for (const a of avatars) {
  if (a.bones.join() !== boneNames.join()) {
    throw new Error(`${a.id}: bone list differs from ${avatars[0].id}`)
  }
}

console.log(`clips (sampled at ${FPS} fps, ${boneNames.length} bones):`)
const clipIndex = []
const chunks = []
let byteOffset = 0
for (const sex of ['m', 'f']) {
  for (const [name, mSource, fSource, kind] of CLIPS) {
    const source = sex === 'm' ? mSource : fSource
    const clip = convertClip(name, source, kind, boneNames)
    if (!clip) {
      console.log(`  ${name.padEnd(8)} ${source.padEnd(30)} MISSING`)
      continue
    }
    const quatBytes = Buffer.from(clip.packed.buffer)
    const posBytes = Buffer.from(clip.rootPos.buffer)
    clipIndex.push({
      name,
      sex,
      kind,
      frames: clip.frames,
      duration: clip.duration,
      speed: clip.speed,
      leg: clip.leg,
      quat: byteOffset,
      root: byteOffset + quatBytes.length,
    })
    chunks.push(quatBytes, posBytes)
    byteOffset += quatBytes.length + posBytes.length
    const pad = (4 - (byteOffset % 4)) % 4
    if (pad) {
      chunks.push(Buffer.alloc(pad))
      byteOffset += pad
    }
  }
}
writeFileSync(join(OUT, 'anims.bin'), Buffer.concat(chunks))

const index = {
  note: 'Generated by tools/people/convert.mjs from Microsoft Rocketbox (MIT). Do not edit.',
  units: 'cm',
  fps: FPS,
  atlas: { width: ATLAS.width, height: ATLAS.height },
  bones: boneNames,
  parents: avatars[0].parents,
  avatars: avatars.map(({ bones: _b, parents: _p, ...rest }) => rest),
  clips: clipIndex,
}
writeFileSync(join(OUT, 'people.json'), JSON.stringify(index))
console.log(
  `wrote ${avatars.length} avatars, ${clipIndex.length} clips, anims.bin ${(byteOffset / 1024).toFixed(0)} kB`,
)
