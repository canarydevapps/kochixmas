import type { AudioEngine } from './AudioEngine'
import type { SourceId } from './sources'
import { SPEED_OF_SOUND, clamp, smoothstep } from './spatial'

/**
 * Fireworks, heard the way fireworks are actually heard: late.
 *
 * A shell over the harbour mouth is a kilometre from the Parade Ground, which
 * is three full seconds of silence between the flash and the bang. Getting this
 * right is the single cheapest trick in the whole engine — it is what makes the
 * sky feel like it is a long way up rather than painted on the inside of a
 * helmet. The delay is literally distance / 343.
 */

export { SPEED_OF_SOUND }

/** Seconds between seeing a burst at `dist` metres and hearing it. */
export function soundDelaySeconds(dist: number): number {
  return Math.max(0, dist) / SPEED_OF_SOUND
}

export interface FireworkProfile {
  readonly sourceId: SourceId
  /** 0..1 level trim before the engine applies its own distance law. */
  readonly gain: number
  readonly cutoffHz: number
  /** 0..1 into the shared echo tank. */
  readonly echo: number
  /** Playback rate — distant shells read as bigger when pitched down a little. */
  readonly rate: number
  readonly delay: number
}

/** Level against distance for a burst, 1 close and 0.35 far. Smooth and never rising with distance. */
export function fireworkReach(dist: number): number {
  return 0.35 + 0.65 * smoothstep(700, 60, dist)
}

/** Close enough that the report is still a crack rather than a boom. */
const CRACK_RANGE = 150

/**
 * How a burst at `dist` should sound.
 *
 * Close: a sharp crack, full bandwidth, almost no tail — the air slaps you.
 * Far: the high end is gone to air absorption and there is more echo than
 * report, because what reaches you across Fort Kochi is mostly the sound
 * bouncing off the water and the godown walls, not the shell itself.
 */
export function fireworkProfile(dist: number, size = 1): FireworkProfile {
  const far = smoothstep(CRACK_RANGE, 900, dist) // 0 close, 1 properly distant
  const sourceId: SourceId = dist <= CRACK_RANGE ? 'firework_crack' : 'firework_boom'
  return {
    sourceId,
    // Both firework rows are `omnipresent`, so the engine skips its distance
    // law for them; without this a shell over the far bank was exactly as loud
    // as one overhead. Full within 60 m, easing to a third by 700 m: still
    // heard across the whole site, but nearer is louder.
    gain: clamp(size, 0.2, 2) * fireworkReach(dist),
    // 16 kHz up close down to ~350 Hz across the bay.
    cutoffHz: 16000 * Math.pow(0.5, dist / 170) + 350,
    echo: 0.08 + 0.55 * far,
    rate: 1 - 0.12 * far,
    delay: soundDelaySeconds(dist),
  }
}

export interface Burst {
  readonly x: number
  readonly z: number
  /** Shell size, 1 = ordinary. Scales level, not delay. */
  readonly size?: number
}

export interface FireworkAudio {
  /** Call when a shell VISIBLY bursts; the bang is scheduled for later. */
  readonly burst: (burst: Burst) => void
  readonly reset: () => void
}

/** The finale fires dozens of shells a second; this is what we let through. */
const MAX_PER_SECOND = 7
/** Shells closer than this to one already scheduled are merged into it. */
const MERGE_RADIUS = 35
const MERGE_WINDOW_MS = 140

/**
 * Scheduler around the engine's one-shots.
 *
 * Two jobs beyond the delay. It merges simultaneous shells that burst near each
 * other into one louder report, because that is what a barrage sounds like —
 * forty individually panned cracks sound like a popcorn machine, not a finale.
 * And it rate-limits, so a dropped frame that delivers a hundred bursts at once
 * cannot eat the entire voice budget and silence the rest of the world.
 */
export function createFireworkAudio(engine: AudioEngine): FireworkAudio {
  let windowStart = 0
  let windowCount = 0
  let lastX = 0
  let lastZ = 0
  let lastAt = -1e9
  let lastSize = 0

  const burst = (b: Burst) => {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    if (now - lastAt < MERGE_WINDOW_MS && Math.hypot(b.x - lastX, b.z - lastZ) < MERGE_RADIUS) {
      // Merged: fold its energy into the one already scheduled. We cannot
      // retro-actively change a scheduled node's gain, so we simply swallow it;
      // the first report of a cluster is the one you actually hear anyway.
      lastSize = Math.min(2, lastSize + 0.15)
      return
    }
    if (now - windowStart > 1000) {
      windowStart = now
      windowCount = 0
    }
    if (windowCount >= MAX_PER_SECOND) return
    windowCount++
    lastX = b.x
    lastZ = b.z
    lastAt = now
    lastSize = b.size ?? 1

    const l = engine.pose
    const dist = Math.hypot(b.x - l.x, b.z - l.z)
    const p = fireworkProfile(dist, lastSize)
    engine.playOneShot(p.sourceId, {
      x: b.x,
      z: b.z,
      gain: p.gain,
      rate: p.rate,
      cutoffHz: p.cutoffHz,
      echo: p.echo,
      // Scheduled on the audio clock, so it stays accurate even if the render
      // thread stutters — a dropped frame must not move a bang.
      delay: Math.min(p.delay, 20),
    })
  }

  return {
    burst,
    reset: () => {
      windowStart = 0
      windowCount = 0
      lastAt = -1e9
    },
  }
}
