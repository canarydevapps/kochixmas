/**
 * THE BOAT LANDING at F7: a timber landing on the canal's north bank, just
 * east of the Pappanji's bay, where the Water Metro ferry and the trip yacht
 * stop on their loop up the canal (`./route.ts`) to put people ashore and take
 * them on.
 *
 * The owner, on the aerial map: "move this wooden boat landing area to F7" --
 * and the boats' loop: "M9, M8, M7, L7, J7, I7, G7, then F7 stops, and
 * rounding and returning like going E7, D7 and turn slowly D8, then E8, F8 to
 * J8, L8, M8, M9 ... to the jetty of the corresponding boat for the next user".
 *
 * WHERE. Grid F7 is x -60..-40, z -180..-160 (`map/grid.ts`): its north part
 * is Party Side land, and the canal's north bank runs through it at z = -171
 * (`composition.CHANNEL_NORTH_BANK_Z`). The Pappanji's bay opens off the bank
 * west of x -52 (its rounded east mouth corner) and the fish pen's fence
 * closes it at z -172.5 out to x -53.3 (`fishpen/fishPenPlan.FENCE_RUNS`), so
 * the landing keeps east of x -50.4: nothing of it is in the bay.
 *
 * THE SHAPE. The canal is only 26 m wide and carries a lane each way, so the
 * landing does not stick out across it: it runs ALONG the bank, the way a
 * Kerala kadavu does, and stands at most 4.6 m off the quay wall.
 *
 *   land ── QUAY PLATFORM (timber, level with the land, y 0, open on its
 *   land side) ── STEPS down westward along the quay wall (10 risers of
 *   0.155 m, under the body's step limit) ── PONTOON (WATER_Y + 0.85, the
 *   same boarding height as the Water Metro terminal and the jetty) lying
 *   against the quay wall.
 *
 *   Both boats lie alongside the pontoon's SOUTH face, bow WEST, starboard
 *   side to: they come up the canal's north lane heading west, glide in
 *   along their own lane and stop; their berths are published by
 *   `watermetro/ferryTimetable.FERRY_LANDING_BERTH` and
 *   `./yachtTrip.YACHT_LANDING_BERTH`, each derived from its gate here.
 *
 * Pure data and arithmetic: no three.js, no React. `landingGeometry.ts` draws
 * it, `navigation/playerNav` walks on it, `navigation/festivalSolids` fences
 * it and opens the bank's shore wall at the platform.
 *
 * FRAME: world metres, +x east, +z south (north is -z), y up, y = 0 the land.
 */

import { SEA_WALL_DROP } from '../walkway/paving'
import type { Solid } from '../../navigation/festivalSolids'

export type Vec2 = readonly [number, number]

/* ------------------------------------------------------- the one knob --- */

/**
 * THE LANDING'S POSITION. Everything else in this file is derived from these.
 *
 *   bankZ   the quay wall: the canal's north bank (composition, -171)
 *   eastX   the quay platform's east end (where the land side opens)
 *   westX   the pontoon's west end: kept east of the bay mouth (x -52)
 *   faceZ   the pontoon's south face, where the boats lie
 */
export const LANDING_SITE = { bankZ: -171, eastX: -30, westX: -50.4, faceZ: -166.4 } as const

/* ---------------------------------------------------------- the levels --- */

/** Still water, world y. */
export const LANDING_WATER_Y = -SEA_WALL_DROP
/** The quay platform: flush with the land. */
export const STEM_Y = 0
/** The floating pontoon's walking surface: the terminal's and the jetty's figure. */
export const LANDING_PONTOON_Y = LANDING_WATER_Y + 0.85

/* ------------------------------------------------------------- the plan --- */

/** Quay platform: 6 m along the bank, out 3 m over the water. */
export const PLATFORM_X1 = LANDING_SITE.eastX
export const PLATFORM_X0 = PLATFORM_X1 - 6
/** The platform's and the steps' seaward (south) edge. */
export const STEP_Z1 = LANDING_SITE.bankZ + 3
/** The platform reaches 2 m back over the land so the two meet flush. */
export const PLATFORM_Z0 = LANDING_SITE.bankZ - 2

/** The steps: 10 risers down to the pontoon, westward along the wall. */
export const STEP_RISERS = 10
export const STEP_RISER = (STEM_Y - LANDING_PONTOON_Y) / STEP_RISERS
export const STEP_TREAD = 0.32
export const STEPS_X1 = PLATFORM_X0
export const STEPS_X0 = STEPS_X1 - STEP_RISERS * STEP_TREAD

