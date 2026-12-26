import { rigToVeli, type Vec2 } from './danceZone'

/**
 * Where the two giant speaker towers of the big DJ stage stand
 * (`speakerTowers.ts` builds them, `SpeakerStacks.tsx` mounts them). Three-free, so the navigation solids, the
 * tests and the server can read the footprints without pulling in geometry.
 *
 * Rig-local metres, UNSCALED: +x (forward) at the crowd, +z (lateral) the
 * DJ's right. Each tower has its own TOWER-LOCAL frame (origin on the ground
 * under its centre, +x its front, symmetric in z), turned by `side * toe`
 * about +Y and moved out to `side * lateral`.
 *
 * WHERE, and why there: outboard of the roof legs (lateral +-22, feet to
 * +-22.8) and of the published rig footprint (+-23), beside the 44 m wall
 * (+-22) rather than in front of it, and 8 m behind the floor's front edge
 * (forward 10.6), so neither the picture, the dance floor, the deck's side
 * steps (lateral +-18) nor the bridge lane is touched. The inner edge of each
 * solid meets the rig footprint so there is no slot to squeeze into.
 */

export const DEG = Math.PI / 180

export const SPEAKER_TOWER = {
  /** Centre of each tower, rig-local: lateral +-, forward. */
  lateral: 25.6,
  forward: 0.5,
  /** Toe-in towards the floor's centre line, radians. */
  toe: 10 * DEG,
  /** Solid footprint, tower-local half extents (x deep, z across). */
  halfDepth: 2.1,
  halfWidth: 2.6,
  /** Riser plate. */
  plinth: 0.3,
  /** Truss legs: tower-local x and +-z, and the height of the header. */
  trussX: -1.25,
  trussZ: 2.15,
  trussTop: 24.6,
} as const

/** Tallest point of a tower: the brand fascia and chain motors over the header. */
export const SPEAKER_TOWER_TOP = SPEAKER_TOWER.trussTop + 0.45

/** Which side: -1 is the DJ's left (rig -z), +1 his right. */
export type Side = -1 | 1
export const SIDES: readonly Side[] = [-1, 1]

/** A tower-local ground point in rig-local (forward, lateral). */
export function towerToRig(side: Side, x: number, z: number): { forward: number; lateral: number } {
  const a = side * SPEAKER_TOWER.toe
  // three's rotation about +Y: (x, z) -> (x cos a + z sin a, -x sin a + z cos a).
  return {
    forward: SPEAKER_TOWER.forward + x * Math.cos(a) + z * Math.sin(a),
    lateral: side * SPEAKER_TOWER.lateral - x * Math.sin(a) + z * Math.cos(a),
  }
}

/** The solid footprint of each tower, four corners in the Veli frame, wound. */
export const SPEAKER_TOWER_QUADS: readonly (readonly Vec2[])[] = SIDES.map((side) => {
  const { halfDepth: hd, halfWidth: hw } = SPEAKER_TOWER
  return ([
    [-hd, -hw],
    [hd, -hw],
    [hd, hw],
    [-hd, hw],
  ] as const).map(([x, z]) => {
    const p = towerToRig(side, x, z)
    return rigToVeli(p.forward, p.lateral)
  })
})

/**
 * Each tower's footprint as an oriented box in the Veli frame, in the
 * navigation solids' convention: `(cu, su)` is the tower's front (+u), +v is
 * `(-su, cu)`.
 */
export const SPEAKER_TOWER_OBBS = SIDES.map((side) => {
  const c = towerToRig(side, 0, 0)
  const f = towerToRig(side, 1, 0)
  const [x, z] = rigToVeli(c.forward, c.lateral)
  const [fx, fz] = rigToVeli(f.forward, f.lateral)
  return {
    x,
    z,
    hu: SPEAKER_TOWER.halfDepth,
    hv: SPEAKER_TOWER.halfWidth,
    cu: fx - x,
    su: fz - z,
  } as const
})
