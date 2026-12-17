/**
 * Attributing the cost of a full-screen pass, which hiding things cannot do.
 *
 * `sceneCensus.hideSubtree` attributes GEOMETRY: hide a subtree, see what the
 * frame stops paying. A post-processing pass owns no geometry -- it is one
 * quad over the whole frame plus a chain of render targets -- so hiding gets
 * you nothing. And it is the single most suspicious thing in this scene on a
 * phone, because a full-screen pass is precisely the work a tile-based mobile
 * GPU is built to avoid.
 *
 * In this app the pass is `NightGrade`, and it announces itself: a `useFrame`
 * with a POSITIVE priority, which is react-three-fiber's documented way of
 * saying "I am doing the drawing now, do not auto-render". That makes it
 * findable without knowing anything about the component, and replaceable with
 * the plain render it displaced. Measure the frame both ways and the
 * difference is the pass, exactly, including every byte of its render-target
 * traffic.
 *
 * This swaps a callback for the duration of a measurement and puts it back.
 * It changes no file, disposes nothing and survives a React re-render, because
 * react-three-fiber reads `ref.current` fresh every frame.
 */

import type { RootStore } from '@react-three/fiber'
import type { Camera, Scene, WebGLRenderer } from 'three'

/**
 * Replace whatever owns the render loop with a plain
 * `renderer.render(scene, camera)` for the duration of `body`.
 *
 * Returns what `body` returns. Restores the original callback even if `body`
 * throws -- leaving the loop bypassed would leave the app looking washed out
 * with no indication why.
 *
 * Returns `null` without calling `body` if nothing claims the loop, which
 * means there is no post-processing to attribute and the frame is already
 * being drawn the plain way.
 */
export async function withoutPostProcessing<T>(
  store: RootStore,
  body: () => Promise<T>,
): Promise<T | null> {
  const state = store.getState()
  const renderer = state.gl as WebGLRenderer
  const scene = state.scene as Scene
  const camera = state.camera as Camera

  // The highest positive priority is the one that actually draws; anything
  // else positive runs before it and is not the pass we are after.
  const owner = state.internal.subscribers
    .filter((subscription) => subscription.priority > 0)
    .sort((a, b) => b.priority - a.priority)[0]
  if (!owner) return null

  const ref = owner.ref as { current: unknown }
  const original = ref.current
  ref.current = (): void => {
    renderer.setRenderTarget(null)
    renderer.render(scene, camera)
  }
  try {
    return await body()
  } finally {
    ref.current = original
  }
}

/** True when something has claimed the render loop, i.e. there is a pass to bypass. */
export function hasPostProcessing(store: RootStore): boolean {
  return store
    .getState()
    .internal.subscribers.some((subscription) => subscription.priority > 0)
}
