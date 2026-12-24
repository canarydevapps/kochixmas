/**
 * The screen-edge pointers, as DOM the render loop can move without React.
 *
 * `FriendPointers` (outside the Canvas) renders a fixed set of slots and
 * registers their elements here; `FriendsLayer` (inside it) projects each
 * friend every frame and moves the slots. Writes are skipped when nothing
 * visible changed, so a still camera costs no style work at all.
 */

import type { EdgePlacement } from './edge'

/** Friends that can have a pointer at once. The rest are in the panel list. */
export const MAX_FRIEND_POINTERS = 6
/** The extra slot for "meet at the rain tree". */
export const MEET_POINTER_SLOT = MAX_FRIEND_POINTERS

export type PointerKind = 'friend' | 'meet'

export type PointerSlot = {
  root: HTMLElement
  /** Rotated to point; drawn pointing right at angle 0. */
  arrow: HTMLElement
  label: HTMLElement
  shown: boolean
  x: number
  y: number
  angle: number
  text: string
}

const slots: (PointerSlot | null)[] = []

export function registerPointerSlot(index: number, root: HTMLElement, arrow: HTMLElement, label: HTMLElement): () => void {
  const slot: PointerSlot = { root, arrow, label, shown: false, x: NaN, y: NaN, angle: NaN, text: '' }
  slots[index] = slot
  root.hidden = true
  return () => {
    if (slots[index] === slot) slots[index] = null
  }
}

export function showPointer(index: number, placement: EdgePlacement, text: string): void {
  const slot = slots[index]
  if (slot === null || slot === undefined) return
  if (!slot.shown) {
    slot.root.hidden = false
    slot.shown = true
  }
  // An on-screen pin sits a little above the point it marks.
  const y = placement.onScreen ? placement.y - 34 : placement.y
  if (Math.abs(placement.x - slot.x) > 0.5 || Math.abs(y - slot.y) > 0.5) {
    slot.x = placement.x
    slot.y = y
    slot.root.style.transform = `translate3d(${placement.x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
  }
  if (Math.abs(placement.angle - slot.angle) > 0.01) {
    slot.angle = placement.angle
    slot.arrow.style.transform = `rotate(${placement.angle.toFixed(3)}rad)`
  }
  if (text !== slot.text) {
    slot.text = text
    slot.label.textContent = text
  }
}

export function hidePointer(index: number): void {
  const slot = slots[index]
  if (slot === null || slot === undefined || !slot.shown) return
  slot.root.hidden = true
  slot.shown = false
}

export function hideAllPointers(): void {
  for (let i = 0; i < slots.length; i++) hidePointer(i)
}
