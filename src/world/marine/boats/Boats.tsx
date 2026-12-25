/**
 * The tourist fleet on the Marine Drive backwaters.
 *
 * ---------------------------------------------------------------------------
 * ROUTES ARE DATA. THIS FILE CONTAINS NO WORLD COORDINATES.
 *
 * Every lane, and so every boat, is positioned entirely by the `routes` prop.
 * There is no default, no fallback and no "if nothing was passed, put them
 * over there": given no usable route this renders nothing and says so. On this
 * project a module written against an assumed coordinate frame has twice
 * compiled, run, thrown nothing and silently rendered a kilometre off camera.
 * A lane that quietly collapses to the origin is the same failure, which is
 * why `prepareLanes` rejects one rather than drawing it.
 *
 * ---------------------------------------------------------------------------
 * WHAT IS AFLOAT
 *
 *   4-, 6- and 8-seat tour launches — varnished, canopied, bulb-strung, with
 *   fares visibly aboard. Not fishing boats: the client's brief says yachts and
 *   tour boats and says it more than once.
 *
 *   One double-deck CRUISE VESSEL, 26 m, lit saloon, sun deck, dressed with
 *   lights. She works the open water and she is BARRED FROM THE CHANNEL: at
 *   6.09 m of air draft she would not pass under the Rainbow Bridge, and that
 *   is enforced by `fitsUnder` in craft.ts rather than by hoping.
 *
 * ---------------------------------------------------------------------------
 * WHY THE FLEET IS BUILT ON A FRAME AND NOT IN A useMemo
 *
 * Which lane is a restricted lane is NOT something this module may guess: it
 * reads the bridge's published soffit out of the water module's registry and
 * measures which lanes pass under it. The bridge publishes that from its own
 * frame callback — it has to, because it reads its own `matrixWorld` and no
 * module may assume another's effect ordering — and this component's frame
 * callback is subscribed first, so on frame 0 the registry is empty.
 *
 * So the fleet waits `SETTLE_FRAMES` for the obstructions to land, then builds
 * once and drops into state. Build it at render time instead and the cruise
 * vessel is assigned her lane against an empty registry, which means either no
 * cruise at all (fail closed) or a 26 m ship pointed at a 2 m bridge. Four
 * frames of empty water is the price, and nobody has ever seen it.
 *
 * ---------------------------------------------------------------------------
 * DRAW-CALL BUDGET: 4 + one per craft class afloat, so 7 as composed
 *
 *   1-4. hulls       — one InstancedMesh per class. Hull, canopy, fittings and
 *                      the boatman are merged into a single geometry per class
 *                      and tinted per boat. Four classes, four calls; a class
 *                      with nobody afloat is not mounted at all.
 *   5.   passengers  — one InstancedMesh for every fare in the fleet.
 *   6.   bulbs       — one Points system for every lamp in the fleet.
 *   7.   wake        — one InstancedMesh of flat quads: two Kelvin arms per
 *                      wake sample, the stern wash, and the lantern streak.
 *
 * It was 4. Per-class hull geometry is the cost of the brief asking for three
 * sizes, and the alternative — one hull scaled per instance — gives a 4-seater
 * with a 4-seater's canopy HEIGHT, which is the one dimension that must not
 * scale because it is what clears the bridge.
 *
 * NO three.js LIGHTS. The scene's light budget is spent, so the boats are lit
 * by additive bulb sprites, by vertex colours painted as though a warm bulb
 * falls on them, and by a small emissive lift on the materials at night.
 *
 * Triangles: see `boatsBudget` at the foot of this file, measured off the real
 * merged buffers rather than counted by hand.
 *
 * ---------------------------------------------------------------------------
 * MUSIC
 *
 * Every craft registers a MOVING audio emitter at its own position and
 * velocity, so its music pans and dopplers as it passes and goes quiet behind
 * the bank. The emitters go in through `registerMovers` — the same registry
 * pattern the water uses for the lanterns and the bridge for its soffit —
 * because the audio hook is mounted far above this component with no prop path
 * down to it.
 *
 * THE MIX SHIPS MUTED. Nothing sounds until the visitor presses "Turn on
 * sound". That is deliberate (see DEFAULT_MIX in AudioEngine.ts) and is not
 * something for this module to work around: the emitters are registered either
 * way, so the music is there the instant sound is wanted.
 *
 * ---------------------------------------------------------------------------
 * WHY THE GEOMETRY IS MERGED BY HAND
 *
 * `mergeGeometries` from BufferGeometryUtils returns NULL, silently, when the
 * geometries it is handed do not all carry the same attributes — and that is
 * exactly this module's situation, because the lofted hull is hand-built with
 * position and normal only while a BoxGeometry seat also carries `uv`. The
 * bridge agent lost its whole steel mesh to this. `merge()` in boatModel.ts
 * therefore reads only position and normal and writes position, normal and
 * colour, so a mixed set is not merely tolerated but normal, and the result is
 * asserted non-empty below.
 */

