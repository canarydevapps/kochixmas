/**
 * The luxury boats moored at the jetty (`yachtSite.LUXURY_BOATS`): the 18 m
 * white flybridge yacht at the show berth, a 15 m flybridge across the head's
 * end and a 10 m sport yacht in the forecourt pocket.
 *
 * `main`, `modern` and `sport` stay at their berths and buoys, bobbing on
 * their lines (owner: boats move only "to pick and drop"; no roaming the open
 * sea). The flybridge and the cruiser run the boat trips (`marine/trips`,
 * posed by `BoatTrips`). A posed boat holds her waterline; one at rest bobs
 * on her lines.
 *
 * THREE draw calls for all of them: body, glass and lights, each ONE skinned
 * mesh holding every boat. Each boat's vertices are bound to its own bone, so
 * the three bob independently on the shared swell while the GPU draws them in
 * one go. No lights, no shadow casting, no per-frame allocation, and night only
 * moves material uniforms (emissive intensity, colour), never a define -- so
 * nothing recompiles at dusk. Mounted by `JettyPier`, so the game and the
 * aerial map (which both mount the pier) draw the same boats.
 */

import { useFrame } from '@react-three/fiber'
import { memo, useEffect, useMemo } from 'react'
import {
  AdditiveBlending,
  Bone,
  Box3,
  BufferGeometry,
  Group,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Skeleton,
  SkinnedMesh,
  Sphere,
  Vector3,
  type Material,
} from 'three'
import { surfaceHeightAt, surfaceSlopeAt, waterDatum } from '../water/datum'
import { tripClock } from '../trips/frameClock'
import { buildLuxuryFleetGeometry, luxuryGateTravel } from './yachtGeometry'
import { LUXURY_BOATS, YACHT_WATERLINE_Y, luxuryBoatPose, posedTrim } from './yachtSite'

export type LuxuryYachtProps = {
  /** 0 by day, 1 at night. */
  night: number
  /** Turn the swell bob off (a still copy). Defaults to on. */
  bob?: boolean
}

type Mats = { body: MeshStandardMaterial; glass: MeshStandardMaterial; lights: MeshBasicMaterial }

/* Shared across mounts: the game and the map never hold two sets. */
let shared: Mats | null = null

function materials(): Mats {
  shared ??= {
    body: new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.32,
      metalness: 0.1,
      emissive: '#1c2533',
      emissiveIntensity: 0.05,
    }),
    glass: new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.1,
      metalness: 0.4,
      emissive: '#ffc173',
      emissiveIntensity: 0,
    }),
    lights: new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  }
  return shared
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

/** A world-space sphere and box around every hull, for culling (set, not computed). */
function fleetBounds(): { sphere: Sphere; box: Box3 } {
  const box = new Box3()
  for (const b of LUXURY_BOATS) {
    const r = b.length / 2 + 2
    box.expandByPoint(new Vector3(b.centre[0] - r, YACHT_WATERLINE_Y - b.draught - 0.5, b.centre[1] - r))
    box.expandByPoint(new Vector3(b.centre[0] + r, YACHT_WATERLINE_Y + b.airDraft + 0.5, b.centre[1] + r))
  }
  return { sphere: box.getBoundingSphere(new Sphere()), box }
}

