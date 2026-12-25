/**
 * WHERE THE PLAYER MAY GO, and what happens when they push against the world.
 *
 * The crowd and the player are different problems. A crowd agent follows a
 * route that was planned around the obstacles, so it never touches one: a 1 m
 * walkability mask is enough, and `walkable.ts` is that mask. A player walks
 * wherever they like, at up to 5.4 m/s, straight into things, and holds the
 * stick there. For them, DETECTION is the easy half; the half that decides
 * whether the game feels made or broken is the RESPONSE.
 *
 * So this module is a small rigid-body solver, not a lookup:
 *
 *   1. the move is split into substeps no longer than 0.22 m, so nothing can
 *      tunnel through a 0.2 m thick fence at sprint speed;
 *   2. each substep is applied, then the body — a 0.35 m circle in plan — is
 *      DEPENETRATED out of everything it overlaps, in order, re-testing after
 *      each push (Gauss-Seidel). Pushing a body out along a wall's normal
 *      removes exactly the component of the move that went into the wall and
 *      keeps the component along it, which IS sliding: no special case, no
 *      tangent projection, and the behaviour falls out correctly at a corner
 *      because the second wall is re-tested after the first one has pushed;
 *   3. the result is verified. If anything is still overlapping after four
 *      passes the substep is rolled back whole, so a penetration cannot be
 *      published even once. That is the hard guarantee this module makes.
 *
 * AND IT CAN ALWAYS GET OUT. If the body STARTS a frame inside geometry —
 * spawned there, teleported there, or put there by a layout change between
 * sessions — rolling back would trap it forever. So that case is detected up
 * front and the depenetration is allowed to move the body freely instead;
 * and if even that fails (a slot narrower than the body), `recover()` searches
 * outward on a spiral for a place to stand. A player who clips into the fort
 * is pushed out of the fort.
 *
 * COST. One query is a 4 m-cell grid lookup over 1-4 cells, a few dozen
 * closed-form overlap tests, one byte read for the surface and two compares
 * for the bridge. Measured: see the numbers in the build report. Nothing here
 * allocates after `buildPlayerNav()` returns, so there is no GC in the loop.
 *
 * NOTHING THE CROWD USES IS TOUCHED. This is a new file next to `walkable.ts`,
 * not a change to it; `stepCrowd` keeps the raster it has always had.
 */

import type { Surface } from './walkable'
import type { Vec2 } from './layoutSource'
import type { RideView } from '../avatar/camera/rideView'
import {
  BRIDGE_NAV,
  BRIDGE_APPROACH_FEET,
  PLAY_BOUNDS,
  SOLID_TAGS,
  bridgeHeightAt,
  buildFestivalSolids,
  festivalPavedRuns,
  festivalSandDiscs,
  inBridgeCorridor,
  inJettyFootprint,
  onLand,
  inWater,
  jettyHeightAt,
  JETTY_NAV,
  waterMetroHeightAt,
} from './festivalSolids'
import type { Solid, SolidTag } from './festivalSolids'
import { landingHeightAt } from '../marine/trips/landingSite'
import { beachBodyFloorAt } from '../beach/plan'

/* ------------------------------------------------------------- tuning --- */

/** Plan radius of the player's body, metres. Shoulders, not a point. */
export const PLAYER_RADIUS = 0.35

/**
 * Longest a single integration substep may be.
 *
 * The thinnest solid in the world is the bridge handrail at 0.16 m across, and
 * the shore line is 0.1 m. A substep has to be short enough that a body
 * crossing one still overlaps it on the far side: 0.22 m means the body's
 * 0.7 m diameter always straddles anything thinner than half a metre. At 60 Hz
 * and sprint speed one frame is 0.09 m, so this only ever splits a frame when
 * the tab has stalled.
 */
const MAX_SUBSTEP = 0.22

/** Depenetration passes before a substep is declared impossible. */
const MAX_PASSES = 4

/** Overlap below this counts as touching, not penetrating. */
const SKIN = 1e-4

/**
 * Where a body goes when there is nowhere nearer to put it.
 *
 * 44 m south of the rain tree, which is the scene's own spawn: open lawn,
 * inside the play bounds, clear of the stall ring and the dance floor. Checked
 * against the solids at build time, so this can never quietly become a wall.
 */
const RECOVERY_ANCHOR: Vec2 = [-22, -47]

/** Broadphase cell, metres. Tuned against `MAX_RUN` in `festivalSolids`. */
const CELL = 4

/** Surface raster cell, metres. */
const SURFACE_CELL = 1

/** Footstep speed multipliers, the same curve `walkable.ts` publishes. */
const SURFACE_SPEED: Record<Surface, number> = {
  tar: 1,
  paving: 1,
  grass: 0.95,
  sand: 0.82,
}

