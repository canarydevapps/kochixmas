/**
 * Police barricades, traffic cones and "no parking" signs at the entries to the
 * barricaded grounds.
 *
 * FINDING THE ENTRIES FROM THE DATA
 * The layout file has no gate nodes, so the gates are inferred: the zone
 * outline is walked at a fixed step and, wherever a way comes close to it, the
 * closest point along that stretch is taken as an entry. Walkways count too —
 * those are precisely the ways the crowd pours in through, so they are the ones
 * the police actually fence. Entries closer together than `GATE_SPACING`
 * collapse into one, so a road running along the fence cannot produce a hundred
 * gates.
 *
 * Each gate gets a line of steel barricades, a fan of cones, and usually a
 * no-parking plate. All three are instanced: three draw calls for every piece
 * of street furniture in the world.
 */

import { useEffect, useMemo } from 'react'
import {
  Color,
  CylinderGeometry,
  DynamicDrawUsage,
  InstancedMesh,
  MeshStandardMaterial,
  Object3D,
} from 'three'
import { createRng } from '../layout'
import type { LayoutRoad, Zone } from './roadNetwork'
import { primitives } from './vehicleModels'

export type BarricadeProp = {
  kind: 'barrier' | 'cone' | 'sign'
  x: number
  z: number
  /** Facing, radians; a barrier's rail runs across this direction. */
  yaw: number
}

/** The outline is sampled this often when looking for gates, metres. */
const OUTLINE_STEP = 8
/** A way has to come this close to the fence to count as an entry, metres. */
const GATE_REACH = 18
/** Two gates nearer than this are the same gate, metres. */
const GATE_SPACING = 46

/* ------------------------------------------------------------------ *
 * Gate detection
 * ------------------------------------------------------------------ */

function nearestWayDistance(
  x: number,
  z: number,
  roads: readonly LayoutRoad[],
  limit: number,
): number {
  let best = limit
  for (const road of roads) {
    for (let i = 1; i < road.points.length; i++) {
      const ax = road.points[i - 1][0]
      const az = road.points[i - 1][1]
      const bx = road.points[i][0]
      const bz = road.points[i][1]
      // Cheap reject before the real segment distance.
      if (Math.abs(ax - x) > limit && Math.abs(bx - x) > limit) continue
      if (Math.abs(az - z) > limit && Math.abs(bz - z) > limit) continue
      const dx = bx - ax
      const dz = bz - az
      const lengthSquared = dx * dx + dz * dz
      let t = lengthSquared > 0 ? ((x - ax) * dx + (z - az) * dz) / lengthSquared : 0
      t = t < 0 ? 0 : t > 1 ? 1 : t
      const d = Math.hypot(x - (ax + t * dx), z - (az + t * dz))
      if (d < best) best = d
    }
  }
  return best
}

type Gate = { x: number; z: number; normalX: number; normalZ: number }

/** Walk a zone outline and return the points where a way reaches it. */
function findGates(zone: Zone, roads: readonly LayoutRoad[]): Gate[] {
  const outline = zone.outline
  const samples: (Gate & { distance: number })[] = []

  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const ax = outline[j][0]
    const az = outline[j][1]
    const bx = outline[i][0]
    const bz = outline[i][1]
    const edgeLength = Math.hypot(bx - ax, bz - az)
    if (edgeLength < 1) continue
    const steps = Math.max(1, Math.round(edgeLength / OUTLINE_STEP))
    const dirX = (bx - ax) / edgeLength
    const dirZ = (bz - az) / edgeLength
    for (let step = 0; step <= steps; step++) {
      const t = step / steps
      const x = ax + (bx - ax) * t
      const z = az + (bz - az) * t
      const distance = nearestWayDistance(x, z, roads, GATE_REACH)
      if (distance >= GATE_REACH) continue
      // Outward normal: take the perpendicular that points away from the centre.
      let normalX = dirZ
      let normalZ = -dirX
      if ((zone.x - x) * normalX + (zone.z - z) * normalZ > 0) {
        normalX = -normalX
        normalZ = -normalZ
      }
      samples.push({ x, z, normalX, normalZ, distance })
    }
  }

  // Keep the closest sample in each cluster: that is the mouth of the gate.
  samples.sort((a, b) => a.distance - b.distance)
  const gates: Gate[] = []
  for (const sample of samples) {
    let tooClose = false
    for (const gate of gates) {
      if (Math.hypot(gate.x - sample.x, gate.z - sample.z) < GATE_SPACING) {
        tooClose = true
        break
      }
    }
    if (!tooClose) {
      gates.push({ x: sample.x, z: sample.z, normalX: sample.normalX, normalZ: sample.normalZ })
    }
  }
  return gates
}

