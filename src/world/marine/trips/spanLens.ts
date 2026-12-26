/**
 * THE CHASE LENS UNDER THE RAINBOW BRIDGE.
 *
 * A boat's chase lens hangs some 7 m over the water, about where the fixed
 * span's deck is, and the camera's floor is `groundAt`, which over the span
 * answers the DECK. So as the lens followed a boat under the bridge its floor
 * jumped to the deck overhead and threw it up through the slab: 1.2 m in one
 * frame, seen live on the yacht on 2026-12-26.
 *
 * Here instead: over the span the deck is no floor (`overSpan`), and the lens
 * is led, over a few metres of approach, either under the soffit or (zoomed
 * well out) over the railing. Which of the two is settled before the bridge
 * and kept until it is past, so the lens never changes its mind in the slab.
 *
 * Pure numbers: no React, no clock.
 */

import { BOAT_OPENING, DECK_WORLD_Y, RAILING_HEIGHT } from '../bridge/bridgeGeometry'

/** Metres of approach over which the lens is led to its height. */
export const SPAN_APPROACH = 9
/** The lens passes this far under the soffit, or over the railing's top. */
const LENS_CLEAR = 0.35
/** The deck runs on past the banks to its seats. */
const PAST_BANK = 2.6

export const SPAN_UNDER_Y = BOAT_OPENING.soffitY - LENS_CLEAR
export const SPAN_OVER_Y = DECK_WORLD_Y + RAILING_HEIGHT + LENS_CLEAR

const alongDeck = (z: number) => z > BOAT_OPENING.zMin - PAST_BANK && z < BOAT_OPENING.zMax + PAST_BANK
const outside = (x: number) => Math.max(BOAT_OPENING.xMin - x, x - BOAT_OPENING.xMax, 0)

/** Whether (x, z) is under/over the span: the chase lens takes no floor from `groundAt` there. */
export function overSpan(x: number, z: number): boolean {
  return alongDeck(z) && outside(x) < 1
}

export type SpanLens = { over: boolean }

/** The height to draw a chase lens at, given where its rig has it. */
export function spanLensY(state: SpanLens, x: number, y: number, z: number): number {
  const d = outside(x)
  if (d >= SPAN_APPROACH || !alongDeck(z)) {
    state.over = y >= SPAN_OVER_Y
    return y
  }
  const target = state.over ? Math.max(y, SPAN_OVER_Y) : Math.min(y, SPAN_UNDER_Y)
  // Fully there a metre before the deck's edge.
  const u = Math.min(1, (SPAN_APPROACH - d) / (SPAN_APPROACH - 1))
  return y + (target - y) * u * u * (3 - 2 * u)
}
