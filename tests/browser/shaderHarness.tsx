/**
 * THE GLSL COMPILE HARNESS.
 *
 * This page exists because `tsc` and `vite build` are both green on a shader
 * that never compiles. This tree has already shipped a water shader that
 * rendered nothing for exactly that reason. The only thing that can answer
 * "does this GLSL compile" is a GL driver, so this page takes every shader the
 * project defines, puts it through a real WebGL2 context, and records whether
 * the program linked.
 *
 * It is loaded by `tests/browser/shaders.test.ts` in headless Chrome, served
 * off the dev server so Vite does the TypeScript and JSX for us. It publishes
 * its findings on `window.__SHADER_REPORT__` and sets
 * `window.__SHADER_DONE__ = true` when it is finished.
 *
 * TWO HALVES, because the shaders come in two shapes:
 *
 *   PART A  Factory-reachable. A module exports a function that returns the
 *           material (or an object holding it). Built directly and compiled
 *           with `renderer.compile`.
 *
 *   PART B  Built inline inside a .tsx component body with no exported
 *           factory. Unreachable by import, so the component is mounted in a
 *           real react-three-fiber root and rendered.
 *
 * HOW A FAILURE IS DETECTED, three independent ways, because any one of them
 * can be fooled:
 *   1. gl.getProgramParameter(program, LINK_STATUS) on every native program
 *      three has built. This is the ground truth and cannot be faked.
 *   2. console.error capture. three.js reports shader errors through
 *      console.error rather than by throwing, so a silent log is a silent bug.
 *   3. A non-zero program count per item. An item that produces NO program has
 *      not been tested at all — the single worst outcome for a suite like this
 *      — so it is reported as a failure rather than a pass.
 */

import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  BoxGeometry,
  Color,
  ConeGeometry,
  InstancedMesh,
  Mesh,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
} from 'three'

// ---------------------------------------------------------------------------
// PART A imports — everything reachable without React.
// ---------------------------------------------------------------------------
import { createFacadeMaterial } from '../../src/world/city/facade'
import { createGroundMaterial } from '../../src/world/detail/groundShader'
import { createScatterMaterial } from '../../src/world/detail/scatter'
import { NightBloom } from '../../src/world/grade/bloom'
import { createWaterMaterial } from '../../src/world/marine/water/waterSurface'
import { createCharMaterial } from '../../src/world/pappanji/Pappanji'
import { Calibration } from '../../src/world/perf/calibration'
import { buildSignAtlas, createSignMesh } from '../../src/world/shops/signAtlas'
import { createLedWall } from '../../src/world/stage/ledWall'
import { createStageLightRig } from '../../src/world/stage/stageLights'
import { createDjLightRig } from '../../src/world/veli/dj/djLights'
import {
  createLedGeometry,
  ledFragmentShader,
  ledVertexShader,
} from '../../src/world/veli/dj/rigGeometry'
import { createVideoWall } from '../../src/world/veli/dj/videoWall'

export type ShaderResult = {
  name: string
  /** The module the shader comes from, for routing a failure to its owner. */
  source: string
  /** 'factory' (Part A) or 'component' (Part B). */
  reach: 'factory' | 'component'
  ok: boolean
  /** Native programs three built while this item was compiling. */
  programs: number
  /** Programs that failed to LINK. Any value above zero is a hard failure. */
  linkFailures: number
  /** Everything console.error saw, including three's shader error reports. */
  errors: string[]
  /** An exception thrown while building or mounting the item. */
  threw: string | null
}

export type ShaderReport = {
  contextOk: boolean
  renderer: string
  vendor: string
  glVersion: string
  shadingLanguage: string
  toneMapping: number
  bloomSupported: boolean | null
  results: ShaderResult[]
  totalPrograms: number
  /** A GL error latched at the very end of the run. 0 is clean. */
  finalGlError: number
}

declare global {
  interface Window {
    __SHADER_REPORT__?: ShaderReport
    __SHADER_DONE__?: boolean
    __SHADER_FATAL__?: string
  }
}

const log = (text: string): void => {
  const node = document.getElementById('log')
  if (node !== null) node.textContent = `${node.textContent ?? ''}\n${text}`
}

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

const canvas = document.createElement('canvas')
canvas.width = 640
canvas.height = 360
document.body.appendChild(canvas)

const gl2 = canvas.getContext('webgl2')

const renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false })
renderer.setSize(640, 360, false)
/*
 * Tone mapping ON, deliberately. `waterSurface.ts` and the ground/scatter
 * patches carry explicit warnings that double-including
 * `<tonemapping_pars_fragment>` silently fails to link — a test with tone
 * mapping off would compile a different program and would not catch that.
 */
renderer.toneMapping = ACESFilmicToneMapping
renderer.outputColorSpace = SRGBColorSpace
renderer.debug.checkShaderErrors = true

const gl = renderer.getContext()
const camera = new PerspectiveCamera(60, 640 / 360, 0.1, 2000)
camera.position.set(0, 3, 12)
camera.lookAt(0, 2, 0)

// ---------------------------------------------------------------------------
// Error capture
// ---------------------------------------------------------------------------

let captured: string[] = []
const realError = console.error.bind(console)
const realWarn = console.warn.bind(console)
console.error = (...args: unknown[]): void => {
  // The stack matters: three reports problems from deep inside render, and
  // "computed radius is NaN" with no stack tells you nothing about WHICH
  // geometry. Trimmed to the frames above console.error itself.
  const stack = (new Error('trace').stack ?? '')
    .split('\n')
    .slice(2, 12)
    .map((line) => line.trim())
    .join(' <- ')
  captured.push(`${args.map((a) => String(a)).join(' ')}\n    at ${stack}`)
  realError(...args)
}
// three reports some program problems as warnings.
console.warn = (...args: unknown[]): void => {
  const text = args.map((a) => String(a)).join(' ')
  if (/shader|program|glsl|compile|link/i.test(text)) captured.push(`WARN ${text}`)
  realWarn(...args)
}

/** Native programs three currently holds, by identity. */
function nativePrograms(): WebGLProgram[] {
  const out: WebGLProgram[] = []
  for (const entry of renderer.info.programs ?? []) {
    const native = (entry as unknown as { program?: WebGLProgram }).program
    if (native !== undefined && native !== null) out.push(native)
  }
  return out
}

function countLinkFailures(programs: readonly WebGLProgram[]): number {
  let failures = 0
  for (const program of programs) {
    if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) failures += 1
  }
  return failures
}

const results: ShaderResult[] = []

/**
 * Compiles one item. `build` returns an Object3D to render, or null when the
 * item compiles itself (the bloom and calibration passes do their own drawing).
 */
async function run(
  name: string,
  source: string,
  reach: 'factory' | 'component',
  build: () => Object3D | null | Promise<Object3D | null>,
): Promise<void> {
  captured = []
  const seen = new Set(nativePrograms())
  let threw: string | null = null
  let fresh: WebGLProgram[] = []

  try {
    const object = await build()
    if (object !== null) {
      const scene = new Scene()
      scene.add(object)
      // compile() builds the programs; render() guarantees they are actually
      // used, which is when three runs its deferred diagnostics.
      renderer.compile(scene, camera)
      renderer.render(scene, camera)
      renderer.render(scene, camera)
    }
    fresh = nativePrograms().filter((p) => !seen.has(p))
  } catch (error) {
    threw = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    fresh = nativePrograms().filter((p) => !seen.has(p))
  }

  const linkFailures = countLinkFailures(fresh)
  const errors = captured.slice()
  results.push({
    name,
    source,
    reach,
    // An item that built no program at all has not been tested, which is
    // reported as a failure on purpose: a suite that silently tests nothing is
    // worse than no suite.
    ok: threw === null && linkFailures === 0 && errors.length === 0 && fresh.length > 0,
    programs: fresh.length,
    linkFailures,
    errors,
    threw,
  })
  log(`${linkFailures === 0 && threw === null ? 'ok  ' : 'FAIL'} ${name} (${fresh.length} prog)`)
  // Yield so the log paints and the GPU process is not starved.
  await new Promise((resolve) => setTimeout(resolve, 0))
}

function meshOf(material: Material, geometry: BufferGeometry = new BoxGeometry(2, 2, 2)): Mesh {
  return new Mesh(geometry, material)
}

/** Scratch transform for filling an InstancedMesh. */
const dummy = new Object3D()

