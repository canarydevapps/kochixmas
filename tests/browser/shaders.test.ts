/**
 * DOES EVERY SHADER ACTUALLY COMPILE?
 *
 * The single most valuable test in this repo, and the one that did not exist.
 * `npm run build` and `tsc -b` are both green on a shader that never compiles:
 * a GLSL string is just a string to TypeScript, and the bundler never looks
 * inside it. This tree has already shipped a water shader that compiled in
 * nobody's driver and rendered the backwaters as nothing, with both checks
 * passing the whole time.
 *
 * This drives real headless Chrome at `tests/browser/shaders.html`, which
 * builds every shader the project defines against a real WebGL2 context and
 * reports the LINK_STATUS of every native program three produced. See that
 * file for the inventory and for how a failure is detected three ways.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { ChromeSession, DEV_SERVER, devServerIsUp, findChrome } from '../helpers/cdp'

type ShaderResult = {
  name: string
  source: string
  reach: 'factory' | 'component'
  ok: boolean
  programs: number
  linkFailures: number
  errors: string[]
  threw: string | null
}

type ShaderReport = {
  contextOk: boolean
  renderer: string
  vendor: string
  glVersion: string
  shadingLanguage: string
  toneMapping: number
  bloomSupported: boolean | null
  results: ShaderResult[]
  totalPrograms: number
  finalGlError: number
}

const chromePath = findChrome()
let serverUp = false
let session: ChromeSession | null = null
let report: ShaderReport | null = null
let fatal: string | null = null
let setupError: string | null = null

beforeAll(async () => {
  serverUp = await devServerIsUp()
  if (chromePath === null || !serverUp) return
  try {
    session = await ChromeSession.launch()
    await session.goto(`${DEV_SERVER}/tests/browser/shaders.html`)
    // The harness compiles ~40 programs on software GL. It sets the flag when
    // it is finished whether it succeeded or not, so this never hangs on a
    // crash inside the page.
    await session.waitFor('window.__SHADER_DONE__ === true', 170_000)
    report = await session.evaluate<ShaderReport | null>('window.__SHADER_REPORT__ ?? null')
    fatal = await session.evaluate<string | null>('window.__SHADER_FATAL__ ?? null')
  } catch (error) {
    setupError = error instanceof Error ? error.message : String(error)
  }
}, 180_000)

afterAll(async () => {
  await session?.close()
})

/** A readable dump of one failing item, so the report routes itself. */
function describeFailure(result: ShaderResult): string {
  return [
    `${result.name}  (${result.source}, ${result.reach})`,
    `  programs built: ${result.programs}`,
    `  link failures:  ${result.linkFailures}`,
    result.threw === null ? null : `  threw: ${result.threw}`,
    ...result.errors.map((line) => `  console.error: ${line}`),
  ]
    .filter((line): line is string => line !== null)
    .join('\n')
}