/** The pontoon: against the wall (0.2 m of fenders), to the face. */
export const PONTOON_X0 = LANDING_SITE.westX
export const PONTOON_X1 = STEPS_X0
export const PONTOON_Z0 = LANDING_SITE.bankZ + 0.2
export const PONTOON_Z1 = LANDING_SITE.faceZ

export type LandingZone = {
  readonly id: 'platform' | 'steps' | 'pontoon'
  readonly x0: number
  readonly x1: number
  readonly z0: number
  readonly z1: number
  readonly y: number
}

export const LANDING_ZONES: readonly LandingZone[] = [
  { id: 'platform', x0: PLATFORM_X0, x1: PLATFORM_X1, z0: PLATFORM_Z0, z1: STEP_Z1, y: STEM_Y },
  { id: 'steps', x0: STEPS_X0, x1: STEPS_X1, z0: PONTOON_Z0, z1: STEP_Z1, y: STEM_Y },
  { id: 'pontoon', x0: PONTOON_X0, x1: PONTOON_X1, z0: PONTOON_Z0, z1: PONTOON_Z1, y: LANDING_PONTOON_Y },
]

/** The whole structure's box, world metres. */
export const LANDING_BOX = {
  minX: PONTOON_X0,
  maxX: PLATFORM_X1,
  minZ: PLATFORM_Z0,
  maxZ: PONTOON_Z1,
} as const

/** Height of the step tread at `x` (between STEPS_X0 and STEPS_X1). */
export function stepHeightAt(x: number): number {
  const u = STEPS_X1 - x
  if (u <= 0) return STEM_Y
  const k = Math.min(STEP_RISERS, Math.floor(u / STEP_TREAD) + 1)
  return STEM_Y - k * STEP_RISER
}

/**
 * Walking height on the landing, or null off it -- the counterpart of
 * `jettyHeightAt`. Asked by `playerNav.groundAt` before the water. Zones meet
 * only on seams where both answers agree (the platform wins its own seam).
 */
export function landingHeightAt(x: number, z: number): number | null {
  if (x < LANDING_BOX.minX || x > LANDING_BOX.maxX || z < LANDING_BOX.minZ || z > LANDING_BOX.maxZ) return null
  for (let i = 0; i < LANDING_ZONES.length; i += 1) {
    const zone = LANDING_ZONES[i]
    if (x < zone.x0 || x > zone.x1 || z < zone.z0 || z > zone.z1) continue
    if (zone.id === 'steps') return stepHeightAt(x)
    return zone.y
  }
  return null
}

/** True on (or within `pad` metres of) the landing's footprint over the water. */
export function inLandingFootprint(x: number, z: number, pad = 0): boolean {
  for (const zone of LANDING_ZONES) {
    const z0 = Math.max(zone.z0, LANDING_SITE.bankZ)
    if (x >= zone.x0 - pad && x <= zone.x1 + pad && z >= z0 - pad && z <= zone.z1 + pad) return true
  }
  return false
}

/**
 * Should the canal bank's shore wall be left open here? Along the quay
 * platform, which is level with the land. The shore wall is laid in runs of
 * up to 6 m and a run goes when its MIDPOINT is in here, so this reaches 3 m
 * past each end of the platform; the bank rails in `LANDING_RAILS` (behind
 * the steps and the pontoon to the west, and 6 m on to the east) close the
 * wall again either side, so the platform is the only way down.
 */
export function landingOpensShore(x: number, z: number): boolean {
  return x > PLATFORM_X0 - 3 && x < PLATFORM_X1 + 3 && Math.abs(z - LANDING_SITE.bankZ) < 1.5
}

/* --------------------------------------------------------------- gates --- */

/** Half width of a boarding gate in the pontoon rail, metres. */
export const GATE_HALF = 1.25

/** The ferry's gate in the south face, opposite its starboard door at the berth. */
export const FERRY_GATE_X = PONTOON_X0 + 4.0
/** The yacht's gate in the south face, opposite her old cockpit station. */
export const YACHT_GATE_X = PONTOON_X1 - 2.4

/* --------------------------------------------------------------- rails --- */

/**
 * Every railing, as [x0, z0, x1, z1] world runs. The ONLY openings are the
 * platform's land side, the two boat gates in the pontoon's face, and where
 * the steps run down onto the pontoon. A rail along the quay edge behind the
 * steps and the pontoon keeps anyone on the land from stepping off the wall.
 */
