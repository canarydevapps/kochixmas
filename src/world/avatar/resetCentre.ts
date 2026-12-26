/**
 * THE TWO RESET BUTTONS: "Centre here" (R) and "Back to start" (H).
 *
 * "Centre here" puts the player at a safe, walkable centre of the area they
 * are in now. It is the way out of being stuck, so its one hard rule is that
 * the answer is never inside a solid and never in the water:
 *
 *   boat    riding a trip boat (the Water Metro, a yacht): the boat's seat,
 *           the clear spot boarding puts you on. It STAYS a deck point, so the
 *           boat keeps carrying the player; nobody is taken off a boat.
 *   jetty   on the luxury jetty, the Water Metro terminal or the F7 boat
 *           landing: the middle of that structure's deck.
 *   bridge  on the Rainbow Bridge or the Thoppumpady Bridge: mid-deck.
 *   water   swimming, wading or somehow off standable ground: the nearest of
 *           the beach's dry sand and the jetty decks.
 *   land    anywhere else: the nearest named place on the same land (the
 *           map's labels: rain tree, park, maidan, DJ, beach, promenade ...).
 *
 * Every centre is found from the modules that build the real thing, then
 * snapped onto ground the player's own solver agrees a body can stand on, with
 * a margin; so when a stall or a railing moves, the centre moves with it.
 *
 * "Back to start" is the controller's own spawn point and facing: the same
 * place and view the session opened on.
 *
 * HOW IT REACHES THE BODY. The buttons live in the DOM, the body in the
 * canvas. A button calls `requestReset`; the controller takes the request at
 * the top of its next frame (`takeResetRequest`) and teleports through the
 * same path as its imperative `teleport`: velocity, fall state and the camera
 * all reset, and the next 10 Hz position report carries the move to everyone.
 */

import { BRIDGE_NAV, bridgeHeightAt } from '../navigation/festivalSolids'
import { createGroundSample, PLAYER_RADIUS, type GroundSample, type PlayerNav } from '../navigation/playerNav'
import { JETTY_ZONES, fromJettyFrame, jettyHeightAt } from '../marine/jetty/jettySite'
import { WM_BOX, waterMetroHeightAt } from '../marine/watermetro/waterMetroSite'
import { LANDING_BOX, landingHeightAt } from '../marine/trips/landingSite'
import { areaAt, deckWorldY, toWorld, type TripBoat, type TripPose } from '../marine/trips/tripBoats'
import type { RideState } from '../marine/trips/ride'
import { THOPPUMPADY_CENTRE, THOPPUMPADY_NAME } from '../bridges/thoppumpady/thoppumpadySite'
import { BEACH_Z0, BEACH_Z1, SHORE_X, beachHeightAt, beachIsWet, onBeachSand } from '../beach/plan'
import { fencedLandAt } from '../fence/plan'
import { QUEUE as COLUMBUS_QUEUE, toWorld as columbusToWorld } from '../columbus/site'
import { MAP_LABELS } from '../map/labels'

/* ------------------------------------------------------------ requests --- */

export type ResetKind = 'centre' | 'start'

let pending: ResetKind | null = null

/** Ask the controller to reset on its next frame. A newer ask replaces an older one. */
export function requestReset(kind: ResetKind): void {
  pending = kind
}

/** The controller's side: the pending ask, consumed. */
export function takeResetRequest(): ResetKind | null {
  const kind = pending
  pending = null
  return kind
}

export type AreaKind = 'boat' | 'jetty' | 'bridge' | 'water' | 'land' | 'start'

/** What a reset did, for the HUD's one-line confirmation. */
export type ResetDone = { kind: ResetKind; area: AreaKind; name: string }

const doneListeners = new Set<(done: ResetDone) => void>()

export function onResetDone(listener: (done: ResetDone) => void): () => void {
  doneListeners.add(listener)
  return () => doneListeners.delete(listener)
}

/** Called by the controller once the body has been moved. */
export function reportResetDone(done: ResetDone): void {
  for (const listener of doneListeners) listener(done)
}

/* ------------------------------------------------------------- safety --- */

/** A little wider than the body, so a centre is never shoulder-to-shoulder with a wall. */
export const SAFE_RADIUS = PLAYER_RADIUS + 0.15
/** How far from a nominal centre a safe spot is looked for, metres. */
const SNAP_REACH = 16
/** Below this (and not on a pier or a bridge) a point is in, or at, the water. */
const DRY_Y = -0.3

type Vec2 = readonly [number, number]
type Point = { x: number; z: number }

const sample: GroundSample = createGroundSample()

/** Wading or swimming at the beach: under the beach's still water. */
function beachWet(x: number, z: number): boolean {
  return x > SHORE_X && beachHeightAt(x, z) !== null && beachIsWet(x, z)
}

