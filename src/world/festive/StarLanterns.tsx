import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  BufferGeometry,
  Color,
  DoubleSide,
  ExtrudeGeometry,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  Shape,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { createRng } from '../layout'
import {
  STALL_DEPTH,
  STALL_HEIGHT,
  STALL_WIDTH,
  stallSites,
  stallToWorld,
  type StallSite,
} from '../shops/stallLayout'

/**
 * The nakshatram: the five-pointed paper star lantern that hangs outside
 * homes, churches and shops across Kerala through Christmas and New Year. It
 * is the one Kerala Christmas sign the market was missing.
 *
 * One hangs on the left front corner post of every stall. Same side for all,
 * so where two stalls in a run share a post there is exactly one star on it,
 * and the stars step down the run in an even rhythm, clear of the boards.
 *
 * Budget, on purpose:
 * - Two draw calls for every star in the market (bodies, tails).
 * - NO real light. Adding a light changes three's light count, which
 *   recompiles every lit shader in the scene. They glow through the night
 *   grade's bloom instead: at night their colour is pushed past its threshold.
 * - No shadows.
 *
 * Positions come from the same `stallSites` the market is built from, in the
 * same survey frame, so this must mount inside the same group as `<Stalls>`.
 */

/** Outer radius of the star, metres. Real ones are 40–60 cm across. */
const STAR_RADIUS = 0.3
const STAR_INNER = STAR_RADIUS * 0.45
const STAR_DEPTH = 0.09
/** How far below the eave the star hangs on its cord. */
const DROP = 0.5

/** Kerala stars run warm and bright; red and white dominate, gold and pink accent. */
const STAR_COLORS = ['#e2413b', '#fff1dc', '#e2413b', '#f6c552', '#ff7aa8', '#fff1dc']

/** Daylight paper colour level, and the extra push at full night for bloom. */
const DAY_LEVEL = 0.85
const NIGHT_LEVEL = 2.4

type Lantern = {
  x: number
  y: number
  z: number
  yaw: number
  phase: number
  sway: number
}

function starShape(): Shape {
  const shape = new Shape()
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? STAR_RADIUS : STAR_INNER
    // Point up: start at +Y.
    const a = Math.PI / 2 + (i * Math.PI) / 5
    const x = Math.cos(a) * r
    const y = Math.sin(a) * r
    if (i === 0) shape.moveTo(x, y)
    else shape.lineTo(x, y)
  }
  shape.closePath()
  return shape
}

function buildStarGeometry(): BufferGeometry {
  const geometry = new ExtrudeGeometry(starShape(), {
    depth: STAR_DEPTH,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.015,
    bevelSegments: 1,
    curveSegments: 1,
  })
  geometry.translate(0, 0, -STAR_DEPTH / 2)
  return geometry
}

/** Two paper streamers hanging from the lower points, as the real ones have. */
function buildTailGeometry(): BufferGeometry {
  const length = 0.42
  const width = 0.045
  const tails: BufferGeometry[] = []
  for (const side of [-1, 1]) {
    const tail = new PlaneGeometry(width, length)
    tail.translate(0, -length / 2, 0)
    tail.rotateZ(side * 0.12)
    // Hang from the two lower points of the star.
    const a = Math.PI / 2 + ((side < 0 ? 3 : 2) * 2 * Math.PI) / 5
    tail.translate(Math.cos(a) * STAR_RADIUS * 0.8, Math.sin(a) * STAR_RADIUS * 0.8, 0)
    tails.push(tail)
  }
  const merged = mergeGeometries(tails)
  tails.forEach((tail) => tail.dispose())
  return merged
}