export const LANDING_RAILS: readonly (readonly [number, number, number, number])[] = [
  // The seaward edge of the platform and the steps.
  [STEPS_X0, STEP_Z1, PLATFORM_X1, STEP_Z1],
  // The platform's east end, wall to edge.
  [PLATFORM_X1, LANDING_SITE.bankZ, PLATFORM_X1, STEP_Z1],
  // The pontoon's south face, either side of and between the two gates.
  [PONTOON_X0, PONTOON_Z1, FERRY_GATE_X - GATE_HALF, PONTOON_Z1],
  [FERRY_GATE_X + GATE_HALF, PONTOON_Z1, YACHT_GATE_X - GATE_HALF, PONTOON_Z1],
  [YACHT_GATE_X + GATE_HALF, PONTOON_Z1, PONTOON_X1, PONTOON_Z1],
  // The pontoon's west end, and its east end seaward of the steps.
  [PONTOON_X0, PONTOON_Z0, PONTOON_X0, PONTOON_Z1],
  [PONTOON_X1, STEP_Z1, PONTOON_X1, PONTOON_Z1],
  // The quay edge behind the steps and the pontoon, on the land; and on east
  // of the platform, where the shore wall is opened with it.
  [PONTOON_X0, LANDING_SITE.bankZ - 0.15, PLATFORM_X0, LANDING_SITE.bankZ - 0.15],
  [PLATFORM_X1, LANDING_SITE.bankZ - 0.15, PLATFORM_X1 + 6, LANDING_SITE.bankZ - 0.15],
]

export const LANDING_RAIL_RADIUS = 0.08
export const LANDING_RAIL_HEIGHT = 1.0

/** Mooring bollards along the pontoon's face, world (x, z). On the pontoon's y. */
export const LANDING_BOLLARDS: readonly Vec2[] = [
  [PONTOON_X0 + 0.5, PONTOON_Z1 - 0.35],
  [FERRY_GATE_X + GATE_HALF + 0.9, PONTOON_Z1 - 0.35],
  [YACHT_GATE_X - GATE_HALF - 0.9, PONTOON_Z1 - 0.35],
  [PONTOON_X1 - 0.5, PONTOON_Z1 - 0.35],
]

/** Bollard radius, metres. */
export const BOLLARD_R = 0.16

/**
 * The board: on two posts on the land just east of the platform's mouth,
 * facing the land (north), so it is read by anyone walking down to the canal
 * and stands in nobody's way onto the platform.
 */
export const LANDING_SIGN = {
  x: PLATFORM_X1 + 1.8,
  z: LANDING_SITE.bankZ - 1.4,
  y: 2.05,
  width: 2.6,
  height: 0.9,
  /** Faces north (towards the land): a plane's +z normal turned to -z. */
  yaw: Math.PI,
  title: 'Pappanji landing',
  lines: ['Water Metro ⇄ Terminal', 'Yacht ⇄ Luxury jetty'],
} as const

/** World offsets of the sign's two posts from its centre, along the board. */
export function signPostOffsets(): [number, number][] {
  const ux = Math.cos(LANDING_SIGN.yaw)
  const uz = -Math.sin(LANDING_SIGN.yaw)
  const d = LANDING_SIGN.width / 2 - 0.1
  return [
    [-ux * d, -uz * d],
    [ux * d, uz * d],
  ]
}

/**
 * What the player bumps into: the rails, the bollards and the sign posts.
 * Tagged 'railing' / 'lamp' like the jetty's. World metres.
 */
export function landingSolids(): Solid[] {
  const out: Solid[] = []
  for (const [ax, az, bx, bz] of LANDING_RAILS) {
    const length = Math.hypot(bx - ax, bz - az)
    const parts = Math.max(1, Math.ceil(length / 6))
    for (let i = 0; i < parts; i += 1) {
      const t0 = i / parts
      const t1 = (i + 1) / parts
      out.push({
        kind: 'capsule',
        tag: 'railing',
        ax: ax + (bx - ax) * t0,
        az: az + (bz - az) * t0,
        bx: ax + (bx - ax) * t1,
        bz: az + (bz - az) * t1,
        r: LANDING_RAIL_RADIUS,
      })
    }
  }
  for (const [x, z] of LANDING_BOLLARDS) out.push({ kind: 'circle', tag: 'lamp', x, z, r: BOLLARD_R })
  for (const [dx, dz] of signPostOffsets()) {
    out.push({ kind: 'circle', tag: 'lamp', x: LANDING_SIGN.x + dx, z: LANDING_SIGN.z + dz, r: 0.07 })
  }
  return out
}

/** Draw calls the landing costs: the merged timber mesh and the painted sign. */
export const LANDING_DRAW_CALLS = 2