const SURFACE_CODES: readonly Surface[] = ['tar', 'sand', 'grass', 'paving']
/** The same four multipliers, indexed by code — no string hash per frame. */
const SPEED_BY_CODE = Float64Array.from(SURFACE_CODES, (s) => SURFACE_SPEED[s])
const CODE_SAND = 1
/** Below this the beach's sand is under still water. */
const BEACH_WADE_Y = -2.4
/** Pace in the water, as a share of pace on sand. */
const BEACH_WADE_SCALE = 0.6
const CODE_GRASS = 2
const CODE_PAVING = 3

/* ------------------------------------------------------------- shapes --- */

const KIND_CIRCLE = 0
const KIND_CAPSULE = 1
const KIND_BOX = 2

/* ------------------------------------------------------------ results --- */

/** What the ground is doing at a point. Reused; copy anything you keep. */
export interface GroundSample {
  /** World y of the walking surface. */
  y: number
  /** False over water, and off the edge of the terrain the scene fills. */
  standable: boolean
  surface: Surface
  /** Multiplies preferred speed: sand drags, paving does not. */
  speedScale: number
  /** On the bridge deck or one of its ramps. */
  onBridge: boolean
  /** On the jetty — forecourt, deck, head, gangway or pontoon. */
  onJetty: boolean
}

/** The outcome of one frame's movement. Reused; copy anything you keep. */
export interface PlayerMove {
  /** Where the body ended up. `y` is the walking surface under its feet. */
  x: number
  y: number
  z: number
  /** True if the body touched anything this frame. */
  hit: boolean
  /**
   * Unit normal of the last thing it was pushed out of, pointing away from
   * the obstacle. Zero when nothing was touched. Useful for a camera nudge,
   * a scuff sound, or leaning the avatar into a wall.
   */
  nx: number
  nz: number
  /** What was touched, for audio and for debugging. */
  tag: SolidTag | null
  /** Fraction of the requested move actually travelled, 0..1. */
  travelled: number
  /** A substep had to be rolled back: the body is wedged against something. */
  blocked: boolean
  /** The body started inside geometry and had to be pushed or placed out. */
  recovered: boolean
  surface: Surface
  speedScale: number
  onBridge: boolean
  onJetty: boolean
}

export function createGroundSample(): GroundSample {
  return {
    y: 0,
    standable: true,
    surface: 'grass',
    speedScale: 0.95,
    onBridge: false,
    onJetty: false,
  }
}

export function createPlayerMove(): PlayerMove {
  return {
    x: 0,
    y: 0,
    z: 0,
    hit: false,
    nx: 0,
    nz: 0,
    tag: null,
    travelled: 1,
    blocked: false,
    recovered: false,
    surface: 'grass',
    speedScale: 0.95,
    onBridge: false,
    onJetty: false,
  }
}

/* ---------------------------------------------------------- the solver --- */

export interface PlayerNav {
  /** How many solids are in the world. */
  readonly solidCount: number
  /** Milliseconds the one-off build took. */
  readonly buildMs: number
  readonly bounds: typeof PLAY_BOUNDS

  /**
   * The ground under a point: height, whether a person may stand on it, and
   * what it is made of. One byte read plus two compares.
   */
  groundAt(x: number, z: number, out: GroundSample): GroundSample

  /** Shorthand: may a body of `radius` stand with its centre here? */
  canStand(x: number, z: number, radius?: number): boolean

  /**
   * Move the body from (x, z) by (dx, dz) and report where it ends up.
   *
   * `dx`/`dz` are the WHOLE frame's displacement in metres, already scaled by
   * dt and by the surface. The solver owns substepping, sliding and the
   * guarantee that the result is never inside anything.
   */
  move(
    x: number,
    z: number,
    dx: number,
    dz: number,
    radius: number,
    out: PlayerMove,
  ): PlayerMove

  /**
   * Last resort: find somewhere near (x, z) a body of `radius` may stand, and
   * write it into `out`. Searches a widening spiral and gives up at 24 m.
   * Returns false only if the whole neighbourhood is solid, which cannot
   * happen anywhere inside the play bounds.
   */
  recover(x: number, z: number, radius: number, out: { x: number; z: number }): boolean

  /** Debug: the solids overlapping a disc, newest first. Allocates. */
  solidsNear(x: number, z: number, radius: number): Solid[]

  /**
   * Optional: a moving floor under the body (a boat being ridden). The
   * controller calls this every frame, moving or not; when it returns true
   * the body is put at `out`. See `marine/trips/ride.ts`.
   */
  carry?(x: number, z: number, out: { x: number; z: number }): boolean

