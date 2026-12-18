/**
 * The crowd's part geometry, and what each part costs.
 *
 * MOVED OUT OF `CrowdInstances.tsx` FOR ONE REASON: the triangle budget is the
 * hardest constraint this module has, and while the geometry lived in a `.tsx`
 * the budget could only ever be an estimate written in a comment. Nothing could
 * import it to count. `jiti` — which is how this project checks numbers in
 * node — cannot parse JSX by default, and the figures in that comment had
 * already drifted (it claimed "~945 per person"; the real total is in
 * `PART_TRIANGLES` below, measured by walking the built geometry).
 *
 * Nothing in here is React, three-fiber or frame-loop code. It builds fourteen
 * BufferGeometries once and reports how many triangles each of them draws.
 */

import {
  BoxGeometry,
  BufferAttribute,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  SphereGeometry,
  type BufferGeometry,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { REF } from './person'


/** Flat vertex colour on a geometry, so one mesh can be two-tone. */
function paint(geometry: BufferGeometry, hex: string): BufferGeometry {
  const color = new Color(hex)
  const count = geometry.attributes.position.count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    colors[i * 3] = color.r
    colors[i * 3 + 1] = color.g
    colors[i * 3 + 2] = color.b
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
  return geometry
}

/**
 * The chest, built in a normalised box: y runs 0 (waist) to 1 (shoulder line)
 * and the cross-section is a unit circle, so the per-person scale
 * (shoulderWidth, chestLength, chestDepth) turns it into a torso that is WIDE
 * AND SHALLOW — 0.40 m across by 0.21 m deep for an adult male. That flattened
 * cross-section, plus the taper to a 75% waist, is the first reason the figure
 * stops reading as a cylinder.
 *
 * The deltoid caps and the trapezius bridge are baked in with pre-corrected
 * radii, so that after the anisotropic body scale they come out round rather
 * than as flat discs. They matter: a horizontal shoulder line terminated by
 * two round bulges is the most recognisable thing about a human outline.
 */
/**
 * The ribcage is baked NARROWER than the shoulder line — 0.37 m across against
 * a 0.49 m shoulder span — precisely so the deltoid caps stand proud of it.
 * If the chest fills the full shoulder width the caps are swallowed and the
 * outline goes back to being a tube with a bump on top.
 */
export const TORSO_CHEST_RATIO = 0.95
export const TORSO_DEPTH_RATIO = 0.84

function makeTorsoGeometry(): BufferGeometry {
  // The per-person scale this geometry is written for, at the reference adult.
  // Baked spheres are pre-divided by it so they come out round rather than as
  // flat discs once the anisotropic body scale is applied.
  const SX = 0.4 / TORSO_CHEST_RATIO
  const SY = 0.337
  const SZ = 0.211 / TORSO_DEPTH_RATIO

  // Tapers from the shoulder line to a waist 75% as wide.
  const chest = new CylinderGeometry(0.42, 0.315, 1, 10)
  chest.translate(0, 0.5, 0)

  const parts: BufferGeometry[] = [chest]

  const deltoid = 0.055
  for (const side of [-1, 1]) {
    const cap = new SphereGeometry(1, 6, 4)
    cap.scale(deltoid / SX, deltoid / SY, deltoid / SZ)
    cap.translate(side * 0.45, 0.93, 0)
    parts.push(cap)
  }

  // Trapezius: a flattened lens bridging the two caps, which turns a flat
  // shoulder "table" into the sloped line real shoulders have.
  const traps = new SphereGeometry(1, 8, 3)
  traps.scale(0.18 / SX, 0.035 / SY, 0.075 / SZ)
  traps.translate(0, 0.9, 0)
  parts.push(traps)

  const neckRadius = 0.056
  const neck = new CylinderGeometry(1, 1, 1, 8, 1, true)
  neck.scale(neckRadius / SX, 0.33, neckRadius / SZ)
  neck.translate(0, 1.09, 0)
  parts.push(neck)

  return mergeGeometries(parts)
}

/**
 * The pelvis block: widest at the trochanters, narrowing up to the waist. Set
 * below the chest it puts a visible notch in the middle of the silhouette,
 * which is the second reason the figure stops reading as a single tube.
 */
function makeHipsGeometry(): BufferGeometry {
  const block = new CylinderGeometry(0.44, 0.5, 1, 10)
  block.translate(0, 0.5, 0)
  const seat = new SphereGeometry(0.5, 8, 2, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2)
  return mergeGeometries([block, seat])
}

/**
 * One limb segment, hanging from its joint at y = 0 down to y = -length. The
 * taper (thigh 0.095 -> 0.068 m) and the joint bulge at the top are what make
 * a leg read as a leg; a uniform capsule reads as a pipe.
 */
function makeLimbGeometry(
  rTop: number,
  rBottom: number,
  length: number,
  end: BufferGeometry | null,
): BufferGeometry {
  const shaft = new CylinderGeometry(rTop, rBottom, length, 6, 1, true)
  shaft.translate(0, -length / 2, 0)
  const joint = new SphereGeometry(rTop, 6, 3)
  const parts: BufferGeometry[] = [shaft, joint]
  if (end) {
    parts.push(end)
  } else {
    const tip = new SphereGeometry(rBottom, 6, 2)
    tip.translate(0, -length, 0)
    parts.push(tip)
  }
  return mergeGeometries(parts)
}

function makeForearmGeometry(): BufferGeometry {
  // The hand: a flattened ellipsoid, longer than it is thick, hanging off the
  // wrist. Hands are small but they close the end of the arm; without them the
  // forearm looks amputated at anything closer than twenty metres.
  const hand = new SphereGeometry(REF.handRadius, 6, 3)
  hand.scale(1, 1.45, 0.6)
  hand.translate(0, -(REF.forearmLength + REF.handRadius * 0.9), 0)
  return makeLimbGeometry(REF.forearmTop, REF.forearmBottom, REF.forearmLength, hand)
}

function makeShinGeometry(): BufferGeometry {
  // The foot is baked into the shin rather than given its own instance: it
  // saves two matrices per person, and because the shin is near vertical at
  // footfall the foot lands flat anyway, while during swing it points — which
  // is what a real foot does.
  const foot = new BoxGeometry(REF.footWidth, REF.footHeight, REF.footLength)
  foot.translate(
    0,
    -(REF.shinLength + REF.footHeight * 0.45),
    REF.footLength * 0.5 - REF.shinBottom * 1.3,
  )
  return makeLimbGeometry(REF.shinTop, REF.shinBottom, REF.shinLength, foot)
}

/** Mundu, saree or kameez: an open cone hanging from the waist. */
function makeSkirtGeometry(): BufferGeometry {
  const skirt = new CylinderGeometry(0.5, 0.78, 1, 14, 1, true)
  skirt.translate(0, -0.5, 0)
  return skirt
}

/** Santa cap — red cone, white brim and bobble, baked as vertex colours. */
function makeCapGeometry(): BufferGeometry {
  const cone = new ConeGeometry(1, 1.55, 10)
  cone.translate(0, 0.775, 0)
  const brim = new CylinderGeometry(1.1, 1.1, 0.26, 12)
  brim.translate(0, 0.07, 0)
  const bobble = new SphereGeometry(0.26, 6, 4)
  bobble.translate(0, 1.56, 0)
  return mergeGeometries([paint(cone, '#c42a32'), paint(brim, '#f3f1ec'), paint(bobble, '#f3f1ec')])
}

/** A phone, a paper cone of snacks or a sparkler stick — dark body, lit face. */
function makePropGeometry(): BufferGeometry {
  const body = new BoxGeometry(1, 1, 0.8)
  const face = new BoxGeometry(0.84, 0.86, 0.3)
  face.translate(0, 0, 0.3)
  return mergeGeometries([paint(body, '#17191d'), paint(face, '#cfe4ff')])
}

/** Flat disc under the feet. Cheaper and more legible than a real shadow map. */
function makeShadowGeometry(): BufferGeometry {
  const disc = new CircleGeometry(1, 12)
  // Baked flat so the per-person offset needs no rotation.
  disc.rotateX(-Math.PI / 2)
  return disc
}


/* -------------------------------------------------------------------------- */
/* The set                                                                     */
/* -------------------------------------------------------------------------- */

/** Every instanced mesh the crowd draws, by name. */
export type PartKey =
  | 'torso'
  | 'hips'
  | 'head'
  | 'hair'
  | 'upperArm'
  | 'forearm'
  | 'thigh'
  | 'shin'
  | 'skirt'
  | 'cap'
  | 'glasses'
  | 'prop'
  | 'spark'
  | 'shadow'

export type CrowdGeometry = Record<PartKey, BufferGeometry>

/**
 * Builds all fourteen. Call once: the result is shared by every person in the
 * crowd, which is the whole point of an instanced renderer.
 */
export function buildCrowdGeometry(): CrowdGeometry {
  return {
    torso: makeTorsoGeometry(),
    hips: makeHipsGeometry(),
    head: new SphereGeometry(1, 9, 6),
    hair: new SphereGeometry(1, 9, 4, 0, Math.PI * 2, 0, Math.PI * 0.62),
    upperArm: makeLimbGeometry(REF.upperArmTop, REF.upperArmBottom, REF.upperArmLength, null),
    forearm: makeForearmGeometry(),
    thigh: makeLimbGeometry(REF.thighTop, REF.thighBottom, REF.thighLength, null),
    shin: makeShinGeometry(),
    skirt: makeSkirtGeometry(),
    cap: makeCapGeometry(),
    glasses: new BoxGeometry(1, 1, 1),
    prop: makePropGeometry(),
    spark: new IcosahedronGeometry(1, 0),
    shadow: makeShadowGeometry(),
  }
}

/** Triangles in one instance of a geometry, indexed or not. */
export function triangleCount(geometry: BufferGeometry): number {
  const index = geometry.getIndex()
  const vertices = index ? index.count : geometry.attributes.position.count
  return Math.floor(vertices / 3)
}

/**
 * How many instances of each part ONE person needs. The four limb segments are
 * drawn twice — once per side — which is why a count of "parts per person" that
 * ignores this understates the arms and legs by half.
 */
export const PART_INSTANCES: Readonly<Record<PartKey, number>> = {
  torso: 1,
  hips: 1,
  head: 1,
  hair: 1,
  upperArm: 2,
  forearm: 2,
  thigh: 2,
  shin: 2,
  skirt: 1,
  cap: 1,
  glasses: 1,
  prop: 1,
  spark: 1,
  shadow: 1,
}

/**
 * Triangles per INSTANCE of each part, measured off the built geometry rather
 * than counted by hand. Built eagerly: it is fourteen geometries once, and
 * having the numbers available without a render is the reason this file exists.
 */
export const PART_TRIANGLES: Readonly<Record<PartKey, number>> = (() => {
  const built = buildCrowdGeometry()
  const out = {} as Record<PartKey, number>
  for (const key of Object.keys(built) as PartKey[]) {
    out[key] = triangleCount(built[key])
    built[key].dispose()
  }
  return out
})()