import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DynamicDrawUsage,
  Euler,
  Matrix4,
  Quaternion,
  Vector3,
  type InstancedMesh,
  type MeshStandardMaterial,
  type Points,
  type PointsMaterial,
  type Texture,
} from 'three'
import { registerMovers, releaseMovers, type MovingEmitter } from '../../../audio/movers'
import { DEFAULT_NAVIGATION_CLEARANCE } from '../bridge'
import {
  eachObstruction,
  lowestObstruction,
  registerReflectors,
  releaseReflectors,
  surfaceHeightAt,
  seaSwellAt,
  waterDatum,
} from '../water/datum'
import { allBerths } from './berth'
import {
  buildBoatBody,
  buildPassenger,
  lampsOf,
  seatsFilled,
  seatsOf,
  triangleCount,
} from './boatModel'
import {
  CRAFT_CLASSES,
  CRUISE,
  MAX_AIR_DRAFT,
  airDraftOf,
  type CraftClass,
} from './craft'
import {
  DEFAULT_LANE_HALF_WIDTH,
  TRAIL_SAMPLES,
  planFleet,
  stepFleet,
  trailSample,
  type BuiltFleet,
  type Route,
  type TrailSample,
  type WaterHeight,
} from './sailing'

/** A light the water module can reflect. Structurally its `Reflector`. */
export type BoatReflector = {
  x: number
  z: number
  y: number
  color: string
  intensity: number
}

export type BoatsProps = {
  /** 0 day, 1 night. Required. This component never reads a clock. */
  night: number
  /**
   * Lanes the boats follow, in world metres: ordered [x, z] polylines.
   *
   * A polyline that closes on itself is run as a loop. An open one is run as a
   * one-way circuit — out along one side, a hairpin, back along the other —
   * never as a shuttle, so two boats on the same leg are always overtaking.
   */
  routes: readonly Route[]
  /** How many passenger LAUNCHES. The cruise vessel is extra. Default 12. */
  count?: number
  /**
   * The SWELL, measured from still water -- `waterHeightAt` from the water
   * module, or anything with its shape. The still-water level itself is added
   * on top (see `level`), so this is the wave and not the world height.
   *
   * Omitted, the fleet floats on `surfaceHeightAt` from `../water/datum`, which
   * is the live surface including its level, its night amplitude and its shore
   * damping -- the same surface the shader draws. That is the better default
   * and the one to use.
   */
  waterHeightAt?: WaterHeight
  /**
   * World y of still water. Defaults to whatever the water module published.
   *
   * THIS IS NOT COSMETIC. The water mesh is drawn at its level and the wave
   * model is measured from zero, so a fleet that floats on the raw wave sits
   * `level` metres off the surface. With the scene's level of 0.06 the hulls
   * were 6 cm UNDER an opaque, depth-writing water surface, which put every
   * wake quad (drawn 3 cm above the hull's waterline) beneath it: the entire
   * wake -- Kelvin arms, stern wash, lantern streak -- was invisible, and
   * nothing in the type system could notice.
   */
  level?: number
  /** Same fleet on every reload for a given seed. Default 20261231. */
  seed?: number
  /**
   * Metres each side of the centreline a one-way circuit runs, so out and
   * return traffic pass `2 x` this apart. One figure for every lane, or an
   * array with one per lane. Default 5.
   *
   * THIS MUST BE HONEST ABOUT THE WATER: half the navigable width, less a beam.
   * Pass an array, because the water is not one width — the reach under the
   * Rainbow Bridge is a 14-18 m canal while the basin beyond is 200 m across,
   * and one figure is either too wide for the canal or pointlessly narrow for
   * the basin.
   *
   * In a channel under about 22 m wide, two boats meeting pass closer than one
   * hull length. That is a fact about the channel, not something this module
   * can fix.
   *
   * The circuit on an OPEN lane reaches this far PAST each end of the polyline,
   * because the turn has to go somewhere: draw such a lane to stop that far
   * short of a bank, a bridge pier or the jetty.
   */
  laneHalfWidth?: number | readonly number[]
  /**
   * Headroom over a RESTRICTED lane, metres above still water. Defaults to the
   * bridge module's own figure.
   *
   * Which lanes are restricted is measured, not declared: any lane passing
   * within `clearanceReach` of a published obstruction gets that obstruction's
   * real headroom in world metres, and every other lane gets open sky. Pass
   * `restrictedLanes` to override the measurement.
   */
  clearance?: number
  /**
   * How near a published obstruction a lane has to pass to be treated as going
   * under it, metres. Default 40 — comfortably over the Rainbow Bridge's 25.9 m
   * span and nowhere near the open-water lanes, which stand 200 m off.
   */
  clearanceReach?: number
  /**
   * Which lanes are restricted, by index, overriding the measurement above.
   * For a scene with no bridge mounted, or a layout where the derivation is
   * wrong. `[]` declares every lane open sky.
   */
  restrictedLanes?: readonly number[]
  /**
   * Which lane the cruise vessel runs on, by index.
   *
   * Omitted, she takes the WIDEST unrestricted lane whose circuit she can
   * actually turn in (see `pickCruiseLane`), and if there is no such lane she
   * is not placed and the console says which of the two reasons it was. Pass
   * -1 to leave her off the water entirely.
   *
   * SHE WANTS A LANE OF HER OWN. She will share one and the traffic rules cope
   * — a launch astern of her holds a 32 m gap rather than its own 15 — but a
   * 26 m ship and a 6 m launch on one racetrack is not what the water should
   * look like. See the report in composition.ts for the lane to give her.
   */
  cruiseLane?: number
  /**
   * Register each craft as a moving music emitter. Default true.
   *
   * The mix is muted until the visitor asks for sound, so this costs nothing
   * audible until they do; it is on by default because the client asked for
   * boats with music and a boat whose music has to be switched on in code is a
   * boat without music.
   */
  music?: boolean
  /**
   * Draw a warm streak under each boat standing in for its reflection.
   *
   * Defaults to OFF, because the lanterns are registered with the water module
   * (see `publishReflectors`) and it reflects them properly. Turn it on only
   * when the water is not reflecting them, or every lantern is drawn twice.
   */
  reflectionStreaks?: boolean
  /**
   * Offer the fleet's lanterns to the water module to reflect. Default true.
   *
   * The water is mounted as a flat sibling of this component, so there is no
   * prop path between them; the registry in `../water/datum` is that path.
   */
  publishReflectors?: boolean
  /**
   * Called each frame with the fleet's lanterns, in world metres. The array and
   * the objects in it are REUSED between frames: read them immediately, never
   * keep a reference.
   */
  onReflectors?: (lights: readonly BoatReflector[]) => void
}

