/**
 * BOAT TRIPS, in the scene: the timber landing at the Pappanji (F7), the two
 * trip yachts sailed to their timetable, and the "Board" / "Get off" prompts.
 *
 * DRAW CALLS: 2 (the merged timber, the painted sign). No lights, no per-frame
 * allocation. Per frame: one yacht pose (a binary search on a sampled course)
 * handed to the yacht module, and the aboard prompt moved to the player.
 *
 * The ferries need nothing here: the fleet module sails them on the same clock.
 * Riding either boat is `ride.ts`, through the nav the scene wraps with
 * `withBoatRides`.
 */

import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { CanvasTexture, DoubleSide, SRGBColorSpace, type Mesh, type MeshStandardMaterial } from 'three'
import { registerInteraction } from '../../interact/registry'
import { setLuxuryBoatPose, TRIP_BOAT_ID, type LuxuryBoatPose } from '../yacht/yachtSite'
import { buildLandingGeometry, landingSignCanvas } from './landingGeometry'
import { LANDING_SIGN } from './landingSite'
import { activeRideNav, tickTripClock, tripClock } from './runtime'
import { aboardLabel, boardingPlaces, placePrompt, YACHT_TRIPS, type TripPose } from './tripBoats'

type BoatTripsProps = {
  /** 0 by day, 1 by night. */
  night: number
  /** False on the aerial map: draw the landing, drive nothing. */
  live?: boolean
}

export default function BoatTrips({ night, live = true }: BoatTripsProps) {
  const geometry = useMemo(() => buildLandingGeometry(), [])
  const board = useMemo(() => {
    const canvas = landingSignCanvas()
    if (!canvas) return null
    const texture = new CanvasTexture(canvas)
    texture.colorSpace = SRGBColorSpace
    return texture
  }, [])
  useEffect(
    () => () => {
      geometry.dispose()
      board?.dispose()
    },
    [geometry, board],
  )

  const structureRef = useRef<Mesh>(null)
  const signRef = useRef<Mesh>(null)
  useEffect(() => {
    const s = structureRef.current?.material as MeshStandardMaterial | undefined
    if (s) s.emissiveIntensity = 0.1 + 0.34 * night
    const g = signRef.current?.material as MeshStandardMaterial | undefined
    if (g) g.emissiveIntensity = 0.08 + 0.5 * night
  }, [night])

  /* --- the yachts, sailed to their timetable --- */
  const yachtPose = useMemo<TripPose>(() => ({ x: 0, z: 0, yaw: 0, docked: -1, heading: 0 }), [])
  const handed = useMemo<LuxuryBoatPose[]>(() => YACHT_TRIPS.map(() => ({ x: 0, z: 0, yaw: 0 })), [])
  const aboardSpot = useRef<{ x: number; z: number } | null>(null)

  useFrame((state, delta) => {
    // The frame's ONE boat time (`./frameClock`): the hulls drawn here, the
    // rider the controller carries and its lens all read this same number.
    tickTripClock(state.clock.elapsedTime, delta)
    if (!live) return
    const now = tripClock()
    YACHT_TRIPS.forEach((yacht, i) => {
      const id = yacht.luxuryId ?? TRIP_BOAT_ID
      yacht.poseAt(now, yachtPose)
      // ALWAYS posed, at the jetty too: a boat left to bob on the swell at
      // her berth heaved 10 cm under a rider who stands at a fixed height.
      // Her mooring lines show only where they were drawn to reach: the
      // flybridge, at her own berth.
      const h = handed[i]
      h.x = yachtPose.x
      h.z = yachtPose.z
      h.yaw = yachtPose.yaw
      h.moored = yachtPose.docked === 0 && id === TRIP_BOAT_ID
      // Her boarding gates, on the side she lies alongside (port at the
      // jetty, starboard at the landing: `tripBoats` stops' `side`).
      h.gate = yacht.gateAt ? yacht.gateAt(now) : 0
      h.gateSide = yachtPose.docked >= 0 ? yacht.stops[yachtPose.docked].side : 1
      setLuxuryBoatPose(id, h)
    })
    const ride = activeRideNav()?.ride
    const spot = aboardSpot.current
    if (spot && ride) {
      spot.x = ride.wx
      spot.z = ride.wz
    }
    // -2: before the yachts' renderer (`LuxuryYacht`, -1) and every default
    // (0) callback -- the controller among them -- so she is drawn at THIS
    // frame's pose, at the same boat time the ride carries the rider and the
    // lens by: never a frame (or a few milliseconds) away from them.
  }, -2)

  // Hand them back to their berths when the trips go away.
  useEffect(() => {
    if (!live) return
    return () => {
      for (const yacht of YACHT_TRIPS) setLuxuryBoatPose(yacht.luxuryId ?? TRIP_BOAT_ID, null)
    }
  }, [live])

  /* --- the prompts --- */
  useEffect(() => {
    if (!live) return
    const offs: (() => void)[] = []
    const scratch: TripPose = { x: 0, z: 0, yaw: 0, docked: -1, heading: 0 }

    for (const place of boardingPlaces()) {
      offs.push(
        registerInteraction({
          id: `boat-trip-${place.id}`,
          x: place.x,
          z: place.z,
          radius: place.radius,
          segment: place.segment,
          priority: 2,
          enabled: () => !activeRideNav()?.ride.boat,
          label: () => placePrompt(place, tripClock(), scratch).label,
          onUse: () => {
            const nav = activeRideNav()
            if (!nav) return
            const { boat } = placePrompt(place, tripClock(), scratch)
            if (boat) nav.board(boat)
          },
        }),
      )
    }

    // Aboard: one prompt that rides along with the player.
    const aboard = {
      id: 'boat-trip-aboard',
      x: 0,
      z: 0,
      radius: 2,
      priority: 5,
      enabled: () => Boolean(activeRideNav()?.ride.boat),
      label: () => {
        const nav = activeRideNav()
        const boat = nav?.ride.boat
        if (!nav || !boat) return ''
        const now = tripClock()
        return aboardLabel(boat, boat.poseAt(now, scratch), now)
      },
      onUse: () => {
        activeRideNav()?.getOff()
      },
    }
    aboardSpot.current = aboard
    offs.push(registerInteraction(aboard))
    return () => {
      aboardSpot.current = null
      for (const off of offs) off()
    }
  }, [live])

  return (
    <group name="canary-boat-landing">
      <mesh ref={structureRef} geometry={geometry} receiveShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.86}
          metalness={0.02}
          emissive="#54401f"
          emissiveIntensity={0.1 + 0.34 * night}
        />
      </mesh>
      <mesh
        ref={signRef}
        position={[
          LANDING_SIGN.x + Math.sin(LANDING_SIGN.yaw) * 0.01,
          LANDING_SIGN.y,
          LANDING_SIGN.z + Math.cos(LANDING_SIGN.yaw) * 0.01,
        ]}
        rotation={[0, LANDING_SIGN.yaw, 0]}
      >
        <planeGeometry args={[LANDING_SIGN.width, LANDING_SIGN.height]} />
        <meshStandardMaterial
          map={board}
          side={DoubleSide}
          transparent={false}
          roughness={0.7}
          toneMapped={false}
          emissive="#ffd98a"
          emissiveIntensity={0.08 + 0.5 * night}
          emissiveMap={board}
        />
      </mesh>
    </group>
  )
}
