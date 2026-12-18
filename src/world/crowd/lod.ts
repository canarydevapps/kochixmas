/**
 * DISTANCE LOD ON PART COUNT — the crowd's mobile budget, in one table.
 *
 * The renderer already had two distance LODs: how OFTEN a person is re-posed
 * (`LOD_STRIDE`) and whether they are drawn at all (`LOD_CULL`). Both are about
 * CPU time. Neither touches the triangle count, which is the figure that was
 * out of budget: 797 triangles of body per person plus accessories, times the
 * ~750 people a framing camera can see, is ~600-750k triangles in one opaque
 * pass — about 60% of the frame on a mid-range phone, and that was BEFORE this
 * crowd was asked to fill the bridge, the jetty and the waterfront as well.
 *
 * So a person loses PARTS as they get further away. The two rules that make
 * that safe are:
 *
 *   1. NEVER LEAVE A HOLE IN THE SILHOUETTE. A dropped forearm does not leave
 *      a stump: the upper arm is stretched to the length of the whole arm, so
 *      the limb still reaches where it reached before, minus the elbow bend.
 *      Same for shin into thigh. The outline is what survives at distance and
 *      the outline is what we keep.
 *   2. DROP IN ORDER OF PIXELS, NOT OF TRIANGLES. At 90 m a 1.7 m person is
 *      about 17 px tall on a 1080 p phone at this scene's 50 degree vertical
 *      FOV, so a hand (0.09 m) is under a pixel and a pair of LED glasses
 *      (0.02 m) is a hundredth of one. The cap goes late despite being the
 *      most expensive accessory in the set (104 triangles), because it is red
 *      and sits against the sky.
 *
 * WHY THIS IS NOT THE POSE LADDER. `LOD_BANDS` is adjusted per agent — the
 * back of the dance floor is forced onto the cheap stride however close it is
 * to the camera, because depth from the barricade is what decides who gets
 * articulated there. Deriving detail from that band would strip the legs off
 * somebody standing three metres from the player, so detail is computed from
 * the raw camera distance and nothing else.
 *
 * Every number in here is checked by `verify-crowd.mjs` against the geometry
 * actually built, not against this comment.
 */

import { PART_INSTANCES, PART_TRIANGLES, type PartKey } from './geometry'

/**
 * Detail band edges, metres from the camera. Four levels: 0 is everything,
 * 3 is the silhouette.
 *
 * Deliberately further out than the pose bands (28/65/150). Posing less often
 * is invisible — a stale pose on a walking figure is the same figure a frame
 * late — while a dropped part is permanent, so it has to wait until the part
 * is genuinely sub-pixel.
 */
export const DETAIL_BANDS = [40, 90, 170] as const

export type DetailLevel = 0 | 1 | 2 | 3

/** Detail level for a person this far from the camera. */
export function detailAt(distance: number): DetailLevel {
  if (distance < DETAIL_BANDS[0]) return 0
  if (distance < DETAIL_BANDS[1]) return 1
  if (distance < DETAIL_BANDS[2]) return 2
  return 3
}

/** The same, saving a square root in the frame loop. */
export function detailAtSq(distanceSq: number): DetailLevel {
  if (distanceSq < DETAIL_BANDS[0] * DETAIL_BANDS[0]) return 0
  if (distanceSq < DETAIL_BANDS[1] * DETAIL_BANDS[1]) return 1
  if (distanceSq < DETAIL_BANDS[2] * DETAIL_BANDS[2]) return 2
  return 3
}

/**
 * The highest detail level at which each part is still drawn. 3 means "always".
 *
 *   level 1 (40 m)   forearms and hands, LED glasses
 *   level 2 (90 m)   shins and feet, hair, contact shadow, held prop
 *   level 3 (170 m)  upper arms, pelvis, cap
 *
 * `shadow` is in here for fill rate rather than for triangles: it is twelve
 * triangles of blended, depth-write-off disc per person, and blending is the
 * one thing a phone's fragment pipeline cannot do cheaply. Past 90 m the pool
 * under somebody's feet is a quarter of a pixel.
 *
 * `spark` — a phone screen or a sparkler tip — is never dropped. It is twenty
 * triangles, it is worn by a small fraction of the crowd, and after dark it is
 * frequently the only part of a distant person that is visible at all.
 */
export const PART_MAX_DETAIL: Readonly<Record<PartKey, DetailLevel>> = {
  torso: 3,
  hips: 2,
  head: 3,
  hair: 1,
  upperArm: 2,
  forearm: 0,
  thigh: 3,
  shin: 1,
  skirt: 3,
  cap: 2,
  glasses: 0,
  prop: 1,
  spark: 3,
  shadow: 1,
}