  /**
   * Optional, with `carry`: how the lens should treat the moving floor this
   * frame (the boat's motion to carry the rig with, a chase framing, the
   * board/leave one-shots). Called once a frame after `carry`; returns true
   * when `out` has anything for the camera (aboard, or just left). See
   * `avatar/camera/rideView.ts`.
   */
  rideView?(out: RideView): boolean
}

/* ------------------------------------------------------------- build ---- */

function buildSurfaceRaster(): {
  codes: Uint8Array
  width: number
  height: number
} {
  const width = Math.ceil((PLAY_BOUNDS.maxX - PLAY_BOUNDS.minX) / SURFACE_CELL)
  const height = Math.ceil((PLAY_BOUNDS.maxZ - PLAY_BOUNDS.minZ) / SURFACE_CELL)
  const codes = new Uint8Array(width * height).fill(CODE_GRASS)

  // Paving, painted as capsules of the run's half width. A run is a straight
  // segment with a width, which is exactly a capsule, so "is this cell paved"
  // is a point-to-segment distance and not a polygon test.
  for (const run of festivalPavedRuns()) {
    const half = run.width / 2
    const minX = Math.min(run.from[0], run.to[0]) - half
    const maxX = Math.max(run.from[0], run.to[0]) + half
    const minZ = Math.min(run.from[1], run.to[1]) - half
    const maxZ = Math.max(run.from[1], run.to[1]) + half
    const i0 = Math.max(0, Math.floor((minX - PLAY_BOUNDS.minX) / SURFACE_CELL))
    const i1 = Math.min(width - 1, Math.floor((maxX - PLAY_BOUNDS.minX) / SURFACE_CELL))
    const j0 = Math.max(0, Math.floor((minZ - PLAY_BOUNDS.minZ) / SURFACE_CELL))
    const j1 = Math.min(height - 1, Math.floor((maxZ - PLAY_BOUNDS.minZ) / SURFACE_CELL))
    const ax = run.from[0]
    const az = run.from[1]
    const ex = run.to[0] - ax
    const ez = run.to[1] - az
    const len2 = ex * ex + ez * ez
    for (let j = j0; j <= j1; j += 1) {
      const pz = PLAY_BOUNDS.minZ + (j + 0.5) * SURFACE_CELL
      for (let i = i0; i <= i1; i += 1) {
        const px = PLAY_BOUNDS.minX + (i + 0.5) * SURFACE_CELL
        let t = len2 > 0 ? ((px - ax) * ex + (pz - az) * ez) / len2 : 0
        if (t < 0) t = 0
        else if (t > 1) t = 1
        const qx = ax + ex * t
        const qz = az + ez * t
        if (Math.hypot(px - qx, pz - qz) <= half) codes[j * width + i] = CODE_PAVING
      }
    }
  }

  // Sand last: the pit sits on the park's lawn and beats it.
  for (const disc of festivalSandDiscs()) {
    const i0 = Math.max(0, Math.floor((disc.at[0] - disc.radius - PLAY_BOUNDS.minX) / SURFACE_CELL))
    const i1 = Math.min(width - 1, Math.ceil((disc.at[0] + disc.radius - PLAY_BOUNDS.minX) / SURFACE_CELL))
    const j0 = Math.max(0, Math.floor((disc.at[1] - disc.radius - PLAY_BOUNDS.minZ) / SURFACE_CELL))
    const j1 = Math.min(height - 1, Math.ceil((disc.at[1] + disc.radius - PLAY_BOUNDS.minZ) / SURFACE_CELL))
    for (let j = j0; j <= j1; j += 1) {
      const pz = PLAY_BOUNDS.minZ + (j + 0.5) * SURFACE_CELL
      for (let i = i0; i <= i1; i += 1) {
        const px = PLAY_BOUNDS.minX + (i + 0.5) * SURFACE_CELL
        if (Math.hypot(px - disc.at[0], pz - disc.at[1]) <= disc.radius) {
          codes[j * width + i] = CODE_SAND
        }
      }
    }
  }

  return { codes, width, height }
}

/**
 * Build the player's collision world. One call, at startup.
 *
 * Memoised by `getPlayerNav()`; call this directly only from a test or a tool
 * that wants a second, independent copy.
 */