describe('GLSL compiles in a real driver', () => {
  it('has the prerequisites it needs, and says so when it does not', () => {
    expect(chromePath, 'no Chrome/Edge binary found; set CHROME_PATH').not.toBeNull()
    expect(serverUp, `no dev server answering at ${DEV_SERVER}`).toBe(true)
    expect(setupError, 'the harness page could not be driven').toBeNull()
    expect(report, 'the harness published no report').not.toBeNull()
  })

  it('got a real WebGL2 context, not a stub that compiles nothing', () => {
    if (report === null) return
    // Without this check the whole suite can pass by never compiling anything:
    // a null context means every "compiled" result is vacuous. Software GL
    // (SwiftShader) is fine and expected here; no context is not.
    expect(report.contextOk, 'canvas.getContext("webgl2") returned null').toBe(true)
    expect(report.glVersion, 'not a WebGL 2 context').toMatch(/WebGL 2|OpenGL ES 3/i)
    expect(report.renderer.length, 'no renderer string').toBeGreaterThan(0)
    // Tone mapping must be on, or the water and ground patches compile a
    // DIFFERENT program from the one the app ships.
    expect(report.toneMapping, 'tone mapping was off, so the real path was not compiled').not.toBe(0)
  })

  it('did not abort part-way through', () => {
    if (report === null) return
    expect(fatal, 'the harness reported a fatal error').toBeNull()
  })

  it('actually compiled a meaningful number of programs', () => {
    if (report === null) return
    // A guard against the harness quietly doing nothing. The real count is
    // around forty; twenty is a floor that still catches "it compiled two".
    expect(
      report.totalPrograms,
      `only ${report.totalPrograms} programs were built across ${report.results.length} items — the harness is not reaching the shaders`,
    ).toBeGreaterThan(20)
    expect(report.results.length, 'no items ran').toBeGreaterThan(15)
  })

  it('built the bloom chain rather than skipping it on a missing extension', () => {
    if (report === null) return
    // NightBloom silently draws straight to the canvas and compiles NOTHING
    // when neither EXT_color_buffer_half_float nor EXT_color_buffer_float is
    // present. Without this assertion its five RawShaderMaterials would be
    // reported as passing while never having been looked at.
    expect(
      report.bloomSupported,
      'NightBloom.supported was false, so its five passes were never compiled',
    ).toBe(true)
  })

  it('EVERY shader program links', () => {
    if (report === null) return
    const broken = report.results.filter((r) => r.linkFailures > 0 || r.threw !== null)
    expect(
      broken.map(describeFailure).join('\n\n'),
      `${broken.length} of ${report.results.length} shader items failed`,
    ).toBe('')
  })

  it('no shader item compiled zero programs (an untested shader is not a passing shader)', () => {
    if (report === null) return
    const untested = report.results.filter((r) => r.programs === 0)
    expect(
      untested.map((r) => `${r.name} (${r.source}) — ${r.threw ?? 'no program built'}`).join('\n'),
      'these items produced no GL program at all, so their GLSL was never checked',
    ).toBe('')
  })

  it('three.js logged no SHADER error for any item', () => {
    if (report === null) return
    /*
     * three reports shader problems through console.error rather than by
     * throwing, so a silent log is a silent bug. Matched on three's own
     * wording for those reports, NOT on loose keywords: a first attempt
     * matched /attribute/ and so flagged
     * "...the 'position' attribute is likely to have NaN values", which is a
     * geometry complaint and belongs to the next test. Any other console noise
     * is the next test's problem.
     */
    const shaderish =
      /Shader Error|is not compiled|THREE\.WebGLProgram|THREE\.WebGLShader|^ERROR: \d+:\d+|VALIDATE_STATUS/i
    const noisy = report.results
      .map((r) => ({ ...r, errors: r.errors.filter((line) => shaderish.test(line)) }))
      .filter((r) => r.errors.length > 0)
    expect(noisy.map(describeFailure).join('\n\n'), 'three reported a shader problem').toBe('')
  })

  it('builds every shader without three logging ANY console error', () => {
    if (report === null) return
    /*
     * Separate from the shader check above because it catches a different
     * class of thing. At the time of writing it catches a real one:
     *
     *   src/world/grade/bloom.ts  (fullscreenTriangle, ~line 382)
     *   src/world/perf/calibration.ts (~line 131)
     *
     * both build their fullscreen triangle as
     *   new BufferAttribute(new Float32Array([-1,-1, 3,-1, -1,3]), 2)
     * — itemSize 2 — and three's computeBoundingSphere() reads getZ(), which
     * for itemSize 2 is undefined, so the radius comes out NaN and three logs
     * an error on every pass.
     *
     * Both files DO set `mesh.frustumCulled = false`, which looks like it
     * should prevent this, and does not: in three 0.187 WebGLRenderer's
     * projectObject only skips the FRUSTUM test on that flag — the
     * `if (sortObjects)` block right after it still calls
     * geometry.computeBoundingSphere() for the depth sort key
     * (three.module.js ~line 17746). So the warning fires once per pass, every
     * frame the bloom runs, and the mesh gets a NaN sort key.
     */
    const noisy = report.results.filter((r) => r.errors.length > 0)
    expect(
      noisy.map(describeFailure).join('\n\n'),
      'console.error fired while building these items',
    ).toBe('')
  })

  it('leaves GL with no latched error', () => {
    if (report === null) return
    expect(report.finalGlError, `gl.getError() returned ${report.finalGlError}`).toBe(0)
  })
})