/* ------------------------------------------------------------------ *
 * Shared, built once
 * ------------------------------------------------------------------ */

/**
 * Frames to wait for the obstruction registry to fill before building the
 * fleet. See the header: the bridge publishes its soffit from a frame callback
 * that is subscribed after this one, so frame 0 cannot see it.
 */
const SETTLE_FRAMES = 4

/** Wake quads: a unit square in the XZ plane, so scale is (width, _, length). */
function wakeQuad(): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setAttribute(
    'position',
    new BufferAttribute(
      // prettier-ignore
      new Float32Array([
        -0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5,
        -0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5,
      ]),
      3,
    ),
  )
  geometry.setAttribute(
    'normal',
    new BufferAttribute(
      new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
      3,
    ),
  )
  return geometry
}

/**
 * A soft round sprite for the bulbs, drawn once into a 64 px canvas rather than
 * shipped as a file. A square point reads as a stuck pixel; a round one reads
 * as a lamp.
 */
let bulbSprite: Texture | null = null
function bulbTexture(): Texture | null {
  if (bulbSprite) return bulbSprite
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  gradient.addColorStop(0, 'rgba(255,255,255,1)')
  gradient.addColorStop(0.25, 'rgba(255,240,205,0.92)')
  gradient.addColorStop(0.55, 'rgba(255,196,110,0.32)')
  gradient.addColorStop(1, 'rgba(255,170,80,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 64, 64)
  bulbSprite = new CanvasTexture(canvas)
  return bulbSprite
}

/** Per-boat paint: pale and high-value, so the multiply never darkens a hull. */
const HULL_TINTS = ['#ffffff', '#cfe6f2', '#ffe2c6', '#d7f0d8', '#f6d7e2', '#e6dcf5'] as const
/** Clothing, for the same reason: tints, not dyes. */
const SHIRT_TINTS = [
  '#ffffff',
  '#ffd9c2',
  '#cfe0ff',
  '#ffe9a8',
  '#d6f2d8',
  '#f3cfe0',
  '#cfefe9',
] as const
/** Lantern warmth. Real bulbs on these boats run amber to near white. */
const BULB_TINTS = ['#ffd68a', '#ffe3ae', '#ffc870', '#fff0cc'] as const

/** Kelvin wake arms diverge at about 19.5 degrees from the track. */
const WAKE_SPREAD = Math.tan((19.5 * Math.PI) / 180)

/** Wake instances per boat: two arms per sample, stern wash, lantern streak. */
const WAKE_PER_BOAT = TRAIL_SAMPLES * 2 + 2

/** A stable hash of two small integers — no RNG state to thread about. */
function hash2(a: number, b: number, salt: number): number {
  const h = Math.sin(a * 12.9898 + b * 78.233 + salt) * 43758.5453
  return h - Math.floor(h)
}

/** Where a class's fares sit and where its lamps hang, resolved once. */
type ClassRig = {
  readonly craft: CraftClass
  readonly seats: readonly (readonly [number, number, number])[]
  readonly bulbs: readonly (readonly [number, number, number])[]
}

function rigFor(craft: CraftClass): ClassRig {
  return { craft, seats: seatsOf(craft), bulbs: lampsOf(craft) }
}

/**
 * Headroom over each lane, world metres above still water.
 *
 * Measured off the obstruction registry, not declared: an obstruction within
 * `reach` of a lane's centreline is over that lane. With NOTHING published the
 * answer is `fallback` for every lane, which is fail-closed — the cruise
 * vessel then has nowhere to go and says so, rather than being routed at a
 * bridge this module could not see.
 */
function laneHeadroom(
  routes: readonly Route[],
  stillWater: number,
  reach: number,
  fallback: number,
): number[] {
  const out = routes.map(() => Infinity)
  let any = false
  eachObstruction((obstruction) => {
    any = true
    for (let i = 0; i < routes.length; i++) {
      const route = routes[i]
      let near = Infinity
      for (let k = 0; k < route.length - 1; k++) {
        near = Math.min(
          near,
          pointToSegment(
            obstruction.x,
            obstruction.z,
            route[k][0],
            route[k][1],
            route[k + 1][0],
            route[k + 1][1],
          ),
        )
      }
      if (near <= reach) {
        out[i] = Math.min(out[i], obstruction.soffitY - stillWater)
      }
    }
  })
  if (!any) return routes.map(() => fallback)
  return out
}

/** Point-to-segment distance in the XZ plane. */
function pointToSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax
  const dz = bz - az
  const len2 = dx * dx + dz * dz
  const t =
    len2 > 1e-9 ? Math.min(Math.max(((px - ax) * dx + (pz - az) * dz) / len2, 0), 1) : 0
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t))
}

/* ------------------------------------------------------------------ *
 * The component
 * ------------------------------------------------------------------ */

