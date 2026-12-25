/**
 * Which shader programs the world compiles, and which materials ask for each.
 *
 * Every distinct program is a separate driver compile on a cold load (about a
 * second each for a lit program on an Intel UHD laptop), so the count is the
 * single biggest lever on how long the world takes to open. This lists them,
 * grouped, with the materials and meshes behind each, so near-duplicates can
 * be found and merged at their source.
 *
 *     window.__worldProgramReport()      in the console, once the world is up
 *     node scripts/measure-load.mts <url> 1 --programs
 *
 * Read-only: it walks the scene and three's own bookkeeping, and changes
 * nothing.
 */

import type { Material, Object3D, Scene, WebGLRenderer } from 'three'

export type ProgramUse = {
  /** three's program name: the material type, or the ShaderMaterial's name. */
  program: string
  /** Short hash of three's cache key; two rows with one hash share a program. */
  key: string
  /** The variant switches that most often fork a program. */
  flags: string
  /** How many drawables use it. */
  uses: number
  /** A few of them, as "material name @ object path". */
  examples: string[]
}

function hash(text: string): string {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}

function path(object: Object3D): string {
  const names: string[] = []
  let cur: Object3D | null = object
  while (cur !== null && names.length < 4) {
    if (cur.name) names.push(cur.name)
    cur = cur.parent
  }
  return names.join('<') || object.type
}

function flagsOf(material: Material, object: Object3D): string {
  const m = material as Material & Record<string, unknown>
  const o = object as Object3D & Record<string, unknown>
  const f: string[] = [material.type]
  if (m.map) f.push('map')
  if (m.emissiveMap) f.push('emissiveMap')
  if (m.alphaMap) f.push('alphaMap')
  if (m.normalMap) f.push('normalMap')
  if (m.roughnessMap) f.push('roughMap')
  if (m.vertexColors) f.push('vcol')
  if (material.side === 2) f.push('double')
  if (material.side === 1) f.push('back')
  if (m.flatShading) f.push('flat')
  if (m.fog === false) f.push('nofog')
  if (material.toneMapped === false) f.push('notone')
  if (material.alphaTest > 0) f.push('alphaTest')
  if (material.transparent) f.push('transp')
  if (o.isInstancedMesh) f.push(o.instanceColor ? 'inst+col' : 'inst')
  if (o.isSkinnedMesh) f.push('skin')
  if (o.isPoints) f.push('points')
  if (o.isLine) f.push('line')
  if (o.isSprite) f.push('sprite')
  if (material.onBeforeCompile.toString() !== 'onBeforeCompile(){}' && /\S/.test(material.onBeforeCompile.toString().replace(/^[^{]*\{|\}$/g, ''))) f.push('obc')
  if (material.defines && Object.keys(material.defines).length > 0) f.push(`defines:${Object.keys(material.defines).join('+')}`)
  return f.join(' ')
}

/** Programs the scene's drawables are using right now, most used first. */
export function programCensus(renderer: WebGLRenderer, scene: Scene): ProgramUse[] {
  const rows = new Map<unknown, ProgramUse>()
  const properties = renderer.properties as unknown as { get(m: Material): { currentProgram?: { name: string; cacheKey: string } } }
  scene.traverse((object) => {
    const material = (object as Object3D & { material?: Material | Material[] }).material
    if (!material) return
    for (const m of Array.isArray(material) ? material : [material]) {
      const program = properties.get(m).currentProgram
      if (!program) continue
      let row = rows.get(program)
      if (!row) {
        row = { program: program.name, key: hash(program.cacheKey), flags: flagsOf(m, object), uses: 0, examples: [] }
        rows.set(program, row)
      }
      row.uses++
      const example = `${m.name || '(unnamed)'} @ ${path(object)}`
      if (row.examples.length < 4 && !row.examples.includes(example)) row.examples.push(example)
    }
  })
  return [...rows.values()].sort((a, b) => a.flags.localeCompare(b.flags))
}
