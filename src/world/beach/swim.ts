/**
 * SWIMMING, SWIM RINGS AND SUN LOUNGERS: what a body does at the beach.
 *
 * Pure logic and a little module state. No three.js, no React -- the
 * controller, the remote players and the rings' renderer all read it.
 *
 * THREE THINGS a body can be doing here beyond walking:
 *
 *   swim     The water is deeper than `FLOAT_DEPTH`. `playerNav` already
 *            holds the feet at `BEACH_FLOAT_Y` there (`beachBodyFloorAt`), so
 *            the physics is plain walking at a lower floor; this file only
 *            says how it LOOKS: upright and bobbing, head and shoulders out,
 *            when treading water; leant forward into a stroke when moving.
 *            Slow, never a run (`beachSpeedCap`).
 *   ring     Lying back in a swim ring (`rings/`): "Get in the swim ring [E]".
 *            Seated in the hole, leant right back, drifting and bobbing on
 *            the swell; WASD paddles slowly; E gets out.
 *   lounger  Lying on a sun lounger: "Lie on the sun lounger [E]". The body
 *            lies along it, head on the backrest; E gets up.
 *
 * HOW OTHER PLAYERS SEE IT, with no change to the room server: the wire
 * carries a position and a pose code, and the pose a remote body is drawn
 * with is derived from the two (`remoteBeachPose`):
 *
 *   - in swimming water, any code is a swimmer (moving or treading);
 *   - RUN in water at least `RING_MIN_DEPTH` deep is somebody in a ring --
 *     nobody can run there (`beachSpeedCap` caps it well under the jog), so
 *     the code is free, and the controller sends it for the ring;
 *   - RUN on a lounger's seat is somebody lying on it -- nobody can stand
 *     there, the lounger is solid.
 *
 * A dedicated pose code would be tidier but the server clamps codes to its
 * own MAX_STATE (5), so a new one would need the room server restarted; this
 * needs nothing.
 */

import { putFoodAway } from '../food/held'
import { surfaceHeightAt } from '../marine/water/datum'
import { SWIM_CRAWL, SWIM_TREAD, WADE_IDLE, WADE_WALK } from '../people/swimClips'
import {
  BEACH_WATER_Y,
  FLOAT_DEPTH,
  LOUNGER,
  RING,
  RING_MIN_DEPTH,
  SHALLOWS_LIFT,
  SWIM_ZONE,
  inSwimZone,
  loungerAt,
  loungerLie,
  loungerStandUp,
  loungerToWorld,
  planBeach,
  ropeD,
  SHORE_X,
  waterDepthAt,
  type BeachPlan,
} from './plan'

/* ----------------------------------------------------------- numbers --- */

/** Swimming speed ceiling, m/s. A good breaststroke. */
export const SWIM_SPEED = 1.3
/** Paddling a ring with the hands, m/s. */
export const RING_PADDLE_SPEED = 0.7
/** Wading at least waist-deep, m/s: always under the gait's jog threshold, so it never reads as RUN. */
export const DEEP_WADE_SPEED = 1.6
/** A ring adrift, m/s. */
export const RING_DRIFT_SPEED = 0.12
/** How far you can be from a ring or a lounger and still get in / lie down, metres. */
export const RING_REACH = 2.6
export const LOUNGER_REACH = 2.2
/** Rings stay this far inside the rope. */
const RING_ROPE_MARGIN = 1.1

/** Largest swell anything here follows, metres either way. Same as the beach's floaters. */
export const MAX_HEAVE = 0.35

/** The sea's swell at a point now, relative to still water, clamped. */
export function swellAt(x: number, z: number, time: number): number {
  const h = surfaceHeightAt(x, z, time) - BEACH_WATER_Y
  return Number.isFinite(h) ? Math.min(MAX_HEAVE, Math.max(-MAX_HEAVE, h)) : 0
}

/* ------------------------------------------------------------- zones --- */

