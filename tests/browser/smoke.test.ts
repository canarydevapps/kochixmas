/**
 * Does the real page actually come up?
 *
 * Loads the app from the running dev server in real headless Chrome and
 * asserts the three things no unit test can see: a canvas got created, the
 * console is clean, and WebGL reported no error. A build can be green, a
 * typecheck can be green, and the page can still be a black rectangle.
 *
 * The dev server is expected to be running already (the project keeps one on
 * 5173). This file does not start one: starting a second Vite on a tree that
 * fourteen agents are editing is a good way to produce a failure that is about
 * the test and not about the app.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { ChromeSession, DEV_SERVER, devServerIsUp, findChrome } from '../helpers/cdp'

const chromePath = findChrome()
let serverUp = false
let session: ChromeSession | null = null
let launchFailure: string | null = null

beforeAll(async () => {
  serverUp = await devServerIsUp()
  if (chromePath === null || !serverUp) return
  try {
    session = await ChromeSession.launch()
  } catch (error) {
    launchFailure = error instanceof Error ? error.message : String(error)
  }
})

afterAll(async () => {
  await session?.close()
})

describe('the real page loads', () => {
  it('has a browser and a dev server to test against', () => {
    // Stated as a test rather than a skip, so a missing prerequisite is
    // visible in the run output instead of quietly reducing the suite.
    expect(chromePath, 'no Chrome/Edge binary found; set CHROME_PATH').not.toBeNull()
    expect(serverUp, `no dev server answering at ${DEV_SERVER}`).toBe(true)
    expect(launchFailure, 'headless Chrome failed to launch').toBeNull()
  })

  it('renders a canvas, logs no console error and leaves GL clean', async () => {
    if (session === null) {
      expect.soft(session, 'session unavailable — see the prerequisite test above').not.toBeNull()
      return
    }

    await session.goto(DEV_SERVER)

    // The app mounts React, then a <Canvas> once the entry panel is past. Wait
    // for the root to have content rather than for a fixed time.
    await session.waitFor('document.querySelector("#root")?.children.length > 0', 60_000)

    const report = await session.evaluate<{
      canvasCount: number
      canvasSize: [number, number] | null
      glError: number | null
      renderer: string | null
      title: string
      rootHtmlLength: number
    }>(`(async () => {
      // Give the scene a couple of frames to mount its canvas.
      for (let i = 0; i < 180; i += 1) {
        if (document.querySelector('canvas') !== null) break
        await new Promise((r) => requestAnimationFrame(r))
      }
      const canvas = document.querySelector('canvas')
      const gl = canvas === null ? null : (canvas.getContext('webgl2') ?? canvas.getContext('webgl'))
      const debugInfo = gl === null ? null : gl.getExtension('WEBGL_debug_renderer_info')
      return {
        canvasCount: document.querySelectorAll('canvas').length,
        canvasSize: canvas === null ? null : [canvas.width, canvas.height],
        glError: gl === null ? null : gl.getError(),
        renderer:
          gl === null || debugInfo === null
            ? null
            : String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)),
        title: document.title,
        rootHtmlLength: (document.querySelector('#root')?.innerHTML ?? '').length,
      }
    })()`)

    expect(report.rootHtmlLength, 'React rendered nothing into #root').toBeGreaterThan(0)
    expect(report.canvasCount, 'no <canvas> in the document').toBeGreaterThan(0)
    expect(report.canvasSize?.[0] ?? 0, 'canvas has zero width').toBeGreaterThan(0)
    expect(report.canvasSize?.[1] ?? 0, 'canvas has zero height').toBeGreaterThan(0)
    // gl.getError() returns 0 (NO_ERROR) on a clean context. Fetching the
    // context from the test does not reset the app's own error state, but a
    // sticky error on the same context still shows up here.
    expect(report.glError, `WebGL reported error ${report.glError}`).toBe(0)

    /*
     * KNOWN REAL FAILURE at the time of writing, and left failing on purpose:
     * the page logs
     *   THREE.BufferGeometry.computeBoundingSphere(): Computed radius is NaN.
     * because src/world/grade/bloom.ts (fullscreenTriangle, ~line 382) and
     * src/world/perf/calibration.ts (~line 131) both build their fullscreen
     * triangle with an itemSize-2 position attribute, and three's
     * computeBoundingSphere reads getZ(), which is undefined for itemSize 2.
     * Both set `frustumCulled = false`, which does NOT prevent it: in three
     * 0.187 WebGLRenderer.projectObject only skips the FRUSTUM test on that
     * flag, while the `if (sortObjects)` block immediately after still calls
     * geometry.computeBoundingSphere() for the depth sort key.
     * tests/browser/shaders.test.ts reaches the same conclusion from the other
     * direction. Fix belongs to those two modules' owners.
     */
    const errors = session.errorConsole()
    const pageErrors = session.pageErrors
    expect(
      { console: errors, uncaught: pageErrors },
      'the page logged errors while loading',
    ).toEqual({ console: [], uncaught: [] })
  })
})