/**
 * May the player be put here? Standable to the solver, clear of every solid by
 * `SAFE_RADIUS`, and dry: not under the beach's water, and not down at water
 * level unless it is a pier's pontoon or a bridge.
 */
export function isSafeSpot(nav: PlayerNav, x: number, z: number): boolean {
  if (!nav.canStand(x, z, SAFE_RADIUS)) return false
  const g = nav.groundAt(x, z, sample)
  if (!g.standable) return false
  if (beachWet(x, z)) return false
  if (!g.onJetty && !g.onBridge && g.y < DRY_Y) return false
  return true
}

/**
 * The safe spot nearest (x, z) that also passes `also`, searching a widening
 * spiral (the same shape as `playerNav.recover`) out to `reach` metres.
 */
export function snapSafe(
  nav: PlayerNav,
  x: number,
  z: number,
  also: ((x: number, z: number) => boolean) | null = null,
  reach = SNAP_REACH,
): Point | null {
  const ok = (px: number, pz: number) => (also === null || also(px, pz)) && isSafeSpot(nav, px, pz)
  if (ok(x, z)) return { x, z }
  const rings = Math.ceil(reach / 0.5)
  for (let ring = 1; ring <= rings; ring += 1) {
    const r = ring * 0.5
    const samples = Math.max(8, Math.round(r * 6))
    for (let s = 0; s < samples; s += 1) {
      const angle = (s / samples) * Math.PI * 2 + ring * 2.39996
      const px = x + Math.cos(angle) * r
      const pz = z + Math.sin(angle) * r
      if (ok(px, pz)) return { x: px, z: pz }
    }
  }
  return null
}

/* ------------------------------------------------------------- jetties --- */

type Box = { minX: number; maxX: number; minZ: number; maxZ: number }

type Pier = {
  id: 'jetty' | 'watermetro' | 'landing'
  name: string
  heightAt: (x: number, z: number) => number | null
  box: Box
}

const JETTY_BOX: Box = (() => {
  const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity }
  for (const zone of JETTY_ZONES) {
    for (const s of [zone.s0, zone.s1]) {
      for (const t of [zone.t0, zone.t1]) {
        const [x, z] = fromJettyFrame(s, t)
        box.minX = Math.min(box.minX, x)
        box.maxX = Math.max(box.maxX, x)
        box.minZ = Math.min(box.minZ, z)
        box.maxZ = Math.max(box.maxZ, z)
      }
    }
  }
  return box
})()

export const PIERS: readonly Pier[] = [
  { id: 'jetty', name: 'Luxury jetty', heightAt: jettyHeightAt, box: JETTY_BOX },
  { id: 'watermetro', name: 'Water Metro jetty', heightAt: waterMetroHeightAt, box: WM_BOX },
  { id: 'landing', name: 'Pappanji boat landing', heightAt: landingHeightAt, box: LANDING_BOX },
]

/** The pier whose deck (grown by `pad`) is under (x, z), or null. */
export function pierAt(x: number, z: number, pad = 0.4): Pier | null {
  for (const pier of PIERS) {
    if (pier.heightAt(x, z) !== null) return pier
  }
  if (pad > 0) {
    for (const pier of PIERS) {
      for (const [dx, dz] of [[pad, 0], [-pad, 0], [0, pad], [0, -pad]] as const) {
        if (pier.heightAt(x + dx, z + dz) !== null) return pier
      }
    }
  }
  return null
}

/** The area-weighted middle of a pier's deck: every half metre of it, averaged. */
function deckCentroid(pier: Pier): Vec2 {
  let sx = 0
  let sz = 0
  let n = 0
  for (let x = pier.box.minX; x <= pier.box.maxX; x += 0.5) {
    for (let z = pier.box.minZ; z <= pier.box.maxZ; z += 0.5) {
      if (pier.heightAt(x, z) === null) continue
      sx += x
      sz += z
      n += 1
    }
  }
  return n > 0 ? [sx / n, sz / n] : [(pier.box.minX + pier.box.maxX) / 2, (pier.box.minZ + pier.box.maxZ) / 2]
}

/* ------------------------------------------------------------ the land --- */

/**
 * Map labels that are not a piece of land to stand in the middle of: the
 * structures (handled above), the water, the backdrop, and the reserved plots
 * (survey paint for rides not built yet: nobody is "in" those).
 */
const NOT_A_ZONE = new Set([
  'jetty', 'watermetro', 'landing', 'canal', 'bridge', 'thoppumpady', 'town',
  'lighthouse', 'giantwheel',
])