/** Still-water depth inside the swim zone, or 0 anywhere else. */
export function swimDepthAt(x: number, z: number): number {
  if (!inSwimZone(x, z, 0.6)) return 0
  return Math.max(0, waterDepthAt(x, z))
}

/** Deep enough to float (swim). */
export function inSwimmingWater(x: number, z: number): boolean {
  return swimDepthAt(x, z) >= FLOAT_DEPTH - 1e-6
}

/** Where a ring may float and be paddled: waist-deep or more, inside the rope by a margin. */
export function inRingWater(x: number, z: number): boolean {
  if (!inSwimZone(x, z)) return false
  if (x - SHORE_X > ropeD(Math.min(SWIM_ZONE.maxZ, Math.max(SWIM_ZONE.minZ, z))) - RING_ROPE_MARGIN) return false
  if (z < SWIM_ZONE.minZ + RING_ROPE_MARGIN || z > SWIM_ZONE.maxZ - RING_ROPE_MARGIN) return false
  return waterDepthAt(x, z) >= RING_MIN_DEPTH
}

/* ------------------------------------------------------- the plan, once --- */

let planCache: BeachPlan | null = null
/** The beach plan, built once and shared (it is deterministic). */
export function beachPlan(): BeachPlan {
  if (planCache === null) planCache = planBeach()
  return planCache
}

/* ------------------------------------------------------------ rings --- */

/** One floating ring's live state. `rider` is -1 when free, 0 when the local player is in it. */
export type RingState = {
  x: number
  z: number
  yaw: number
  phase: number
  homeX: number
  homeZ: number
  /** When it was last let go of; its wander eases in from there so it does not jump. */
  leftAt: number
  rider: number
}

let ringStates: RingState[] | null = null
/** The floating rings, live. Mutated by the ride and read by the renderer. */
export function swimRings(): RingState[] {
  if (ringStates === null) {
    ringStates = beachPlan().rings.map((r, i) => ({
      x: r.x,
      z: r.z,
      yaw: r.yaw,
      phase: i * 1.37,
      homeX: r.x,
      homeZ: r.z,
      leftAt: -1e9,
      rider: -1,
    }))
  }
  return ringStates
}

/**
 * Where a FREE ring floats at `time`: a slow wander of about a metre round
 * where it was last left. A pure function of time, so every client agrees.
 */
export function freeRingAt(r: RingState, time: number, out: { x: number; z: number; yaw: number }): void {
  const t = time * 0.05 + r.phase
  const t0 = r.leftAt * 0.05 + r.phase
  const amp = Math.min(1, Math.max(0, (time - r.leftAt) / 20)) * 0.9
  // Relative to where it was let go, so the wander starts from there.
  let x = r.homeX + (Math.sin(t) - Math.sin(t0)) * amp
  let z = r.homeZ + (Math.sin(t * 0.73 + 1.3) - Math.sin(t0 * 0.73 + 1.3)) * amp
  if (!inRingWater(x, z)) {
    x = r.homeX
    z = r.homeZ
  }
  out.x = x
  out.z = z
  out.yaw = r.yaw + (Math.sin(time * 0.03 + r.phase) - Math.sin(r.leftAt * 0.03 + r.phase)) * 0.8 * (amp / 0.9)
}

/* ------------------------------------------------------------- ride --- */

export type RideMode = 'none' | 'ring' | 'lounger'

/** The local player's ride. One per page. */
export const beachRide = {
  mode: 'none' as RideMode,
  /** Which ring or lounger. */
  index: -1,
  /** Asked for from outside the Canvas (the prompt, a click); the controller acts on it next frame. */
  request: null as null | { mode: RideMode; index: number },
  /** Seconds in the current ride. */
  time: 0,
  /** Drift direction of a ring, radians. */
  driftDir: 0,
}

