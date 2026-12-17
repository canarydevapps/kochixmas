/*
 * WHY THIS FILE IS NOT UNDER src/world/.
 *
 * It was, and it did nothing. `vite.config.ts` groups everything matching
 * `/src/world/` into the `world` chunk, so the lazy boundary itself landed
 * INSIDE the chunk it exists to defer: App imported LazyScene, LazyScene was
 * in `world`, therefore `world` was a static dependency of the entry and got
 * a `modulepreload` like before. Measured: `dist/index.html` still preloaded
 * the world chunk and the entry contained zero dynamic imports.
 *
 * A lazy boundary has to sit on the OUTSIDE of the thing it defers.
 */

/**
 * A deferred-loading drop-in for `world/Scene`, so the page can paint before
 * the world has finished downloading.
 *
 * THE PROBLEM. `src/App.tsx` imports `Scene` statically. A static import is a
 * promise to the bundler that the module is needed before the program starts,
 * so every one of the 148 modules under `src/world/**` -- the city, the crowd,
 * the water, the bloom chain, the survey JSON -- is in the first chunk, and
 * React cannot render the countdown, the entry panel or the "this browser
 * cannot do 3D" fallback until all of it has landed. On festival wifi that is
 * the difference between a page that shows something immediately and a page
 * that is blank for several seconds.
 *
 * THE FIX, AND ITS LIMIT. `React.lazy` turns that static edge into a dynamic
 * one, and the bundler then has a reason to put `src/world/**` in its own
 * chunk that the shell does not wait for. What it does NOT defer is three.js,
 * `@react-three/fiber` and `drei`: `App.tsx` imports `<Canvas>` itself, so the
 * renderer is still pulled into the first chunk whatever happens here. Moving
 * THAT boundary means moving the `<Canvas>` element out of `App.tsx` too,
 * which is a change to a file this harness does not own; it is written up in
 * `vite.config.ts`.
 *
 * HOW TO USE IT. One line in `src/App.tsx`:
 *
 *     -import Scene from './world/Scene'
 *     +import Scene from './LazyScene'
 *
 * Nothing else changes: the props are `Scene`'s own props, taken from `Scene`
 * by `ComponentProps`, so they cannot drift apart -- add a prop to `Scene` and
 * this follows automatically.
 *
 * ON THE FALLBACK. It is `null`, and that is deliberate. This component sits
 * INSIDE the `<Canvas>`, where the fallback would have to be a three.js object;
 * there is nothing useful to draw before the scene exists, and the loading
 * state the visitor should see belongs to the DOM overlay outside the canvas,
 * which already has the countdown and the entry panel in it. A spinner drawn
 * in WebGL to cover the absence of WebGL content is the wrong layer.
 *
 * `import type` for the props: a type-only import is erased completely, so it
 * does not quietly restore the static edge this file exists to remove. Check
 * that in the build output -- if `world` stops being its own chunk, something
 * has turned this back into a value import.
 */

import { Suspense, lazy, type ComponentProps } from 'react'
import type SceneComponent from './world/Scene.tsx'

const Scene = lazy(() => import('./world/Scene.tsx'))

export type LazySceneProps = ComponentProps<typeof SceneComponent>

export default function LazyScene(props: LazySceneProps) {
  return (
    <Suspense fallback={null}>
      <Scene {...props} />
    </Suspense>
  )
}
