/**
 * What is actually in the scene, grouped into things you can name.
 *
 * `renderer.info` gives exact draw calls and triangles for the whole frame and
 * nothing at all about where they came from. A census closes that gap without
 * guessing: walk the graph, total the geometry per subtree, and group the
 * subtrees under a label.
 *
 * LABELLING. react-three-fiber does not name the objects it creates, so a
 * `<group>` in a component arrives here as an anonymous `Group`. Three things
 * are used, in order of preference:
 *
 *   1. `object.userData.perfTag` -- opt-in, exact. Any module can set it and
 *      this file will believe it. Preferred, and the thing to ask other
 *      modules for when attribution matters.
 *   2. `object.name` -- three's own field, set by some of our modules.
 *   3. A structural fingerprint: the object's type plus the distinct geometry
 *      and material types below it, e.g. `Group[InstancedMesh x3 /
 *      MeshStandardMaterial]`. Not pretty, but it is stable between runs and
 *      recognisable once you know the scene.
 *
 * TRIANGLES. Counted the way the GPU counts them, which is NOT the way the
 * geometry counts them: an `InstancedMesh` of 880 bodies at 420 triangles is
 * 369,600 triangles through the vertex stage even though the buffer holds 420.
 * `count * instanceCount` is therefore the only honest figure, and it is the
 * one that matters on a phone's vertex throughput.
 *
 * WHAT IT CANNOT SEE. Draw calls. A census can say "this subtree holds nine
 * visible meshes", but whether those become nine draws, or one after three
 * merges them, or eighteen because two cast shadows, is decided inside
 * `WebGLRenderer`. For draw calls, hide the subtree and diff `renderer.info` --
 * `hideSubtree()` below exists for exactly that.
 */

import type { Object3D } from 'three'

export type CensusNode = {
  /** Best available label -- see the header. */
  label: string
  /** Index among the scene's direct children, so two identical labels differ. */
  index: number
  /** Meshes, instanced meshes, points and lines below here that are visible. */
  drawables: number
  /** Instances summed over every `InstancedMesh` below here. */
  instances: number
  /** Triangles through the vertex stage, instancing accounted for. */
  triangles: number
  /** Objects below here that cast a shadow -- each is a second draw. */
  shadowCasters: number
  /** Lights below here. Each non-ambient one is a cost in every lit shader. */
  lights: number
  /** Distinct materials below here. A proxy for how many programs it needs. */
  materials: number
  /** The subtree root, so a caller can hide it and diff. */
  object: Object3D
}

type Counters = {
  drawables: number
  instances: number
  triangles: number
  shadowCasters: number
  lights: number
}

/**
 * Census the scene's direct children, biggest triangle count first.
 *
 * `scene` is deliberately typed as `Object3D` and not `Scene`: this is also
 * useful pointed at one group, and nothing here needs a scene's own fields.
 */
export function censusOf(scene: Object3D): CensusNode[] {
  const nodes: CensusNode[] = []
  scene.children.forEach((child, index) => {
    const counters: Counters = {
      drawables: 0,
      instances: 0,
      triangles: 0,
      shadowCasters: 0,
      lights: 0,
    }
    const materials = new Set<string>()
    const fingerprint = new Set<string>()
    accumulate(child, counters, materials, fingerprint)
    nodes.push({
      label: labelOf(child, fingerprint),
      index,
      drawables: counters.drawables,
      instances: counters.instances,
      triangles: counters.triangles,
      shadowCasters: counters.shadowCasters,
      lights: counters.lights,
      materials: materials.size,
      object: child,
    })
  })
  return nodes.sort((a, b) => b.triangles - a.triangles)
}