/**
 * Barricades, cones and signs for every barricaded zone. Pass the FULL road
 * list, pedestrian ways included: those are the entries the crowd uses, so they
 * are the ones that get fenced.
 */
export function buildBarricades(
  roads: readonly LayoutRoad[],
  zones: readonly Zone[],
  seed: number,
): BarricadeProp[] {
  const rng = createRng(seed)
  const props: BarricadeProp[] = []
  const usable = roads.filter((road) => road.points.length > 1)

  for (const zone of zones) {
    for (const gate of findGates(zone, usable)) {
      // Furniture is set out `pad` metres outside the fence line.
      const baseX = gate.x + gate.normalX * zone.pad
      const baseZ = gate.z + gate.normalZ * zone.pad
      const yaw = Math.atan2(gate.normalX, gate.normalZ)
      // Along the fence, perpendicular to the outward normal.
      const alongX = gate.normalZ
      const alongZ = -gate.normalX

      // Two or three barricades wide, leaving the gap a constable stands in.
      const barriers = 2 + (rng() < 0.45 ? 1 : 0)
      const span = barriers * 2.1
      for (let i = 0; i < barriers; i++) {
        const offset = (i - (barriers - 1) / 2) * 2.1
        props.push({
          kind: 'barrier',
          x: baseX + alongX * offset,
          z: baseZ + alongZ * offset,
          // Barricades are never set out perfectly square.
          yaw: yaw + (rng() - 0.5) * 0.14,
        })
      }

      // Cones fanned out in front, splaying away from the barricade line.
      const cones = 3 + Math.floor(rng() * 4)
      for (let i = 0; i < cones; i++) {
        const t = cones > 1 ? i / (cones - 1) - 0.5 : 0
        const lateral = t * (span + 3.4)
        const forward = 1.4 + Math.abs(t) * 2.6 + rng() * 0.5
        props.push({
          kind: 'cone',
          x: baseX + alongX * lateral + gate.normalX * forward,
          z: baseZ + alongZ * lateral + gate.normalZ * forward,
          yaw: rng() * Math.PI * 2,
        })
      }

      // A no-parking plate on most gates, its face turned to the street.
      if (rng() < 0.75) {
        const side = rng() < 0.5 ? 1 : -1
        props.push({
          kind: 'sign',
          x: baseX + alongX * side * (span * 0.5 + 2.2) + gate.normalX * 1.1,
          z: baseZ + alongZ * side * (span * 0.5 + 2.2) + gate.normalZ * 1.1,
          yaw: yaw + (rng() - 0.5) * 0.5,
        })
      }
    }
  }
  return props
}

/* ------------------------------------------------------------------ *
 * Geometry
 * ------------------------------------------------------------------ */

const STEEL = '#b9bfc6'
const BAND = '#f2f4f6'
const POLICE_BLUE = '#2a4a86'

const { box, tube, place, merge } = primitives

/** Kerala police steel barricade: A-frame legs, three rails, painted bands. */
function createBarrierGeometry() {
  const width = 2.0
  return merge([
    // Uprights, splayed into an A-frame so it stands up on its own.
    tube(0.035, 1.12, STEEL, width * 0.5, 0.56, 0.22, 0.2),
    tube(0.035, 1.12, STEEL, width * 0.5, 0.56, -0.22, -0.2),
    tube(0.035, 1.12, STEEL, -width * 0.5, 0.56, 0.22, 0.2),
    tube(0.035, 1.12, STEEL, -width * 0.5, 0.56, -0.22, -0.2),
    // Rails.
    tube(0.03, width, STEEL, 0, 1.06, 0, 0, 0, Math.PI / 2),
    tube(0.028, width, STEEL, 0, 0.74, 0, 0, 0, Math.PI / 2),
    tube(0.028, width, STEEL, 0, 0.42, 0, 0, 0, Math.PI / 2),
    // Painted warning bands, plus the police-blue board across the middle.
    box(0.34, 0.08, 0.075, BAND, -0.62, 1.06, 0),
    box(0.34, 0.08, 0.075, BAND, 0.62, 1.06, 0),
    box(1.12, 0.3, 0.04, POLICE_BLUE, 0, 0.9, 0.02),
    box(0.78, 0.06, 0.05, BAND, 0, 0.95, 0.045),
    box(0.6, 0.05, 0.05, BAND, 0, 0.84, 0.045),
    // Feet.
    box(0.08, 0.05, 0.6, STEEL, width * 0.5, 0.03, 0),
    box(0.08, 0.05, 0.6, STEEL, -width * 0.5, 0.03, 0),
  ])
}

