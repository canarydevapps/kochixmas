/**
 * Getting hold of the live render loop from outside React.
 *
 * The supported way to reach react-three-fiber's store is the `useStore()`
 * hook, which needs a component mounted inside the `<Canvas>` -- that is what
 * `PerfProbe.tsx` is for, and it is the path to use in the app.
 *
 * This file is the OTHER path: no mount, no edit to anyone's component, run it
 * from a devtools console against a page that is already up. During a session
 * where nine agents are editing `src/world/**` simultaneously, "measure
 * without touching a file anybody else owns" is not a convenience, it is the
 * difference between a measurement and a merge conflict.
 *
 * It is not a hack into private internals: `_roots` is a documented export of
 * `@react-three/fiber`, and it is the same map `createRoot` writes to.
 */

import { _roots, type RootStore } from '@react-three/fiber'

/**
 * The store for the first (or named) canvas on the page, or null if the
 * canvas has not mounted yet.
 */
export function findRootStore(canvas?: HTMLCanvasElement): RootStore | null {
  if (canvas) return _roots.get(canvas)?.store ?? null
  for (const root of _roots.values()) return root.store
  return null
}

/** Every mounted canvas's store. More than one would be a bug in this app. */
export function allRootStores(): RootStore[] {
  return [..._roots.values()].map((root) => root.store)
}

/**
 * Wait for a canvas to mount and for its first frames to have run.
 *
 * `settleFrames` matters more than it looks. A scene measured on its first
 * frames is measuring shader compilation, texture upload and three's
 * lazily-built shadow map, none of which recur. Thirty frames is roughly half
 * a second and is enough for this scene's programs to be resident.
 */
export async function waitForRoot(
  options: { timeoutMs?: number; settleFrames?: number } = {},
): Promise<RootStore> {
  const timeoutMs = options.timeoutMs ?? 20_000
  const settleFrames = options.settleFrames ?? 30
  const deadline = performance.now() + timeoutMs

  let store = findRootStore()
  while (!store) {
    if (performance.now() > deadline) throw new Error('perf: no react-three-fiber root appeared')
    await nextFrame()
    store = findRootStore()
  }
  for (let i = 0; i < settleFrames; i++) await nextFrame()
  return store
}

export function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()))
}

/** The GPU string the driver reports, when the browser is willing to say. */
export function rendererName(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  if (!info) return String(gl.getParameter(gl.RENDERER))
  const unmasked = gl.getParameter(
    (info as { UNMASKED_RENDERER_WEBGL: number }).UNMASKED_RENDERER_WEBGL,
  )
  return String(unmasked)
}
