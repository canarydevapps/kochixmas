/**
 * The beach toys' one piece of shared state, outside React, and its socket.
 *
 * The room hook (`src/net/useRoom.ts`) binds a sender, hands inbound 'bp'
 * frames to `receiveBeachPropFrame`, and reports players who leave. The layer
 * (`BeachToys.tsx`) reads and drives `beachToys()` every frame.
 */

import { buildCatalog } from './catalog'
import { decodePropFrame, encodePropFrame } from './wire'
import { ToyWorld } from './world'

let world: ToyWorld | null = null
let rawSend: ((text: string) => boolean) | null = null

/** The toys, built on first use from the beach plan. */
export function beachToys(): ToyWorld {
  if (world === null) {
    world = new ToyWorld(buildCatalog())
    world.setSender((frame) => {
      if (rawSend !== null) rawSend(encodePropFrame(frame))
    })
  }
  return world
}

/** The room hook binds its socket's sender here. Returns an unbind. */
export function bindBeachPropSender(send: (text: string) => boolean): () => void {
  rawSend = send
  return () => {
    if (rawSend === send) rawSend = null
  }
}

/** An inbound 'bp' frame. Never throws. */
export function receiveBeachPropFrame(text: string): boolean {
  const frame = decodePropFrame(text)
  if (frame === null) return false
  return beachToys().receive(frame)
}

/** Somebody left the room: whatever they held goes home. */
export function beachPropsPlayerLeft(id: string, now: number): void {
  if (world !== null) world.playerLeft(id, now)
}

/** For tests. */
export function resetBeachToys(): void {
  world = null
  rawSend = null
}