export function requestRing(index: number): void {
  beachRide.request = { mode: 'ring', index }
}
export function requestLounger(index: number): void {
  beachRide.request = { mode: 'lounger', index }
}
export function requestLeave(): void {
  beachRide.request = { mode: 'none', index: -1 }
}

/** Is the local player free to get in something (not already riding)? */
export function rideFree(): boolean {
  return beachRide.mode === 'none' && beachRide.request === null
}

/** For tests. */
export function resetBeachRide(): void {
  beachRide.mode = 'none'
  beachRide.index = -1
  beachRide.request = null
  beachRide.time = 0
  ringStates = null
  swimStroke.value = 0
}

/* ------------------------------------------------------------- pose --- */

/**
 * How a body is drawn at the beach this frame, when it is not plainly
 * walking. Filled in by `beachPoseFor`. `x/y/z` is the FIGURE's origin (its
 * feet, as `PeopleCrowd.add` takes it), which is not where the body's
 * position is once it leans: it is placed so that the hips (lying) or the
 * chest (swimming) are where they belong.
 */
export type BeachPose = {
  kind: 'wade' | 'tread' | 'swim' | 'ring' | 'lounger'
  /** Baked clip to show. */
  clip: string
  /** Playback rate. */
  rate: number
  /** Play `clip` at the gait rate for the ground speed instead (wading). */
  gait?: boolean
  /** A second clip mixed over `clip` by `mix` (0..1), at `mixRate`: people/poseMix.ts. */
  mixClip?: string
  mix?: number
  mixRate?: number
  /** The figure stands on the sea bed (wading): the body under it really walks. */
  onBed?: boolean
  /** Lean, radians: + forward (a swimmer), - back (lying). */
  pitch: number
  /** Facing, radians, as the controller's heading (0 looks -z). */
  heading: number
  x: number
  y: number
  z: number
  /** Where the camera should centre on, world y. */
  focusY: number
}

export function createBeachPose(): BeachPose {
  return {
    kind: 'tread',
    clip: 'idle',
    rate: 1,
    gait: false,
    mixClip: undefined,
    mix: 0,
    mixRate: 1,
    onBed: false,
    pitch: 0,
    heading: 0,
    x: 0,
    y: 0,
    z: 0,
    focusY: 0,
  }
}

/** Clear what only the water poses set, for a ring or a lounger. */
function plainPose(out: BeachPose): void {
  out.gait = false
  out.mixClip = undefined
  out.mix = 0
  out.mixRate = 1
  out.onBed = false
}

/** Ring and lounger poses: the figure's sitting/standing clip and how far back it leans. */
export const RING_PITCH = -0.62
const RING_HIP_SINK = 0.06
const LOUNGER_PITCH = -(Math.PI / 2 - LOUNGER.backAngle)
/** Where the hips sit on a lounger: this far along the seat from the hinge, this far over the cushion. */
const LOUNGER_HIP_U = 0.16
const LOUNGER_HIP_Y = 0.09
/** Hip height of the "sit" clip over the figure's origin, as a share of its height (59-61 cm of ~174). */
const SIT_HIP = 0.345
/*
 * IN THE WATER (people/swimClips.ts draws the clips). By the still-water depth
 * over the sand as a share of the body's own height, so a child and a tall man
 * each stand up where the water reaches their own chest:
 *
 *   under WADE_FROM          walking, nothing to change
 *   WADE_FROM..CHEST_FROM    wading: the walk with the arms lifted, feet on the bed
 *   CHEST_FROM..FLOAT_AT     wading eases into treading water as it gets deeper
 *   FLOAT_AT and deeper      afloat: treading water, and the crawl when moving,
 *                            which only comes in fully by CRAWL_FROM (a swimmer
 *                            heading in stands up before the feet touch)
 *
 * The figure's feet never go under the sea bed: it stands on it until the
 * water floats it off (`max(bed, afloat)`), which is the same height on both
 * sides of the change, so nothing snaps.
 */