async function partA(): Promise<void> {
  await run('facade (onBeforeCompile)', 'src/world/city/facade.ts', 'factory', () =>
    meshOf(createFacadeMaterial().material),
  )

  await run('ground (onBeforeCompile)', 'src/world/detail/groundShader.ts', 'factory', () =>
    meshOf(createGroundMaterial('ground', new Color('#2e2b27')).material, new PlaneGeometry(40, 40)),
  )

  await run('scatter (onBeforeCompile)', 'src/world/detail/scatter.ts', 'factory', () =>
    meshOf(
      createScatterMaterial({
        color: new Color('#5c7a3a'),
        wrap: 52,
        // Ascending on purpose: the fragment smoothsteps uRange.x -> uRange.y
        // and uPlant.x -> uPlant.y, and a descending pair here would create a
        // reversed-edge smoothstep at runtime, which is undefined in GLSL.
        range: [18, 24] as const,
        plant: [0.35, 0.6] as const,
        tintMode: 0,
        wash: 0.4,
      }).material,
    ),
  )

  await run('pappanji char (onBeforeCompile)', 'src/world/pappanji/Pappanji.tsx', 'factory', () =>
    meshOf(createCharMaterial({}).material),
  )

  // The water shader's TEXT changes with the reflector capacity, so each
  // bucket is a different program and each must be compiled. Capacity 0 takes
  // the stub branch; 8 and 24 unroll the reflection loop.
  for (const capacity of [0, 8, 24]) {
    await run(
      `water (reflectorCapacity ${capacity})`,
      'src/world/marine/water/waterSurface.ts',
      'factory',
      () => meshOf(createWaterMaterial({ reflectorCapacity: capacity }), new PlaneGeometry(80, 80)),
    )
  }
  // The see-through patch over the fish pen and the silt floor under it are
  // their own programs (Backwaters builds both).
  await run('water (see-through window)', 'src/world/marine/water/waterSurface.ts', 'factory', () =>
    meshOf(createWaterMaterial({ reflectorCapacity: 24, seeThrough: 0.42 }), new PlaneGeometry(80, 80)),
  )
  await run('water (horizon floor)', 'src/world/marine/water/waterSurface.ts', 'factory', () =>
    meshOf(createWaterMaterial({ reflectorCapacity: 0, chop: false, floor: true }), new PlaneGeometry(80, 80)),
  )

  await run('shop sign atlas', 'src/world/shops/signAtlas.ts', 'factory', () => {
    const atlas = buildSignAtlas([
      { line1: 'Chai', line2: 'Kada', board: '#1b4b3a', ink: '#f6e7c8' },
      { line1: 'Fish Fry', board: '#7a1f24', ink: '#ffe9b0' },
    ])
    const signs = createSignMesh(atlas, [
      { sign: 0, position: [0, 2, 0], yaw: 0, width: 1.6, glow: 1 },
      { sign: 1, position: [2, 2, 0], yaw: 0.3, width: 1.4, glow: 0.4 },
    ])
    return signs.mesh
  })

  await run('LED wall (stage)', 'src/world/stage/ledWall.ts', 'factory', () => createLedWall().mesh)

  await run('stage light beams', 'src/world/stage/stageLights.ts', 'factory', () => {
    const rig = createStageLightRig()
    return rig.group
  })

  await run('DJ light beams', 'src/world/veli/dj/djLights.ts', 'factory', () => {
    const rig = createDjLightRig(1)
    /*
     * MUST be an InstancedMesh, not a Mesh. The beam vertex shader reads
     * `instanceMatrix`, which three only declares in the prefix when the
     * object is instanced — on a plain Mesh it fails to compile with
     * "'instanceMatrix' : undeclared identifier". That is a property of how
     * the rig uses the material, not a bug in the material, and getting it
     * wrong here would have been reported as a shader bug that is not one.
     */
    const beams = new InstancedMesh(new ConeGeometry(0.6, 8, 10, 1, true), rig.beamMaterial, 8)
    for (let i = 0; i < 8; i += 1) {
      dummy.position.set(i * 2 - 7, 6, 0)
      dummy.updateMatrix()
      beams.setMatrixAt(i, dummy.matrix)
    }
    beams.instanceMatrix.needsUpdate = true
    return beams
  })

  await run('DJ video wall', 'src/world/veli/dj/videoWall.ts', 'factory', () =>
    createVideoWall().mesh,
  )

  // Exported as raw strings and assembled by the DJ component. Paired here so
  // the strings themselves are compiled even if nobody mounts DjSetup.
  await run('DJ rig LED points', 'src/world/veli/dj/rigGeometry.ts', 'factory', () => {
    const geometry = createLedGeometry(7701)
    const material = new ShaderMaterial({
      vertexShader: ledVertexShader,
      fragmentShader: ledFragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uPunch: { value: 0 },
        uLevel: { value: 0 },
        uBeats: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })
    return new Mesh(geometry, material)
  })

  // The five bloom passes are RawShaderMaterials with module-private source;
  // the only way to compile them is to run the class.
  await run('night bloom (5 passes)', 'src/world/grade/bloom.ts', 'factory', () => {
    const bloom = new NightBloom(renderer)
    bloomSupported = bloom.supported
    bloom.setSize(640, 360, 1)
    bloom.setNight(1)
    const scene = new Scene()
    scene.add(meshOf(createWaterMaterial({ reflectorCapacity: 0 }), new PlaneGeometry(10, 10)))
    bloom.render(scene, camera)
    return null
  })

  // The only GLSL ES 3.00 shader in the project. `warm()` is what compiles it.
  await run('perf calibration (GLSL3)', 'src/world/perf/calibration.ts', 'factory', () => {
    const calibration = new Calibration(renderer)
    calibration.warm()
    return null
  })
}

