/**
 * A smoke test for the harness itself, on a scene the harness owns.
 *
 * WHY. Everything in `probe.ts` that matters -- the GPU timer, the calibration
 * pass, the per-system wrapping, the hide-and-diff attribution -- needs a real
 * WebGL2 context and a running render loop, so none of it can be covered by
 * `perf.test.ts` in Node. The only other option is to verify it against the
 * app, and the app is exactly what you cannot rely on: when you most want to
 * measure, somebody is halfway through editing the scene and the page does not
 * render at all.
 *
 * So this builds its own: an off-screen canvas, a react-three-fiber root, two
 * groups of spinning boxes with a `useFrame` driving them, and a probe run
 * against that. If this returns sensible numbers the harness works and any
 * failure is the app's. If it does not, the harness is broken and nothing it
 * said about the app should be believed.
 *
 *     const perf = await import('/src/world/perf/index.ts')
 *     console.log(await perf.selfTest())
 *
 * It is NOT a measurement of anything useful -- two dozen boxes tell you
 * nothing about a festival. It is a check that the instrument reads.
 *
 * RUN IT ON A PAGE WITH NOTHING ELSE ON IT, and it refuses otherwise. A second
 * WebGL context beside a live one is not free: on an integrated GPU already
 * driving several tabs of this world it wedged the renderer process outright,
 * and the global render loop then drives BOTH roots, so the "small" test scene
 * is paying for the big one on every frame. A blank page, or the app with the
 * canvas not yet mounted, is the right place for it.
 */

import { createRoot, invalidate } from '@react-three/fiber'
import { allRootStores } from './attach.ts'
import { createElement, type ReactElement } from 'react'
import { BoxGeometry, MeshStandardMaterial, type Group } from 'three'
import { runPerfProbe, type PerfReport } from './probe.ts'
import { formatReport } from './format.ts'

export type SelfTestResult = {
  /** Did every stage produce numbers that could be real? */
  passed: boolean
  /** One line per check, failures first. */
  checks: string[]
  report: PerfReport
  text: string
}

/**
 * Build a throwaway root, measure it, tear it down, and say whether the
 * instrument read sensibly.
 */
export async function selfTest(): Promise<SelfTestResult> {
  if (allRootStores().length > 0) {
    throw new Error(
      'perf: selfTest() needs a page with no other react-three-fiber root -- a ' +
        'second WebGL context beside a live one distorts the result and can wedge ' +
        'the renderer. Run it on a blank page.',
    )
  }
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 480
  /*
   * Off-screen but attached: a detached canvas is not composited and some
   * drivers skip work for one, which would make every timing meaningless.
   *
   * `!important` because the app's own stylesheet sets `canvas { width: 100%;
   * height: 100% }`, and without it this canvas came up 1904x0 -- a
   * zero-height drawing buffer, nothing drawn, and every check below failing
   * for a reason that had nothing to do with the harness.
   */
  canvas.style.cssText =
    'position:fixed;left:-9999px;top:0;width:640px !important;height:480px !important'
  document.body.appendChild(canvas)

  const root = createRoot(canvas)
  root.configure({
    frameloop: 'always',
    dpr: 1,
    camera: { position: [0, 2, 9], fov: 50 },
    gl: { antialias: false },
  })
  const store = root.render(scene())
  await root.ready

  /*
   * A root created by hand is not "active": `<Canvas>` sets that flag as part
   * of wiring up pointer events, and the render loop skips any root without
   * it, so a manual root renders nothing and the global loop stops after one
   * frame. Verified against react-three-fiber 9.8 by watching `addEffect` fire
   * 0 times without this line and 49 times in 800 ms with it.
   *
   * This is the one piece of react-three-fiber's internals the harness reaches
   * into, and it reaches into it only for its own throwaway root -- never for
   * the app's.
   */
  store.getState().internal.active = true
  invalidate()

  try {
    // Small counts: this is a check, not a benchmark, and it runs on whatever
    // GPU the app has already half-saturated.
    const report = await runPerfProbe(store, { frames: 40, attributionFrames: 15 })
    const checks = verify(report)
    return {
      passed: checks.every((line) => line.startsWith('ok')),
      checks,
      report,
      text: formatReport(report),
    }
  } finally {
    root.unmount()
    canvas.remove()
    geometry.dispose()
    materialA.dispose()
    materialB.dispose()
  }
}

/*
 * Shared so the two groups differ in material only -- which is the point: the
 * census should report two materials, and the attribution should be able to
 * tell the groups apart.
 */
const geometry = new BoxGeometry(1, 1, 1)
const materialA = new MeshStandardMaterial({ color: '#f4a261' })
const materialB = new MeshStandardMaterial({ color: '#2a9d8f' })

function scene(): ReactElement {
  return createElement(
    'group',
    null,
    createElement('ambientLight', { intensity: 0.6 }),
    createElement('directionalLight', { position: [3, 5, 2], intensity: 2 }),
    createElement(Spinner, { key: 'a', tag: 'selftest/left', x: -2, material: materialA }),
    createElement(Spinner, { key: 'b', tag: 'selftest/right', x: 2, material: materialB }),
  )
}

type SpinnerProps = {
  tag: string
  x: number
  material: MeshStandardMaterial
}

/**
 * A named group of boxes with a `useFrame`, so there is something for
 * `SystemTimers` to find and something for the census to label.
 */
function Spinner({ tag, x, material }: SpinnerProps): ReactElement {
  return createElement(
    'group',
    {
      position: [x, 0, 0],
      // The census reads this first, so the groups come back named rather than
      // as `Group[Mesh]` -- and it doubles as a demonstration of the
      // convention other modules can opt into.
      onUpdate: (self: Group) => {
        self.userData.perfTag = tag
      },
    },
    ...Array.from({ length: 12 }, (_unused, index) =>
      createElement('mesh', {
        key: index,
        geometry,
        material,
        castShadow: true,
        position: [0, index * 0.1, index * 0.3 - 1.8],
      }),
    ),
  )
}

/** The checks. Each line starts `ok` or `FAIL` so the caller can scan them. */
function verify(report: PerfReport): string[] {
  const lines: string[] = []
  const add = (condition: boolean, message: string): void => {
    lines.push(`${condition ? 'ok  ' : 'FAIL'} ${message}`)
  }

  add(report.draws.calls > 0, `draw calls counted (${report.draws.calls})`)
  add(report.draws.triangles > 0, `triangles counted (${report.draws.triangles})`)
  add(report.frame.cpu.median >= 0, `CPU timed (${report.frame.cpu.median} ms)`)
  add(report.systems.length > 0, `useFrame systems found (${report.systems.length})`)
  add(
    report.census.some((node) => node.label.startsWith('selftest/')),
    'census found the tagged groups',
  )

  if (report.context.gpuTimingAvailable) {
    add(report.frame.gpu.n > 0, `GPU samples returned (${report.frame.gpu.n})`)
    add(report.frame.gpu.median > 0, `GPU time is non-zero (${report.frame.gpu.median} ms)`)
    add(report.calibration.ms > 0, `calibration baseline read (${report.calibration.ms} ms)`)
    add(
      report.calibration.trustworthy,
      `calibration stable across the run (drift ${(report.calibration.drift * 100).toFixed(0)}%)`,
    )
    add(
      report.attribution.length > 0,
      `attribution produced ${report.attribution.length} entries`,
    )
  } else {
    lines.push('ok   GPU timing unavailable on this browser -- skipped those checks')
  }

  // Failures first, so a long pass list does not bury one.
  return lines.sort((a, b) => Number(a.startsWith('ok')) - Number(b.startsWith('ok')))
}