/*
 * THE SURFACE a swimmer is seen at is the beach's shallows sheet, a flat
 * translucent turquoise plane SHALLOWS_LIFT over still water: inside the rope
 * nothing else is drawn over the sand. So depths here are measured from it,
 * and heads are held over it -- or over the swell, wherever a crest rises
 * higher (`surfaceAt`).
 */
/** Depth shares of the body's height where wading starts, treading starts and afloat begins. */
export const WADE_FROM = 0.3
export const CHEST_FROM = 0.6
export const FLOAT_AT = 0.74
/** The crawl is let in over FLOAT_AT..CRAWL_FROM (about two metres of the shelf, walking out). */
export const CRAWL_FROM = 0.86
/**
 * Swimming lean, radians (70 degrees from upright). The crawl clip holds its
 * head well back against the trunk, so laid this flat the face looks ahead
 * and the chin is clear (the old 54-degree lean tipped the standing idle and
 * put the face in the sea).
 */
export const SWIM_PITCH = 1.23
/** The shoulder joints, as a share of the figure's height up its body. */
export const SHOULDER = 0.795
/** Treading: where still water comes up to, as a share of the height (upper chest). */
export const TREAD_WATERLINE = 0.75
/** Swimming: the shoulders held this far over the water, metres (the upper back just awash). */
export const CRAWL_SHOULDER_CLEAR = 0.04
/** Treading's bob: metres either way, and how often, Hz. */
export const TREAD_BOB = 0.035
export const TREAD_BOB_HZ = 0.5
/** Swimming along, the origin sits back this share of the height so the chest is over the body's position. */
const SWIM_REACH = 0.55
/** Speeds (m/s) over which treading turns into swimming. */
const STROKE_FROM = 0.15
const STROKE_SPAN = 0.6
/** Seconds the local swimmer's stroke weight takes to follow the speed (about 0.35 s to settle). */
export const STROKE_EASE = 0.12
/** Moving faster than this (m/s) while wading plays the wading walk. */
const WADE_MOVING = 0.15

const smooth01 = (t: number) => {
  const c = Math.min(1, Math.max(0, t))
  return c * c * (3 - 2 * c)
}

/** The water's surface as a swimmer at (x, z) is seen against it, world y. */
export function surfaceAt(x: number, z: number, time: number): number {
  return BEACH_WATER_Y + Math.max(SHALLOWS_LIFT, swellAt(x, z, time))
}

/** Depth of the water at (x, z) as it is seen (to the sheet), metres; 0 out of the swim zone. */
export function seenDepthAt(x: number, z: number): number {
  const depth = swimDepthAt(x, z)
  return depth > 0 ? depth + SHALLOWS_LIFT : 0
}

/** 0 treading, 1 swimming, for a ground speed (m/s). */
export function strokeFor(speed: number): number {
  return smooth01((speed - STROKE_FROM) / STROKE_SPAN)
}

/** Wading into treading by depth: 0 wading, 1 treading (depth and height in metres). */
export function chestWeight(depth: number, height: number): number {
  return smooth01((depth / height - CHEST_FROM) / (FLOAT_AT - CHEST_FROM))
}

/** How much of `stroke` the depth lets the crawl show (0 until afloat). */
export function crawlRoom(depth: number, height: number): number {
  return smooth01((depth / height - FLOAT_AT) / (CRAWL_FROM - FLOAT_AT))
}

/** The crawl's playback rate: the stroke rate follows the swimming speed. */
export function crawlRate(speed: number): number {
  return Math.min(1.3, Math.max(0.5, speed / SWIM_SPEED))
}

/**
 * Where the figure's origin (its soles) goes afloat, world y: the shoulders
 * held over `water` (the surface here, swell and all), treading or swimming
 * (`stroke` 0..1) with the lean `pitch`. Treading bobs by `bob`.
 */