function lanternFor(site: StallSite, index: number, rng: () => number): Lantern {
  // On the left corner post line, a hair outside it.
  const along = -(STALL_WIDTH / 2 + 0.02)
  const point = stallToWorld(site, along, STALL_DEPTH / 2 + 0.12)
  return {
    x: point.x,
    y: STALL_HEIGHT - DROP,
    z: point.z,
    // Face out of the stall, toward the people walking past.
    yaw: site.yaw,
    phase: rng() * Math.PI * 2 + index,
    sway: 0.05 + rng() * 0.05,
  }
}

type StarLanternsProps = {
  /** 0 = day, 1 = night. */
  night: number
  /** Must match the market's own seed so the stars hang on real stalls. */
  seed?: number
}

export default function StarLanterns({ night, seed = 3112 }: StarLanternsProps) {
  const stars = useRef<InstancedMesh>(null)
  const tails = useRef<InstancedMesh>(null)

  const kit = useMemo(() => {
    // Offset so the sway does not correlate with the market's own random layout.
    const rng = createRng(seed + 77)
    const lanterns = stallSites(['veli'], seed).map((site, i) => lanternFor(site, i, rng))
    const colors = lanterns.map((_, i) => new Color(STAR_COLORS[i % STAR_COLORS.length]))
    const starMaterial = new MeshBasicMaterial({ toneMapped: false })
    const tailMaterial = new MeshBasicMaterial({ toneMapped: false, side: DoubleSide })
    return {
      lanterns,
      colors,
      starGeometry: buildStarGeometry(),
      tailGeometry: buildTailGeometry(),
      starMaterial,
      tailMaterial,
    }
  }, [seed])

  useEffect(() => {
    for (const mesh of [stars.current, tails.current]) {
      if (!mesh) continue
      kit.colors.forEach((color, i) => mesh.setColorAt(i, color))
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
  }, [kit])

  useEffect(
    () => () => {
      kit.starGeometry.dispose()
      kit.tailGeometry.dispose()
      kit.starMaterial.dispose()
      kit.tailMaterial.dispose()
    },
    [kit],
  )

  const scratch = useMemo(
    () => ({
      matrix: new Matrix4(),
      position: new Vector3(),
      rotation: new Quaternion(),
      tilt: new Quaternion(),
      scale: new Vector3(1, 1, 1),
      yAxis: new Vector3(0, 1, 0),
      zAxis: new Vector3(0, 0, 1),
    }),
    [],
  )

  // One callback sways every star: a slow pendulum on its cord, and a turn
  // as the breeze catches it. A handful of matrices, so no update ranges.
  useFrame((state) => {
    const starMesh = stars.current
    const tailMesh = tails.current
    if (!starMesh || !tailMesh) return
    const t = state.clock.elapsedTime
    const { matrix, position, rotation, tilt, scale, yAxis, zAxis } = scratch

    kit.lanterns.forEach((lantern, i) => {
      position.set(lantern.x, lantern.y, lantern.z)
      rotation.setFromAxisAngle(yAxis, lantern.yaw + Math.sin(t * 0.4 + lantern.phase) * 0.35)
      tilt.setFromAxisAngle(zAxis, Math.sin(t * 0.9 + lantern.phase) * lantern.sway)
      rotation.multiply(tilt)
      matrix.compose(position, rotation, scale)
      starMesh.setMatrixAt(i, matrix)
      tailMesh.setMatrixAt(i, matrix)
    })
    starMesh.instanceMatrix.needsUpdate = true
    tailMesh.instanceMatrix.needsUpdate = true

    // Material level: plain paper by day; hot enough at night to bloom.
    const level = DAY_LEVEL + (NIGHT_LEVEL - DAY_LEVEL) * night
    kit.starMaterial.color.setScalar(level)
    kit.tailMaterial.color.setScalar(level * 0.75)
  })

  const count = kit.lanterns.length

  return (
    <group>
      <instancedMesh
        ref={stars}
        args={[kit.starGeometry, kit.starMaterial, count]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={tails}
        args={[kit.tailGeometry, kit.tailMaterial, count]}
        frustumCulled={false}
      />
    </group>
  )
}