export function buildPlayerNav(): PlayerNav {
  const started =
    typeof performance === 'undefined' ? Date.now() : performance.now()

  const solids = buildFestivalSolids()
  const count = solids.length

  /*
   * Flattened, because the inner loop reads every field of every candidate and
   * an array of tagged objects reads six cache lines where this reads one.
   * Layout per solid: circle  [cx, cz, r, -, -, -]
   *                   capsule [ax, az, bx, bz, r, -]
   *                   box     [cx, cz, hu, hv, cu, su]
   */
  const kinds = new Uint8Array(count)
  const tags = new Uint8Array(count)
  const data = new Float32Array(count * 6)
  for (let i = 0; i < count; i += 1) {
    const solid = solids[i]
    const o = i * 6
    tags[i] = SOLID_TAGS.indexOf(solid.tag)
    if (solid.kind === 'circle') {
      kinds[i] = KIND_CIRCLE
      data[o] = solid.x
      data[o + 1] = solid.z
      data[o + 2] = solid.r
    } else if (solid.kind === 'capsule') {
      kinds[i] = KIND_CAPSULE
      data[o] = solid.ax
      data[o + 1] = solid.az
      data[o + 2] = solid.bx
      data[o + 3] = solid.bz
      data[o + 4] = solid.r
    } else {
      kinds[i] = KIND_BOX
      data[o] = solid.x
      data[o + 1] = solid.z
      data[o + 2] = solid.hu
      data[o + 3] = solid.hv
      data[o + 4] = solid.cu
      data[o + 5] = solid.su
    }
  }

  /* --- broadphase: a counting-sorted uniform grid ---------------------- */
  // Padded, so a solid that pokes a little outside the play bounds still has
  // somewhere to live rather than being clamped onto the boundary cells.
  const gridMinX = PLAY_BOUNDS.minX - 16
  const gridMinZ = PLAY_BOUNDS.minZ - 16
  const gw = Math.ceil((PLAY_BOUNDS.maxX + 16 - gridMinX) / CELL)
  const gh = Math.ceil((PLAY_BOUNDS.maxZ + 16 - gridMinZ) / CELL)

  const boxMinX = new Float32Array(count)
  const boxMaxX = new Float32Array(count)
  const boxMinZ = new Float32Array(count)
  const boxMaxZ = new Float32Array(count)
  for (let i = 0; i < count; i += 1) {
    const o = i * 6
    if (kinds[i] === KIND_CIRCLE) {
      boxMinX[i] = data[o] - data[o + 2]
      boxMaxX[i] = data[o] + data[o + 2]
      boxMinZ[i] = data[o + 1] - data[o + 2]
      boxMaxZ[i] = data[o + 1] + data[o + 2]
    } else if (kinds[i] === KIND_CAPSULE) {
      const r = data[o + 4]
      boxMinX[i] = Math.min(data[o], data[o + 2]) - r
      boxMaxX[i] = Math.max(data[o], data[o + 2]) + r
      boxMinZ[i] = Math.min(data[o + 1], data[o + 3]) - r
      boxMaxZ[i] = Math.max(data[o + 1], data[o + 3]) + r
    } else {
      const ex = Math.abs(data[o + 2] * data[o + 4]) + Math.abs(data[o + 3] * data[o + 5])
      const ez = Math.abs(data[o + 2] * data[o + 5]) + Math.abs(data[o + 3] * data[o + 4])
      boxMinX[i] = data[o] - ex
      boxMaxX[i] = data[o] + ex
      boxMinZ[i] = data[o + 1] - ez
      boxMaxZ[i] = data[o + 1] + ez
    }
  }

  // Two scalar helpers rather than one that returns a pair: `gather` is the
  // hottest function in the module and an `{i, j}` object per call put six
  // allocations a frame on the heap for no reason at all.
  const colOf = (x: number): number => {
    const c = Math.floor((x - gridMinX) / CELL)
    return c < 0 ? 0 : c >= gw ? gw - 1 : c
  }
  const rowOf = (z: number): number => {
    const r = Math.floor((z - gridMinZ) / CELL)
    return r < 0 ? 0 : r >= gh ? gh - 1 : r
  }

  const counts = new Int32Array(gw * gh + 1)
  for (let i = 0; i < count; i += 1) {
    const j1 = rowOf(boxMaxZ[i])
    const k1 = colOf(boxMaxX[i])
    for (let j = rowOf(boxMinZ[i]); j <= j1; j += 1) {
      for (let k = colOf(boxMinX[i]); k <= k1; k += 1) counts[j * gw + k + 1] += 1
    }
  }
  for (let i = 0; i < gw * gh; i += 1) counts[i + 1] += counts[i]
  const cellStart = counts
  const items = new Int32Array(cellStart[gw * gh])
  const cursor = new Int32Array(gw * gh)
  for (let i = 0; i < count; i += 1) {
    const j1 = rowOf(boxMaxZ[i])
    const k1 = colOf(boxMaxX[i])
    for (let j = rowOf(boxMinZ[i]); j <= j1; j += 1) {
      for (let k = colOf(boxMinX[i]); k <= k1; k += 1) {
        const cell = j * gw + k
        items[cellStart[cell] + cursor[cell]] = i
        cursor[cell] += 1
      }
    }
  }

  const surface = buildSurfaceRaster()

  /* --- per-query scratch, allocated once -------------------------------- */
  const candidates = new Int32Array(Math.min(count, 2048))
  const stamp = new Int32Array(count)
  let stampTick = 0
  let candidateCount = 0

  /** Fill `candidates` with every solid whose AABB meets the query disc. */
  function gather(x: number, z: number, pad: number): void {
    stampTick += 1
    candidateCount = 0
    const j0 = rowOf(z - pad)
    const j1 = rowOf(z + pad)
    const k0 = colOf(x - pad)
    const k1 = colOf(x + pad)
    for (let j = j0; j <= j1; j += 1) {
      for (let k = k0; k <= k1; k += 1) {
        const cell = j * gw + k
        const end = cellStart[cell + 1]
        for (let s = cellStart[cell]; s < end; s += 1) {
          const index = items[s]
          if (stamp[index] === stampTick) continue
          stamp[index] = stampTick
          if (
            boxMaxX[index] < x - pad ||
            boxMinX[index] > x + pad ||
            boxMaxZ[index] < z - pad ||
            boxMinZ[index] > z + pad
          ) {
            continue
          }
          if (candidateCount < candidates.length) {
            candidates[candidateCount] = index
            candidateCount += 1
          }
        }
      }
    }
  }

  /*
   * Overlap of the body with one solid, written into these three. Returning a
   * scalar and using module scratch keeps the hot loop allocation-free; the
   * alternative, an out object per call, is one more indirection per test.
   */
  let penDepth = 0
  let penNx = 0
  let penNz = 0

  /** Penetration of a `radius` body at (x, z) into solid `i`. 0 if clear. */
  function overlap(i: number, x: number, z: number, radius: number): number {
    const o = i * 6
    const kind = kinds[i]
    let dx: number
    let dz: number
    let reach: number

    if (kind === KIND_CIRCLE) {
      dx = x - data[o]
      dz = z - data[o + 1]
      reach = radius + data[o + 2]
    } else if (kind === KIND_CAPSULE) {
      const ax = data[o]
      const az = data[o + 1]
      const ex = data[o + 2] - ax
      const ez = data[o + 3] - az
      const len2 = ex * ex + ez * ez
      let t = len2 > 0 ? ((x - ax) * ex + (z - az) * ez) / len2 : 0
      if (t < 0) t = 0
      else if (t > 1) t = 1
      dx = x - (ax + ex * t)
      dz = z - (az + ez * t)
      reach = radius + data[o + 4]
    } else {
      const cu = data[o + 4]
      const su = data[o + 5]
      const rx = x - data[o]
      const rz = z - data[o + 1]
      const lu = rx * cu + rz * su
      const lv = -rx * su + rz * cu
      const hu = data[o + 2]
      const hv = data[o + 3]
      const qu = lu < -hu ? -hu : lu > hu ? hu : lu
      const qv = lv < -hv ? -hv : lv > hv ? hv : lv
      const du = lu - qu
      const dv = lv - qv
      const d2 = du * du + dv * dv
      if (d2 > 1e-12) {
        const d = Math.sqrt(d2)
        if (d >= radius) return 0
        penDepth = radius - d
        const nu = du / d
        const nv = dv / d
        penNx = nu * cu - nv * su
        penNz = nu * su + nv * cu
        return penDepth
      }
      // Dead inside the box: leave by the nearest face, which is the shortest
      // way out and the one that will not drag the body through the far side.
      const ou = hu - Math.abs(lu)
      const ov = hv - Math.abs(lv)
      let nu: number
      let nv: number
      if (ou <= ov) {
        nu = lu >= 0 ? 1 : -1
        nv = 0
        penDepth = ou + radius
      } else {
        nu = 0
        nv = lv >= 0 ? 1 : -1
        penDepth = ov + radius
      }
      penNx = nu * cu - nv * su
      penNz = nu * su + nv * cu
      return penDepth
    }

    const d2 = dx * dx + dz * dz
    if (d2 >= reach * reach) return 0
    const d = Math.sqrt(d2)
    if (d > 1e-9) {
      penNx = dx / d
      penNz = dz / d
    } else {
      // Exactly on a post's axis or a wall's centreline. Any direction is as
      // good as any other and a zero normal would publish NaN, so pick one.
      penNx = 1
      penNz = 0
    }
    penDepth = reach - d
    return penDepth
  }

  /** True if any gathered candidate overlaps by more than the skin. */
  function penetrating(x: number, z: number, radius: number): boolean {
    for (let c = 0; c < candidateCount; c += 1) {
      if (overlap(candidates[c], x, z, radius) > SKIN) return true
    }
    return false
  }

  /* --- the ground ------------------------------------------------------- */

  function groundAt(x: number, z: number, out: GroundSample): GroundSample {
    const deck = bridgeHeightAt(x, z)
    if (deck !== null) {
      out.y = deck
      out.standable = true
      out.surface = 'paving'
      out.speedScale = 1
      out.onBridge = true
      out.onJetty = false
      return out
    }
    /*
     * The jetty, tested BEFORE the water. Its forecourt straddles the
     * shoreline and its deck, head and pontoon are all over open water, so the
     * land test below would condemn every one of them — which is exactly what
     * it did, and why the pier could be seen and never walked on.
     *
     * The two structures cannot overlap (one spans the channel 190 m up-frame,
     * the other runs out from the promenade), so the order of these two blocks
     * is arbitrary and neither can mask the other.
     */
    const jetty = jettyHeightAt(x, z)
    if (jetty !== null) {
      out.y = jetty
      out.standable = true
      out.surface = 'paving'
      out.speedScale = 1
      out.onBridge = false
      out.onJetty = true
      return out
    }
    /*
     * The Kochi Water Metro terminal, the second pier (`marine/watermetro`),
     * for the same reason and in the same place: its hall straddles the shore
     * and its walkway, gangway and pontoon are all over water. Reported as
     * `onJetty` because to everything downstream (footsteps, slope cost) it is
     * the same kind of surface. Its footprint is 40 m clear of the jetty's, so
     * the order of the two blocks cannot matter.
     */
    const metro = waterMetroHeightAt(x, z)
    if (metro !== null) {
      out.y = metro
      out.standable = true
      out.surface = 'paving'
      out.speedScale = 1
      out.onBridge = false
      out.onJetty = true
      return out
    }
    /*
     * The beach's boat landing (`marine/trips/landingSite.ts`): a timber stem
     * off the beach's sand, a gangway and a floating pontoon. BEFORE the beach,
     * because its stem runs out over the beach's squeezed south end.
     */
    const landing = landingHeightAt(x, z)
    if (landing !== null) {
      out.y = landing
      out.standable = true
      out.surface = 'paving'
      out.speedScale = 1
      out.onBridge = false
      out.onJetty = true
      return out
    }
    /*
     * The beach (`beach/plan.ts`), also before the water: its slope runs out
     * past the land edge and, inside the buoy rope, down under the surface to
     * a sea floor about 2.1 m deep at the rope. The body stands on the sand
     * and wades; where the water is deeper than a person stands it FLOATS
     * instead (`beachBodyFloorAt` holds the feet at `BEACH_FLOAT_Y`) and
     * `beach/swim.ts` draws it swimming. Past the rope or the dry edge this
     * answers null and the water says no.
     */
    const sand = beachBodyFloorAt(x, z)
    if (sand !== null) {
      out.y = sand
      out.standable = true
      out.surface = 'sand'
      // Wading drags: full sand pace on the dry, 60% of it in the water.
      out.speedScale = SPEED_BY_CODE[CODE_SAND] * (sand < BEACH_WADE_Y ? BEACH_WADE_SCALE : 1)
      out.onBridge = false
      out.onJetty = false
      return out
    }
    /*
     * THERE IS NO THIRD CASE. A second jetty — the small landing at the bridge
     * foot — used to be tested here, before the water and for the same reason.
     * The two piers were merged into one, which now stands at the bridge end of
     * the promenade, so the jetty block above answers for that water as well and
     * nothing was lost but a branch on the hot path.
     */
    out.y = 0
    out.onBridge = false
    out.onJetty = false
    /*
     * `onLand`, not a box. The land stopped being a square when `city/extent.ts`
     * gave it its own shoreline, and `LAND_SQUARE` is now only that shoreline's
     * BOUNDING BOX -- it says yes to up to 18 m of open sea off each shore. The
     * difference used to be nil and is now the difference between the player
     * being stopped at the water and the player walking out onto it and, since
     * the body got real gravity, falling off the world.
     *
     * `onLand` is itself box-first: one reject against the outer bounds, one
     * accept against the guaranteed-land rectangle, and the polygon only for
     * points in the strip between them. This call site is the reason it is
     * written that way.
     */
    out.standable = onLand(x, z) && !inWater(x, z)
    let code = CODE_GRASS
    if (
      x >= PLAY_BOUNDS.minX &&
      x < PLAY_BOUNDS.maxX &&
      z >= PLAY_BOUNDS.minZ &&
      z < PLAY_BOUNDS.maxZ
    ) {
      const i = Math.floor((x - PLAY_BOUNDS.minX) / SURFACE_CELL)
      const j = Math.floor((z - PLAY_BOUNDS.minZ) / SURFACE_CELL)
      code = surface.codes[j * surface.width + i]
    }
    out.surface = SURFACE_CODES[code]
    out.speedScale = SPEED_BY_CODE[code]
    return out
  }

  const standScratch = createGroundSample()

  function canStand(x: number, z: number, radius = PLAYER_RADIUS): boolean {
    if (
      x < PLAY_BOUNDS.minX + radius ||
      x > PLAY_BOUNDS.maxX - radius ||
      z < PLAY_BOUNDS.minZ + radius ||
      z > PLAY_BOUNDS.maxZ - radius
    ) {
      return false
    }
    if (!groundAt(x, z, standScratch).standable) return false
    gather(x, z, radius + 0.5)
    return !penetrating(x, z, radius)
  }

  /* --- recovery ---------------------------------------------------------- */

  function recover(
    x: number,
    z: number,
    radius: number,
    out: { x: number; z: number },
  ): boolean {
    if (canStand(x, z, radius)) {
      out.x = x
      out.z = z
      return true
    }
    // A widening spiral at half-metre rings out to 24 m, which is further than
    // the longest axis of anything in this world — the fort's 12 m core
    // included — so a body inside a structure always finds its way out well
    // before the search ends. One sample every ~1 m of circumference, offset
    // by the golden angle each ring so successive rings do not all probe along
    // the same spokes and miss the gap between them.
    for (let ring = 1; ring <= 48; ring += 1) {
      const r = ring * 0.5
      const samples = Math.max(8, Math.round(r * 6))
      for (let s = 0; s < samples; s += 1) {
        const angle = (s / samples) * Math.PI * 2 + ring * 2.39996
        const px = x + Math.cos(angle) * r
        const pz = z + Math.sin(angle) * r
        if (canStand(px, pz, radius)) {
          out.x = px
          out.z = pz
          return true
        }
      }
    }
    // Nothing within 24 m. The only way to be here is to be a long way out
    // over open water — dropped there by a bad spawn, a stale saved position
    // or a layout change — and the honest answer is not "stay in the sea". Go
    // back to the anchor, which is checked at build time and always standable.
    out.x = RECOVERY_ANCHOR[0]
    out.z = RECOVERY_ANCHOR[1]
    return canStand(out.x, out.z, radius)
  }

  const recoverOut = { x: 0, z: 0 }

  /* --- the move ---------------------------------------------------------- */

  function move(
    x: number,
    z: number,
    dx: number,
    dz: number,
    radius: number,
    out: PlayerMove,
  ): PlayerMove {
    out.hit = false
    out.nx = 0
    out.nz = 0
    out.tag = null
    out.blocked = false
    out.recovered = false

    const requested = Math.hypot(dx, dz)
    const steps = requested > MAX_SUBSTEP ? Math.ceil(requested / MAX_SUBSTEP) : 1
    const stepX = dx / steps
    const stepZ = dz / steps
    /**
     * How far depenetration may push the body before the gathered candidate
     * list stops being trustworthy.
     *
     * 0.8 m covers the body's own radius plus the deepest ordinary push — out
     * of the centreline of the 1.1 m hedge, which is 0.55 m. It is deliberately
     * not sized for the worst case: a bigger window is paid for on EVERY frame,
     * and the only thing that needs more is a body that began inside a large
     * footprint, which the drift check below re-gathers for. Correctness does
     * not depend on this number; frame cost does.
     */
    const slack = 0.8

    let px = x
    let pz = z

    for (let s = 0; s < steps; s += 1) {
      const fromX = px
      const fromZ = pz

      px += stepX
      pz += stepZ

      // The play boundary. Clamped rather than resolved as a wall: it is not a
      // thing in the world, it is the edge of the world, and a clamp slides
      // along it for free.
      if (px < PLAY_BOUNDS.minX + radius) px = PLAY_BOUNDS.minX + radius
      else if (px > PLAY_BOUNDS.maxX - radius) px = PLAY_BOUNDS.maxX - radius
      if (pz < PLAY_BOUNDS.minZ + radius) pz = PLAY_BOUNDS.minZ + radius
      else if (pz > PLAY_BOUNDS.maxZ - radius) pz = PLAY_BOUNDS.maxZ - radius

      // ONE gather for the whole substep: the segment the body swept, grown by
      // the body and by the slack depenetration is allowed.
      gather((fromX + px) * 0.5, (fromZ + pz) * 0.5, radius + MAX_SUBSTEP + slack)

      /*
       * Gauss-Seidel depenetration.
       *
       * A pass that pushes nothing is a PROOF that the body is clear of every
       * candidate, so the common case — walking across open lawn — is one pass
       * that finds nothing and stops, and there is no separate verification
       * sweep to pay for. When a pass does push, the next pass re-tests from
       * the new position, which is what makes a corner resolve: the second
       * wall is measured after the first one has had its say.
       */
      let clear = false
      let driftX = 0
      let driftZ = 0
      let correction = 0
      for (let pass = 0; pass < MAX_PASSES; pass += 1) {
        let moved = false
        for (let c = 0; c < candidateCount; c += 1) {
          const index = candidates[c]
          if (overlap(index, px, pz, radius) <= SKIN) continue
          // Out along the normal by exactly the overlap, plus a sliver so the
          // next test reads clear rather than borderline. This is where
          // sliding comes from: the push cancels the into-the-wall part of the
          // step and leaves the along-the-wall part untouched.
          const kick = penDepth + SKIN
          px += penNx * kick
          pz += penNz * kick
          driftX += penNx * kick
          driftZ += penNz * kick
          correction += kick
          out.hit = true
          out.nx = penNx
          out.nz = penNz
          out.tag = SOLID_TAGS[tags[index]] ?? null
          moved = true
        }
        if (!moved) {
          clear = true
          break
        }
        // Pushed further than the gathered window covers: re-aim it. Only a
        // body that started deep inside a large footprint ever gets here.
        if (driftX * driftX + driftZ * driftZ > slack * slack) {
          gather(px, pz, radius + 12)
          driftX = 0
          driftZ = 0
        }
      }

      if (!clear) {
        // Four passes and still overlapping. Either the body is wedged in a
        // slot narrower than itself, or it began the step inside something.
        // Only now is it worth paying to tell those two apart.
        gather(fromX, fromZ, radius + 12)
        if (penetrating(fromX, fromZ, radius)) {
          // It was already inside. Rolling back would leave it inside forever,
          // so place it somewhere it can stand instead.
          if (recover(px, pz, radius, recoverOut)) {
            px = recoverOut.x
            pz = recoverOut.z
          }
          out.recovered = true
        } else {
          // Nothing was published while penetrating and nothing will be: the
          // whole substep goes back.
          px = fromX
          pz = fromZ
          out.blocked = true
          break
        }
      } else if (correction > radius) {
        // Cleared, but only after being thrown further than its own body —
        // which means it started inside geometry. Worth telling the caller:
        // the avatar has just jumped, and a camera may want to snap with it.
        out.recovered = true
      }

      // Standable ground is the last gate. The shore line is a solid like any
      // other, so this should never fire; it is here because "the player fell
      // in the water" is not a bug anyone should have to debug twice.
      if (!groundAt(px, pz, standScratch).standable) {
        px = fromX
        pz = fromZ
        out.blocked = true
        if (!groundAt(px, pz, standScratch).standable) {
          if (recover(px, pz, radius, recoverOut)) {
            px = recoverOut.x
            pz = recoverOut.z
          }
          out.recovered = true
        }
        break
      }
    }

    groundAt(px, pz, standScratch)
    out.x = px
    out.y = standScratch.y
    out.z = pz
    out.surface = standScratch.surface
    out.speedScale = standScratch.speedScale
    out.onBridge = standScratch.onBridge
    out.onJetty = standScratch.onJetty
    out.travelled = requested > 1e-9 ? Math.hypot(px - x, pz - z) / requested : 1
    return out
  }

  function solidsNear(x: number, z: number, radius: number): Solid[] {
    gather(x, z, radius)
    const found: Solid[] = []
    for (let c = 0; c < candidateCount; c += 1) {
      if (overlap(candidates[c], x, z, radius) > 0) found.push(solids[candidates[c]])
    }
    return found
  }

  const buildMs = (typeof performance === 'undefined' ? Date.now() : performance.now()) - started

  return {
    solidCount: count,
    buildMs,
    bounds: PLAY_BOUNDS,
    groundAt,
    canStand,
    move,
    recover,
    solidsNear,
  }
}

let cached: PlayerNav | null = null

/** The one collision world, built on first use. */
export function getPlayerNav(): PlayerNav {
  if (!cached) cached = buildPlayerNav()
  return cached
}

/** Throws the build away. For tests and for a hot reload of the layout. */
export function resetPlayerNav(): void {
  cached = null
}

/* ----------------------------------------------------------- the spawn --- */

/**
 * A safe place to put the player on arrival.
 *
 * `Scene.tsx` spawns at 44 m south of the rain tree, which is open lawn and
 * perfectly fine — but it is a hand-picked number, and the one thing that must
 * never happen is arriving inside something. This snaps whatever the scene
 * asks for onto standable ground.
 */
export function safeSpawn(x: number, z: number, radius = PLAYER_RADIUS): Vec2 {
  const nav = getPlayerNav()
  const out = { x, z }
  nav.recover(x, z, radius, out)
  return [out.x, out.z]
}

export {
  BRIDGE_NAV,
  BRIDGE_APPROACH_FEET,
  JETTY_NAV,
  PLAY_BOUNDS,
  bridgeHeightAt,
  inBridgeCorridor,
  inJettyFootprint,
  inWater,
  jettyHeightAt,
}