function accumulate(
  object: Object3D,
  counters: Counters,
  materials: Set<string>,
  fingerprint: Set<string>,
): void {
  // An invisible subtree is not drawn at all, so it is not counted. This is
  // what makes hide-and-diff work: the census agrees with the renderer.
  if (!object.visible) return

  const candidate = object as Object3D & {
    isMesh?: boolean
    isPoints?: boolean
    isLine?: boolean
    isLight?: boolean
    isAmbientLight?: boolean
    isHemisphereLight?: boolean
    count?: number
    geometry?: { index?: { count: number } | null; attributes?: { position?: { count: number } } }
    material?: { type?: string } | { type?: string }[]
  }

  if (candidate.isLight === true) {
    // Ambient and hemisphere lights are a constant in the shader, not a
    // per-light loop, so they are not what "lights cost" means here.
    if (candidate.isAmbientLight !== true && candidate.isHemisphereLight !== true) {
      counters.lights++
    }
  }

  const drawable =
    candidate.isMesh === true || candidate.isPoints === true || candidate.isLine === true
  if (drawable) {
    counters.drawables++
    fingerprint.add(object.type)
    if (object.castShadow) counters.shadowCasters++

    const instances = typeof candidate.count === 'number' ? candidate.count : 1
    if (typeof candidate.count === 'number') counters.instances += instances

    const geometry = candidate.geometry
    if (geometry) {
      const indexed = geometry.index?.count
      const vertices = indexed ?? geometry.attributes?.position?.count ?? 0
      if (candidate.isMesh === true) {
        counters.triangles += (vertices / 3) * instances
      }
    }

    const material = candidate.material
    if (Array.isArray(material)) {
      for (const entry of material) if (entry.type) materials.add(entry.type)
    } else if (material?.type) {
      materials.add(material.type)
    }
  }

  for (const child of object.children) {
    accumulate(child, counters, materials, fingerprint)
  }
}

function labelOf(object: Object3D, fingerprint: Set<string>): string {
  const tag = object.userData.perfTag
  if (typeof tag === 'string' && tag.length > 0) return tag
  if (object.name.length > 0) return object.name
  const inner = [...fingerprint].sort().join('+')
  return inner.length > 0 ? `${object.type}[${inner}]` : object.type
}

/**
 * Hide a subtree, run `body`, put it back -- even if `body` throws.
 *
 * This is how a subsystem's draw calls and GPU milliseconds are attributed:
 * measure the frame, hide the subtree, measure again, subtract. It only
 * touches `visible`, so no module's state is disturbed and nothing is
 * disposed; the subtree is drawing again before the next React render.
 *
 * CAVEAT, and it is a real one: hiding a subtree also removes it from the
 * shadow map, so the difference you measure is the subtree's colour pass AND
 * its shadow pass together. That is usually what you want to know, but it does
 * mean the deltas of all subsystems can sum to more than the frame if two of
 * them were sharing a shadow-map draw.
 */
export function hideSubtree<T>(object: Object3D, body: () => T): T {
  const was = object.visible
  object.visible = false
  try {
    return body()
  } finally {
    object.visible = was
  }
}

/**
 * Hide every mesh, point cloud and line below `object` -- and NOTHING ELSE --
 * for the duration of `body`.
 *
 * USE THIS AND NOT `hideSubtree` FOR MEASUREMENT. Hiding a whole subtree also
 * hides any LIGHT inside it, and three keys its program cache on the number
 * and kind of lights in the scene: remove one and every material in the scene
 * needs a new program. On this project that is seventy-odd shader compiles, it
 * takes tens of seconds, and it happens twice -- once when you hide the light
 * and once when you put it back.
 *
 * That is not a subtle bias, it is a different experiment. The first version of
 * the attribution step used `hideSubtree`, and every phase that touched a group
 * containing a light timed out; the numbers it did produce would have been a
 * shader compiler, not a scene.
 *
 * Leaving the lights lit also makes the measurement the one you actually want:
 * the difference is this subtree's geometry, shaded by the same lights, in the
 * same programs, as the frame around it.
 */
export function hideDrawables<T>(object: Object3D, body: () => T): T {
  const restore = hideDrawablesNow(object)
  try {
    return body()
  } finally {
    restore()
  }
}

/**
 * Hide the drawables below `object` and return the function that puts them
 * back. The explicit form, for an ASYNCHRONOUS measurement.
 *
 * `hideDrawables(object, body)` is a trap when `body` is async: it is a
 * synchronous `try/finally`, so it restores visibility the instant `body`
 * returns its promise -- which is before a single frame of the measurement has
 * run. That bug produced a full attribution table of plausible-looking
 * milliseconds in which nothing had actually been hidden; the giveaway was
 * draw-call deltas of -1 and -5, which is to say noise, where the census said
 * the subtree was worth sixty-one draws.
 *
 * So: for `await`, use this and call the returned function in a `finally`.
 */
