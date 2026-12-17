/**
 * The emote burst — the thing that makes an emote read from across the dance
 * floor instead of being a seven-pixel icon over a six-pixel body.
 *
 * An emote draws three things, in descending order of how far away they work:
 *
 *   1. A BEACON. One tall, soft, additive column above the player, in the
 *      emote's colour. It is the only part visible at 80 m, and it is why you
 *      can tell from the far side of the ground that someone over there is
 *      cheering. Held to a minimum ANGULAR size, so distance makes it fainter
 *      and thinner but never smaller than a few pixels — a thing that shrinks
 *      to nothing is a thing nobody sees.
 *   2. A PLUME of glyph particles streaming up out of the beacon. These carry
 *      WHICH emote it is: a hand, a star, a note, a chevron. Legible from about
 *      35 m, which is the width of the dance floor.
 *   3. A GROUND RING at the feet, expanding once. It is what makes a crowd
 *      cheering look like a crowd — from a raised camera a hundred rings
 *      blooming together is a single event, which two hundred vertical plumes
 *      are not.
 *
 * EVERYTHING HERE IS A PURE FUNCTION OF (emote, age, seed, index).
 *
 * No accumulated state, no Math.random, no delta time. Three consequences, all
 * of them the point:
 *   - Two people watching the same person's cheer see the SAME cheer, because
 *     both derive it from the same player id hash.
 *   - A dropped frame costs a frame, not a divergence; the burst is wherever it
 *     should be at that instant, not wherever the integration got to.
 *   - It is provable in Node: feed it every (emote, index, age) and check that
 *     nothing is NaN and nothing leaves its bounds, which is exactly what the
 *     scratch harness does.
 *
 * No lights. Everything is additive emissive geometry.
 */

import { EMOTE_GLYPH, type EmoteId } from './emotes'

/** Glyph cells in the burst atlas. A 4x2 grid; see `buildBurstAtlas`. */
export const ATLAS_COLUMNS = 4
export const ATLAS_ROWS = 2
export const ATLAS_CELLS = ATLAS_COLUMNS * ATLAS_ROWS

/** Cell indices that are not emote glyphs. */
export const CELL_SPARK = 5
export const CELL_BEACON = 6
export const CELL_LANTERN = 7

/**
 * Particles per emote at full roar.
 *
 * 16. The instanced budget is MAX_ACTIVE_EMOTES x (PARTICLES + 1 beacon), so
 * 64 x 17 = 1088 instances — one draw call, about 2,176 triangles, which is
 * less than a single stall. Raising it to 32 would double the triangles for a
 * plume nobody can count the particles in anyway.
 */
export const PARTICLES_PER_EMOTE = 16

/** Instances the plume mesh must be sized for: every emote's particles plus its
 *  beacon. */
export function burstInstanceBudget(maxActive: number): number {
  return maxActive * (PARTICLES_PER_EMOTE + 1)
}

/**
 * Deterministic unit-interval hash of two integers.
 *
 * A mixed-bit integer hash rather than a sine-fract trick: sine-fract is a
 * well-known source of platform-dependent results, and "the same cheer on every
 * phone" is the entire contract of this file.
 */
export function hash01(a: number, b: number): number {
  let h = (a ^ (b * 0x9e3779b1)) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0
  h = (h ^ (h >>> 16)) >>> 0
  return h / 4294967296
}

/** Signed version, -1..1. */
export function hashSigned(a: number, b: number): number {
  return hash01(a, b) * 2 - 1
}

/** How many particles this emote draws. Scales with roar so one person waving
 *  is a wisp and a thousand cheering is a wall. */
export function particleCountFor(emote: EmoteId, roar: number): number {
  const r = Number.isFinite(roar) ? Math.min(1, Math.max(0, roar)) : 0
  const base = emote === 'dance' ? 0.45 : emote === 'point' ? 0.35 : 0.55
  const count = Math.round(PARTICLES_PER_EMOTE * (base + 0.45 * r))
  return Math.min(PARTICLES_PER_EMOTE, Math.max(3, count))
}

