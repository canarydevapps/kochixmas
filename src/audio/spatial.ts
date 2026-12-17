/**
 * Spatial maths for the world's audio: distance, panning, air and building
 * absorption, occlusion and Doppler.
 *
 * WHY NONE OF THIS USES `PannerNode` / `AudioListener`
 * ---------------------------------------------------
 * The listener in this world is the AVATAR, not the camera. The camera orbits,
 * zooms and snaps to cinematic angles; if we fed it to the Web Audio listener,
 * swinging the view round a standing avatar would swing the whole mix with it —
 * the single most disorienting bug a 3D world can have. So we do the geometry
 * ourselves from the avatar's position and yaw and drive three plain nodes per
 * voice: a BiquadFilter (air + occlusion), a GainNode (distance) and a
 * StereoPannerNode (direction). It is also cheaper and fully deterministic:
 * HRTF panners are the single biggest audio cost on a mid-range Android phone,
 * and we have a 24-voice budget to spend on content instead.
 */

export const SPEED_OF_SOUND = 343

export interface Vec2 {
  readonly x: number
  readonly z: number
}

/** Avatar-as-listener state. `yaw` follows three.js: 0 faces north (-z). */
export interface ListenerPose {
  readonly x: number
  readonly z: number
  readonly yaw: number
  /** Metres per second, for Doppler. Optional: a standing avatar has none. */
  readonly vx: number
  readonly vz: number
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

/** 0 at `edge0`, 1 at `edge1`, smooth in between. Works in either direction. */
export function smoothstep(edge0: number, edge1: number, v: number): number {
  if (edge0 === edge1) return v < edge0 ? 0 : 1
  const t = clamp((v - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

export function distance2d(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(bx - ax, bz - az)
}

/** Decibels → linear gain. */
export function dbToGain(db: number): number {
  return Math.pow(10, db / 20)
}

/**
 * Distance attenuation, 1 at `near` and 0 at `far`.
 *
 * The body of the curve is the physical inverse-distance law (-6 dB per
 * doubling), which is what makes a 250 m stage still *feel* 250 m away rather
 * than fading out like a video dissolve. The last 30 % of the range gets a
 * smooth window on top, purely so the source reaches true silence at `far` and
 * can be culled without a click. Without the window an inverse law never hits
 * zero and every source in town would stay in the pool forever.
 */
export function attenuation(dist: number, near: number, far: number): number {
  if (dist >= far) return 0
  if (near <= 0) return 1
  if (dist <= near) return 1
  const inverse = near / dist
  const t = (dist - near) / Math.max(far - near, 1e-3)
  const tail = smoothstep(1, 0.7, t) // 1 until 70 % of the way out, 0 at `far`
  return inverse * tail
}

/**
 * Where a source sits relative to the avatar's own facing.
 * `forward` is 1 dead ahead, -1 dead behind; `right` is 1 to the avatar's right.
 */
export function relativeDirection(listener: ListenerPose, sx: number, sz: number): { forward: number; right: number; dist: number } {
  const dx = sx - listener.x
  const dz = sz - listener.z
  const dist = Math.hypot(dx, dz)
  if (dist < 1e-4) return { forward: 1, right: 0, dist: 0 }
  // three.js: rotating by yaw about +Y sends local -z (forward) to
  // (-sin yaw, -cos yaw) and local +x (right) to (cos yaw, -sin yaw).
  const s = Math.sin(listener.yaw)
  const c = Math.cos(listener.yaw)
  const nx = dx / dist
  const nz = dz / dist
  return {
    forward: nx * -s + nz * -c,
    right: nx * c + nz * -s,
    dist,
  }
}

/**
 * Stereo pan, -1..1. Capped at ±0.85 on purpose: a hard-panned source
 * disappears for anyone on a single speaker, and inside `near` the pan is
 * wound back towards centre so walking *through* a stall does not flick the
 * sound from one ear to the other.
 */
export function panFor(listener: ListenerPose, sx: number, sz: number, near: number): number {
  const d = relativeDirection(listener, sx, sz)
  const width = smoothstep(0, Math.max(near, 1.5), d.dist)
  return clamp(d.right, -1, 1) * 0.85 * width
}

export interface ColourOptions {
  /** Beyond this distance the cutoff collapses towards `bassHz`. */
  readonly bassOnlyBeyond?: number
  readonly bassHz?: number
  /** -1..1 from `relativeDirection`; sources behind the head are duller. */
  readonly forward?: number
}

/**
 * Low-pass cutoff for a source at `dist`.
 *
 * Two effects stack here. Air absorption kills treble over distance (why a far
 * firework is a thud and a near one is a crack), and the spec's bass-only rule
 * for the PA: past `bassOnlyBeyond` the cutoff slides down to `bassHz`, so from
 * the far side of town you get the kick drum through the buildings and nothing
 * else. A gentle head-shadow dulling for sources behind the avatar is folded in
 * because we have no HRTF to do it for us, and front/back confusion on
 * headphones is otherwise total.
 */
export function distanceCutoffHz(dist: number, far: number, opts: ColourOptions = {}): number {
  const bright = 18000
  // Air absorption: halve the cutoff roughly every 120 m, floored so an
  // ordinary distant source keeps some definition rather than turning to mud.
  const air = bright * Math.pow(0.5, dist / 120)
  let hz = Math.max(1400, air)
  const bassFrom = opts.bassOnlyBeyond
  if (bassFrom !== undefined && dist > bassFrom) {
    const bassHz = opts.bassHz ?? 180
    // The PA's bass-only rule. Two deliberate choices here:
    //
    // 1. The collapse completes well before `far` (45 % of the way out), not
    //    at it. "Beyond 100 m only bass remains" has to be true at 150 m, not
    //    only at the 250 m edge where the stage is inaudible anyway.
    // 2. Interpolation is in the log domain, because an octave is a ratio: a
    //    linear slide from 5 kHz to 180 Hz spends most of its travel in the
    //    top octave, where there is nothing left to hear.
    const t = smoothstep(bassFrom, bassFrom + (Math.max(far, bassFrom + 2) - bassFrom) * 0.45, dist)
    const from = Math.max(air, bassHz)
    hz = Math.exp(Math.log(from) * (1 - t) + Math.log(bassHz) * t)
  }
  const forward = opts.forward
  if (forward !== undefined) hz *= 0.62 + 0.38 * ((forward + 1) / 2)
  return clamp(hz, 90, 20000)
}

/**
 * Doppler shift as a playback-rate multiplier.
 *
 * Clamped hard to ±12 %: the textbook formula is correct but a scooter mover
 * that teleports one frame (a network correction, say) would otherwise produce
 * a comedy air-raid siren. Clamping is the difference between "a bike went
 * past" and "something is broken".
 */
export function dopplerRate(
  listener: ListenerPose,
  sx: number,
  sz: number,
  svx: number,
  svz: number,
): number {
  const dx = sx - listener.x
  const dz = sz - listener.z
  const dist = Math.hypot(dx, dz)
  if (dist < 0.5) return 1
  const ux = dx / dist
  const uz = dz / dist
  // + when the source closes on the listener, + when the listener closes on it.
  const sourceToward = -(svx * ux + svz * uz)
  const listenerToward = listener.vx * ux + listener.vz * uz
  const rate = (SPEED_OF_SOUND + listenerToward) / (SPEED_OF_SOUND - sourceToward)
  return clamp(rate, 0.88, 1.12)
}

// ---------------------------------------------------------------------------
// Occlusion
// ---------------------------------------------------------------------------

export type Polyline = readonly (readonly [number, number])[]

export interface OccluderIndex {
  /**
   * How blocked the straight line from (ax,az) to (bx,bz) is: 0 clear,
   * 0.5 ≈ one building in the way, 1 ≈ two or more.
   */
  readonly blocked: (ax: number, az: number, bx: number, bz: number) => number
  readonly segmentCount: number
}

/** Do segments AB and CD cross? Standard orientation test, no allocation. */
function segmentsCross(
  ax: number, az: number, bx: number, bz: number,
  cx: number, cz: number, dx: number, dz: number,
): boolean {
  const d1 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax)
  const d2 = (bx - ax) * (dz - az) - (bz - az) * (dx - ax)
  const d3 = (dx - cx) * (az - cz) - (dz - cz) * (ax - cx)
  const d4 = (dx - cx) * (bz - cz) - (dz - cz) * (bx - cx)
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0))
}

const CELL = 50 // metres; a Fort Kochi block is a few cells across

/**
 * Build a uniform-grid index over building footprints.
 *
 * Fort Kochi's survey data has ~6,650 buildings, i.e. tens of thousands of wall
 * segments. Testing them all per voice per frame is out of the question, so
 * segments are bucketed into 50 m cells and a line-of-sight query only visits
 * the cells the ray actually passes through — a handful, whatever the size of
 * the town. Flat typed arrays rather than objects: this is built once and then
 * read thousands of times a second.
 */
export function createOccluderIndex(polygons: readonly Polyline[]): OccluderIndex {
  const ax: number[] = []
  const az: number[] = []
  const bx: number[] = []
  const bz: number[] = []
  const cells = new Map<number, number[]>()

  const key = (cx: number, cz: number) => cx * 100003 + cz

  const add = (x1: number, z1: number, x2: number, z2: number) => {
    const i = ax.length
    ax.push(x1)
    az.push(z1)
    bx.push(x2)
    bz.push(z2)
    const minCx = Math.floor(Math.min(x1, x2) / CELL)
    const maxCx = Math.floor(Math.max(x1, x2) / CELL)
    const minCz = Math.floor(Math.min(z1, z2) / CELL)
    const maxCz = Math.floor(Math.max(z1, z2) / CELL)
    // Walls longer than a few cells are rare (a pier, a wall); bounding-box
    // bucketing is slightly conservative and that only costs extra tests.
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const k = key(cx, cz)
        const list = cells.get(k)
        if (list) list.push(i)
        else cells.set(k, [i])
      }
    }
  }

  for (const poly of polygons) {
    for (let i = 1; i < poly.length; i++) {
      const p = poly[i - 1]
      const q = poly[i]
      if (!p || !q) continue
      add(p[0], p[1], q[0], q[1])
    }
  }

  const seen = new Set<number>()

  const blocked = (lx: number, lz: number, sx: number, sz: number): number => {
    const len = Math.hypot(sx - lx, sz - lz)
    if (len < 1e-3 || cells.size === 0) return 0
    seen.clear()
    let hits = 0
    const steps = Math.min(Math.ceil((len / CELL) * 2) + 1, 96) // bounded work
    let lastKey = Number.NaN
    for (let s = 0; s <= steps && hits < 4; s++) {
      const t = s / steps
      const px = lx + (sx - lx) * t
      const pz = lz + (sz - lz) * t
      const k = key(Math.floor(px / CELL), Math.floor(pz / CELL))
      if (k === lastKey) continue
      lastKey = k
      const list = cells.get(k)
      if (!list) continue
      for (const i of list) {
        if (seen.has(i)) continue
        seen.add(i)
        if (segmentsCross(lx, lz, sx, sz, ax[i] ?? 0, az[i] ?? 0, bx[i] ?? 0, bz[i] ?? 0)) {
          hits++
          if (hits >= 4) break
        }
      }
    }
    // A building in the way is crossed twice (in and out), so 2 hits ≈ one
    // building, 4 ≈ two or more. Odd counts happen when the avatar or the
    // source is itself inside a footprint (on a balcony, under an awning).
    return clamp(hits / 4, 0, 1)
  }

  return { blocked, segmentCount: ax.length }
}

