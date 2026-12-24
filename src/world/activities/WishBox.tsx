/**
 * The wish box on the south bank, facing the Pappanji across the water.
 *
 * An open wooden box on short legs with a little sign. Everyone sees the pile
 * of folded slips grow and a slip flying in whenever anyone drops one; nobody
 * but the writer ever has the words (they never leave the writer's device).
 * When the effigy catches at midnight, the slips rise out of the box as embers
 * and arc across the canal into the fire.
 *
 * Cheap: the box is a handful of meshes; the pile, the flying slips and the
 * embers are one instanced mesh, one instanced mesh and one Points. No lights
 * (a light appearing would recompile every lit material in the scene); the
 * lamps on the box are emissive.
 */

import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  type InstancedMesh,
  Matrix4,
  type Points,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  Euler,
} from 'three'

import { serverNow } from '../../net/serverClock'
import { localPose } from '../../player/localPose'
import { EFFIGY_SITE } from '../pappanji/islandBurnSite'
import { EFFIGY_TARGET, WISH_BOX } from './sites'
import { activityState, boxCount } from './store'

const PILE_MAX = 60
const FLIGHT_MAX = 8
const FLIGHT_MS = 950
const EMBER_MAX = 90
const EMBER_MS = 2600
const EMBER_SPREAD_MS = 1100

/** Box size, metres. Front (local +z) faces the water. */
const W = WISH_BOX.halfWidth * 2
const D = WISH_BOX.halfDepth * 2
const LEG = 0.14
const H = 0.62
const TOP = LEG + H
const WALL = 0.045

const WOOD = '#8a5a34'
const WOOD_DARK = '#5e3b22'

function drawSign(canvas: HTMLCanvasElement, count: number): void {
  const g = canvas.getContext('2d')
  if (!g) return
  const { width, height } = canvas
  g.fillStyle = '#f4e6c4'
  g.fillRect(0, 0, width, height)
  g.strokeStyle = '#8a5a34'
  g.lineWidth = 10
  g.strokeRect(5, 5, width - 10, height - 10)
  g.fillStyle = '#7a2414'
  g.textAlign = 'center'
  g.font = 'bold 50px Georgia, serif'
  g.fillText('Leave 2026 behind', width / 2, 74)
  g.fillStyle = '#3b2a1a'
  g.font = '28px Georgia, serif'
  g.fillText('Write it. Drop it in.', width / 2, 126)
  g.fillText('It burns with the Pappanji at midnight.', width / 2, 164)
  g.fillStyle = '#7a2414'
  g.font = 'bold 30px Georgia, serif'
  g.fillText(
    count === 0 ? 'The box is empty' : count === 1 ? '1 slip in the box' : `${count} slips in the box`,
    width / 2,
    220,
  )
}

/** Deterministic 0..1. */
const rand = (n: number, salt: number) => {
  const x = Math.sin(n * 91.7 + salt * 47.3) * 24634.6345
  return x - Math.floor(x)
}