/** A single billboarded quad, in the emote's LOCAL frame: +y up from the
 *  player's head, x/z in world axes. The caller adds the player position. */
export type BurstQuad = {
  x: number
  y: number
  z: number
  /** Metres. Width and height are separate so the beacon can be a tall sliver. */
  width: number
  height: number
  alpha: number
  /** Atlas cell to sample. */
  cell: number
}

export function emptyQuad(): BurstQuad {
  return { x: 0, y: 0, z: 0, width: 0, height: 0, alpha: 0, cell: 0 }
}

/**
 * Where particle `index` of this emote is at `age` (0..1 through the emote).
 *
 * Returns false when the particle is not on screen — it has not launched yet,
 * or it has already died — so the caller parks the instance instead of drawing
 * a zero-alpha quad.
 *
 * The stagger is deliberate: particles launch across the first 55% of the
 * emote, so the plume STREAMS rather than appearing as a puff. A puff reads as
 * a glitch; a stream reads as a person doing something.
 */
export function evaluateParticle(
  emote: EmoteId,
  age: number,
  seed: number,
  index: number,
  roar: number,
  out: BurstQuad,
): boolean {
  if (!Number.isFinite(age) || age < 0 || age >= 1) return false

  // Launch window. Dance keeps emitting for almost its whole (long) duration;
  // the others front-load, because an emote's meaning lands in its first second.
  const launchSpan = emote === 'dance' ? 0.82 : 0.55
  const launchAt = (index / PARTICLES_PER_EMOTE) * launchSpan
  const life = age - launchAt
  if (life <= 0) return false

  // Each particle lives for the remainder of the emote or 0.55 of it, whichever
  // is shorter — so nothing is still rising when the body has stopped.
  const lifespan = Math.min(0.55, 1 - launchAt)
  const t = life / lifespan
  if (t >= 1) return false

  const r = Number.isFinite(roar) ? Math.min(1, Math.max(0, roar)) : 0

  const jitterX = hashSigned(seed, index * 3 + 1)
  const jitterZ = hashSigned(seed, index * 3 + 2)
  const jitterSize = hash01(seed, index * 3 + 3)

  // Rise: fast off the head, easing out. 1 - (1-t)^2 is the cheapest curve that
  // looks like something thrown rather than something lifted.
  const rise = 1 - (1 - t) * (1 - t)

  // Spread widens as it rises, and the whole plume leans with a gentle shared
  // sway so a row of plumes is not a row of identical pillars.
  const spread = 0.22 + rise * 0.55
  const sway = Math.sin(t * 3.4 + jitterX * 6.28) * 0.14 * rise

  const heightFor: Record<EmoteId, number> = {
    wave: 1.5,
    cheer: 2.4,
    clap: 1.2,
    dance: 1.7,
    point: 1.1,
  }
  const reach = heightFor[emote] * (0.85 + 0.3 * r)

  out.x = jitterX * spread + sway
  out.z = jitterZ * spread
  out.y = rise * reach
  // Point is directional: its chevrons stack rather than spread, which is what
  // makes "look over there" read as an arrow instead of a sneeze.
  if (emote === 'point') {
    out.x *= 0.35
    out.z *= 0.35
    out.y = 0.25 + rise * 0.9
  }

  const size = 0.3 + jitterSize * 0.22 + r * 0.12
  out.width = size
  out.height = size
  // In at 12% of its life, out over the last 45%. Never a hard edge: a particle
  // that vanishes mid-air reads as a dropped frame.
  const fadeIn = Math.min(1, t / 0.12)
  const fadeOut = t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45
  out.alpha = Math.max(0, Math.min(1, fadeIn * fadeOut)) * (0.72 + 0.28 * r)
  // Every third particle is a plain spark, which stops a dense plume reading as
  // wallpaper made of one repeated icon.
  out.cell = index % 3 === 2 ? CELL_SPARK : EMOTE_GLYPH[emote]
  return true
}