/**
 * Spec: a building between avatar and source costs ~6–10 dB. One wall is 6 dB,
 * stacked geometry tops out at 10 dB. We never go further than that, because
 * the one thing worse than hearing the stage through a wall is a sound that
 * vanishes entirely and makes the world feel broken.
 */
export function occlusionDb(blocked: number): number {
  if (blocked <= 0) return 0
  return -(6 + 4 * clamp(blocked, 0, 1))
}

/**
 * Occluded sound is muffled, not just quieter: brick eats treble first.
 *
 * The `min` is not decoration. Blending towards 700 Hz is right for a source
 * that was open and bright, but a source already darker than that — the PA
 * from 170 m away, collapsed to its 150 Hz bass-only cutoff — would be pulled
 * UP by the blend, so putting a tree in front of it made it brighter. A wall
 * cannot add treble. Occlusion only ever darkens.
 */
export function occlusionCutoffHz(blocked: number, openHz: number): number {
  if (blocked <= 0) return openHz
  const muffled = 700
  return Math.min(openHz, openHz * (1 - blocked) + muffled * blocked)
}

/**
 * Exponential approach, frame-rate independent.
 *
 * This is how occlusion "restores over ~0.5 s" when you step round a corner:
 * the geometry query flips from blocked to clear in a single frame, and this
 * smooths that step into a half-second swell. tau 0.16 s reaches ~95 % in 0.5 s.
 */
export const OCCLUSION_TAU = 0.16

export function approach(current: number, target: number, dt: number, tau: number): number {
  if (tau <= 0) return target
  return current + (target - current) * (1 - Math.exp(-dt / tau))
}

/**
 * Write to an AudioParam without zipper noise. `setTargetAtTime` is the only
 * automation that is cheap enough to call every tick on every voice.
 */
export function rampParam(param: AudioParam, value: number, now: number, tau = 0.05): void {
  if (!Number.isFinite(value)) return
  param.setTargetAtTime(value, now, tau)
}
