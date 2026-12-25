import { describe, expect, it } from 'vitest'
import {
  DirectionalLight,
  DoubleSide,
  Mesh,
  MeshDepthMaterial,
  MeshBasicMaterial,
  PCFShadowMap,
  PCFSoftShadowMap,
  PointLight,
  Scene,
  type Object3D,
  type WebGLRenderer,
} from 'three'
import { ShaderWarmup, lightSignature } from '../../src/world/grade/shaderWarmup'
import { stagingBegin, stagingEnd, stagingProgress } from '../../src/world/loading/staging'

/** The drawables a compile root hands three, as `renderer.compile` walks it. */
function visited(root: Object3D): Object3D[] {
  const out: Object3D[] = []
  root.traverse((o) => {
    if ((o as Mesh).isMesh) out.push(o)
  })
  return out
}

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
    const seen: Object3D[][] = []
    let rootLights = 0
    const compile = (root: Object3D) => {
      compiled.push(root)
      // The root is read while three compiles, so it is read here too.
      seen.push(visited(root))
      root.traverseVisible((o) => {
        if ((o as PointLight).isLight) rootLights++
      })
      programs.push(slow)
    }

    expect(warmup.prepare(scene, compile, 16)).toBe(true)
    // One compile, over just the new object -- and the lamp it carries is not
    // gathered a second time from the root (it is already in the scene).
    expect(compiled).toHaveLength(1)
    expect(seen[0]).toEqual([late])
    expect(rootLights).toBe(0)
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
    const seen: Object3D[][] = []
    body.material = new MeshBasicMaterial()
    warmup.prepare(scene, (root) => seen.push(visited(root)), 16)
    warmup.release()
    expect(seen).toEqual([[body]])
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

  it('does not finish the first batch while parts of the world are still mounting', () => {
    const programs = [fakeProgram(true)]
    const warmup = new ShaderWarmup(fakeRenderer(programs))
    const scene = new Scene()
    scene.add(mesh())
    stagingBegin(2)
    try {
      const compiled: (Object3D | Object3D[])[] = []
      const compile = (root: Object3D) => compiled.push(root === scene ? scene : visited(root))
      // Every program so far is ready, but the world is not all in.
      expect(warmup.prepare(scene, compile, 0)).toBe(false)
      const part = mesh()
      scene.add(part)
      stagingProgress(1)
      expect(warmup.prepare(scene, compile, 16)).toBe(false)
      // The part's materials were handed over on their own, not with the scene again.
      expect(compiled).toEqual([scene, [part]])
      stagingEnd()
      expect(warmup.prepare(scene, compile, 32)).toBe(true)
      expect(warmup.ready).toBe(true)
      warmup.release()
    } finally {
      stagingEnd()
    }
  })

  it('compiles the scene again before the first frame if a light arrived late', () => {
    const programs = [fakeProgram(true)]
    const warmup = new ShaderWarmup(fakeRenderer(programs))
    const scene = new Scene()
    scene.add(new PointLight(), mesh())
    stagingBegin(1)
    try {
      const compiled: Object3D[] = []
      const compile = (root: Object3D) => compiled.push(root)
      expect(warmup.prepare(scene, compile, 0)).toBe(false)
      const lamp = new PointLight()
      const part = mesh()
      part.add(lamp)
      scene.add(part)
      expect(lightSignature(scene)).toBe('PointLight:2')
      stagingEnd()
      // The new light makes the programs compiled so far stale: the whole scene
      // goes to the driver again and this frame is not drawn.
      expect(warmup.prepare(scene, compile, 16)).toBe(false)
      expect(compiled[compiled.length - 1]).toBe(scene)
      expect(warmup.prepare(scene, compile, 32)).toBe(true)
      warmup.release()
    } finally {
      stagingEnd()
    }
  })

  it('compiles the shadow pass\'s depth program for each caster before the first frame', () => {
    const compiledFor: { material: unknown; proto: unknown }[] = []
    const renderer = {
      info: { programs: [fakeProgram(true)] },
      shadowMap: { type: PCFShadowMap, enabled: true },
      localClippingEnabled: false,
      getRenderTarget: () => null,
      setRenderTarget: () => {},
      compile: (root: Object3D) => {
        root.traverse((o) => compiledFor.push({ material: (o as Mesh).material, proto: Object.getPrototypeOf(o) }))
      },
    }
    const warmup = new ShaderWarmup(renderer as unknown as WebGLRenderer)
    const scene = new Scene()
    const sun = new DirectionalLight()
    sun.castShadow = true
    const caster = mesh()
    caster.castShadow = true
    ;(caster.material as MeshBasicMaterial).side = DoubleSide
    const bystander = mesh()
    scene.add(sun, caster, bystander)
    warmup.prepare(scene, () => {}, 0)
    expect(compiledFor).toHaveLength(1)
    // A stand-in for the caster itself (its instancing, skinning, geometry),
    // wearing the depth material three's shadow pass would use for it.
    expect(compiledFor[0].proto).toBe(caster)
    const depth = compiledFor[0].material as MeshDepthMaterial
    expect(depth.isMeshDepthMaterial).toBe(true)
    expect(depth.side).toBe(DoubleSide)
    // The real caster is untouched.
    expect((caster.material as MeshBasicMaterial).isMeshBasicMaterial).toBe(true)
  })

  it('recompiles an object whose material turned double-sided before the first frame', () => {
    const program = fakeProgram()
    const warmup = new ShaderWarmup(fakeRenderer([program]))
    const scene = new Scene()
    const ground = mesh()
    scene.add(mesh(), ground)
    const seen: (Object3D | Object3D[])[] = []
    const compile = (root: Object3D) => seen.push(root === scene ? scene : visited(root))
    warmup.prepare(scene, compile, 0)
    // As the terrain does, in an effect after its first commit.
    ;(ground.material as MeshBasicMaterial).side = DoubleSide
    warmup.prepare(scene, compile, 16)
    expect(seen).toEqual([scene, [ground]])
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