/**
 * The beacon column.
 *
 * Alpha, not size, carries the emote's life: the column appears instantly
 * (there is no slower way to say "right now"), holds, then fades over the last
 * third. Holding its full height for the whole emote is what makes it readable
 * at range — a column that grows and shrinks is a column you have to be looking
 * at to notice.
 */
export function evaluateBeacon(
  emote: EmoteId,
  age: number,
  roar: number,
  out: BurstQuad,
): boolean {
  if (!Number.isFinite(age) || age < 0 || age >= 1) return false
  const r = Number.isFinite(roar) ? Math.min(1, Math.max(0, roar)) : 0

  const heightFor: Record<EmoteId, number> = {
    wave: 2.0,
    cheer: 3.2,
    clap: 1.6,
    dance: 2.3,
    point: 1.5,
  }
  const height = heightFor[emote] * (0.9 + 0.35 * r)

  out.x = 0
  out.z = 0
  out.y = height * 0.5
  out.width = 0.42 + 0.2 * r
  out.height = height
  const attack = Math.min(1, age / 0.06)
  const release = age < 0.66 ? 1 : 1 - (age - 0.66) / 0.34
  out.alpha = Math.max(0, Math.min(1, attack * release)) * (0.5 + 0.3 * r)
  out.cell = CELL_BEACON
  return true
}

/**
 * The ground ring: radius in metres and its opacity.
 *
 * One expansion over the first 70% of the emote, then gone. Returns false once
 * it has finished, which is earlier than the emote itself — the ring is the
 * announcement, not the performance.
 */
export type GroundRing = { radius: number; alpha: number }

export function evaluateRing(
  emote: EmoteId,
  age: number,
  roar: number,
  out: GroundRing,
): boolean {
  if (!Number.isFinite(age) || age < 0 || age >= 0.7) {
    out.radius = 0
    out.alpha = 0
    return false
  }
  const t = age / 0.7
  const r = Number.isFinite(roar) ? Math.min(1, Math.max(0, roar)) : 0
  const maxRadius = (emote === 'cheer' ? 2.6 : emote === 'point' ? 1.1 : 1.8) * (1 + 0.6 * r)
  // Ease-out: the ring is fastest at the instant it is born, which is what reads
  // as an impact.
  out.radius = 0.25 + maxRadius * (1 - (1 - t) * (1 - t))
  out.alpha = Math.max(0, 1 - t) * (0.45 + 0.35 * r)
  return true
}

/**
 * Scale multiplier that keeps a quad at or above a minimum apparent size.
 *
 * WHY. "Visible from across the dance floor" is a statement about PIXELS, not
 * metres, and perspective projection turns a 0.4 m particle at 70 m into about
 * three pixels on a phone. So past a threshold distance the quad is grown in
 * proportion to distance, which holds its apparent size constant while the
 * alpha falloff keeps it from dominating the frame. The result is that an emote
 * at 10 m and an emote at 80 m occupy a similar number of pixels, and the far
 * one is simply fainter — which is how a real crowd looks.
 *
 * Returns 1 inside `fullSizeDistance`, so near emotes are completely
 * unaffected and nothing is distorted where it is already legible.
 */
export function angularScale(
  distance: number,
  fullSizeDistance = 18,
  maxScale = 4.5,
): number {
  if (!Number.isFinite(distance) || distance <= fullSizeDistance) return 1
  return Math.min(maxScale, distance / fullSizeDistance)
}

/**
 * How visible an emote is at `distance`, 0..1.
 *
 * Full to 45 m, then a smooth falloff to the draw limit. The falloff is on
 * ALPHA, not size, for the reason above. Cheer carries further than the others
 * because it is the midnight emote and midnight is when you most want to see
 * the far side of the ground.
 */
export function distanceVisibility(emote: EmoteId, distance: number, limit = 110): number {
  if (!Number.isFinite(distance)) return 0
  const full = emote === 'cheer' ? 55 : 38
  if (distance <= full) return 1
  if (distance >= limit) return 0
  const t = (distance - full) / (limit - full)
  // Squared falloff: holds its value through the middle of the range, which is
  // where "can I see that person cheering" is actually being asked.
  return Math.max(0, 1 - t * t)
}