let bloomSupported: boolean | null = null

// ---------------------------------------------------------------------------
// PART B — shaders built inline inside components.
// ---------------------------------------------------------------------------

async function partB(): Promise<void> {
  // Imported lazily so a failure to resolve R3F does not take Part A with it.
  const [{ createRoot, advance, extend }, React, THREE] = await Promise.all([
    import('@react-three/fiber'),
    import('react'),
    import('three'),
  ])

  /*
   * R3F 9 does not auto-register the three namespace. `<Canvas>` does it for
   * you; `createRoot` does not, so every `<meshStandardMaterial>` and
   * `<circleGeometry>` in these components throws
   * "is not part of the THREE namespace! Did you forget to extend?" and the
   * component mounts as nothing. That reads as "zero programs", which looks
   * like a broken shader and is not.
   */
  extend(THREE as unknown as Parameters<typeof extend>[0])

  const container = document.getElementById('r3f')
  if (container === null) throw new Error('no #r3f container in the harness page')

  const components: { name: string; source: string; load: () => Promise<unknown> }[] = [
    { name: 'RainTree', source: 'src/world/RainTree.tsx', load: () => import('../../src/world/RainTree') },
    {
      name: 'RainbowBridge',
      source: 'src/world/marine/bridge/RainbowBridge.tsx',
      load: () => import('../../src/world/marine/bridge/RainbowBridge'),
    },
    { name: 'Fire', source: 'src/world/pappanji/Fire.tsx', load: () => import('../../src/world/pappanji/Fire') },
    { name: 'Smoke', source: 'src/world/pappanji/Smoke.tsx', load: () => import('../../src/world/pappanji/Smoke') },
    {
      name: 'ClubEffigies',
      source: 'src/world/pappanji/clubEffigies.tsx',
      load: () => import('../../src/world/pappanji/clubEffigies'),
    },
    { name: 'Stalls', source: 'src/world/shops/Stalls.tsx', load: () => import('../../src/world/shops/Stalls') },
    { name: 'Fireworks', source: 'src/world/sky/Fireworks.tsx', load: () => import('../../src/world/sky/Fireworks') },
    { name: 'DjSetup', source: 'src/world/veli/dj/DjSetup.tsx', load: () => import('../../src/world/veli/dj/DjSetup') },
  ]

  /**
   * Props per component. `night` and `phase` are the only required ones in
   * practice; RainbowBridge's shaders are behind a `lit` conditional, so it
   * gets every plausible spelling of "the lights are on" — a component whose
   * shaders never mount reports zero programs and fails, which is the signal
   * we want rather than a false pass.
   */
  const { createBeatClock, DJ_SEED } = await import('../../src/world/veli/dj/beat')

  const props: Record<string, Record<string, unknown>> = {
    RainTree: { night: 1 },
    RainbowBridge: { night: 1, lit: true },
    Fire: { burnSeconds: 2 },
    Smoke: { burnSeconds: 2 },
    ClubEffigies: { night: 1, burnSeconds: 2 },
    Stalls: { night: 1 },
    Fireworks: {},
    // `clock` is REQUIRED on DjSetup (the named `VeliDj` export is the one
    // that makes its own). Without it the component dies on clock.advance and
    // its two shaders never compile.
    DjSetup: { night: 1, phase: 0.5, clock: createBeatClock(DJ_SEED) },
  }

  for (const entry of components) {
    await run(entry.name, entry.source, 'component', async () => {
      const mod = (await entry.load()) as Record<string, unknown>
      const Component = (mod.default ?? mod[entry.name]) as React.ComponentType<
        Record<string, unknown>
      >
      if (typeof Component !== 'function') {
        throw new Error(`${entry.name} has no default export to mount`)
      }

      // createRoot wants a CANVAS, not a div: R3F calls getContext on
      // whatever it is handed. A div gets you
      // "TypeError: canvas.getContext is not a function" and zero programs.
      const host = document.createElement('canvas')
      host.width = 640
      host.height = 360
      host.style.width = '640px'
      host.style.height = '360px'
      container.appendChild(host)

      const root = createRoot(host)
      // `configure` is ASYNCHRONOUS in @react-three/fiber 9 — it returns a
      // promise. Calling render() without awaiting it gives you a root with no
      // renderer, which mounts the component, draws nothing, and reports zero
      // programs: a shader that looks tested and is not.
      await root.configure({
        frameloop: 'never',
        gl: { antialias: false },
        camera: { position: [0, 8, 40], fov: 60 },
      })
      const store = root.render(React.createElement(Component, props[entry.name] ?? {})) as unknown as
        | { getState: () => { gl: WebGLRenderer } }
        | undefined

      // `frameloop: 'never'` means we drive the clock ourselves. Several of
      // these build their material in a useMemo and their geometry in an
      // effect, so a handful of frames is needed before the program exists.
      for (let frame = 0; frame < 16; frame += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
        advance(performance.now() / 1000, true, store?.getState() as never)
      }

      // R3F renders into its OWN renderer, so this component's programs live
      // in that renderer's info, not ours. Count them there and fold them in.
      if (store !== undefined && typeof store.getState === 'function') {
        const other = store.getState().gl
        const otherGl = other.getContext()
        let failures = 0
        let total = 0
        for (const program of other.info.programs ?? []) {
          const native = (program as unknown as { program?: WebGLProgram }).program
          if (native === undefined || native === null) continue
          total += 1
          if (otherGl.getProgramParameter(native, otherGl.LINK_STATUS) !== true) failures += 1
        }
        componentPrograms.set(entry.name, { total, failures })
      }

      root.unmount()
      host.remove()
      return null
    })
  }

  // Fold the R3F-side counts back into the results so a component is not
  // reported as "0 programs, untested" when it really did compile.
  for (const result of results) {
    const extra = componentPrograms.get(result.name)
    if (extra === undefined) continue
    result.programs = extra.total
    result.linkFailures += extra.failures
    result.ok = result.threw === null && result.linkFailures === 0 && result.errors.length === 0 && extra.total > 0
  }
}