/**
 * Places whose label sits where nobody may stand. The Columbus's is under the
 * swinging boat, inside its fence: its centre is the queue by the entry steps.
 */
const ZONE_START: Readonly<Record<string, Vec2>> = {
  columbus: columbusToWorld((COLUMBUS_QUEUE.u0 + COLUMBUS_QUEUE.u1) / 2, (COLUMBUS_QUEUE.v0 + COLUMBUS_QUEUE.v1) / 2),
}

type Zone = { id: string; name: string; x: number; z: number; land: string | null }

/** Every centre, worked out once per collision world (it moves only with the layout). */
type Centres = {
  zones: Zone[]
  piers: Map<Pier['id'], Point | null>
  beach: Point | null
  bridges: { name: string; at: Point }[]
}

const cache = new WeakMap<PlayerNav, Centres>()

function centresFor(nav: PlayerNav): Centres {
  let c = cache.get(nav)
  if (c) return c

  const zones: Zone[] = []
  for (const label of MAP_LABELS) {
    if (label.kind !== 'place' && label.kind !== 'land') continue
    if (NOT_A_ZONE.has(label.id)) continue
    const [sx, sz] = ZONE_START[label.id] ?? [label.x, label.z]
    const at = snapSafe(nav, sx, sz, (x, z) => pierAt(x, z, 0) === null && bridgeHeightAt(x, z) === null)
    if (!at) continue
    zones.push({ id: label.id, name: label.text, x: at.x, z: at.z, land: fencedLandAt(label.x, label.z) })
  }

  const piers = new Map<Pier['id'], Point | null>()
  for (const pier of PIERS) {
    const [cx, cz] = deckCentroid(pier)
    // On the level deck, not half way down a gangway.
    const level = (x: number, z: number) => {
      const y = pier.heightAt(x, z)
      if (y === null) return false
      for (const [dx, dz] of [[0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]] as const) {
        const n = pier.heightAt(x + dx, z + dz)
        if (n !== null && Math.abs(n - y) > 0.01) return false
      }
      return true
    }
    piers.set(pier.id, snapSafe(nav, cx, cz, level, 24) ?? snapSafe(nav, cx, cz, (x, z) => pier.heightAt(x, z) !== null, 24))
  }

  // The dry sand: a couple of metres out from the land edge, half way along.
  const beach = snapSafe(nav, SHORE_X + 2, (BEACH_Z0 + BEACH_Z1) / 2, (x, z) => onBeachSand(x, z) || beachHeightAt(x, z) === 0)

  const bridges: { name: string; at: Point }[] = []
  for (const [name, x, z] of [
    ['Rainbow Bridge', BRIDGE_NAV.x, BRIDGE_NAV.z],
    [THOPPUMPADY_NAME, THOPPUMPADY_CENTRE[0], THOPPUMPADY_CENTRE[1]],
  ] as const) {
    const at = snapSafe(nav, x, z, (px, pz) => bridgeHeightAt(px, pz) !== null, 12)
    if (at) bridges.push({ name, at })
  }

  c = { zones, piers, beach, bridges }
  cache.set(nav, c)
  return c
}

/** For tests and tools: the land zones' safe centres. */
export function landZones(nav: PlayerNav): readonly Zone[] {
  return centresFor(nav).zones
}

/* --------------------------------------------------------- the answer --- */

export type ResetTarget = {
  area: AreaKind
  /** Said in the confirmation: "Centre of Park". */
  name: string
  x: number
  y: number
  z: number
  /** Facing to take, radians; undefined keeps the current one. */
  heading?: number
  /** Boat only: the deck point (boat-local) the ride should hold. */
  deck?: { boat: TripBoat; lx: number; lz: number }
}

const dist2 = (ax: number, az: number, bx: number, bz: number) => (ax - bx) ** 2 + (az - bz) ** 2

function groundY(nav: PlayerNav, x: number, z: number): number {
  return nav.groundAt(x, z, sample).y
}

/** Is a body at (x, z) in the water: swimming, wading, or off standable ground? */
export function inWaterAt(nav: PlayerNav, x: number, z: number): boolean {
  if (beachWet(x, z)) return true
  const g = nav.groundAt(x, z, sample)
  if (!g.standable) return true
  return !g.onJetty && !g.onBridge && g.y < DRY_Y - 0.5
}

/** The boat-local spot a reset puts a rider on: the boat's seat, else the middle of its biggest deck. */
export function boatCentre(boat: TripBoat): { lx: number; lz: number; facing: number } {
  const seat = boat.seat
  if (seat && areaAt(boat.areas, seat.at[0], seat.at[1])) return { lx: seat.at[0], lz: seat.at[1], facing: seat.facing }
  let best = boat.areas[0]
  for (const a of boat.areas) if ((a.x1 - a.x0) * (a.z1 - a.z0) > (best.x1 - best.x0) * (best.z1 - best.z0)) best = a
  return { lx: (best.x0 + best.x1) / 2, lz: (best.z0 + best.z1) / 2, facing: Number.NaN }
}