export function afloatY(water: number, height: number, stroke: number, pitch: number, bob: number): number {
  const clearTread = (SHOULDER - TREAD_WATERLINE) * height
  const clear = clearTread + (CRAWL_SHOULDER_CLEAR - clearTread) * stroke
  return water + bob * (1 - stroke) + clear - SHOULDER * height * Math.cos(pitch)
}

/**
 * Place a figure whose `hip` point (at `hipUp` metres over its origin, in its
 * own frame) must land at (hx, hy, hz), leant `pitch` about its right axis and
 * facing `heading`.
 */
function placeByHip(out: BeachPose, hx: number, hy: number, hz: number, hipUp: number, hipFwd: number, pitch: number, heading: number): void {
  const fx = -Math.sin(heading)
  const fz = -Math.cos(heading)
  const c = Math.cos(pitch)
  const s = Math.sin(pitch)
  // Rotating the figure's (forward, up) plane by `pitch`: up -> (sin, cos), forward -> (cos, -sin).
  const fwd = hipFwd * c + hipUp * s
  const up = -hipFwd * s + hipUp * c
  out.x = hx - fx * fwd
  out.z = hz - fz * fwd
  out.y = hy - up
  out.pitch = pitch
  out.heading = heading
}

/**
 * The pose for a body at (x, z), or false when it is just walking (dry sand,
 * the shallows). `mode` is what it is doing; `speed` its ground speed;
 * `height` its height in metres; `stroke` (0 treading .. 1 swimming), when
 * given, instead of reading it off `speed` (the local player eases it).
 */
export function beachPoseFor(
  mode: RideMode,
  index: number,
  x: number,
  z: number,
  heading: number,
  speed: number,
  height: number,
  time: number,
  out: BeachPose,
  stroke?: number,
): boolean {
  if (mode === 'ring') {
    const swell = swellAt(x, z, time)
    const ringY = BEACH_WATER_Y + swell + ringFloatLift()
    plainPose(out)
    out.kind = 'ring'
    out.clip = 'sit'
    out.rate = 0.6
    // Seated in the hole, leant back over the tube behind, knees over the front.
    placeByHip(out, x, ringY - RING_HIP_SINK, z, SIT_HIP * height, 0, RING_PITCH, heading)
    out.focusY = ringY + 0.3
    return true
  }
  if (mode === 'lounger') {
    const l = beachPlan().loungers[index]
    if (l === undefined) return false
    const lie = loungerLie(l)
    plainPose(out)
    out.kind = 'lounger'
    out.clip = 'sit'
    out.rate = 0.4
    // Seated at the hinge and leant back onto the backrest: the "sit" clip
    // tipped back until its upright back lies along the backrest, which
    // raises the knees and rests the feet on the seat. Lounging.
    const [hx, hy, hz] = loungerToWorld(l, LOUNGER.seatU0 + LOUNGER_HIP_U, LOUNGER.seatTop + LOUNGER_HIP_Y, 0)
    placeByHip(out, hx, hy, hz, SIT_HIP * height, 0, LOUNGER_PITCH, lie.heading)
    out.focusY = lie.seatY + 0.4
    return true
  }
  const still = swimDepthAt(x, z)
  const depth = seenDepthAt(x, z)
  if (!(height > 0) || depth < WADE_FROM * height) return false
  const water = surfaceAt(x, z, time)
  const bed = BEACH_WATER_Y - still
  // 0 wading, 1 treading (by depth); 0 treading, 1 swimming (by speed, and
  // only once afloat).
  const chest = chestWeight(depth, height)
  const swim = (stroke ?? strokeFor(speed)) * crawlRoom(depth, height)
  const pitch = SWIM_PITCH * swim
  const wadeClip = speed > WADE_MOVING ? WADE_WALK : WADE_IDLE
  if (chest < 1) {
    // Wading, the tread mixed in as the water reaches the chest.
    out.kind = chest > 0.5 ? 'tread' : 'wade'
    out.clip = wadeClip
    out.rate = 1
    out.gait = true
  } else {
    // Afloat: the crawl, with treading mixed over it until the swimmer gets going.
    out.kind = swim > 0.5 ? 'swim' : 'tread'
    out.clip = SWIM_CRAWL
    out.rate = crawlRate(speed)
    out.gait = false
  }
  out.mixClip = SWIM_TREAD
  out.mix = chest < 1 ? chest : 1 - swim
  out.mixRate = 1
  // Head and shoulders out, a gentle bob treading; never through the sea bed.
  const bob = Math.sin(Math.PI * 2 * TREAD_BOB_HZ * time + x * 0.3) * TREAD_BOB
  const afloat = afloatY(water, height, swim, pitch, bob)
  out.onBed = afloat <= bed
  // Leant forward, the body reaches ahead of the feet, so the origin is pulled
  // back to keep the chest over the position.
  const fx = -Math.sin(heading)
  const fz = -Math.cos(heading)
  const reach = SWIM_REACH * height * Math.sin(pitch)
  out.x = x - fx * reach
  out.z = z - fz * reach
  out.y = Math.max(bed, afloat)
  out.pitch = pitch
  out.heading = heading
  out.focusY = water + 0.35
  return true
}

