import { Instance, Instances } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  type Group,
} from 'three'
import { createRng } from '../../layout'
import { FESTOON_POSTS, buildLighting, lampBrightness } from './Lighting'
import {
  BENCHES,
  EQUIPMENT,
  GATES,
  LAMPS,
  PALETTE,
  PARK,
  PARK_CENTRE,
  PATHS,
  type EquipmentPiece,
  type Vec3,
  coverPark,
  createPartList,
  faceTowards,
  isInsidePark,
  parkEastFenceAt,
} from './site'

/**
 * Everything in the park that is not play equipment: the paving, the lawn, the
 * rubber safety matting, the compound wall and railing, benches, bins, lamp
 * posts, ornamental planting — and the festoons and lamp glow from Lighting.
 *
 * DRAW CALLS: 10.
 *   1 ground (lawn, paths, mats — one merged, vertex-coloured plane set)
 *   1 masonry and timber (wall plinth, kerbs, bench frames and slats, bins)
 *   1 painted steel (railings, lamp posts, festoon posts, bin bodies)
 *   4 planting (shrubs, trunks, ashoka crowns, round crowns)
 *   1 festoon wire   1 bulbs + lenses   1 additive haze
 * The last three plus the shrubs switch off beyond 240 m, where they are
 * sub-pixel: that is the LOD.
 */

type Vec2 = readonly [number, number]

/** Beyond this the small stuff is smaller than a pixel on a phone. */
const DETAIL_RANGE = 240

/**
 * Sodium-lamp warmth. The park is allowed no real lights, so without this the
 * paving, wall and planting are lit by the scene's ambient alone and go to
 * near-black after dusk — a park nobody can see. This is the wash the 14 lamp
 * posts would throw if they were real: an emissive floor, no draw calls, no
 * lights, and it leaves the surface colours readable instead of flattening
 * them. Daylight is unaffected: it scales with `night`.
 */
const LAMP_WASH_COLOR = '#ffb070'

/**
 * A horizontal quad from four world (x, z) corners. Winding is corrected from
 * the shoelace area, so callers can list corners in whichever order reads best
 * and still get a surface that faces the sky.
 */
function flatQuad(corners: readonly Vec2[], y: number): BufferGeometry {
  let area = 0
  for (let i = 0; i < 4; i++) {
    const a = corners[i]
    const b = corners[(i + 1) % 4]
    area += a[0] * b[1] - b[0] * a[1]
  }
  // Positive shoelace area in (x, z) winds the triangle face downwards.
  const order = area > 0 ? [3, 2, 1, 0] : [0, 1, 2, 3]
  const p = order.map((index) => corners[index])

  const positions = new Float32Array(18)
  const normals = new Float32Array(18)
  const uvs = new Float32Array(12)
  const triangles = [p[0], p[1], p[2], p[0], p[2], p[3]]
  for (let i = 0; i < 6; i++) {
    positions[i * 3] = triangles[i][0]
    positions[i * 3 + 1] = y
    positions[i * 3 + 2] = triangles[i][1]
    normals[i * 3 + 1] = 1
    uvs[i * 2] = triangles[i][0] * 0.2
    uvs[i * 2 + 1] = triangles[i][1] * 0.2
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2))
  return geometry
}

/** A rectangle of given width centred on the line from `from` to `to`. */
function strip(from: Vec2, to: Vec2, width: number): Vec2[] {
  const dx = to[0] - from[0]
  const dz = to[1] - from[1]
  const length = Math.hypot(dx, dz) || 1
  const nx = (-dz / length) * (width / 2)
  const nz = (dx / length) * (width / 2)
  return [
    [from[0] + nx, from[1] + nz],
    [to[0] + nx, to[1] + nz],
    [to[0] - nx, to[1] - nz],
    [from[0] - nx, from[1] - nz],
  ]
}

/**
 * Local rectangle around an equipment piece, rotated into world corners.
 * `shift` slides it along the piece's local +x, which a slide needs: its chute
 * and run-out are all on one side of the tower.
 */