export default function WishBox({ night }: { night: number }) {
  const pileRef = useRef<InstancedMesh>(null)
  const flightRef = useRef<InstancedMesh>(null)
  const embersRef = useRef<Points>(null)

  const parts = useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 256
    drawSign(canvas, 0)
    const signTexture = new CanvasTexture(canvas)
    signTexture.colorSpace = SRGBColorSpace

    const slip = new BoxGeometry(0.1, 0.012, 0.06)

    // Where each slip in the pile lies, in box-local metres.
    const pile: Matrix4[] = []
    const euler = new Euler()
    const q = new Quaternion()
    for (let i = 0; i < PILE_MAX; i++) {
      const layer = i / PILE_MAX
      euler.set((rand(i, 1) - 0.5) * 0.5, rand(i, 2) * Math.PI * 2, (rand(i, 3) - 0.5) * 0.5)
      q.setFromEuler(euler)
      pile.push(
        new Matrix4().compose(
          new Vector3(
            (rand(i, 4) - 0.5) * (W - 0.2),
            LEG + 0.06 + layer * (H - 0.16) + rand(i, 5) * 0.03,
            (rand(i, 6) - 0.5) * (D - 0.18),
          ),
          q.clone(),
          new Vector3(1, 1, 1),
        ),
      )
    }

    const emberGeometry = new BufferGeometry()
    emberGeometry.setAttribute('position', new BufferAttribute(new Float32Array(EMBER_MAX * 3), 3))

    return { canvas, signTexture, slip, pile, emberGeometry }
  }, [])

  useEffect(
    () => () => {
      parts.signTexture.dispose()
      parts.slip.dispose()
      parts.emberGeometry.dispose()
    },
    [parts],
  )

  const memo = useRef({ shown: -1, poll: 0 })
  // The frame loop writes through this ref, not into the memoised value (the
  // same objects; see RainTree.tsx for the pattern).
  const partsRef = useRef(parts)
  const scratch = useMemo(
    () => ({
      matrix: new Matrix4(),
      position: new Vector3(),
      quaternion: new Quaternion(),
      scale: new Vector3(),
      euler: new Euler(),
      start: new Vector3(),
      local: new Vector3(),
    }),
    [],
  )

  const cosY = Math.cos(WISH_BOX.yaw)
  const sinY = Math.sin(WISH_BOX.yaw)
  /** World -> box local (x, z only). */
  const toLocal = (x: number, z: number, out: Vector3) => {
    const dx = x - WISH_BOX.x
    const dz = z - WISH_BOX.z
    // Inverse of rotation by yaw about Y.
    return out.set(dx * cosY - dz * sinY, 0, dx * sinY + dz * cosY)
  }

  useFrame((_, delta) => {
    const parts = partsRef.current
    const now = performance.now()
    const m = memo.current

    // The pile and the sign follow the count, polled twice a second: the
    // count can change with nothing happening here (a scheduled burn passing).
    m.poll += delta
    if (m.poll > 0.5 || m.shown < 0) {
      m.poll = 0
      const count = boxCount(serverNow())
      if (count !== m.shown) {
        m.shown = count
        drawSign(parts.canvas, count)
        parts.signTexture.needsUpdate = true
        const pile = pileRef.current
        if (pile) {
          const visible = Math.min(PILE_MAX, count)
          for (let i = 0; i < PILE_MAX; i++) {
            if (i < visible) pile.setMatrixAt(i, parts.pile[i])
            else pile.setMatrixAt(i, scratch.matrix.makeScale(0, 0, 0))
          }
          pile.count = Math.max(1, visible)
          pile.instanceMatrix.needsUpdate = true
        }
      }
    }

    // Slips flying in.
    const flights = flightRef.current
    if (flights) {
      let live = 0
      for (const flight of activityState.flights) {
        const p = (now - flight.at) / FLIGHT_MS
        if (p < 0 || p >= 1) continue
        if (live >= FLIGHT_MAX) break
        // From the player's hand for your own slip; from above and behind the
        // box for someone else's (we do not know where they stand).
        if (flight.self) toLocal(localPose.x, localPose.z, scratch.start).setY(1.3)
        else scratch.start.set((rand(flight.at, 7) - 0.5) * 1.2, 2.2, -1.4)
        const e = p * p * (3 - 2 * p)
        scratch.position.set(
          scratch.start.x * (1 - e),
          scratch.start.y + (TOP - 0.05 - scratch.start.y) * e + Math.sin(p * Math.PI) * 0.7,
          scratch.start.z * (1 - e),
        )
        scratch.euler.set(p * 6, p * 9, p * 3)
        scratch.quaternion.setFromEuler(scratch.euler)
        scratch.scale.setScalar(1.4)
        scratch.matrix.compose(scratch.position, scratch.quaternion, scratch.scale)
        flights.setMatrixAt(live++, scratch.matrix)
      }
      flights.count = live
      flights.visible = live > 0
      if (live > 0) flights.instanceMatrix.needsUpdate = true
    }

    // The burn: embers from the box into the fire.
    const embers = embersRef.current
    const burst = activityState.burst
    if (embers) {
      const active = burst !== null && now - burst.at < EMBER_MS + EMBER_SPREAD_MS
      embers.visible = active
      if (active && burst) {
        const n = Math.min(EMBER_MAX, 14 + burst.count * 6)
        const array = (parts.emberGeometry.getAttribute('position') as BufferAttribute)
          .array as Float32Array
        const targetY = EFFIGY_SITE.groundY
        for (let i = 0; i < EMBER_MAX; i++) {
          const o = i * 3
          const delay = (i / n) * EMBER_SPREAD_MS
          const p = (now - burst.at - delay) / EMBER_MS
          if (i >= n || p < 0 || p >= 1) {
            array[o + 1] = -1000
            continue
          }
          const sx = WISH_BOX.x + (rand(i, 8) - 0.5) * W
          const sy = TOP + 0.1
          const sz = WISH_BOX.z + (rand(i, 9) - 0.5) * D
          const ex = EFFIGY_TARGET.x + (rand(i, 10) - 0.5) * 4
          const ey = targetY + 4 + rand(i, 11) * 9
          const ez = EFFIGY_TARGET.z + (rand(i, 12) - 0.5) * 3
          const cx = (sx + ex) / 2 + (rand(i, 13) - 0.5) * 6
          const cy = Math.max(sy, ey) + 6 + rand(i, 14) * 6
          const cz = (sz + ez) / 2
          const a = (1 - p) * (1 - p)
          const b = 2 * (1 - p) * p
          const c = p * p
          // A little flutter, like burning paper.
          const flutter = Math.sin(now * 0.006 + i) * 0.25 * (1 - p)
          array[o] = a * sx + b * cx + c * ex + flutter
          array[o + 1] = a * sy + b * cy + c * ey
          array[o + 2] = a * sz + b * cz + c * ez
        }
        parts.emberGeometry.getAttribute('position').needsUpdate = true
      }
    }
  })

  const lamp = 0.6 + 1.6 * night

  return (
    <group>
      <group position={[WISH_BOX.x, 0, WISH_BOX.z]} rotation={[0, WISH_BOX.yaw, 0]}>
        {/* Legs */}
        {[
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ].map(([sx, sz]) => (
          <mesh key={`${sx}${sz}`} position={[(sx * (W - 0.08)) / 2, LEG / 2, (sz * (D - 0.08)) / 2]}>
            <boxGeometry args={[0.07, LEG, 0.07]} />
            <meshLambertMaterial color={WOOD_DARK} />
          </mesh>
        ))}
        {/* Floor and four walls: an open box, so the pile shows from above. */}
        <mesh position={[0, LEG + WALL / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[W, WALL, D]} />
          <meshLambertMaterial color={WOOD_DARK} />
        </mesh>
        {[
          { p: [0, LEG + H / 2, D / 2 - WALL / 2], s: [W, H, WALL] },
          { p: [0, LEG + H / 2, -D / 2 + WALL / 2], s: [W, H, WALL] },
          { p: [W / 2 - WALL / 2, LEG + H / 2, 0], s: [WALL, H, D] },
          { p: [-W / 2 + WALL / 2, LEG + H / 2, 0], s: [WALL, H, D] },
        ].map((wall, i) => (
          <mesh
            key={i}
            position={wall.p as [number, number, number]}
            castShadow
            receiveShadow
          >
            <boxGeometry args={wall.s as [number, number, number]} />
            <meshLambertMaterial color={WOOD} />
          </mesh>
        ))}
        {/* A rim and a red band round the top, festival-painted. */}
        <mesh position={[0, TOP - 0.06, D / 2 + 0.004]}>
          <boxGeometry args={[W + 0.01, 0.05, 0.012]} />
          <meshLambertMaterial color="#b3261e" />
        </mesh>
        <mesh position={[0, TOP - 0.06, -D / 2 - 0.004]}>
          <boxGeometry args={[W + 0.01, 0.05, 0.012]} />
          <meshLambertMaterial color="#b3261e" />
        </mesh>
        {/* Two clay lamps on the front corners. Emissive, not lights. */}
        {[-1, 1].map((side) => (
          <group key={side} position={[(side * (W - 0.12)) / 2, TOP, D / 2 - 0.05]}>
            <mesh position={[0, 0.02, 0]}>
              <cylinderGeometry args={[0.05, 0.035, 0.04, 10]} />
              <meshLambertMaterial color="#a0522d" />
            </mesh>
            <mesh position={[0, 0.07, 0]}>
              <sphereGeometry args={[0.022, 8, 6]} />
              <meshBasicMaterial color={new Color('#ffb547').multiplyScalar(lamp)} toneMapped={false} />
            </mesh>
          </group>
        ))}
        {/* The sign, on a post behind the box, facing the people walking up
            from the land side. */}
        <mesh position={[-W / 2 - 0.12, 0.7, -D / 2 - 0.05]}>
          <boxGeometry args={[0.06, 1.4, 0.06]} />
          <meshLambertMaterial color={WOOD_DARK} />
        </mesh>
        <mesh position={[-W / 2 - 0.12, 1.28, -D / 2 - 0.09]} rotation={[0, Math.PI, 0]}>
          <planeGeometry args={[0.95, 0.38]} />
          <meshLambertMaterial
            map={parts.signTexture}
            emissiveMap={parts.signTexture}
            emissive="#ffffff"
            emissiveIntensity={0.15 + 0.45 * night}
          />
        </mesh>
        {/* The pile of folded slips. */}
        <instancedMesh
          ref={pileRef}
          args={[parts.slip, undefined, PILE_MAX]}
          frustumCulled={false}
        >
          <meshLambertMaterial color="#f7efd9" />
        </instancedMesh>
        {/* Slips in flight. */}
        <instancedMesh
          ref={flightRef}
          args={[parts.slip, undefined, FLIGHT_MAX]}
          frustumCulled={false}
        >
          <meshLambertMaterial color="#fffaf0" emissive="#fff3d6" emissiveIntensity={0.3} />
        </instancedMesh>
      </group>

      {/* Embers, in world metres. */}
      <points ref={embersRef} geometry={parts.emberGeometry} frustumCulled={false} visible={false}>
        <pointsMaterial
          color="#ffb04a"
          size={0.45}
          sizeAttenuation
          transparent
          opacity={0.95}
          depthWrite={false}
          blending={AdditiveBlending}
          toneMapped={false}
        />
      </points>
    </group>
  )
}