/**
 * Does the wading pose give way to an emote (a wave, a dance) here? Up to
 * about the waist, feet on the sand, a body standing still can still do one;
 * the wading idle must not hide it. Deeper (`RING_MIN_DEPTH`) there are none,
 * and a body the water is lifting treads whatever it was asked.
 */
export function wadeYieldsToEmote(pose: BeachPose, x: number, z: number): boolean {
  return pose.kind === 'wade' && pose.onBed === true && swimDepthAt(x, z) < RING_MIN_DEPTH
}

/** How high a floating ring's centre rides over the water, metres: about half the tube under. */
export function ringFloatLift(): number {
  return RING.tube * 0.25
}

/* ----------------------------------------------------------- remote --- */

/** Pose codes, as the wire carries them (`net/protocol` STATE): IDLE 0, WALK 1, RUN 2. */
const CODE_RUN = 2

/**
 * What a REMOTE body is doing at the beach, from where it is and the pose
 * code it sent (see the file comment). Fills `out` and returns true, or false
 * when it is plainly walking.
 */
export function remoteBeachPose(
  x: number,
  z: number,
  code: number,
  heading: number,
  speed: number,
  height: number,
  time: number,
  out: BeachPose,
): boolean {
  if (code === CODE_RUN) {
    if (waterDepthAt(x, z) >= RING_MIN_DEPTH - 0.05 && inSwimZone(x, z, 0.6)) {
      return beachPoseFor('ring', -1, x, z, heading, speed, height, time, out)
    }
    const lounger = loungerAt(beachPlan(), x, z, 0.05)
    if (lounger >= 0) return beachPoseFor('lounger', lounger, x, z, heading, speed, height, time, out)
  }
  return beachPoseFor('none', -1, x, z, heading, speed, height, time, out)
}

/**
 * Remote players seen in a ring this frame and last, for the rings' renderer
 * to draw a ring under each. Double-buffered: RemotePlayers writes `next`
 * during its frame and calls `beginRemoteRiders` at the start of the next.
 */
const riders = { current: [] as { x: number; z: number; yaw: number }[], next: [] as { x: number; z: number; yaw: number }[], count: 0, nextCount: 0 }

export function beginRemoteRiders(): void {
  const t = riders.current
  riders.current = riders.next
  riders.count = riders.nextCount
  riders.next = t
  riders.nextCount = 0
}

export function noteRemoteRider(x: number, z: number, heading: number): void {
  let slot = riders.next[riders.nextCount]
  if (slot === undefined) {
    slot = { x: 0, z: 0, yaw: 0 }
    riders.next.push(slot)
  }
  slot.x = x
  slot.z = z
  slot.yaw = heading
  riders.nextCount++
}