function pieceRect(
  piece: EquipmentPiece,
  length: number,
  width: number,
  shift = 0,
): Vec2[] {
  const cos = Math.cos(piece.yaw)
  const sin = Math.sin(piece.yaw)
  const half: Vec2[] = [
    [shift - length / 2, -width / 2],
    [shift + length / 2, -width / 2],
    [shift + length / 2, width / 2],
    [shift - length / 2, width / 2],
  ]
  return half.map(
    ([lx, lz]) =>
      [piece.x + lx * cos + lz * sin, piece.z - lx * sin + lz * cos] as Vec2,
  )
}

/** Shortest distance from a point to a line segment, in plan. */
function distanceToSegment(x: number, z: number, from: Vec2, to: Vec2): number {
  const dx = to[0] - from[0]
  const dz = to[1] - from[1]
  const lengthSquared = dx * dx + dz * dz
  if (lengthSquared === 0) return Math.hypot(x - from[0], z - from[1])
  let t = ((x - from[0]) * dx + (z - from[1]) * dz) / lengthSquared
  t = Math.min(1, Math.max(0, t))
  return Math.hypot(x - (from[0] + dx * t), z - (from[1] + dz * t))
}

/* ------------------------------------------------------------------ *
 * Hardscape builders
 * ------------------------------------------------------------------ */

type Parts = ReturnType<typeof createPartList>

/**
 * A run of compound wall: a low masonry plinth with tubular railing above it,
 * which is how every public park in Kochi is enclosed. `gaps` are distances
 * along the run where a gate interrupts it.
 */
function fenceRun(
  steel: Parts,
  masonry: Parts,
  from: Vec2,
  to: Vec2,
  gaps: readonly { at: number; width: number }[],
  rng: () => number,
): void {
  const dx = to[0] - from[0]
  const dz = to[1] - from[1]
  const length = Math.hypot(dx, dz)
  const heading = Math.atan2(dz, dx)
  const yaw = -heading
  const plinth = 0.45
  const railTop = 1.5

  const inGap = (distance: number) =>
    gaps.some((gap) => Math.abs(distance - gap.at) < gap.width / 2 + 0.25)

  // Plinth and rails in 2 m pieces, so a gate can simply skip a few.
  const pieceLength = 2
  const pieces = Math.ceil(length / pieceLength)
  for (let i = 0; i < pieces; i++) {
    const mid = (i + 0.5) * pieceLength
    if (mid > length || inGap(mid)) continue
    const t = mid / length
    const cx = from[0] + dx * t
    const cz = from[1] + dz * t

    masonry.add(new BoxGeometry(pieceLength, plinth, 0.22), PALETTE.concrete, {
      position: [cx, plinth / 2, cz],
      rotation: [0, yaw, 0],
      shade: 0.84 + rng() * 0.22,
    })
    for (const railY of [plinth + 0.45, railTop - 0.05]) {
      steel.add(new BoxGeometry(pieceLength, 0.05, 0.05), PALETTE.steelGreen, {
        position: [cx, railY, cz],
        rotation: [0, yaw, 0],
        shade: 0.82 + rng() * 0.2,
      })
    }
  }

  // Posts every 2.4 m, plus the balusters between them.
  const postPitch = 2.4
  const posts = Math.floor(length / postPitch)
  for (let i = 0; i <= posts; i++) {
    const distance = i * postPitch
    if (inGap(distance)) continue
    const t = distance / length
    const cx = from[0] + dx * t
    const cz = from[1] + dz * t
    steel.add(
      new CylinderGeometry(0.04, 0.045, railTop - plinth + 0.1, 6, 1),
      PALETTE.steelGreen,
      {
        position: [cx, plinth + (railTop - plinth) / 2, cz],
        shade: 0.85 + rng() * 0.2,
      },
    )
    // Three balusters per bay keeps it reading as railing, cheaply.
    for (let b = 1; b <= 3 && distance + postPitch <= length; b++) {
      const bt = (distance + (b * postPitch) / 4) / length
      if (inGap(distance + (b * postPitch) / 4)) continue
      steel.add(new BoxGeometry(0.035, railTop - plinth - 0.1, 0.035), PALETTE.steelGreen, {
        position: [from[0] + dx * bt, plinth + (railTop - plinth) / 2 - 0.05, from[1] + dz * bt],
        rotation: [0, yaw, 0],
        shade: 0.8 + rng() * 0.22,
      })
    }
  }

  // Gate piers.
  for (const gap of gaps) {
    for (const side of [-1, 1]) {
      const t = (gap.at + (side * gap.width) / 2) / length
      masonry.add(new BoxGeometry(0.34, 1.75, 0.34), PALETTE.kerbWhite, {
        position: [from[0] + dx * t, 0.88, from[1] + dz * t],
        rotation: [0, yaw, 0],
        shade: 0.9,
      })
    }
  }
}