const componentPrograms = new Map<string, { total: number; failures: number }>()

// ---------------------------------------------------------------------------
// Go
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const debugInfo = gl.getExtension('WEBGL_debug_renderer_info')
  const report: ShaderReport = {
    contextOk: gl2 !== null,
    renderer:
      debugInfo === null ? 'unknown' : String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)),
    vendor: debugInfo === null ? 'unknown' : String(gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL)),
    glVersion: String(gl.getParameter(gl.VERSION)),
    shadingLanguage: String(gl.getParameter(gl.SHADING_LANGUAGE_VERSION)),
    toneMapping: renderer.toneMapping,
    bloomSupported: null,
    results,
    totalPrograms: 0,
    finalGlError: 0,
  }

  try {
    await partA()
  } catch (error) {
    window.__SHADER_FATAL__ = `Part A aborted: ${String(error)}`
  }
  try {
    await partB()
  } catch (error) {
    window.__SHADER_FATAL__ = `${window.__SHADER_FATAL__ ?? ''} Part B aborted: ${String(error)}`
  }

  report.bloomSupported = bloomSupported
  report.totalPrograms = results.reduce((sum, r) => sum + r.programs, 0)
  report.finalGlError = gl.getError()
  window.__SHADER_REPORT__ = report
  window.__SHADER_DONE__ = true
  log(`DONE — ${results.filter((r) => r.ok).length}/${results.length} ok`)
}

void main().catch((error: unknown) => {
  window.__SHADER_FATAL__ = String(error)
  window.__SHADER_DONE__ = true
})