/** The remote riders from the last complete frame. */
export function remoteRiders(): { list: readonly { x: number; z: number; yaw: number }[]; count: number } {
  return { list: riders.current, count: riders.count }
}

/* ------------------------------------------------------- local frame --- */

/**
 * The lowest "floor" the camera should treat under a body at (x, z), world y,
 * or -Infinity where the beach has no say. In the swim zone the body's floor
 * is the sea bed (or, afloat, 1.3 m under the surface), and the lens, kept
 * only 0.5 m over that, sank through the waves -- zoomed in on a swimmer the
 * bottom of the screen was under water. The swell's top instead.
 */
export function beachLensFloor(x: number, z: number): number {
  return inSwimZone(x, z, 0.6) ? BEACH_WATER_Y + MAX_HEAVE : -Infinity
}

/** The ceiling on the local player's speed at (x, z), m/s, or Infinity (no beach rule). */
export function beachSpeedCap(x: number, z: number): number {
  if (beachRide.mode === 'ring') return RING_PADDLE_SPEED
  if (beachRide.mode === 'lounger') return 0
  const depth = swimDepthAt(x, z)
  if (depth >= FLOAT_DEPTH) return SWIM_SPEED
  if (depth >= RING_MIN_DEPTH) return DEEP_WADE_SPEED
  return Infinity
}

/**
 * What the controller should do this frame, written by `stepBeachBody`.
 * `teleport` means: put the body at (x, z) and snap the camera behind
 * `heading` (getting in or out of something).
 */
export type BeachFrame = {
  teleport: boolean
  x: number
  z: number
  heading: number
  /** Turn the camera to look along `heading` (on getting in). */
  frame: boolean
  /** Override the reported pose: 'idle' | 'walk' | 'jog', or null to leave it. */
  wire: 'idle' | 'walk' | 'jog' | null
  /** The drawn pose, when `posed`. */
  posed: boolean
  pose: BeachPose
}

export function createBeachFrame(): BeachFrame {
  return { teleport: false, x: 0, z: 0, heading: 0, frame: false, wire: null, posed: false, pose: createBeachPose() }
}

const freeScratch = { x: 0, z: 0, yaw: 0 }

/**
 * The local player's beach logic for one frame, AFTER the body has moved.
 * Pure but for `beachRide` and the ring states.
 *
 * @param x, z     the body's position after this frame's move
 * @param prevX/Z  where it was before the move (a ring may not leave ring water)
 * @param heading  the body's heading
 * @param speed    ground speed, m/s
 * @param height   body height, metres
 */
