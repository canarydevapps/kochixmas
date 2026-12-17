/**
 * Tests for the parts of the harness that are arithmetic rather than hardware.
 *
 *     node --test src/world/perf/perf.test.ts
 *
 * Node 23+ strips the types itself, so there is no build step and no test
 * runner to install. That matters more than it sounds: a measurement tool
 * whose own sums are wrong does not report a problem, it INVENTS one, and
 * somebody then spends a night optimising a subsystem that was never the
 * cost. The quantiles, the instancing multiply and the throughput divisions
 * are the three places that could silently lie, so they are the three places
 * with tests.
 *
 * What is deliberately NOT tested here: the GPU timer, the calibration pass
 * and the probe. Those need a GPU, a WebGL2 context and a running render loop;
 * in Node they would need so much mocking that the test would only prove the
 * mock works. They are verified by running `measure()` against the live page,
 * which is the only honest way to check them.
 *
 * `sceneCensus` IS tested here, and can be, because it imports `Object3D` as a
 * TYPE only -- it walks `children`, reads a few `is*` flags and counts. Plain
 * objects shaped like three's are enough, and the test below is the reason the
 * module takes `Object3D` rather than `Scene`.
 */

/*
 * `tsconfig.app.json` sets `types: ["vite/client"]`, which stops TypeScript
 * picking up `@types/node` automatically even though it is installed. A
 * triple-slash reference is explicit and is honoured regardless of that
 * option, so this file typechecks without anyone having to widen the app's
 * tsconfig for the sake of one test.
 */
/// <reference types="node" />

import assert from 'node:assert/strict'
import test from 'node:test'
import type { Object3D } from 'three'
import { quantile, summarise, round } from './stats.ts'
import { censusOf, hideSubtree, hideDrawables, hideDrawablesNow } from './sceneCensus.ts'
import { estimateMemory } from './memory.ts'
import { postTrafficBytes, project, MIDRANGE_ANDROID, type FrameDemand } from './budget.ts'

test('quantile interpolates and does not fall off the ends', () => {
  const sorted = [1, 2, 3, 4, 5]
  assert.equal(quantile(sorted, 0), 1)
  assert.equal(quantile(sorted, 1), 5)
  assert.equal(quantile(sorted, 0.5), 3)
  // 0.25 of four gaps is one gap: exactly the second element.
  assert.equal(quantile(sorted, 0.25), 2)
  // Between elements it interpolates rather than rounding to a neighbour.
  assert.equal(quantile([0, 10], 0.5), 5)
  assert.equal(quantile([], 0.5), 0)
  assert.equal(quantile([7], 0.9), 7)
})

test('summarise reports the floor and the tail separately from the mean', () => {
  // Ninety-nine cheap frames and one catastrophic one: the shape a real frame
  // sample actually has.
  const samples = [...Array<number>(99).fill(10), 1000]
  const summary = summarise(samples)
  assert.equal(summary.n, 100)
  assert.equal(summary.median, 10)
  assert.equal(summary.p05, 10)
  // The mean is dragged almost 10% above a figure no frame ever took, which is
  // precisely why nothing in the harness is budgeted against it.
  assert.ok(summary.mean > 19 && summary.mean < 20)
  // p95 stays in the body of the distribution with one outlier in a hundred.
  assert.equal(summary.p95, 10)
  assert.deepEqual(summarise([]), { n: 0, p05: 0, median: 0, p95: 0, mean: 0 })
})

test('round does not accumulate binary float noise', () => {
  assert.equal(round(0.1 + 0.2, 3), 0.3)
  assert.equal(round(2.5551, 2), 2.56)
  assert.equal(round(1234.5678, 0), 1235)
})

test('census counts instanced triangles per instance, not per buffer', () => {
  // The crowd's shape: one InstancedMesh, a small body, many copies. A census
  // that reported the buffer size would say 420 triangles for 880 people.
  const crowd = group('crowd', [
    instancedMesh(880, 1260, { castShadow: true }),
  ])
  const nodes = census(group('root', [crowd]))
  assert.equal(nodes.length, 1)
  assert.equal(nodes[0].label, 'crowd')
  assert.equal(nodes[0].instances, 880)
  assert.equal(nodes[0].triangles, 880 * (1260 / 3))
  assert.equal(nodes[0].drawables, 1)
  assert.equal(nodes[0].shadowCasters, 1)
})