export default function Boats({
  night,
  routes,
  count = 12,
  waterHeightAt,
  level,
  seed = 20261231,
  laneHalfWidth = DEFAULT_LANE_HALF_WIDTH,
  clearance = DEFAULT_NAVIGATION_CLEARANCE,
  clearanceReach = 40,
  restrictedLanes,
  cruiseLane,
  music = true,
  reflectionStreaks = false,
  publishReflectors = true,
  onReflectors,
}: BoatsProps) {
  const people = useRef<InstancedMesh>(null)
  const bulbs = useRef<Points>(null)
  const wake = useRef<InstancedMesh>(null)
  /** One hull mesh per class, keyed by class id. */
  const hulls = useRef<Map<string, InstancedMesh>>(new Map())

  /**
   * One merged geometry per class. Built for every class whether or not it is
   * afloat: it is a few thousand triangles each, it is built once, and the
   * alternative is rebuilding when the fleet lands in state.
   */
  const bodies = useMemo(() => {
    const out = new Map<string, BufferGeometry>()
    for (const craft of CRAFT_CLASSES) out.set(craft.id, buildBoatBody(craft))
    return out
  }, [])
  const rigs = useMemo(() => {
    const out = new Map<string, ClassRig>()
    for (const craft of CRAFT_CLASSES) out.set(craft.id, rigFor(craft))
    return out
  }, [])
  const personGeometry = useMemo(() => buildPassenger(), [])
  const quadGeometry = useMemo(() => wakeQuad(), [])
  const sprite = useMemo(() => bulbTexture(), [])

  useEffect(
    () => () => {
      for (const geometry of bodies.values()) geometry.dispose()
      personGeometry.dispose()
      quadGeometry.dispose()
    },
    [bodies, personGeometry, quadGeometry],
  )

  /**
   * WORLD height of the water under a point -- the thing every hull, every wake
   * quad and every lantern is placed against.
   *
   * With no `waterHeightAt` this is the water module's own live surface, level
   * and night amplitude and shore damping included. With one, it is that swell
   * plus the still-water level, read from the datum when no `level` was passed
   * so the fleet tracks the water even if the scene re-levels it.
   */
  const surfaceAt = useMemo<WaterHeight>(() => {
    if (!waterHeightAt) return surfaceHeightAt
    if (level !== undefined) {
      return (x, z, t) => level + waterHeightAt(x, z, t) + seaSwellAt(x, z, t)
    }
    // + the open-water sea swell, which the bare lagoon model does not know
    // about but the water mesh draws: without it hulls sink into the crests.
    return (x, z, t) => waterDatum().level + waterHeightAt(x, z, t) + seaSwellAt(x, z, t)
  }, [waterHeightAt, level])

  /* --- the fleet, built once the obstructions have landed ---------------- */
  const [built, setBuilt] = useState<BuiltFleet | null>(null)
  const settle = useRef(0)
  useEffect(() => {
    // Any change to the layout re-opens every question this build answers.
    setBuilt(null)
    settle.current = 0
  }, [routes, count, seed, laneHalfWidth, clearance, clearanceReach, restrictedLanes, cruiseLane])

  const fleet = built?.fleet ?? null
  const boatCount = fleet?.boats.length ?? 0

  /** Per-class instance slots, and the base index of each boat's seats/bulbs. */
  const layout = useMemo(() => {
    const byClass = new Map<string, number[]>()
    const seatBase: number[] = []
    const bulbBase: number[] = []
    let seats = 0
    let lamps = 0
    if (fleet) {
      for (let b = 0; b < fleet.boats.length; b++) {
        const boat = fleet.boats[b]
        const list = byClass.get(boat.craft.id)
        if (list) list.push(b)
        else byClass.set(boat.craft.id, [b])
        const rig = rigs.get(boat.craft.id)
        seatBase.push(seats)
        bulbBase.push(lamps)
        seats += rig ? rig.seats.length : 0
        lamps += rig ? rig.bulbs.length : 0
      }
    }
    return { byClass, seatBase, bulbBase, seats, lamps }
  }, [fleet, rigs])

  /* --- things that should fail loudly, not quietly ---------------------- */
  useEffect(() => {
    if (!built) return
    if (boatCount === 0) {
      console.warn('[Boats] no usable routes — the fleet is not rendered.')
    }
    for (const note of built.notes) console.warn(`[Boats] ${note}`)
    for (const craft of CRAFT_CLASSES) {
      const geometry = bodies.get(craft.id)
      if (!geometry || triangleCount(geometry) < 1) {
        console.error(
          `[Boats] the ${craft.label} merged to nothing. Check boatModel.merge().`,
        )
      }
    }
  }, [built, boatCount, bodies])

  /**
   * Seat transforms, local to the hull and fixed per boat: who sits where, how
   * far each leans, which way each is looking. Built once so a passenger does
   * not twitch between frames, and from a hash so the same seed always loads
   * the same boatload of people on every machine.
   */
  const seatLocals = useMemo(() => {
    const out: Matrix4[] = []
    if (!fleet) return out
    const euler = new Euler()
    const quaternion = new Quaternion()
    const scale = new Vector3(1, 1, 1)
    const position = new Vector3()
    const nowhere = new Vector3(0, 0, 0)
    for (const boat of fleet.boats) {
      const rig = rigs.get(boat.craft.id)
      if (!rig) continue
      const filled = seatsFilled(boat.passengers, rig.seats.length)
      for (let s = 0; s < rig.seats.length; s++) {
        const matrix = new Matrix4()
        if (s >= filled) {
          matrix.compose(nowhere, new Quaternion(), nowhere)
          out.push(matrix)
          continue
        }
        const r = hash2(boat.index, s, 0)
        const offset = rig.seats[s]
        euler.set(0, (r - 0.5) * 0.7, 0)
        quaternion.setFromEuler(euler)
        position.set(
          offset[0] + (r - 0.5) * 0.08,
          offset[1],
          offset[2] + (r - 0.5) * 0.12,
        )
        scale.setScalar(0.93 + r * 0.14)
        matrix.compose(position, quaternion, scale)
        out.push(matrix)
      }
    }
    return out
  }, [fleet, rigs])

  /* --- per-instance colours, written once ------------------------------- */
  useEffect(() => {
    const peopleMesh = people.current
    if (!fleet || !peopleMesh || boatCount === 0) return
    const colour = new Color()
    for (const [id, slots] of layout.byClass) {
      const hullMesh = hulls.current.get(id)
      if (!hullMesh) continue
      for (let i = 0; i < slots.length; i++) {
        const boat = fleet.boats[slots[i]]
        colour.set(
          HULL_TINTS[Math.floor(boat.tint * HULL_TINTS.length) % HULL_TINTS.length],
        )
        hullMesh.setColorAt(i, colour)
      }
      if (hullMesh.instanceColor) hullMesh.instanceColor.needsUpdate = true
    }
    for (let b = 0; b < boatCount; b++) {
      const boat = fleet.boats[b]
      const rig = rigs.get(boat.craft.id)
      if (!rig) continue
      for (let s = 0; s < rig.seats.length; s++) {
        const r = hash2(boat.index, s, 7.31)
        colour.set(SHIRT_TINTS[Math.floor(r * SHIRT_TINTS.length) % SHIRT_TINTS.length])
        peopleMesh.setColorAt(layout.seatBase[b] + s, colour)
      }
    }
    if (peopleMesh.instanceColor) peopleMesh.instanceColor.needsUpdate = true
  }, [fleet, boatCount, layout, rigs])

  /* --- bulb colours, written once into the Points colour attribute ------- */
  const bulbColors = useMemo(() => {
    const array = new Float32Array(Math.max(layout.lamps, 1) * 3)
    if (!fleet) return array
    const colour = new Color()
    for (let b = 0; b < fleet.boats.length; b++) {
      const boat = fleet.boats[b]
      const rig = rigs.get(boat.craft.id)
      if (!rig) continue
      for (let i = 0; i < rig.bulbs.length; i++) {
        const r = hash2(boat.index, i, 2.17)
        colour.set(BULB_TINTS[Math.floor(r * BULB_TINTS.length) % BULB_TINTS.length])
        const at = (layout.bulbBase[b] + i) * 3
        array[at] = colour.r
        array[at + 1] = colour.g
        array[at + 2] = colour.b
      }
    }
    return array
  }, [fleet, layout, rigs])

  const bulbPositions = useMemo(
    () => new Float32Array(Math.max(layout.lamps, 1) * 3),
    [layout.lamps],
  )

  /**
   * The fleet's lanterns, in world metres, reused every frame. Handed to the
   * water module through the registry and to the caller through
   * `onReflectors`; both read them inside their own frame callback.
   */
  const reflectors = useMemo(() => {
    const out: BoatReflector[] = []
    for (let b = 0; b < boatCount; b++) {
      out.push({ x: 0, z: 0, y: 1.5, color: '#ffd68a', intensity: 1 })
    }
    return out
  }, [boatCount])

  useEffect(() => {
    if (!publishReflectors || boatCount === 0) return
    registerReflectors('boats', reflectors)
    return () => releaseReflectors('boats')
  }, [publishReflectors, reflectors, boatCount])

  /* --- the music, as moving emitters ------------------------------------ */
  /*
   * One emitter per craft, mutated in place every frame. The engine diffs on
   * `key`, so the keys are per BOAT and stable for the life of the fleet: a key
   * that changed would stop and restart the voice, which is audible as a click
   * every frame rather than as a boat going past.
   *
   * `gain` is the trim, not the volume: a bigger boat carries a bigger rig, and
   * a boat lying at the jetty with its fares getting off is the one you hear
   * best because it is the one that is not under way.
   */
  const movers = useMemo(() => {
    const out: MovingEmitter[] = []
    if (!fleet) return out
    for (const boat of fleet.boats) {
      out.push({
        key: `boat-${boat.index}`,
        sourceId: 'boat_music',
        x: boat.x,
        z: boat.z,
        vx: 0,
        vz: 0,
        gain: boat.craft.id === CRUISE.id ? 1 : 0.55 + 0.06 * boat.craft.seats,
      })
    }
    return out
  }, [fleet])

  useEffect(() => {
    if (!music || movers.length === 0) return
    registerMovers('boats', movers)
    return () => releaseMovers('boats')
  }, [music, movers])

  /* --- scratch, so the frame loop allocates nothing ---------------------- */
  const scratch = useMemo(
    () => ({
      boatMatrix: new Matrix4(),
      seatMatrix: new Matrix4(),
      wakeMatrix: new Matrix4(),
      position: new Vector3(),
      quaternion: new Quaternion(),
      euler: new Euler(0, 0, 0, 'YXZ'),
      scale: new Vector3(1, 1, 1),
      bulb: new Vector3(),
      sample: { x: 0, z: 0, heading: 0, age: 0 } as TrailSample,
      next: { x: 0, z: 0, heading: 0, age: 0 } as TrailSample,
      colour: new Color(),
    }),
    [],
  )

  /* --- night ------------------------------------------------------------ */
  useEffect(() => {
    for (const hullMesh of hulls.current.values()) {
      const material = hullMesh.material as MeshStandardMaterial | undefined
      // A small warm lift, so the shaded side of a hull never resolves to black.
      if (material) material.emissiveIntensity = 0.06 + 0.22 * night
    }
    const peopleMaterial = people.current?.material as MeshStandardMaterial | undefined
    if (peopleMaterial) peopleMaterial.emissiveIntensity = 0.08 + 0.26 * night
    const bulbMaterial = bulbs.current?.material as PointsMaterial | undefined
    if (bulbMaterial) {
      // By day the globes are just glass; after dark they are the boat.
      bulbMaterial.opacity = 0.12 + 0.88 * night
      bulbMaterial.size = 0.26 + 0.2 * night
    }
  }, [night, boatCount])

  /* --- the air-draft check, in WORLD metres ------------------------------
   *
   * It used to compare an air draft against a clearance NUMBER the bridge
   * module exports -- its soffit height measured from its own local origin.
   * That is only the true clearance if the bridge is mounted exactly at the
   * waterline, and it was not: the scene mounted it at y = 0 with the water at
   * 0.06, so the figure being checked was 6 cm optimistic and no assertion
   * could see it. The bridge now publishes the WORLD y of its lowest member,
   * so the check is soffit-against-roof in the frame both things are actually
   * drawn in, and a mis-mounted bridge fails the same assertion as an
   * over-tall boat.
   */
  const checked = useRef(false)
  useEffect(() => {
    checked.current = false
  }, [clearance, level, boatCount])

  useFrame((state, delta) => {
    /* --- build the fleet, once the registries have filled ---------------- */
    if (!built) {
      settle.current++
      if (settle.current < SETTLE_FRAMES) return
      const still = level ?? waterDatum().level
      const planned = planFleet({
        routes,
        laneHalfWidth,
        routeClearance: restrictedLanes
          ? routes.map((_, i) => (restrictedLanes.includes(i) ? clearance : Infinity))
          : laneHeadroom(routes, still, clearanceReach, clearance),
        launches: Math.max(0, Math.floor(count)),
        seed,
        berths: allBerths(),
        cruiseLane,
      })
      setBuilt({ fleet: planned.fleet, notes: planned.notes })
      return
    }

    if (!fleet || boatCount === 0) return
    const peopleMesh = people.current
    const bulbMesh = bulbs.current
    const wakeMesh = wake.current
    if (!peopleMesh || !bulbMesh || !wakeMesh) return

    const height = surfaceAt
    stepFleet(fleet, delta, height)

    if (!checked.current) {
      checked.current = true
      const still = level ?? waterDatum().level
      const obstruction = lowestObstruction()
      const soffitY = obstruction ? obstruction.soffitY : still + clearance
      const where = obstruction ? obstruction.label : 'the declared clearance'
      // Only craft that actually run under something are checked against it.
      // Checking the cruise vessel here would fail every time and say nothing:
      // she is barred from the channel, which is the real guarantee.
      for (const craft of CRAFT_CLASSES) {
        if (!craft.channelCapable) continue
        const afloat = fleet.boats.some((boat) => boat.craft.id === craft.id)
        if (!afloat) continue
        const roofY = still + airDraftOf(craft)
        const margin = soffitY - roofY
        if (margin < 0) {
          console.error(
            `[Boats] the ${craft.label} does not fit under ${where}: roof reaches y ` +
              `${roofY.toFixed(3)} (still water ${still.toFixed(3)} + air draft ` +
              `${airDraftOf(craft).toFixed(3)}) against a soffit at y ${soffitY.toFixed(3)} — ` +
              `${(-margin * 100).toFixed(1)} cm of interference. Lower the canopy in craft.ts, ` +
              `raise the soffit, or mount one of the two at the same water level as the other.`,
          )
        } else if (margin < 0.06) {
          console.warn(
            `[Boats] the ${craft.label} has only ${(margin * 100).toFixed(1)} cm under ${where} ` +
              `(roof y ${roofY.toFixed(3)}, soffit y ${soffitY.toFixed(3)}). That is inside the ` +
              `swell's own 20.2 cm peak, so a crest at the wrong moment will clip.`,
          )
        }
      }
    }

    const s = scratch
    const cameraX = state.camera.position.x
    const cameraZ = state.camera.position.z

    for (const [id, slots] of layout.byClass) {
      const hullMesh = hulls.current.get(id)
      const rig = rigs.get(id)
      if (!hullMesh || !rig) continue
      const craft = rig.craft

      for (let i = 0; i < slots.length; i++) {
        const b = slots[i]
        const boat = fleet.boats[b]

        /* --- hull ------------------------------------------------------- */
        // 'YXZ' so the Euler composes as yaw, then pitch, then roll in the
        // boat's OWN frame. Any other order rolls the hull about world axes
        // and a turning boat visibly skews.
        s.euler.set(boat.pitch, boat.heading, boat.roll, 'YXZ')
        s.quaternion.setFromEuler(s.euler)
        s.position.set(boat.x, boat.y, boat.z)
        s.scale.setScalar(1)
        s.boatMatrix.compose(s.position, s.quaternion, s.scale)
        hullMesh.setMatrixAt(i, s.boatMatrix)

        /* --- passengers -------------------------------------------------- */
        for (let seat = 0; seat < rig.seats.length; seat++) {
          const slot = layout.seatBase[b] + seat
          s.seatMatrix.multiplyMatrices(s.boatMatrix, seatLocals[slot])
          peopleMesh.setMatrixAt(slot, s.seatMatrix)
        }

        /* --- bulbs -------------------------------------------------------- */
        for (let k = 0; k < rig.bulbs.length; k++) {
          const offset = rig.bulbs[k]
          s.bulb.set(offset[0], offset[1], offset[2]).applyMatrix4(s.boatMatrix)
          const at = (layout.bulbBase[b] + k) * 3
          bulbPositions[at] = s.bulb.x
          bulbPositions[at + 1] = s.bulb.y
          bulbPositions[at + 2] = s.bulb.z
        }

        {
          // World metres, including the water's own level, because `boat.y` is
          // the world height of the hull's waterline and not the raw wave.
          const reflector = reflectors[b]
          reflector.x = boat.x
          reflector.z = boat.z
          reflector.y = craft.canopy + boat.y
          // The cruise vessel throws a far bigger pool of light than a launch,
          // and the water's reflector pool has no idea how big a boat is.
          reflector.intensity =
            (0.5 + 0.5 * night) * (craft.id === CRUISE.id ? 2.2 : 1)
        }

        if (music && b < movers.length) {
          const mover = movers[b]
          mover.x = boat.x
          mover.z = boat.z
          mover.vx = Math.sin(boat.heading) * boat.speed
          mover.vz = Math.cos(boat.heading) * boat.speed
        }

        /* --- wake ---------------------------------------------------------- */
        const trail = fleet.trails[b]
        const wakeBase = b * WAKE_PER_BOAT
        const way = Math.min(boat.speed / craft.cruiseLow, 1)
        // A 26 m hull pushes a great deal more water than a 6 m one, and a wake
        // drawn to one scale makes the cruise vessel look like a model.
        const sizeFactor = craft.beam / 2.5
        let back = 0
        for (let k = 0; k < TRAIL_SAMPLES; k++) {
          const armA = wakeBase + k * 2
          const armB = armA + 1
          const have = trailSample(trail, k, s.sample)
          const haveNext = trailSample(trail, k + 1, s.next)
          if (!have || !haveNext) {
            zeroInstance(wakeMesh, armA, s)
            zeroInstance(wakeMesh, armB, s)
            continue
          }
          const run = Math.hypot(s.next.x - s.sample.x, s.next.z - s.sample.z)
          back += run
          // The arms leave the track at the Kelvin angle, and the foam line
          // broadens and dims as it is left behind.
          const spread = back * WAKE_SPREAD
          const fade = Math.max(1 - k / (TRAIL_SAMPLES - 1), 0) ** 1.4
          const bright = fade * (0.16 + 0.5 * night) * way
          const width = (0.34 + back * 0.05) * sizeFactor
          const length = Math.max(run * 1.35, 0.8)
          // Left of the sample's heading: (cos h, -sin h).
          const leftX = Math.cos(s.sample.heading)
          const leftZ = -Math.sin(s.sample.heading)
          const y = height(s.sample.x, s.sample.z, fleet.time) + 0.03
          s.colour.setRGB(bright, bright * 0.97, bright * 0.92)
          s.euler.set(0, s.sample.heading, 0, 'YXZ')
          s.quaternion.setFromEuler(s.euler)
          s.scale.set(width, 1, length)
          for (let arm = 0; arm < 2; arm++) {
            const sign = arm === 0 ? 1 : -1
            s.position.set(
              s.sample.x + leftX * spread * sign * sizeFactor,
              y,
              s.sample.z + leftZ * spread * sign * sizeFactor,
            )
            s.wakeMatrix.compose(s.position, s.quaternion, s.scale)
            wakeMesh.setMatrixAt(arm === 0 ? armA : armB, s.wakeMatrix)
            wakeMesh.setColorAt(arm === 0 ? armA : armB, s.colour)
          }
        }

        /* --- stern wash: the disturbed patch right behind the transom ------- */
        {
          const slot = wakeBase + TRAIL_SAMPLES * 2
          const wash = (0.2 + 0.55 * night) * way
          const sternX = boat.x - Math.sin(boat.heading) * (craft.length * 0.5 + 1.4)
          const sternZ = boat.z - Math.cos(boat.heading) * (craft.length * 0.5 + 1.4)
          s.position.set(sternX, height(sternX, sternZ, fleet.time) + 0.035, sternZ)
          s.euler.set(0, boat.heading, 0, 'YXZ')
          s.quaternion.setFromEuler(s.euler)
          s.scale.set(craft.beam * 0.95, 1, 3.2 * sizeFactor)
          s.wakeMatrix.compose(s.position, s.quaternion, s.scale)
          wakeMesh.setMatrixAt(slot, s.wakeMatrix)
          s.colour.setRGB(wash, wash * 0.96, wash * 0.9)
          wakeMesh.setColorAt(slot, s.colour)
        }

        /* --- the lantern streak, standing in for a reflection ---------------- */
        // A reflection runs from the light towards the eye, so this one does too.
        {
          const slot = wakeBase + TRAIL_SAMPLES * 2 + 1
          const dx = cameraX - boat.x
          const dz = cameraZ - boat.z
          const range = Math.hypot(dx, dz)
          if (!reflectionStreaks || night < 0.04 || range < 2) {
            zeroInstance(wakeMesh, slot, s)
          } else {
            const reach = Math.min(8 + range * 0.22, 34) * sizeFactor
            const mid = reach * 0.5
            const x = boat.x + (dx / range) * mid
            const z = boat.z + (dz / range) * mid
            s.position.set(x, height(x, z, fleet.time) + 0.025, z)
            s.euler.set(0, Math.atan2(dx, dz), 0, 'YXZ')
            s.quaternion.setFromEuler(s.euler)
            s.scale.set(craft.beam * 0.8, 1, reach)
            s.wakeMatrix.compose(s.position, s.quaternion, s.scale)
            wakeMesh.setMatrixAt(slot, s.wakeMatrix)
            const warm = 0.3 * night
            s.colour.setRGB(warm, warm * 0.74, warm * 0.4)
            wakeMesh.setColorAt(slot, s.colour)
          }
        }
      }

      hullMesh.instanceMatrix.needsUpdate = true
    }

    peopleMesh.instanceMatrix.needsUpdate = true
    wakeMesh.instanceMatrix.needsUpdate = true
    if (wakeMesh.instanceColor) wakeMesh.instanceColor.needsUpdate = true
    bulbMesh.geometry.getAttribute('position').needsUpdate = true

    if (onReflectors) onReflectors(reflectors)
  })

  if (!fleet || boatCount === 0) return null

  return (
    <group name="canary-boats">
      {[...layout.byClass].map(([id, slots]) => {
        const geometry = bodies.get(id)
        if (!geometry) return null
        return (
          <instancedMesh
            key={id}
            ref={(mesh) => {
              if (mesh) hulls.current.set(id, mesh)
              else hulls.current.delete(id)
            }}
            args={[geometry, undefined, slots.length]}
            frustumCulled={false}
          >
            <meshStandardMaterial
              vertexColors
              roughness={0.74}
              metalness={0.04}
              emissive="#422f16"
              emissiveIntensity={0.06 + 0.22 * night}
            />
          </instancedMesh>
        )
      })}

      <instancedMesh
        ref={people}
        args={[personGeometry, undefined, Math.max(layout.seats, 1)]}
        frustumCulled={false}
      >
        <meshStandardMaterial
          vertexColors
          roughness={0.9}
          metalness={0}
          emissive="#3a2a18"
          emissiveIntensity={0.08 + 0.26 * night}
        />
      </instancedMesh>

      <points ref={bulbs} frustumCulled={false}>
        <bufferGeometry>
          <bufferAttribute
            attach="attributes-position"
            args={[bulbPositions, 3]}
            usage={DynamicDrawUsage}
          />
          <bufferAttribute attach="attributes-color" args={[bulbColors, 3]} />
        </bufferGeometry>
        <pointsMaterial
          vertexColors
          transparent
          depthWrite={false}
          sizeAttenuation
          blending={AdditiveBlending}
          toneMapped={false}
          map={sprite ?? null}
          size={0.26 + 0.2 * night}
          opacity={0.12 + 0.88 * night}
        />
      </points>

      <instancedMesh
        ref={wake}
        args={[quadGeometry, undefined, boatCount * WAKE_PER_BOAT]}
        frustumCulled={false}
      >
        <meshBasicMaterial
          vertexColors
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
          toneMapped={false}
          opacity={0.85}
        />
      </instancedMesh>
    </group>
  )
}

