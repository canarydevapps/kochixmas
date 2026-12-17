/**
 * The passenger-boat fleet on the Marine Drive backwaters.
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
 * DRAW-CALL BUDGET: 4, constant, whatever `count` is
 *
 *   1. hulls       — one InstancedMesh. Hull, canopy, fittings and the boatman
 *                    are merged into a single geometry, tinted per boat.
 *   2. passengers  — one InstancedMesh, six seats a boat, unfilled seats parked
 *                    at zero scale.
 *   3. bulbs       — one Points system for every canopy lamp in the fleet.
 *   4. wake        — one InstancedMesh of flat quads: two Kelvin arms per wake
 *                    sample, the stern wash, and the lantern streak.
 *
 * NO three.js LIGHTS. The scene's light budget is spent, so the boats are lit
 * by additive bulb sprites, by vertex colours painted as though a warm bulb
 * falls on them, and by a small emissive lift on the materials at night.
 *
 * Triangles: see BOATS_BUDGET at the foot of this file, which is measured off
 * the real merged buffers rather than counted by hand.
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
import { useEffect, useMemo, useRef } from 'react'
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
import { DEFAULT_NAVIGATION_CLEARANCE } from '../bridge'
import {
  lowestObstruction,
  registerReflectors,
  releaseReflectors,
  surfaceHeightAt,
  waterDatum,
} from '../water/datum'
import {
  AIR_DRAFT,
  BULB_OFFSETS,
  SEAT_OFFSETS,
  buildBoatBody,
  buildPassenger,
  seatsFilled,
  triangleCount,
} from './boatModel'
import {
  BOAT,
  DEFAULT_LANE_HALF_WIDTH,
  TRAIL_SAMPLES,
  createFleet,
  diagnoseLanes,
  prepareLanes,
  resolveLanes,
  stepFleet,
  trailSample,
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
  /** How many boats. Default 12. */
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
   * Lowest obstruction over the water, metres above still water. Checked
   * against the fleet's worst-case air draft on mount; a boat that would not
   * fit is reported rather than quietly scraping the soffit. Defaults to the
   * bridge module's own figure.
   */
  clearance?: number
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
  reflectionStreaks = false,
  publishReflectors = true,
  onReflectors,
}: BoatsProps) {
  const hulls = useRef<InstancedMesh>(null)
  const people = useRef<InstancedMesh>(null)
  const bulbs = useRef<Points>(null)
  const wake = useRef<InstancedMesh>(null)

  const bodyGeometry = useMemo(() => buildBoatBody(), [])
  const personGeometry = useMemo(() => buildPassenger(), [])
  const quadGeometry = useMemo(() => wakeQuad(), [])
  const sprite = useMemo(() => bulbTexture(), [])

  useEffect(
    () => () => {
      bodyGeometry.dispose()
      personGeometry.dispose()
      quadGeometry.dispose()
    },
    [bodyGeometry, personGeometry, quadGeometry],
  )

  const { fleet, rejected, notes } = useMemo(() => {
    const prepared = prepareLanes(routes)
    // Settle the lanes before laying a fleet on them: two that overlap will
    // gridlock, and a gridlocked fleet is worse than a smaller one. See
    // `resolveLanes` — this is where half the composed fleet stopped parking
    // itself in open water.
    const resolved = resolveLanes(prepared.lanes, laneHalfWidth)
    const built = createFleet(
      resolved.lanes,
      Math.max(0, Math.floor(count)),
      seed,
      resolved.laneHalfWidth,
    )
    return {
      fleet: built,
      rejected: prepared.rejected,
      notes: [...resolved.notes, ...diagnoseLanes(resolved.lanes, built.laneHalfWidth)],
    }
  }, [routes, count, seed, laneHalfWidth])

  const boatCount = fleet.boats.length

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
      return (x, z, t) => level + waterHeightAt(x, z, t)
    }
    return (x, z, t) => waterDatum().level + waterHeightAt(x, z, t)
  }, [waterHeightAt, level])

  /* --- things that should fail loudly, not quietly ---------------------- */
  useEffect(() => {
    if (rejected > 0) {
      console.warn(
        `[Boats] ${rejected} route(s) rejected: fewer than two distinct points, or under 2 m long.`,
      )
    }
    if (boatCount === 0) {
      console.warn('[Boats] no usable routes — the fleet is not rendered.')
    }
    for (const note of notes) console.warn(`[Boats] ${note}`)
    if (triangleCount(bodyGeometry) < 1) {
      console.error('[Boats] the hull merged to nothing. Check boatModel.merge().')
    }
  }, [rejected, boatCount, bodyGeometry, notes])

  /**
   * THE AIR-DRAFT CHECK, made in WORLD metres on the first frame.
   *
   * It used to compare `AIR_DRAFT` against a clearance NUMBER the bridge module
   * exports -- its soffit height measured from its own local origin. That is
   * only the true clearance if the bridge is mounted exactly at the waterline,
   * and it was not: the scene mounted it at y = 0 with the water at 0.06, so
   * the figure being checked was 6 cm optimistic and no assertion could see it.
   *
   * The bridge now publishes the WORLD y of its lowest member, so the check is
   * soffit-against-roof in the frame both things are actually drawn in, and a
   * mis-mounted bridge fails the same assertion as an over-tall boat. Run from
   * a frame callback rather than an effect because the bridge's own effect
   * ordering relative to this one is not something either module may assume.
   */
  const checked = useRef(false)
  useEffect(() => {
    checked.current = false
  }, [clearance, level, boatCount])

  /**
   * Seat transforms, local to the hull and fixed per boat: who sits where, how
   * far each leans, which way each is looking. Built once so a passenger does
   * not twitch between frames, and from a hash so the same seed always loads
   * the same boatload of people on every machine.
   */
  const seatLocals = useMemo(() => {
    const out: Matrix4[] = []
    const euler = new Euler()
    const quaternion = new Quaternion()
    const scale = new Vector3(1, 1, 1)
    const position = new Vector3()
    const nowhere = new Vector3(0, 0, 0)
    for (let b = 0; b < boatCount; b++) {
      const boat = fleet.boats[b]
      const filled = seatsFilled(boat.passengers)
      for (let s = 0; s < SEAT_OFFSETS.length; s++) {
        const matrix = new Matrix4()
        if (s >= filled) {
          matrix.compose(nowhere, new Quaternion(), nowhere)
          out.push(matrix)
          continue
        }
        const r = hash2(boat.index, s, 0)
        const offset = SEAT_OFFSETS[s]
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
  }, [fleet, boatCount])

  /* --- per-instance colours, written once ------------------------------- */
  useEffect(() => {
    const hullMesh = hulls.current
    const peopleMesh = people.current
    if (!hullMesh || !peopleMesh || boatCount === 0) return
    const colour = new Color()
    for (let b = 0; b < boatCount; b++) {
      const boat = fleet.boats[b]
      colour.set(
        HULL_TINTS[Math.floor(boat.tint * HULL_TINTS.length) % HULL_TINTS.length],
      )
      hullMesh.setColorAt(b, colour)
      for (let s = 0; s < SEAT_OFFSETS.length; s++) {
        const r = hash2(boat.index, s, 7.31)
        colour.set(SHIRT_TINTS[Math.floor(r * SHIRT_TINTS.length) % SHIRT_TINTS.length])
        peopleMesh.setColorAt(b * SEAT_OFFSETS.length + s, colour)
      }
    }
    if (hullMesh.instanceColor) hullMesh.instanceColor.needsUpdate = true
    if (peopleMesh.instanceColor) peopleMesh.instanceColor.needsUpdate = true
  }, [fleet, boatCount])

  /* --- bulb colours, written once into the Points colour attribute ------- */
  const bulbColors = useMemo(() => {
    const array = new Float32Array(boatCount * BULB_OFFSETS.length * 3)
    const colour = new Color()
    for (let b = 0; b < boatCount; b++) {
      for (let i = 0; i < BULB_OFFSETS.length; i++) {
        const r = hash2(fleet.boats[b].index, i, 2.17)
        colour.set(BULB_TINTS[Math.floor(r * BULB_TINTS.length) % BULB_TINTS.length])
        const at = (b * BULB_OFFSETS.length + i) * 3
        array[at] = colour.r
        array[at + 1] = colour.g
        array[at + 2] = colour.b
      }
    }
    return array
  }, [fleet, boatCount])

  const bulbPositions = useMemo(
    () => new Float32Array(boatCount * BULB_OFFSETS.length * 3),
    [boatCount],
  )

  /**
   * The fleet's lanterns, in world metres, reused every frame. Handed to the
   * water module through the registry and to the caller through
   * `onReflectors`; both read them inside their own frame callback.
   */
  const reflectors = useMemo(() => {
    const out: BoatReflector[] = []
    for (let b = 0; b < boatCount; b++) {
      out.push({ x: 0, z: 0, y: BOAT.canopy, color: '#ffd68a', intensity: 1 })
    }
    return out
  }, [boatCount])

  useEffect(() => {
    if (!publishReflectors || boatCount === 0) return
    registerReflectors('boats', reflectors)
    return () => releaseReflectors('boats')
  }, [publishReflectors, reflectors, boatCount])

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
    const hullMaterial = hulls.current?.material as MeshStandardMaterial | undefined
    if (hullMaterial) {
      // A small warm lift, so the shaded side of a hull never resolves to black.
      hullMaterial.emissiveIntensity = 0.06 + 0.22 * night
    }
    const peopleMaterial = people.current?.material as MeshStandardMaterial | undefined
    if (peopleMaterial) peopleMaterial.emissiveIntensity = 0.08 + 0.26 * night
    const bulbMaterial = bulbs.current?.material as PointsMaterial | undefined
    if (bulbMaterial) {
      // By day the globes are just glass; after dark they are the boat.
      bulbMaterial.opacity = 0.12 + 0.88 * night
      bulbMaterial.size = 0.26 + 0.2 * night
    }
  }, [night])

  useFrame((state, delta) => {
    if (boatCount === 0) return
    const hullMesh = hulls.current
    const peopleMesh = people.current
    const bulbMesh = bulbs.current
    const wakeMesh = wake.current
    if (!hullMesh || !peopleMesh || !bulbMesh || !wakeMesh) return

    const height = surfaceAt
    stepFleet(fleet, delta, height)

    if (!checked.current) {
      checked.current = true
      const still = level ?? waterDatum().level
      const roofY = still + AIR_DRAFT
      const obstruction = lowestObstruction()
      const soffitY = obstruction ? obstruction.soffitY : still + clearance
      const margin = soffitY - roofY
      const where = obstruction ? obstruction.label : 'the declared clearance'
      if (margin < 0) {
        console.error(
          `[Boats] the fleet does not fit under ${where}: roof reaches y ${roofY.toFixed(3)} ` +
            `(still water ${still.toFixed(3)} + air draft ${AIR_DRAFT.toFixed(3)}) against a ` +
            `soffit at y ${soffitY.toFixed(3)} — ${(-margin * 100).toFixed(1)} cm of ` +
            `interference. Lower BOAT.canopy, raise the soffit, or mount one of the two at ` +
            `the same water level as the other.`,
        )
      } else if (margin < 0.06) {
        console.warn(
          `[Boats] only ${(margin * 100).toFixed(1)} cm under ${where} (roof y ` +
            `${roofY.toFixed(3)}, soffit y ${soffitY.toFixed(3)}). That is inside the ` +
            `swell's own 20.2 cm peak, so a crest at the wrong moment will clip.`,
        )
      }
    }

    const s = scratch
    const seatStride = SEAT_OFFSETS.length
    const bulbStride = BULB_OFFSETS.length
    const cameraX = state.camera.position.x
    const cameraZ = state.camera.position.z

    for (let b = 0; b < boatCount; b++) {
      const boat = fleet.boats[b]

      /* --- hull --------------------------------------------------------- */
      // 'YXZ' so the Euler composes as yaw, then pitch, then roll in the boat's
      // OWN frame. Any other order rolls the hull about world axes and a
      // turning boat visibly skews.
      s.euler.set(boat.pitch, boat.heading, boat.roll, 'YXZ')
      s.quaternion.setFromEuler(s.euler)
      s.position.set(boat.x, boat.y, boat.z)
      s.scale.setScalar(1)
      s.boatMatrix.compose(s.position, s.quaternion, s.scale)
      hullMesh.setMatrixAt(b, s.boatMatrix)

      /* --- passengers ---------------------------------------------------- */
      for (let seat = 0; seat < seatStride; seat++) {
        const slot = b * seatStride + seat
        s.seatMatrix.multiplyMatrices(s.boatMatrix, seatLocals[slot])
        peopleMesh.setMatrixAt(slot, s.seatMatrix)
      }

      /* --- bulbs ---------------------------------------------------------- */
      for (let i = 0; i < bulbStride; i++) {
        const offset = BULB_OFFSETS[i]
        s.bulb.set(offset[0], offset[1], offset[2]).applyMatrix4(s.boatMatrix)
        const at = (b * bulbStride + i) * 3
        bulbPositions[at] = s.bulb.x
        bulbPositions[at + 1] = s.bulb.y
        bulbPositions[at + 2] = s.bulb.z
      }

      {
        // World metres, including the water's own level, because `boat.y` is
        // now the world height of the hull's waterline and not the raw wave.
        const reflector = reflectors[b]
        reflector.x = boat.x
        reflector.z = boat.z
        reflector.y = BOAT.canopy + boat.y
        reflector.intensity = 0.5 + 0.5 * night
      }

      /* --- wake ------------------------------------------------------------ */
      const trail = fleet.trails[b]
      const wakeBase = b * WAKE_PER_BOAT
      const way = Math.min(boat.speed / BOAT.cruiseLow, 1)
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
        const width = 0.34 + back * 0.05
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
            s.sample.x + leftX * spread * sign,
            y,
            s.sample.z + leftZ * spread * sign,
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
        const sternX = boat.x - Math.sin(boat.heading) * (BOAT.length * 0.5 + 1.4)
        const sternZ = boat.z - Math.cos(boat.heading) * (BOAT.length * 0.5 + 1.4)
        s.position.set(sternX, height(sternX, sternZ, fleet.time) + 0.035, sternZ)
        s.euler.set(0, boat.heading, 0, 'YXZ')
        s.quaternion.setFromEuler(s.euler)
        s.scale.set(BOAT.beam * 0.95, 1, 3.2)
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
          const reach = Math.min(8 + range * 0.22, 34)
          const mid = reach * 0.5
          const x = boat.x + (dx / range) * mid
          const z = boat.z + (dz / range) * mid
          s.position.set(x, height(x, z, fleet.time) + 0.025, z)
          s.euler.set(0, Math.atan2(dx, dz), 0, 'YXZ')
          s.quaternion.setFromEuler(s.euler)
          s.scale.set(BOAT.beam * 0.8, 1, reach)
          s.wakeMatrix.compose(s.position, s.quaternion, s.scale)
          wakeMesh.setMatrixAt(slot, s.wakeMatrix)
          const warm = 0.3 * night
          s.colour.setRGB(warm, warm * 0.74, warm * 0.4)
          wakeMesh.setColorAt(slot, s.colour)
        }
      }
    }

    hullMesh.instanceMatrix.needsUpdate = true
    peopleMesh.instanceMatrix.needsUpdate = true
    wakeMesh.instanceMatrix.needsUpdate = true
    if (wakeMesh.instanceColor) wakeMesh.instanceColor.needsUpdate = true
    bulbMesh.geometry.getAttribute('position').needsUpdate = true

    if (onReflectors) onReflectors(reflectors)
  })

  if (boatCount === 0) return null

  return (
    <group name="canary-boats">
      <instancedMesh
        ref={hulls}
        args={[bodyGeometry, undefined, boatCount]}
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

      <instancedMesh
        ref={people}
        args={[personGeometry, undefined, boatCount * SEAT_OFFSETS.length]}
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
 */
export function boatsBudget(count = 12): {
  drawCalls: number
  triangles: number
  airDraft: number
} {
  const body = buildBoatBody()
  const person = buildPassenger()
  const triangles =
    triangleCount(body) * count +
    triangleCount(person) * count * 4.5 +
    WAKE_PER_BOAT * 2 * count
  body.dispose()
  person.dispose()
  return { drawCalls: 4, triangles: Math.round(triangles), airDraft: AIR_DRAFT }
}
