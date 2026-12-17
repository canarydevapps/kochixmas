/**
 * Lanterns released by PEOPLE.
 *
 * There are already ambient sky lanterns in the world (`SkyLanterns`) and they
 * are scenery — they come from nowhere and belong to nobody. These are
 * different and the difference is the entire point: one of these came from a
 * person who was standing right there, at the moment the year turned, because
 * they chose to join the count. Forty of them going up at once is a picture of
 * forty people, which is the thing worth keeping from the night.
 *
 * So each lantern is seeded from a real player: their id, where they were
 * standing, and the millisecond they released it. The flight is a pure function
 * of those three plus elapsed time — no integration, no per-frame state — which
 * means the lantern that left your hands looks the same to the person beside
 * you, and a dropped frame does not move it.
 *
 * One instanced draw call. No lights: the glow is additive emissive geometry,
 * which at night is indistinguishable from a point light and costs nothing.
 */

import { hash01, hashSigned } from './burst'

/**
 * How many player lanterns can be in the air.
 *
 * 72 — above room capacity, so in an honest room every single person who joined
 * the count gets their own lantern and nobody is told "the sky is full". Past
 * it the oldest is replaced, which is the one nearest the top of its climb and
 * already fading.
 */
export const MAX_LANTERNS = 72

/** Flight time. 48 s to climb out of frame, which at the release's rise rate
 *  puts it past the fog before it fades — so lanterns leave by going away
 *  rather than by switching off. */
export const LANTERN_LIFE_MS = 48_000

/** Metres per second, vertically. Slow: a sky lantern is buoyant, not
 *  propelled, and anything faster reads as a firework going the wrong way. */
export const LANTERN_RISE = 2.35

/** Where it starts above the ground — roughly head height, because that is
 *  where hands let go of one. */
export const LANTERN_START_Y = 1.75

export type LanternView = {
  id: string
  x: number
  y: number
  z: number
  /** Metres. Grows very slightly with height so it does not vanish. */
  scale: number
  /** 0..1 */
  alpha: number
  /** Gentle per-lantern colour variation, 0..1, fed to the shader as a mix. */
  tint: number
  /** 0..1 through its flight. */
  age: number
}

type Lantern = {
  id: string
  x: number
  z: number
  groundY: number
  releasedAt: number
  seed: number
  live: boolean
  serial: number
}

export class LanternFlock {
  private readonly lanterns: Lantern[] = []
  private readonly byId = new Map<string, number>()
  private serial = 0

  constructor() {
    for (let i = 0; i < MAX_LANTERNS; i++) {
      this.lanterns.push({
        id: '',
        x: 0,
        z: 0,
        groundY: 0,
        releasedAt: 0,
        seed: 0,
        live: false,
        serial: 0,
      })
    }
  }

  /**
   * Releases a lantern for `id`.
   *
   * One per player per moment: a second release from the same id replaces the
   * first rather than adding to it, so holding the button cannot fill the sky
   * on its own. The midnight release calls this once per joined player; nothing
   * else should call it at all.
   */
  release(id: string, x: number, z: number, groundY: number, atMs: number): boolean {
    if (id.length === 0) return false
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(atMs)) return false
    const safeGround = Number.isFinite(groundY) ? groundY : 0

    const existing = this.byId.get(id)
    const slot = existing ?? this.claim(atMs)
    const lantern = this.lanterns[slot]
    if (existing === undefined && lantern.live && lantern.id.length > 0) {
      this.byId.delete(lantern.id)
    }
    lantern.id = id
    lantern.x = x
    lantern.z = z
    lantern.groundY = safeGround
    lantern.releasedAt = atMs
    lantern.seed = (hash01(id.length, id.charCodeAt(0) || 1) * 0xffffff) | 0
    lantern.live = true
    lantern.serial = this.serial++
    this.byId.set(id, slot)
    return true
  }

  private claim(nowMs: number): number {
    let oldest = 0
    let oldestSerial = Infinity
    for (let i = 0; i < this.lanterns.length; i++) {
      const lantern = this.lanterns[i]
      if (!lantern.live) return i
      if (nowMs - lantern.releasedAt >= LANTERN_LIFE_MS) return i
      if (lantern.serial < oldestSerial) {
        oldestSerial = lantern.serial
        oldest = i
      }
    }
    return oldest
  }

  /** Fills `out` with lanterns still in the air. Returns how many. */
  sample(nowMs: number, out: LanternView[]): number {
    let written = 0
    for (const lantern of this.lanterns) {
      if (!lantern.live) continue
      const elapsed = nowMs - lantern.releasedAt
      if (elapsed < 0 || elapsed >= LANTERN_LIFE_MS) {
        lantern.live = false
        this.byId.delete(lantern.id)
        continue
      }
      const view = out[written] ?? emptyLanternView()
      if (out[written] === undefined) out.push(view)
      flightAt(lantern.id, lantern.seed, lantern.x, lantern.z, lantern.groundY, elapsed, view)
      written++
    }
    return written
  }

  get airborne(): number {
    let count = 0
    for (const lantern of this.lanterns) if (lantern.live) count++
    return count
  }

  clear(): void {
    for (const lantern of this.lanterns) {
      lantern.live = false
      lantern.id = ''
    }
    this.byId.clear()
  }
}

export function emptyLanternView(): LanternView {
  return { id: '', x: 0, y: 0, z: 0, scale: 1, alpha: 0, tint: 0, age: 0 }
}

/**
 * Where a lantern is, `elapsedMs` after release. Pure.
 *
 * The drift is two sine terms at incommensurate rates with a per-lantern phase.
 * One term reads as a mechanical oscillation; two of different periods never
 * repeat within the flight, so forty lanterns look like forty things in moving
 * air rather than a formation. Drift GROWS with height because that is what
 * actually happens — the air is calmer near the ground, between the stalls.
 */
export function flightAt(
  id: string,
  seed: number,
  x: number,
  z: number,
  groundY: number,
  elapsedMs: number,
  out: LanternView,
): void {
  const t = Math.max(0, Math.min(1, elapsedMs / LANTERN_LIFE_MS))
  const seconds = elapsedMs / 1000

  const phaseA = hashSigned(seed, 11) * Math.PI
  const phaseB = hashSigned(seed, 23) * Math.PI
  const drift = 0.6 + t * 5.2

  // A short launch ease, so a lantern leaves the hand rather than teleporting
  // upward at full rate.
  const launch = Math.min(1, seconds / 1.4)
  const climbed = LANTERN_RISE * seconds * (0.45 + 0.55 * launch)

  out.id = id
  out.x = x + Math.sin(seconds * 0.21 + phaseA) * drift + Math.sin(seconds * 0.071 + phaseB) * drift * 0.6
  out.z = z + Math.cos(seconds * 0.17 + phaseB) * drift + Math.cos(seconds * 0.063 + phaseA) * drift * 0.6
  out.y = groundY + LANTERN_START_Y + climbed
  // Apparent size would otherwise fall off faster than the eye expects, because
  // the thing is also receding. A gentle growth with height keeps it readable
  // all the way out.
  out.scale = 0.42 + t * 0.5
  // Lit the whole way, fading only in the last fifth — a lantern that dims
  // early looks like it went out, which is not what they do.
  out.alpha = t < 0.8 ? Math.min(1, seconds / 0.8) : Math.max(0, 1 - (t - 0.8) / 0.2)
  out.tint = hash01(seed, 7)
  out.age = t
}