function LuxuryYacht({ night, bob = true }: LuxuryYachtProps) {
  const mats = useMemo(() => materials(), [])
  const rig = useMemo(() => {
    const built = buildLuxuryFleetGeometry()
    const root = new Group()
    root.name = 'canary-luxury-yachts'
    const bones = LUXURY_BOATS.map((b) => {
      const bone = new Bone()
      bone.name = `canary-luxury-${b.id}`
      bone.rotation.order = 'YXZ'
      bone.position.set(b.centre[0], YACHT_WATERLINE_Y, b.centre[1])
      bone.rotation.set(0, b.yaw, 0)
      root.add(bone)
      return bone
    })
    // Fenders and lines: a child bone per boat, scaled to nothing while she
    // is away from her berth (see `setLuxuryBoatPose`).
    const lineBones = bones.map((bone) => {
      const child = new Bone()
      child.name = `${bone.name}-lines`
      bone.add(child)
      return child
    })
    // Her boarding gates, port and starboard: a child bone each, moved
    // (stepped out, slid along) while she lies alongside with them open.
    const gateBones = (['port', 'stbd'] as const).map((side) =>
      bones.map((bone) => {
        const child = new Bone()
        child.name = `${bone.name}-gate-${side}`
        bone.add(child)
        return child
      }),
    )
    const travel = LUXURY_BOATS.map((b) => luxuryGateTravel(b.id))
    // Bind pose is the identity: the geometry is already in each boat's local
    // frame, so a vertex lands at its bone's world matrix times itself.
    const all = [...bones, ...lineBones, ...gateBones[0], ...gateBones[1]]
    const skeleton = new Skeleton(all, all.map(() => new Matrix4()))
    const bounds = fleetBounds()
    const mesh = (geometry: BufferGeometry, material: Material, name: string) => {
      const m = new SkinnedMesh(geometry, material)
      m.name = name
      m.bind(skeleton, new Matrix4())
      m.boundingSphere = bounds.sphere.clone()
      m.boundingBox = bounds.box.clone()
      root.add(m)
      return m
    }
    const body = mesh(built.body, mats.body, 'canary-luxury-body')
    const glass = mesh(built.glass, mats.glass, 'canary-luxury-glass')
    const lights = mesh(built.lights, mats.lights, 'canary-luxury-lights')
    body.receiveShadow = true
    lights.renderOrder = 2
    return { root, bones, lineBones, gateBones, travel, skeleton, built, lights, meshes: [body, glass, lights] }
  }, [mats])

  useEffect(
    () => () => {
      rig.built.body.dispose()
      rig.built.glass.dispose()
      rig.built.lights.dispose()
      rig.skeleton.dispose()
    },
    [rig],
  )

  useEffect(() => {
    mats.body.emissiveIntensity = 0.05 + 0.3 * night
    // Cabin windows lit from inside after dark; plain tinted glass by day.
    mats.glass.emissiveIntensity = 1.0 * night
    // Additive accents: black (invisible) by day, glowing at night.
    mats.lights.color.setScalar(1.15 * night)
    rig.lights.visible = night > 0.02
  }, [mats, rig, night])

  const trim = useMemo(() => ({ pitch: 0, roll: 0 }), [])
  // Priority -1: after the trips pose the boats (-2), before the rider and
  // the lens are carried with them (0), all at the frame's one boat time.
  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    const boatTime = tripClock()
    const level = waterDatum().level
    let away = false
    for (let i = 0; i < LUXURY_BOATS.length; i++) {
      const b = LUXURY_BOATS[i]
      const bone = rig.bones[i]
      const pose = luxuryBoatPose(b.id)
      if (!pose && !bob) continue
      const x = pose ? pose.x : b.centre[0]
      const z = pose ? pose.z : b.centre[1]
      const yaw = pose ? pose.yaw : b.yaw
      if (pose) away = true
      rig.lineBones[i].scale.setScalar(!pose || pose.moored ? 1 : 1e-4)
      // The gates: open on the side she lies alongside, by the timetable.
      const open = pose?.gate ?? 0
      for (let g = 0; g < 2; g += 1) {
        const side = g === 0 ? 1 : -1
        const k = pose && pose.gateSide === side ? open : 0
        const gb = rig.gateBones[g][i]
        // Out first (the first third), then along.
        const outK = Math.min(1, k * 3)
        const alongK = Math.max(0, (k - 0.3) / 0.7)
        gb.position.set(side * rig.travel[i].out * outK, 0, rig.travel[i].slide * alongK)
      }
      bone.position.x = x
      bone.position.z = z
      bone.rotation.y = yaw
      // Swell relative to still water, so an unpublished datum (level 0) can
      // never lift a hull 2.4 m out of the water.
      // Sailed by the trips module, people ride her sun deck at a fixed height
      // over still water (`trips/ride.ts`): so she holds her waterline (no
      // heave for their feet to sink into or float over) and only a quarter of
      // her berth roll and pitch, which on the fly deck, 3.6 m up, is about a
      // centimetre of sway: under way, not rigid, never sliding under them.
      if (pose) {
        bone.position.y = pose.y !== undefined ? pose.y : YACHT_WATERLINE_Y
      } else {
        const swell = surfaceHeightAt(x, z, t) - level
        bone.position.y = YACHT_WATERLINE_Y + clamp(swell * 0.7, -b.bob.heave, b.bob.heave)
      }
      if (pose) {
        // Sailed (or lying at the trips' berth): the slow sway of `posedTrim`
        // on the frame's boat time, the very function the rider's deck
        // height follows (`trips/tripBoats` deckLift) -- never the swell,
        // which shook her against the people on her deck at speed.
        posedTrim(b, boatTime, trim)
        bone.rotation.x = trim.pitch
        bone.rotation.z = trim.roll
        continue
      }
      const slope = surfaceSlopeAt(x, z, t)
      const fx = Math.sin(yaw)
      const fz = Math.cos(yaw)
      // Slope along the bow and towards port (port = (fz, -fx) in world).
      const along = slope[0] * fx + slope[1] * fz
      const port = slope[0] * fz - slope[1] * fx
      // YXZ: x pitches (positive dips the bow), z rolls (positive lifts port).
      bone.rotation.x = clamp(-along * 0.3, -b.bob.pitch, b.bob.pitch)
      bone.rotation.z = clamp(port * 0.3, -b.bob.roll, b.bob.roll) + Math.sin(t * 0.55 + b.phase) * b.bob.roll * 0.35
    }
    // The culling bounds cover the berths only; a boat out on a trip must not
    // be culled with them.
    for (const m of rig.meshes) m.frustumCulled = !away
  }, -1)

  return <primitive object={rig.root} />
}

export default memo(LuxuryYacht)