/* ------------------------------------------------------------------ *
 * Frame-loop helpers
 * ------------------------------------------------------------------ */

type Scratch = {
  wakeMatrix: Matrix4
  position: Vector3
  quaternion: Quaternion
  scale: Vector3
  colour: Color
}

/** Parks an instance out of sight at zero scale, without allocating. */
function zeroInstance(mesh: InstancedMesh, slot: number, s: Scratch): void {
  s.position.set(0, -1000, 0)
  s.quaternion.identity()
  s.scale.setScalar(0)
  s.wakeMatrix.compose(s.position, s.quaternion, s.scale)
  mesh.setMatrixAt(slot, s.wakeMatrix)
  s.colour.setRGB(0, 0, 0)
  mesh.setColorAt(slot, s.colour)
}

/**
 * The real budget, measured off the merged buffers rather than counted by hand,
 * so the number in the header cannot drift away from the geometry.
 *
 * `launches` is the number of passenger launches; the cruise vessel is counted
 * separately because there is one of her and she is a tenth of the triangles.
 */
export function boatsBudget(
  launches = 12,
  cruises = 1,
): {
  drawCalls: number
  triangles: number
  airDraft: number
  perClass: { id: string; triangles: number; airDraft: number }[]
} {
  const person = buildPassenger()
  const personTriangles = triangleCount(person)
  person.dispose()

  const perClass: { id: string; triangles: number; airDraft: number }[] = []
  let triangles = 0
  for (const craft of CRAFT_CLASSES) {
    const body = buildBoatBody(craft)
    const hull = triangleCount(body)
    body.dispose()
    perClass.push({ id: craft.id, triangles: hull, airDraft: airDraftOf(craft) })
    const copies =
      craft.id === CRUISE.id ? cruises : Math.ceil(launches / (CRAFT_CLASSES.length - 1))
    triangles += hull * copies + personTriangles * craft.seats * copies
  }
  triangles += WAKE_PER_BOAT * 2 * (launches + cruises)

  return {
    // Four fixed calls plus one hull mesh per class afloat.
    drawCalls: 3 + CRAFT_CLASSES.length,
    triangles: Math.round(triangles),
    airDraft: MAX_AIR_DRAFT,
    perClass,
  }
}