function buildBench(masonry: Parts, heading: number, at: Vec2): void {
  // Modelled with the backrest at local -z, so the sitter looks towards +z.
  const local = createPartList()
  for (const side of [-1, 1]) {
    local.add(new BoxGeometry(0.12, 0.44, 0.52), PALETTE.concrete, {
      position: [side * 0.72, 0.22, 0],
      shade: 0.9,
    })
  }
  for (const offset of [-0.17, 0, 0.17]) {
    local.add(new BoxGeometry(1.72, 0.05, 0.14), PALETTE.wood, {
      position: [0, 0.45, offset],
      shade: 0.88,
    })
  }
  for (const rest of [
    { y: 0.64, z: -0.24 },
    { y: 0.79, z: -0.28 },
  ]) {
    local.add(new BoxGeometry(1.72, 0.12, 0.04), PALETTE.wood, {
      position: [0, rest.y, rest.z],
      rotation: [0.16, 0, 0],
      shade: 0.84,
    })
  }
  for (const side of [-1, 1]) {
    local.add(new BoxGeometry(0.06, 0.5, 0.05), PALETTE.steelGreen, {
      position: [side * 0.7, 0.6, -0.24],
      shade: 0.9,
    })
  }
  // Local +z must point along the heading: rotation-y sends +z to
  // (sin yaw, 0, cos yaw), so yaw = PI/2 - heading.
  masonry.addBaked(local.merge(), {
    position: [at[0], 0, at[1]],
    rotation: [0, Math.PI / 2 - heading, 0],
  })
}

function buildBin(steel: Parts, at: Vec2, rng: () => number): void {
  steel.add(new CylinderGeometry(0.23, 0.19, 0.62, 10, 1, true), PALETTE.steelGreen, {
    position: [at[0], 0.42, at[1]],
    shade: 0.8 + rng() * 0.2,
  })
  steel.add(new CylinderGeometry(0.26, 0.26, 0.05, 10, 1), PALETTE.steelYellow, {
    position: [at[0], 0.76, at[1]],
  })
  steel.add(new CylinderGeometry(0.05, 0.05, 0.45, 6, 1), PALETTE.galvanised, {
    position: [at[0], 0.22, at[1]],
  })
}

function buildLampPost(steel: Parts, at: Vec2, height: number, rng: () => number): void {
  steel.add(new CylinderGeometry(0.06, 0.09, height, 8, 1), PALETTE.steelGreen, {
    position: [at[0], height / 2, at[1]],
    shade: 0.82 + rng() * 0.2,
  })
  // Shade: an inverted cone, the standard municipal fitting.
  steel.add(new ConeGeometry(0.34, 0.26, 10, 1, true), PALETTE.steelWhite, {
    position: [at[0], height - 0.02, at[1]],
    rotation: [Math.PI, 0, 0],
    shade: 0.9,
  })
}

/* ------------------------------------------------------------------ *
 * Component
 * ------------------------------------------------------------------ */

type ParkFurnitureProps = {
  /** 0 = day, 1 = night. Drives every emissive, and nothing else. */
  night: number
}