export function hideDrawablesNow(object: Object3D): () => void {
  const hidden: Object3D[] = []
  collectDrawables(object, hidden)
  for (const node of hidden) node.visible = false
  let restored = false
  return () => {
    if (restored) return
    restored = true
    for (const node of hidden) node.visible = true
  }
}

/**
 * Visible drawables below `object`, including `object` itself.
 *
 * Only VISIBLE ones: an already-hidden mesh must stay hidden when we restore,
 * and it is not part of the frame's cost either, so it is not part of the
 * difference we are measuring.
 */
function collectDrawables(object: Object3D, into: Object3D[]): void {
  if (!object.visible) return
  const candidate = object as Object3D & {
    isMesh?: boolean
    isPoints?: boolean
    isLine?: boolean
  }
  if (
    candidate.isMesh === true ||
    candidate.isPoints === true ||
    candidate.isLine === true
  ) {
    into.push(object)
    // No need to walk below a drawable: hiding it hides its children too, and
    // a mesh with mesh children is rare enough that the extra precision is not
    // worth a second traversal.
    return
  }
  for (const child of object.children) collectDrawables(child, into)
}

/** One drawable, as the renderer sees it. For `drawablesOf`. */
export type DrawableInfo = {
  path: string
  type: string
  /** Triangles three will report for this object in one colour pass. */
  triangles: number
  instances: number
  indexed: boolean
  material: string
  side: number
  castShadow: boolean
  receiveShadow: boolean
  frustumCulled: boolean
  transparent: boolean
  depthWrite: boolean
  polygonOffset: boolean
}

/**
 * Every drawable below `object`, one row each.
 *
 * The census aggregates, which is what you want until two numbers disagree and
 * you need to know WHICH mesh is responsible. It exists because the census and
 * the renderer disagreed about one subtree by an order of magnitude and there
 * was no way to ask the page which mesh accounted for the difference.
 *
 * It also reports the material flags that cost real time on a tile-based
 * mobile GPU and are invisible in a triangle count -- `side`, `transparent`,
 * `depthWrite` and `polygonOffset` -- because those are usually the answer
 * when a subtree is expensive out of proportion to its geometry.
 */
export function drawablesOf(object: Object3D, prefix = ''): DrawableInfo[] {
  const rows: DrawableInfo[] = []
  walkDrawables(object, prefix, rows)
  return rows
}

function walkDrawables(object: Object3D, path: string, rows: DrawableInfo[]): void {
  const here = `${path}/${object.name.length > 0 ? object.name : object.type}`
  const candidate = object as Object3D & {
    isMesh?: boolean
    isPoints?: boolean
    isLine?: boolean
    count?: number
    geometry?: { index?: { count: number } | null; attributes?: { position?: { count: number } } }
    material?: unknown
  }
  if (candidate.isMesh === true || candidate.isPoints === true || candidate.isLine === true) {
    const instances = typeof candidate.count === 'number' ? candidate.count : 1
    const indexed = candidate.geometry?.index != null
    const vertices =
      candidate.geometry?.index?.count ?? candidate.geometry?.attributes?.position?.count ?? 0
    const material = (Array.isArray(candidate.material) ? candidate.material[0] : candidate.material) as
      | {
          type?: string
          side?: number
          transparent?: boolean
          depthWrite?: boolean
          polygonOffset?: boolean
        }
      | undefined
    rows.push({
      path: here,
      type: object.type,
      triangles: candidate.isMesh === true ? (vertices / 3) * instances : 0,
      instances,
      indexed,
      material: material?.type ?? 'none',
      side: material?.side ?? 0,
      castShadow: object.castShadow,
      receiveShadow: object.receiveShadow,
      frustumCulled: object.frustumCulled,
      transparent: material?.transparent === true,
      depthWrite: material?.depthWrite !== false,
      polygonOffset: material?.polygonOffset === true,
    })
  }
  for (const child of object.children) walkDrawables(child, here, rows)
}