test('census ignores hidden subtrees, so it agrees with the renderer', () => {
  const visible = group('shown', [mesh(300)])
  const hidden = group('hidden', [mesh(90_000)])
  hidden.visible = false
  const nodes = census(group('root', [visible, hidden]))
  const byLabel = new Map(nodes.map((node) => [node.label, node]))
  assert.equal(byLabel.get('shown')?.triangles, 100)
  assert.equal(byLabel.get('hidden')?.triangles, 0)
  assert.equal(byLabel.get('hidden')?.drawables, 0)
})

test('census sorts by triangles and names anonymous groups structurally', () => {
  const small = group('', [mesh(30)])
  const big = group('', [mesh(3000)])
  const nodes = census(group('root', [small, big]))
  assert.equal(nodes[0].triangles, 1000)
  assert.equal(nodes[1].triangles, 10)
  // No name and no perfTag: the label has to come from the structure.
  assert.match(nodes[0].label, /Group\[Mesh\]/)
})

test('census prefers an explicit perfTag over a name', () => {
  const tagged = group('whatever', [mesh(3)])
  tagged.userData.perfTag = 'veli/dj'
  assert.equal(census(group('root', [tagged]))[0].label, 'veli/dj')
})

test('census counts only lights that cost a shader loop', () => {
  const lit = group('lights', [
    { ...base(), isLight: true },
    { ...base(), isLight: true, isAmbientLight: true },
    { ...base(), isLight: true, isHemisphereLight: true },
  ])
  assert.equal(census(group('root', [lit]))[0].lights, 1)
})

test('hideSubtree restores visibility even when the body throws', () => {
  const node = group('x', [])
  assert.equal(node.visible, true)
  assert.throws(() => {
    hideSubtree(node as unknown as Object3D, () => {
      assert.equal(node.visible, false)
      throw new Error('boom')
    })
  }, /boom/)
  assert.equal(node.visible, true)
})

test('post-processing traffic counts a read and a write for every pass', () => {
  // The bloom chain as this project actually builds it: a half-float scene
  // target at full resolution plus a pinned 360 px mip chain.
  const framePixels = 1920 * 1080
  const bytes = postTrafficBytes({
    fullScreenPasses: 2,
    framePixels,
    frameBytesPerPixel: 8,
    mipPixels: 0,
    mipBytesPerPixel: 8,
  })
  // 2 passes x 2.07 Mpx x 8 bytes, read and written: ~66 MB.
  assert.equal(bytes, 2 * framePixels * 8 * 2)
  assert.ok(bytes / 1e6 > 66 && bytes / 1e6 < 67)

  /*
   * And the finding this test exists to pin down: the pinned 360 px mip chain
   * is NOT a rounding error beside the full-resolution passes. Six passes at
   * 360x203 half-float is ~7 MB of traffic against the full passes' ~66 MB --
   * about a ninth, not a hundredth.
   *
   * Which says where the lever is. Halving BLOOM_WIDTH would take a ninth of
   * the chain's cost down to a thirty-sixth and leave 90% of it untouched,
   * because the expensive part is the two FULL-RESOLUTION passes, and those
   * scale with the display, not with BLOOM_WIDTH. The pinned mip was already
   * the right decision; the remaining cost is the half-float scene target.
   */
  const withMips = postTrafficBytes({
    fullScreenPasses: 2,
    framePixels,
    frameBytesPerPixel: 8,
    mipPixels: 360 * 203 * 6,
    mipBytesPerPixel: 8,
  })
  const mipShare = (withMips - bytes) / bytes
  assert.ok(mipShare > 0.08 && mipShare < 0.15, `mip share ${mipShare}`)
})

test('project turns a demand into limits that sum to its floor', () => {
  const demand: FrameDemand = {
    pixels: 1_000_000,
    triangles: 500_000,
    drawCalls: 60,
    postBytes: 32_000_000,
    shadowTexels: 2048 * 2048,
  }
  const projection = project(demand, MIDRANGE_ANDROID)
  const gpuLines = projection.lines.filter(
    (line) => !line.limit.includes('CPU'),
  )
  const sum = gpuLines.reduce((total, line) => total + line.ms, 0)
  // The floor is the GPU lines only -- draw-call submission is CPU and runs
  // alongside, so adding it in would double-count the frame.
  assert.ok(Math.abs(sum - projection.floorMs) < 0.05, `${sum} vs ${projection.floorMs}`)
  // Sorted worst-first, and the verdict names the worst.
  assert.ok(projection.lines[0].ms >= projection.lines[1].ms)
  assert.ok(projection.verdict.includes(projection.lines[0].limit))
})