/** Is this part drawn for somebody at this detail level? */
export function drawsPart(part: PartKey, detail: DetailLevel): boolean {
  return detail <= PART_MAX_DETAIL[part]
}

/**
 * Detail level at which the upper arm takes over the whole arm, and the thigh
 * the whole leg. One past the level the dropped segment survived to.
 */
export const ARM_MERGE_DETAIL: DetailLevel = (PART_MAX_DETAIL.forearm + 1) as DetailLevel
export const LEG_MERGE_DETAIL: DetailLevel = (PART_MAX_DETAIL.shin + 1) as DetailLevel

/**
 * Triangles one person costs at a detail level.
 *
 * `worn` says which accessories this particular person has: most of the crowd
 * has none, and counting the cap on everybody overstates the crowd by a third
 * of a cap each. The arithmetic deliberately prices the STRETCHED limb at the
 * same cost as the plain one, because stretching is a matrix scale and changes
 * no vertex count at all.
 */
export function personTriangles(
  detail: DetailLevel,
  worn: { skirt?: boolean; cap?: boolean; glasses?: boolean; prop?: boolean; spark?: boolean } = {},
): number {
  let total = 0
  for (const key of Object.keys(PART_TRIANGLES) as PartKey[]) {
    if (!drawsPart(key, detail)) continue
    if (key === 'skirt' && !worn.skirt) continue
    if (key === 'cap' && !worn.cap) continue
    if (key === 'glasses' && !worn.glasses) continue
    if (key === 'prop' && !worn.prop) continue
    if (key === 'spark' && !worn.spark) continue
    total += PART_TRIANGLES[key] * PART_INSTANCES[key]
  }
  return total
}

/** Body-only cost per detail level, for the budget note and the report. */
export const BODY_TRIANGLES: readonly number[] = [0, 1, 2, 3].map((d) =>
  personTriangles(d as DetailLevel),
)

/* -------------------------------------------------------------------------- */
/* Counting what a camera actually draws                                       */
/* -------------------------------------------------------------------------- */

/**
 * Past this a person is parked as zero-scale instances and costs no fill at
 * all. Matched to OrbitControls' own `maxDistance` of 320 so the crowd never
 * pops while somebody is pulling the camera back.
 *
 * Declared HERE rather than in the renderer so that the triangle arithmetic and
 * the renderer cull are the same number — they were two numbers in two files
 * for exactly as long as it took to write the first budget comment that was
 * wrong.
 */
export const LOD_CULL = 320

/** Which accessories a person is wearing, for the cost of drawing them. */
export type WornParts = {
  skirt: boolean
  cap: boolean
  glasses: boolean
  prop: boolean
  spark: boolean
}

/**
 * The minimum a triangle count needs to know about a person: where they are,
 * how tall, whether they are out, and what they are wearing. Structural on
 * purpose, so this file depends on nothing and can be run against a real crowd,
 * a synthetic one or a single test case.
 */
export type CountablePerson = {
  x: number
  z: number
  groundY: number
  /** Half the person's standing height — the renderer measures to mid-body. */
  halfHeight: number
  visible: boolean
  worn: WornParts
}

export type TriangleCount = {
  /** How many people are drawn at all. */
  drawn: number
  triangles: number
  /** Drawn people per detail level. */
  byDetail: number[]
}

/**
 * What one camera position costs, exactly as the renderer would spend it: the
 * same cull, the same bands, the same per-part table.
 *
 * This is the number the mobile budget is argued from, so it is computed from
 * the geometry that is actually built rather than from a per-person average
 * written in a comment. `verify-crowd.mjs` prints it for the framing camera and
 * for a player standing on the ground.
 */
export function countTriangles(
  people: Iterable<CountablePerson>,
  camera: { x: number; y: number; z: number },
  cull = LOD_CULL,
): TriangleCount {
  const byDetail = [0, 0, 0, 0]
  let drawn = 0
  let triangles = 0
  const cullSq = cull * cull
  for (const person of people) {
    if (!person.visible) continue
    const dx = person.x - camera.x
    const dy = person.groundY + person.halfHeight - camera.y
    const dz = person.z - camera.z
    const distSq = dx * dx + dy * dy + dz * dz
    if (distSq > cullSq) continue
    const detail = detailAtSq(distSq)
    drawn++
    byDetail[detail]++
    triangles += personTriangles(detail, person.worn)
  }
  return { drawn, triangles, byDetail }
}
