/**
 * One "press E" for every activity in the world.
 *
 * Many activities want the same gesture: walk up to something, a pill appears
 * at the bottom of the screen, press E (or tap the pill). If each activity
 * bound E itself, two of them in range at once would both fire. So each one
 * REGISTERS a spot here instead, and exactly one prompt (`InteractPrompt`)
 * shows the nearest spot in range and owns the key.
 *
 * The boat-pass kiosk at the jetty predates this and binds E itself; nothing
 * else should register within KIOSK_CLEARANCE of it (see `JETTY_KIOSK_NOTE`).
 *
 * Usage, from any activity (inside or outside the Canvas):
 *
 *     const off = registerInteraction({
 *       id: 'resolution-tree',
 *       x, z, radius: 4,
 *       label: 'Hang your resolution',
 *       onUse: () => openResolutionPanel(),
 *     })
 *     // later, e.g. in a React effect cleanup:
 *     off()
 *
 * A spot can change its label or turn itself off without re-registering, by
 * passing `enabled` / `label` as functions; they are read when the prompt
 * polls (8 Hz), so keep them cheap.
 *
 * World frame: x/z are in the frame `localPose` uses (the controller writes
 * it), which is the frame the player moves in.
 */

export type Interaction = {
  /** Unique; registering the same id again replaces the earlier spot. */
  id: string
  x: number
  z: number
  /** Metres. The prompt shows inside this distance. */
  radius: number
  /**
   * Optional: measure `radius` from this world segment [ax, az, bx, bz]
   * instead of from (x, z), for a long thing you can walk up to anywhere,
   * like a boat's whole boarding edge.
   */
  segment?: readonly [number, number, number, number]
  /** Text on the pill, e.g. "Hang your resolution". */
  label: string | (() => string)
  /** False hides the spot (used up, wrong time of day, panel already open). */
  enabled?: boolean | (() => boolean)
  /** When several are in range, the higher priority wins, then the nearer. */
  priority?: number
  /** Pressed E or tapped the pill. */
  onUse: () => void
}

export type ActivePrompt = {
  id: string
  label: string
  distance: number
}

const spots = new Map<string, Interaction>()
const listeners = new Set<() => void>()
let active: ActivePrompt | null = null
/** While a panel is open (typing a resolution, the passport book), the prompt
 *  hides and E does nothing. A count, so nested openers can't clear each other. */
let blockers = 0

function emit(): void {
  for (const listener of listeners) listener()
}

export function registerInteraction(spot: Interaction): () => void {
  spots.set(spot.id, spot)
  return () => {
    if (spots.get(spot.id) === spot) {
      spots.delete(spot.id)
      if (active?.id === spot.id) {
        active = null
        emit()
      }
    }
  }
}

/** Metres from (x, z) to a spot: to its point, or to its segment if it has one. */
export function spotDistance(spot: Pick<Interaction, 'x' | 'z' | 'segment'>, x: number, z: number): number {
  const seg = spot.segment
  if (!seg) return Math.hypot(spot.x - x, spot.z - z)
  const [ax, az, bx, bz] = seg
  const dx = bx - ax
  const dz = bz - az
  const len2 = dx * dx + dz * dz
  const k = len2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / len2)) : 0
  return Math.hypot(ax + dx * k - x, az + dz * k - z)
}

function read<T>(value: T | (() => T)): T {
  return typeof value === 'function' ? (value as () => T)() : value
}

/** Re-evaluate which spot (if any) the player at (x, z) should be offered. */
export function updateInteractions(x: number, z: number): void {
  let best: Interaction | null = null
  let bestDistance = Infinity
  let bestPriority = -Infinity
  if (blockers === 0) {
    for (const spot of spots.values()) {
      const distance = spotDistance(spot, x, z)
      if (distance > spot.radius) continue
      if (spot.enabled !== undefined && !read(spot.enabled)) continue
      const priority = spot.priority ?? 0
      if (priority > bestPriority || (priority === bestPriority && distance < bestDistance)) {
        best = spot
        bestDistance = distance
        bestPriority = priority
      }
    }
  }
  const next: ActivePrompt | null = best
    ? { id: best.id, label: read(best.label), distance: bestDistance }
    : null
  if (next?.id !== active?.id || next?.label !== active?.label) {
    active = next
    emit()
  } else if (next && active) {
    active.distance = next.distance
  }
}

/** Use the spot currently offered. Returns true if something was used. */
export function triggerActiveInteraction(): boolean {
  if (!active || blockers > 0) return false
  const spot = spots.get(active.id)
  if (!spot) return false
  spot.onUse()
  return true
}

/**
 * Call when a panel opens that takes the keyboard; call the returned function
 * when it closes. While any is held the prompt hides and E is ignored.
 */
export function holdInteractions(): () => void {
  blockers++
  if (active) {
    active = null
    emit()
  }
  let released = false
  return () => {
    if (released) return
    released = true
    blockers = Math.max(0, blockers - 1)
  }
}

/** True while any panel holds the interactions (a game, a menu, a ride seat). */
export function interactionsHeld(): boolean {
  return blockers > 0
}

export function activeInteraction(): ActivePrompt | null {
  return active
}

export function subscribeInteractions(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** For tests. */
export function resetInteractions(): void {
  spots.clear()
  listeners.clear()
  active = null
  blockers = 0
}

export const JETTY_KIOSK_NOTE =
  'The jetty boat-pass kiosk binds E itself (src/world/marine/jetty/ui/BoatPassPrompt.tsx); keep registered spots at least 6 m from it.'
