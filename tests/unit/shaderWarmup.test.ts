import { describe, expect, it } from 'vitest'
import {
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PCFSoftShadowMap,
  PointLight,
  Scene,
  type Object3D,
  type WebGLRenderer,
} from 'three'
import { ShaderWarmup } from '../../src/world/grade/shaderWarmup'

/**
 * `ShaderWarmup` decides whether a frame may be drawn, so what is pinned here
 * is that decision: nothing is drawn before the first batch of programs is
 * ready, a late arrival is held out alone and put back, and a driver that never
 * answers cannot leave the canvas empty for ever. No GL: the renderer is the
 * three fields the class reads.
 */

type FakeProgram = { ready: boolean; isReady: () => boolean; reads: number; getUniforms: () => void; getAttributes: () => void }

function fakeProgram(ready = false): FakeProgram {
  const program: FakeProgram = {
    ready,
    reads: 0,
    isReady: () => program.ready,
    getUniforms: () => {
      program.reads++
    },
    getAttributes: () => {},
  }
  return program
}

function fakeRenderer(programs: FakeProgram[], shadowType: number = PCFShadowMap) {
  const renderer = { info: { programs }, shadowMap: { type: shadowType } }
  return renderer as unknown as WebGLRenderer & { shadowMap: { type: number } }
}

function mesh(): Mesh {
  return new Mesh(undefined, new MeshBasicMaterial())
}

describe('ShaderWarmup', () => {
  it('draws nothing until every program of the first batch is ready', () => {
    const program = fakeProgram()
    const warmup = new ShaderWarmup(fakeRenderer([program]))
    const scene = new Scene()
    scene.add(mesh(), mesh())
    const compiled: Object3D[] = []
    const compile = (root: Object3D) => compiled.push(root)

    expect(warmup.prepare(scene, compile, 0)).toBe(false)
    expect(warmup.prepare(scene, compile, 16)).toBe(false)
    // One call for the whole scene, not one per object and not one per frame.
    expect(compiled).toEqual([scene])

    program.ready = true
    expect(warmup.prepare(scene, compile, 32)).toBe(true)
    expect(warmup.ready).toBe(true)
    warmup.release()
  })

  it('reads a finished program once, before the frame that first uses it', () => {
    const program = fakeProgram(true)
    const warmup = new ShaderWarmup(fakeRenderer([program]))
    const scene = new Scene()
    scene.add(mesh())
    expect(warmup.prepare(scene, () => {}, 0)).toBe(true)
    warmup.release()
    scene.add(mesh())
    warmup.prepare(scene, () => {}, 16)
    warmup.release()
    expect(program.reads).toBe(1)
  })

  it('holds a late arrival out of the frame by itself, and puts it back', () => {
    const programs = [fakeProgram(true)]
    const warmup = new ShaderWarmup(fakeRenderer(programs))
    const scene = new Scene()
    const first = mesh()
    scene.add(first)
    expect(warmup.prepare(scene, () => {}, 0)).toBe(true)
    warmup.release()

    // A body arrives carrying a light. Its program is not ready yet.
    const late = mesh()
    const lamp = new PointLight()
    late.add(lamp)
    late.layers.set(3)
    const maskBefore = late.layers.mask
    scene.add(late)
    const slow = fakeProgram()
    const compiled: Object3D[] = []
    const compile = (root: Object3D) => {
      compiled.push(root)
      programs.push(slow)
    }

    expect(warmup.prepare(scene, compile, 16)).toBe(true)
    expect(compiled).toEqual([late])
    expect(late.layers.mask).toBe(0)
    // `visible` is untouched: hiding the mesh that way would hide its light,
    // change the scene's light count, and recompile every lit program.
    expect(late.visible).toBe(true)
    expect(lamp.visible).toBe(true)
    expect(first.layers.mask).not.toBe(0)
    warmup.release()
    expect(late.layers.mask).toBe(maskBefore)

    slow.ready = true
    expect(warmup.prepare(scene, compile, 32)).toBe(true)
    expect(late.layers.mask).toBe(maskBefore)
    warmup.release()
  })

  it('notices a material swapped on an object it has already seen', () => {
    const warmup = new ShaderWarmup(fakeRenderer([fakeProgram(true)]))
    const scene = new Scene()
    const body = mesh()
    scene.add(body)
    warmup.prepare(scene, () => {}, 0)
    warmup.release()
    const compiled: Object3D[] = []
    body.material = new MeshBasicMaterial()
    warmup.prepare(scene, (root) => compiled.push(root), 16)
    warmup.release()
    expect(compiled).toEqual([body])
  })

  it('makes three\'s own shadow-filter substitution before compiling', () => {
    const renderer = fakeRenderer([fakeProgram(true)], PCFSoftShadowMap)
    const warmup = new ShaderWarmup(renderer)
    const scene = new Scene()
    scene.add(mesh())
    let typeAtCompile = -1
    warmup.prepare(scene, () => {
      typeAtCompile = renderer.shadowMap.type
    }, 0)
    expect(typeAtCompile).toBe(PCFShadowMap)
  })

  it('gives up on a driver that never answers instead of leaving the canvas empty', () => {
    const warmup = new ShaderWarmup(fakeRenderer([fakeProgram()]))
    const scene = new Scene()
    scene.add(mesh())
    expect(warmup.prepare(scene, () => {}, 0)).toBe(false)
    expect(warmup.prepare(scene, () => {}, 59_000)).toBe(false)
    expect(warmup.prepare(scene, () => {}, 61_000)).toBe(true)
  })

  it('lets everything through at once where programs cannot report readiness', () => {
    // No `isReady`: the shape of a renderer without the parallel-compile path.
    const renderer = { info: { programs: [{}] }, shadowMap: { type: PCFShadowMap } }
    const warmup = new ShaderWarmup(renderer as unknown as WebGLRenderer)
    const scene = new Scene()
    scene.add(mesh())
    expect(warmup.prepare(scene, () => {}, 0)).toBe(true)
  })
})