/** Traffic cone, orange with a reflective collar. */
function createConeGeometry() {
  return merge([
    box(0.34, 0.035, 0.34, '#d8521f', 0, 0.02, 0),
    place(new CylinderGeometry(0.035, 0.14, 0.52, 8, 1), '#e7622a', 0, 0.3, 0),
    place(new CylinderGeometry(0.1, 0.115, 0.1, 8, 1), BAND, 0, 0.32, 0),
  ])
}

/** Round "no parking" plate on a pole: blue disc, red ring, red bar, facing +z. */
function createSignGeometry() {
  return merge([
    tube(0.035, 2.1, '#8d949c', 0, 1.05, 0),
    place(new CylinderGeometry(0.34, 0.34, 0.035, 14, 1), '#1f3f7a', 0, 2.1, 0, Math.PI / 2),
    place(new CylinderGeometry(0.34, 0.34, 0.02, 14, 1), '#c0282d', 0, 2.1, 0.03, Math.PI / 2),
    place(new CylinderGeometry(0.29, 0.29, 0.02, 14, 1), '#1f3f7a', 0, 2.1, 0.04, Math.PI / 2),
    box(0.56, 0.08, 0.02, '#c0282d', 0, 2.1, 0.055, 0, 0, Math.PI / 4),
    // The small board underneath, as these signs always carry.
    box(0.44, 0.16, 0.025, '#f2f4f6', 0, 1.64, 0.01),
  ])
}

export type BarricadesProps = {
  items: readonly BarricadeProp[]
  /** 0 = daylight, 1 = night; street furniture is retroreflective. */
  night: number
}

export default function Barricades({ items, night }: BarricadesProps) {
  const built = useMemo(() => {
    const geometries = {
      barrier: createBarrierGeometry(),
      cone: createConeGeometry(),
      sign: createSignGeometry(),
    }
    const material = new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.6,
      metalness: 0.15,
      flatShading: true,
      emissive: new Color('#ffffff'),
      emissiveIntensity: 0,
    })

    const dummy = new Object3D()
    const kinds: BarricadeProp['kind'][] = ['barrier', 'cone', 'sign']
    const meshes = kinds.map((kind) => {
      const total = items.reduce((sum, item) => (item.kind === kind ? sum + 1 : sum), 0)
      const mesh = new InstancedMesh(geometries[kind], material, Math.max(1, total))
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      // Barricades are scattered across the whole peninsula, so a single
      // bounding sphere would never cull usefully anyway.
      mesh.frustumCulled = false
      let index = 0
      for (const item of items) {
        if (item.kind !== kind) continue
        dummy.position.set(item.x, 0, item.z)
        dummy.rotation.set(0, item.yaw, 0)
        dummy.updateMatrix()
        mesh.setMatrixAt(index++, dummy.matrix)
      }
      mesh.count = index
      mesh.instanceMatrix.needsUpdate = true
      return mesh
    })
    return { material, geometries, meshes }
  }, [items])

  useEffect(
    () => () => {
      built.material.dispose()
      for (const geometry of Object.values(built.geometries)) geometry.dispose()
      for (const mesh of built.meshes) mesh.dispose()
    },
    [built],
  )

  // Retroreflective steel and plastic catch every headlight; a faint uniform
  // emissive is a cheaper lie than any extra three.js light would be.
  built.material.emissiveIntensity = 0.06 * night

  return (
    <group>
      {built.meshes.map((mesh, index) => (
        <primitive key={index} object={mesh} />
      ))}
    </group>
  )
}