test('project is monotonic in every input', () => {
  const base: FrameDemand = {
    pixels: 1_000_000,
    triangles: 500_000,
    drawCalls: 60,
    postBytes: 32_000_000,
    shadowTexels: 0,
  }
  const floor = project(base, MIDRANGE_ANDROID).floorMs
  for (const key of ['pixels', 'triangles', 'postBytes', 'shadowTexels'] as const) {
    const worse = project({ ...base, [key]: base[key] + 1_000_000 }, MIDRANGE_ANDROID)
    assert.ok(worse.floorMs > floor, `${key} did not increase the floor`)
  }
})

test('the verdict refuses to promise 60 Hz once the floor passes a frame', () => {
  const heavy: FrameDemand = {
    pixels: 2_500_000,
    triangles: 2_000_000,
    drawCalls: 200,
    postBytes: 120_000_000,
    shadowTexels: 4096 * 4096,
  }
  const projection = project(heavy, MIDRANGE_ANDROID)
  assert.ok(projection.floorMs > 22)
  assert.doesNotMatch(projection.verdict, /room at 60/)
})

/* --- the smallest thing that is shaped like a three.js object ------------ */

type FakeObject = {
  type: string
  name: string
  visible: boolean
  castShadow: boolean
  userData: Record<string, unknown>
  children: FakeObject[]
  /** three's own walk. `estimateMemory` uses it; the census walks children. */
  traverse: (visit: (node: FakeObject) => void) => void
  isMesh?: boolean
  isLight?: boolean
  isAmbientLight?: boolean
  isHemisphereLight?: boolean
  count?: number
  instanceMatrix?: object
  instanceColor?: object
  /*
   * `index.count` is what the census reads (triangles) and `*.array.byteLength`
   * is what the memory estimate reads (bytes). A fixture may carry either, so
   * both are optional here rather than two separate fake shapes.
   */
  geometry?: {
    index?: { count?: number; array?: { byteLength: number } } | null
    attributes?: Record<string, { array?: { byteLength: number } }>
  }
  material?: Record<string, unknown>
}

function base(): FakeObject {
  const node: FakeObject = {
    type: 'Object3D',
    name: '',
    visible: true,
    castShadow: false,
    userData: {},
    children: [],
    traverse: (visit) => {
      visit(node)
      for (const child of node.children) child.traverse(visit)
    },
  }
  return node
}

function group(name: string, children: FakeObject[]): FakeObject {
  return rebind({ ...base(), type: 'Group', name, children })
}

/**
 * Re-point `traverse` at the object it is actually on.
 *
 * `{ ...base() }` copies the closure from the object `base()` built, so the
 * copy's `traverse` walks the ORIGINAL's children -- an empty list -- and every
 * memory test silently measured nothing. Spread and closures do not mix.
 */
function rebind(node: FakeObject): FakeObject {
  node.traverse = (visit) => {
    visit(node)
    for (const child of node.children) child.traverse(visit)
  }
  return node
}

function mesh(vertices: number): FakeObject {
  return rebind({
    ...base(),
    type: 'Mesh',
    isMesh: true,
    geometry: { index: { count: vertices } },
    material: { type: 'MeshStandardMaterial' },
  })
}

function instancedMesh(
  count: number,
  vertices: number,
  options: { castShadow?: boolean } = {},
): FakeObject {
  return {
    ...mesh(vertices),
    type: 'InstancedMesh',
    count,
    castShadow: options.castShadow ?? false,
  }
}

/**
 * The one cast in this file. `censusOf` wants an `Object3D`; a `FakeObject` is
 * not one, and making it one would mean constructing real three.js objects,
 * which would drag a renderer into a test of arithmetic. The cast is confined
 * to this function so every test above reads as ordinary code.
 */
function census(root: FakeObject) {
  return censusOf(root as unknown as Object3D)
}

test('hideDrawables hides meshes and leaves lights alone', () => {
  /*
   * The regression this pins. Hiding a group that contains a light changes the
   * scene's light count, and three keys its program cache on that -- so every
   * material in the scene gets recompiled, twice (once hiding, once restoring).
   * On this project that is seventy-odd compiles and tens of seconds, and the
   * attribution phase it was inside timed out every time. The fix is to hide
   * the DRAWABLES and leave the lights lit, which also makes the difference a
   * cleaner measurement: same lights, same programs, less geometry.
   */
  const light = { ...base(), isLight: true }
  const box = mesh(300)
  const alreadyHidden = mesh(300)
  alreadyHidden.visible = false
  const node = group('lit', [light, box, alreadyHidden])

  hideDrawables(node as unknown as Object3D, () => {
    assert.equal(box.visible, false, 'the mesh should be hidden')
    assert.equal(light.visible, true, 'the light must stay visible')
    assert.equal(node.visible, true, 'the group itself must stay visible')
  })

  assert.equal(box.visible, true, 'the mesh should be restored')
  assert.equal(light.visible, true)
  assert.equal(
    alreadyHidden.visible,
    false,
    'a mesh that was already hidden must stay hidden, not be switched on',
  )
})