const pose: TripPose = { x: 0, z: 0, yaw: 0, docked: -1, heading: 0 }
const world = { x: 0, z: 0 }

/**
 * Where "Centre here" puts a body standing at (x, z) now. `ride` is the boat
 * ride's state when there is one (`activeRideNav().ride`), `clock` its clock.
 */
export function centreTarget(
  nav: PlayerNav,
  x: number,
  z: number,
  ride: { state: RideState; clock: number } | null = null,
): ResetTarget {
  const centres = centresFor(nav)

  // 1. Aboard: the boat's seat, on the boat as it is right now.
  const boat = ride?.state.boat
  if (boat && ride) {
    const c = boatCentre(boat)
    boat.poseAt(ride.clock, pose)
    toWorld(pose, c.lx, c.lz, world)
    const area = areaAt(boat.areas, c.lx, c.lz, 0.01) ?? boat.areas[0]
    const y = deckWorldY(area) + (boat.deckLift ? boat.deckLift(c.lx, c.lz) : 0)
    return {
      area: 'boat',
      name: `Middle of ${boat.label}`,
      x: world.x,
      y,
      z: world.z,
      // Heading h faces (-sin h, -cos h); the bow is (sin yaw, cos yaw).
      heading: Number.isFinite(c.facing) ? pose.yaw + c.facing + Math.PI : undefined,
      deck: { boat, lx: c.lx, lz: c.lz },
    }
  }

  // 2. On a pier: the middle of its deck.
  const pier = pierAt(x, z)
  if (pier) {
    const at = centres.piers.get(pier.id)
    if (at) return { area: 'jetty', name: `Middle of ${pier.name}`, x: at.x, y: groundY(nav, at.x, at.z), z: at.z }
  }

  // 3. On a bridge: mid-deck of the nearer one.
  if (bridgeHeightAt(x, z) !== null && centres.bridges.length > 0) {
    let best = centres.bridges[0]
    for (const b of centres.bridges) if (dist2(x, z, b.at.x, b.at.z) < dist2(x, z, best.at.x, best.at.z)) best = b
    return { area: 'bridge', name: `Middle of ${best.name}`, x: best.at.x, y: groundY(nav, best.at.x, best.at.z), z: best.at.z }
  }

  // 4. In the water: the nearest dry sand or pier deck.
  if (inWaterAt(nav, x, z)) {
    const options: { name: string; at: Point }[] = []
    if (centres.beach) options.push({ name: 'Beach', at: centres.beach })
    for (const p of PIERS) {
      const at = centres.piers.get(p.id)
      if (at) options.push({ name: p.name, at })
    }
    if (options.length > 0) {
      let best = options[0]
      for (const o of options) if (dist2(x, z, o.at.x, o.at.z) < dist2(x, z, best.at.x, best.at.z)) best = o
      return { area: 'water', name: `Out of the water: ${best.name}`, x: best.at.x, y: groundY(nav, best.at.x, best.at.z), z: best.at.z }
    }
  }

  // 5. On land: the nearest named place on the same land.
  const land = fencedLandAt(x, z)
  let pick: Zone | null = null
  for (const zone of centres.zones) {
    if (zone.land !== land) continue
    if (!pick || dist2(x, z, zone.x, zone.z) < dist2(x, z, pick.x, pick.z)) pick = zone
  }
  if (!pick) {
    for (const zone of centres.zones) {
      if (!pick || dist2(x, z, zone.x, zone.z) < dist2(x, z, pick.x, pick.z)) pick = zone
    }
  }
  if (pick) return { area: 'land', name: `Centre of ${pick.name}`, x: pick.x, y: groundY(nav, pick.x, pick.z), z: pick.z }

  // Nothing known at all (cannot happen with the festival loaded): the solver's own recovery.
  const out = { x, z }
  nav.recover(x, z, SAFE_RADIUS, out)
  return { area: 'land', name: 'Nearest safe ground', x: out.x, y: groundY(nav, out.x, out.z), z: out.z }
}

/**
 * Put a ride's body on `deck` now: the ride's local point and its record of
 * where it last put the body, so its next carry neither ends the ride (the
 * body is where it expects) nor jumps it back.
 */
export function holdDeckPoint(state: RideState, lx: number, lz: number, wx: number, wz: number): void {
  state.lx = lx
  state.lz = lz
  state.wx = wx
  state.wz = wz
}