export function stepBeachBody(
  x: number,
  z: number,
  prevX: number,
  prevZ: number,
  heading: number,
  speed: number,
  height: number,
  dt: number,
  time: number,
  out: BeachFrame,
): BeachFrame {
  out.teleport = false
  out.frame = false
  out.wire = null
  out.posed = false
  out.x = x
  out.z = z
  out.heading = heading
  const ride = beachRide
  const rings = swimRings()
  const plan = beachPlan()

  // Requests from outside the Canvas.
  const request = ride.request
  if (request !== null) {
    ride.request = null
    if (request.mode === 'none') {
      leave(ride, rings, plan, x, z, time, out)
    } else if (request.mode === 'ring' && ride.mode === 'none') {
      const r = rings[request.index]
      if (r !== undefined && r.rider < 0) {
        freeRingAt(r, time, freeScratch)
        if (Math.hypot(freeScratch.x - x, freeScratch.z - z) <= RING_REACH + 0.5) {
          ride.mode = 'ring'
          // Both hands on the ring: any food is put away (food/held.ts).
          putFoodAway()
          ride.index = request.index
          ride.time = 0
          ride.driftDir = freeScratch.yaw
          r.rider = 0
          out.teleport = true
          out.frame = true
          out.x = freeScratch.x
          out.z = freeScratch.z
          // Lie back facing the beach, so the camera behind looks over you at it.
          out.heading = Math.PI / 2
        }
      }
    } else if (request.mode === 'lounger' && ride.mode === 'none') {
      const l = plan.loungers[request.index]
      if (l !== undefined) {
        const lie = loungerLie(l)
        if (Math.hypot(lie.x - x, lie.z - z) <= LOUNGER_REACH + 1) {
          ride.mode = 'lounger'
          ride.index = request.index
          ride.time = 0
          out.teleport = true
          out.frame = true
          out.x = lie.x
          out.z = lie.z
          out.heading = lie.heading
        }
      }
    }
  }

  if (ride.mode === 'ring') {
    ride.time += dt
    let px = out.x
    let pz = out.z
    // The paddle (the controller's own move) may not leave ring water.
    if (!out.teleport && !inRingWater(px, pz)) {
      px = prevX
      pz = prevZ
    }
    // Adrift: a slow current that turns, and turns away from the edges.
    if (speed < 0.05) {
      ride.driftDir += Math.sin(time * 0.11) * 0.15 * dt
      const nx = px + Math.cos(ride.driftDir) * RING_DRIFT_SPEED * dt
      const nz = pz + Math.sin(ride.driftDir) * RING_DRIFT_SPEED * dt
      if (inRingWater(nx, nz)) {
        px = nx
        pz = nz
      } else {
        ride.driftDir += Math.PI * 0.6
      }
    }
    const r = rings[ride.index]
    if (r !== undefined) {
      r.x = px
      r.z = pz
    }
    out.x = px
    out.z = pz
    out.teleport = out.teleport || px !== x || pz !== z
    out.wire = 'jog'
    out.posed = beachPoseFor('ring', ride.index, px, pz, out.heading, speed, height, time, out.pose)
    if (r !== undefined) r.yaw = out.pose.heading
    return out
  }

  if (ride.mode === 'lounger') {
    ride.time += dt
    const l = plan.loungers[ride.index]
    if (l !== undefined) {
      const lie = loungerLie(l)
      out.x = lie.x
      out.z = lie.z
      out.heading = lie.heading
      out.teleport = out.teleport || lie.x !== x || lie.z !== z
    }
    out.wire = 'jog'
    out.posed = beachPoseFor('lounger', ride.index, out.x, out.z, out.heading, 0, height, time, out.pose)
    return out
  }

  // Not riding: swimming, or deep wading (no emotes, never a run code).
  const depth = swimDepthAt(out.x, out.z)
  if (depth >= RING_MIN_DEPTH) out.wire = speed > 0.12 ? 'walk' : 'idle'
  // Treading into swimming and back, eased over about a third of a second
  // whatever the speed does (a key let go stops the body at once).
  const target = strokeFor(speed)
  swimStroke.value += (target - swimStroke.value) * (dt > 0 ? 1 - Math.exp(-dt / STROKE_EASE) : 1)
  out.posed = beachPoseFor('none', -1, out.x, out.z, out.heading, speed, height, time, out.pose, swimStroke.value)
  return out
}

/** The local swimmer's eased stroke weight (0 treading .. 1 swimming). */
const swimStroke = { value: 0 }

function leave(ride: typeof beachRide, rings: RingState[], plan: BeachPlan, x: number, z: number, time: number, out: BeachFrame): void {
  if (ride.mode === 'ring') {
    const r = rings[ride.index]
    if (r !== undefined) {
      // The ring stays where it was left, and wanders from there.
      r.rider = -1
      r.homeX = x
      r.homeZ = z
      r.leftAt = time
    }
    // Out beside it, towards the shore.
    out.teleport = true
    out.x = x - (RING.radius + RING.tube + 0.35)
    out.z = z
  } else if (ride.mode === 'lounger') {
    const l = plan.loungers[ride.index]
    if (l !== undefined) {
      const p = loungerStandUp(l)
      out.teleport = true
      out.x = p.x
      out.z = p.z
    }
  }
  ride.mode = 'none'
  ride.index = -1
  ride.time = 0
}