test('hideDrawables restores visibility when the body throws', () => {
  const box = mesh(300)
  const node = group('x', [box])
  assert.throws(() => {
    hideDrawables(node as unknown as Object3D, () => {
      assert.equal(box.visible, false)
      throw new Error('boom')
    })
  }, /boom/)
  assert.equal(box.visible, true)
})

test('hideDrawablesNow hands back a restore that is safe to call twice', () => {
  /*
   * The async footgun this exists to avoid: `hideDrawables(object, body)` is a
   * synchronous try/finally, so an async `body` has its visibility restored the
   * moment it returns its promise -- before any frame of the measurement runs.
   * The attribution table that produced looked entirely plausible and measured
   * nothing at all.
   */
  const box = mesh(300)
  const node = group('x', [box])
  const restore = hideDrawablesNow(node as unknown as Object3D)
  assert.equal(box.visible, false)
  restore()
  assert.equal(box.visible, true)
  // Idempotent: a `finally` that runs after an explicit restore must not
  // un-hide something a later caller has deliberately hidden.
  box.visible = false
  restore()
  assert.equal(box.visible, false)
})

test('estimateMemory sizes textures, mip chains and instance buffers', () => {
  const texture = {
    isTexture: true,
    image: { width: 2048, height: 2048 },
    format: 1023, // RGBAFormat
    type: 1009, // UnsignedByteType
    generateMipmaps: true,
  }
  const node = rebind({
    ...base(),
    isMesh: true,
    count: 100,
    instanceMatrix: {},
    instanceColor: {},
    geometry: {
      attributes: { position: { array: { byteLength: 1200 } } },
      index: { array: { byteLength: 600 } },
    },
    material: { map: texture },
  })
  const root = group('root', [node])
  const estimate = estimateMemory(root as unknown as Object3D)

  // 2048 * 2048 * 4 bytes = 16.78 MB, plus a third again for the mip chain.
  assert.equal(estimate.textureBytes, Math.round(2048 * 2048 * 4 * 4 / 3))
  assert.equal(estimate.textureCount, 1)
  assert.deepEqual(estimate.largestTexture, [2048, 2048, estimate.textureBytes])
  assert.equal(estimate.geometryBytes, 1800)
  // 100 instances: 64 bytes of matrix and 12 of colour each.
  assert.equal(estimate.instanceBytes, 100 * 76)
  assert.equal(
    estimate.totalBytes,
    estimate.textureBytes + estimate.geometryBytes + estimate.instanceBytes,
  )
})

test('estimateMemory counts a shared texture once and finds one in a uniform', () => {
  const shared = {
    isTexture: true,
    image: { width: 64, height: 64 },
    format: 1023,
    type: 1009,
    generateMipmaps: false,
  }
  const a = rebind({ ...base(), isMesh: true, material: { map: shared } })
  // The second mesh reaches the same texture through a uniform, which is how
  // every hand-written shader in this project holds one.
  const b = rebind({
    ...base(),
    isMesh: true,
    material: { uniforms: undefined, tMap: { value: shared } },
  })
  const estimate = estimateMemory(group('root', [a, b]) as unknown as Object3D)
  assert.equal(estimate.textureCount, 1, 'a shared texture must not be double-counted')
  assert.equal(estimate.textureBytes, 64 * 64 * 4)
})

test('estimateMemory sizes a half-float texture at two bytes a channel', () => {
  /*
   * Pins the constant table. An earlier draft hard-coded FloatType and
   * HalfFloatType and had them transposed, which doubled every half-float
   * texture in the estimate.
   */
  const half = {
    isTexture: true,
    image: { width: 16, height: 16 },
    format: 1023, // RGBAFormat
    type: 1016, // HalfFloatType
    generateMipmaps: false,
  }
  const estimate = estimateMemory(
    group('root', [
      rebind({ ...base(), isMesh: true, material: { map: half } }),
    ]) as unknown as Object3D,
  )
  assert.equal(estimate.textureBytes, 16 * 16 * 4 * 2)
})