export default function ParkFurniture({ night }: ParkFurnitureProps) {
  const build = useMemo(() => {
    const rng = createRng(518231)
    const ground = createPartList()
    const steel = createPartList()
    const masonry = createPartList()

    /* --- Lawn: the park footprint as one trapezoid, cut to the real --- *
     * eastern boundary of Veli Ground rather than its bounding box.      */
    ground.add(
      flatQuad(
        [
          [PARK.west, PARK.north],
          [parkEastFenceAt(PARK.north), PARK.north],
          [parkEastFenceAt(PARK.south), PARK.south],
          [PARK.west, PARK.south],
        ],
        0.015,
      ),
      PALETTE.grass,
      { shade: 0.95 },
    )

    /* --- Paving --- */
    for (const run of PATHS) {
      ground.add(flatQuad(strip(run.from, run.to, run.width), 0.05), PALETTE.paver, {
        shade: 0.88 + rng() * 0.2,
      })
    }

    /* --- Rubber safety matting under each piece of equipment --- */
    for (const piece of EQUIPMENT) {
      const color = rng() > 0.5 ? PALETTE.matRed : PALETTE.matGreen
      if (piece.kind === 'swings') {
        // Long enough to cover the swept arc in front of and behind the seats.
        const span = (piece.bays - 1) * (piece.toddler ? 1.45 : 1.8) + 2.4
        ground.add(flatQuad(pieceRect(piece, span, piece.size * 2.6), 0.07), color, {
          shade: 0.9,
        })
      } else if (piece.kind === 'slide') {
        // Shifted down-chute so the run-out lands on matting, not grass.
        ground.add(
          flatQuad(pieceRect(piece, piece.size * 1.9 + 3.6, 3.1, 1.1), 0.07),
          color,
          { shade: 0.9 },
        )
      } else if (piece.kind === 'seesaw') {
        ground.add(flatQuad(pieceRect(piece, piece.size * 2 + 1.4, 2.4), 0.07), color, {
          shade: 0.9,
        })
      } else if (piece.kind !== 'sandpit') {
        const mat = new CircleGeometry(piece.kind === 'rockers' ? 3.4 : piece.size + 1.1, 20)
        mat.rotateX(-Math.PI / 2)
        ground.add(mat, color, { position: [piece.x, 0.07, piece.z], shade: 0.9 })
      }
    }

    /* --- Compound wall and railing --- */
    const gates = GATES.map((gate) => ({ at: gate.z - PARK.north, width: gate.width }))
    fenceRun(steel, masonry, [PARK.west, PARK.north], [PARK.west, PARK.south], gates, rng)
    fenceRun(
      steel,
      masonry,
      [PARK.west, PARK.north],
      [parkEastFenceAt(PARK.north), PARK.north],
      [],
      rng,
    )
    fenceRun(
      steel,
      masonry,
      [parkEastFenceAt(PARK.north), PARK.north],
      [parkEastFenceAt(PARK.south), PARK.south],
      [],
      rng,
    )
    fenceRun(
      steel,
      masonry,
      [PARK.west, PARK.south],
      [parkEastFenceAt(PARK.south), PARK.south],
      [],
      rng,
    )

    /* --- Benches --- */
    for (const bench of BENCHES) {
      buildBench(masonry, faceTowards(bench.x, bench.z, bench.lookAt), [
        bench.x,
        bench.z,
      ])
    }

    /* --- Bins, beside the busier benches --- */
    for (const bench of BENCHES.filter((_, index) => index % 3 === 0)) {
      buildBin(steel, [bench.x + 1.3, bench.z + 0.4], rng)
    }

    /* --- Lamp posts and festoon posts --- */
    for (const lamp of LAMPS) buildLampPost(steel, [lamp.x, lamp.z], lamp.height, rng)
    for (const post of FESTOON_POSTS) {
      steel.add(new CylinderGeometry(0.05, 0.07, post.height, 7, 1), PALETTE.steelYellow, {
        position: [post.x, post.height / 2, post.z],
        shade: 0.82 + rng() * 0.2,
      })
    }

    /* --- Planting. Rejection sampling keeps shrubs off the paving and --- *
     * out of the swept volume of anything that moves.                      */
    const isClear = (x: number, z: number, clearance: number): boolean => {
      if (!isInsidePark(x, z, 2.2)) return false
      for (const piece of EQUIPMENT) {
        if (Math.hypot(x - piece.x, z - piece.z) < piece.size * 1.6 + clearance) return false
      }
      for (const run of PATHS) {
        if (distanceToSegment(x, z, run.from, run.to) < run.width / 2 + clearance) return false
      }
      for (const bench of BENCHES) {
        if (Math.hypot(x - bench.x, z - bench.z) < 1.6 + clearance) return false
      }
      for (const lamp of LAMPS) {
        if (Math.hypot(x - lamp.x, z - lamp.z) < 1.2 + clearance) return false
      }
      return true
    }

    const shrubs: { position: Vec3; scale: Vec3; color: Color }[] = []
    const trunks: { position: Vec3; scale: Vec3 }[] = []
    const ashoka: { position: Vec3; scale: Vec3; color: Color }[] = []
    const crowns: { position: Vec3; scale: Vec3; color: Color }[] = []

    for (let attempt = 0; attempt < 900 && shrubs.length < 78; attempt++) {
      const x = PARK.west + 1 + rng() * 36
      const z = PARK.north + 2 + rng() * 156
      if (!isClear(x, z, 0.8)) continue
      const spread = 0.5 + rng() * 0.55
      shrubs.push({
        position: [x, spread * 0.55, z],
        scale: [spread, spread * (0.7 + rng() * 0.4), spread],
        color: new Color(rng() > 0.45 ? PALETTE.shrubDark : PALETTE.shrubLight),
      })
    }

    // Ornamental trees: slim Ashoka columns along the walls and a few
    // round-crowned ones on the lawn. Never another rain tree.
    for (let attempt = 0; attempt < 600 && trunks.length < 22; attempt++) {
      const x = PARK.west + 2 + rng() * 34
      const z = PARK.north + 4 + rng() * 150
      if (!isClear(x, z, 2.4)) continue
      const column = rng() > 0.42
      const height = column ? 5.2 + rng() * 2.2 : 3.6 + rng() * 1.6
      trunks.push({
        position: [x, height * 0.22, z],
        scale: [0.5 + rng() * 0.25, height * 0.44, 0.5 + rng() * 0.25],
      })
      if (column) {
        ashoka.push({
          position: [x, height * 0.62, z],
          scale: [0.78 + rng() * 0.2, height * 0.72, 0.78 + rng() * 0.2],
          color: new Color(rng() > 0.5 ? '#2d5f38' : '#356b3d'),
        })
      } else {
        const spread = 1.5 + rng() * 0.8
        crowns.push({
          position: [x, height * 0.72, z],
          scale: [spread, spread * 0.78, spread],
          color: new Color(rng() > 0.5 ? '#3c7340' : '#4a8248'),
        })
      }
    }

    return {
      groundGeometry: ground.merge(),
      steelGeometry: steel.merge(),
      masonryGeometry: masonry.merge(),
      shrubs,
      trunks,
      ashoka,
      crowns,
      lighting: buildLighting(),
      shrubGeometry: coverPark(new IcosahedronGeometry(1, 1)),
      trunkGeometry: coverPark(new CylinderGeometry(0.1, 0.16, 1, 6, 1)),
      ashokaGeometry: coverPark(new ConeGeometry(1, 1, 7, 1)),
      crownGeometry: coverPark(new IcosahedronGeometry(1, 1)),
    }
  }, [])

  /** Emissive brightness, from the scene's own dusk — never from the clock. */
  const glow = lampBrightness(night)
  /** How hard the lamps wash the surfaces around them. See LAMP_WASH_COLOR. */
  const lampWash = 0.18 * Math.min(1, Math.max(0, night))
  const bulbTint = useMemo(() => new Color().setScalar(0.1 + 1.5 * glow), [glow])
  const hazeTint = useMemo(() => new Color().setScalar(0.5 * glow), [glow])

  const detail = useRef<Group>(null)
  useFrame((state) => {
    const group = detail.current
    if (!group) return
    const dx = state.camera.position.x - PARK_CENTRE[0]
    const dz = state.camera.position.z - PARK_CENTRE[2]
    const visible = dx * dx + dz * dz < DETAIL_RANGE * DETAIL_RANGE
    if (group.visible !== visible) group.visible = visible
  })

  return (
    <group>
      {/* Lawn, paving and safety matting. */}
      <mesh geometry={build.groundGeometry} receiveShadow>
        <meshStandardMaterial
          vertexColors
          roughness={1}
          emissive={LAMP_WASH_COLOR}
          emissiveIntensity={lampWash * 0.9}
        />
      </mesh>

      {/* Wall plinth, gate piers, bench frames and slats. */}
      <mesh geometry={build.masonryGeometry} castShadow receiveShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.92}
          emissive={LAMP_WASH_COLOR}
          emissiveIntensity={lampWash}
        />
      </mesh>

      {/* Railings, lamp posts, festoon posts, bins. */}
      <mesh geometry={build.steelGeometry} castShadow>
        <meshStandardMaterial
          vertexColors
          roughness={0.55}
          metalness={0.25}
          emissive={LAMP_WASH_COLOR}
          emissiveIntensity={lampWash}
        />
      </mesh>

      {/* Ornamental trees: trunks, Ashoka columns, round crowns. */}
      <Instances limit={Math.max(1, build.trunks.length)} geometry={build.trunkGeometry}>
        <meshStandardMaterial
          color={PALETTE.bark}
          roughness={1}
          emissive={LAMP_WASH_COLOR}
          emissiveIntensity={lampWash * 0.5}
        />
        {build.trunks.map((trunk, index) => (
          <Instance key={`trunk-${index}`} position={trunk.position} scale={trunk.scale} />
        ))}
      </Instances>
      <Instances limit={Math.max(1, build.ashoka.length)} geometry={build.ashokaGeometry}>
        <meshStandardMaterial
          roughness={0.95}
          flatShading
          emissive={LAMP_WASH_COLOR}
          emissiveIntensity={lampWash * 0.5}
        />
        {build.ashoka.map((tree, index) => (
          <Instance
            key={`ashoka-${index}`}
            position={tree.position}
            scale={tree.scale}
            color={tree.color}
          />
        ))}
      </Instances>
      <Instances limit={Math.max(1, build.crowns.length)} geometry={build.crownGeometry}>
        <meshStandardMaterial
          roughness={0.95}
          flatShading
          emissive={LAMP_WASH_COLOR}
          emissiveIntensity={lampWash * 0.5}
        />
        {build.crowns.map((tree, index) => (
          <Instance
            key={`crown-${index}`}
            position={tree.position}
            scale={tree.scale}
            color={tree.color}
          />
        ))}
      </Instances>

      {/* Festoon wire is lit, not emissive: it should read as a dark line. */}
      <mesh geometry={build.lighting.wire}>
        <meshStandardMaterial color="#2a2622" roughness={0.9} />
      </mesh>

      <group ref={detail}>
        {/* Shrubs and flower beds. */}
        <Instances limit={Math.max(1, build.shrubs.length)} geometry={build.shrubGeometry}>
          <meshStandardMaterial
            roughness={1}
            flatShading
            emissive={LAMP_WASH_COLOR}
            emissiveIntensity={lampWash * 0.5}
          />
          {build.shrubs.map((shrub, index) => (
            <Instance
              key={`shrub-${index}`}
              position={shrub.position}
              scale={shrub.scale}
              color={shrub.color}
            />
          ))}
        </Instances>

        {/* Festoon bulbs and lamp lenses — emissive geometry, no real lights. */}
        <Instances
          limit={build.lighting.bulbs.length + build.lighting.lenses.length}
          frustumCulled={false}
        >
          <sphereGeometry args={[0.055, 6, 5]} />
          <meshBasicMaterial toneMapped={false} color={bulbTint} />
          {build.lighting.bulbs.map((bulb, index) => (
            <Instance
              key={`bulb-${index}`}
              position={bulb.position}
              scale={bulb.scale}
              color={bulb.color}
            />
          ))}
          {build.lighting.lenses.map((lens, index) => (
            <Instance
              key={`lens-${index}`}
              position={lens.position}
              scale={lens.scale}
              color={lens.color}
            />
          ))}
        </Instances>

        {/* One additive Points cloud for the haze around every bulb. */}
        <points geometry={build.lighting.haze} frustumCulled={false}>
          <pointsMaterial
            size={0.9}
            sizeAttenuation
            vertexColors
            transparent
            depthWrite={false}
            blending={2}
            color={hazeTint}
            toneMapped={false}
          />
        </points>
      </group>
    </group>
  )
}
