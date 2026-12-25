/**
 * The resolution stars on the rain tree: every star in one InstancedMesh, every
 * string in one LineSegments, and at most three floating labels (one reused DOM
 * element each) for the stars nearest the player that they are looking at.
 * Every star's words are also on the Resolution board beside the tree.
 *
 * Drawn here, not by the tree: the tree module is owned elsewhere. Positions
 * come from `slots.ts`, measured against the tree.
 *
 * At midnight every star lights together (a warm glow and a gentle twinkle)
 * and stays lit; see `lightStars` in store.ts and the ticker in
 * ActivitiesLayer.tsx.
 */

import { Html } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useMemo, useRef, useState } from 'react'
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  ExtrudeGeometry,
  InstancedBufferAttribute,
  type InstancedMesh,
  type LineSegments,
  Matrix4,
  MeshLambertMaterial,
  Quaternion,
  Shape,
  Vector3,
} from 'three'

import { localPose } from '../../player/localPose'
import { ROOM_CAP, type Star } from './protocol'
import { SLOTS, STAR_SIZE } from './slots'
import { activityState } from './store'

/** Paper colours: cream, marigold, rose, sky, mint. Repeats are weighting. */
const PAPER = ['#fbf3dc', '#ffcf5a', '#ff9eaa', '#9fd3ff', '#b8f0c0', '#fbf3dc', '#ffe08a']

/** Glow before midnight, at full night: a paper lantern, readable, not lit. */
const GLOW_BEFORE = 0.28
/** Glow once lit. Over 1 so it clears the night grade's bloom threshold. */
const GLOW_LIT = 1.7
/** By day a lit star still glows, just less (the sun is brighter). */
const GLOW_LIT_DAY = 0.7
/** Seconds the light-up takes. */
const LIGHT_RAMP = 1.6

/** How near (horizontal metres) a star must be for its label. */
const LABEL_RANGE = 12
/** How squarely the camera must face it (cosine): about 70 degrees off the
 *  view axis still counts, so a star at the edge of the screen is read too. */
const LABEL_FACING = 0.34
/** Labels at once. */
const LABEL_MAX = 3
const FOCUS_EVERY = 0.125

function buildStarGeometry(): ExtrudeGeometry {
  const shape = new Shape()
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? STAR_SIZE : STAR_SIZE * 0.45
    const a = Math.PI / 2 + (i / 10) * Math.PI * 2
    const x = Math.cos(a) * r
    const y = Math.sin(a) * r
    if (i === 0) shape.moveTo(x, y)
    else shape.lineTo(x, y)
  }
  shape.closePath()
  const geometry = new ExtrudeGeometry(shape, { depth: 0.05, bevelEnabled: false })
  geometry.translate(0, 0, -0.025)
  return geometry
}

const easeOutBack = (p: number) => {
  const c = 1.4
  return 1 + (c + 1) * (p - 1) ** 3 + c * (p - 1) ** 2
}

type Focus = { id: string; x: number; y: number; z: number; text: string; name: string }

export default function ResolutionStars({ night, inWorld }: { night: number; inWorld: boolean }) {
  const meshRef = useRef<InstancedMesh>(null)
  const cordsRef = useRef<LineSegments>(null)
  const camera = useThree((state) => state.camera)
  const [focus, setFocus] = useState<Focus[]>([])

  const { geometry, material, uniforms, seeds, cordGeometry, scratch } = useMemo(() => {
    const geometry = buildStarGeometry()
    const seeds = new InstancedBufferAttribute(new Float32Array(ROOM_CAP), 1)
    geometry.setAttribute('aSeed', seeds)

    const uniforms = {
      uGlow: { value: 0 },
      uTwinkle: { value: 0 },
      uTime: { value: 0 },
      uWarm: { value: new Color('#ffcc66') },
    }
    const material = new MeshLambertMaterial({ color: '#ffffff', side: DoubleSide })
    material.customProgramCacheKey = () => 'canary-resolution-star'
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms)
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute float aSeed;
           uniform float uTime;
           uniform float uTwinkle;
           varying float vTwinkle;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           // Slow and shallow: a gentle twinkle, well under any flash limit.
           vTwinkle = 1.0 - uTwinkle * 0.3 * (0.5 + 0.5 * sin(uTime * 1.9 + aSeed * 40.0));`,
        )
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uGlow;
           uniform vec3 uWarm;
           varying float vTwinkle;`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           totalEmissiveRadiance += mix(diffuseColor.rgb, uWarm, 0.35) * uGlow * vTwinkle;`,
        )
    }

    const cordGeometry = new BufferGeometry()
    cordGeometry.setAttribute(
      'position',
      new BufferAttribute(new Float32Array(ROOM_CAP * 6), 3),
    )
    cordGeometry.setDrawRange(0, 0)

    return {
      geometry,
      material,
      uniforms,
      seeds,
      cordGeometry,
      scratch: {
        matrix: new Matrix4(),
        quaternion: new Quaternion(),
        position: new Vector3(),
        scale: new Vector3(),
        axis: new Vector3(0, 1, 0),
        forward: new Vector3(),
        toStar: new Vector3(),
        color: new Color(),
      },
    }
  }, [])

  const seen = useRef({ version: -1, count: 0, focusClock: 0, focusKey: '' })
  // Held by reference so the frame loop writes through refs, not into values
  // produced by useMemo (the same objects; see RainTree.tsx).
  const uniformsRef = useRef(uniforms)
  const seedsRef = useRef(seeds)
  const cordsGeometryRef = useRef(cordGeometry)

  useFrame((state, delta) => {
    const mesh = meshRef.current
    const cords = cordsRef.current
    if (!mesh || !cords) return
    const now = performance.now()
    const time = state.clock.elapsedTime
    const stars = activityState.stars
    const n = Math.min(stars.length, ROOM_CAP)
    const memo = seen.current

    // Colours and seeds only change with the list.
    if (memo.version !== activityState.version) {
      memo.version = activityState.version
      for (let i = 0; i < n; i++) {
        const slot = SLOTS[stars[i].slot]
        seedsRef.current.setX(i, slot.seed)
        mesh.setColorAt(i, scratch.color.set(PAPER[Math.floor(slot.seed * 97) % PAPER.length]))
      }
      seedsRef.current.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      memo.count = n
    }

    // Matrices every frame: each star turns slowly on its string, and a new
    // one drops into place.
    const cordGeometryNow = cordsGeometryRef.current
    const positions = cordGeometryNow.getAttribute('position') as BufferAttribute
    const cordArray = positions.array as Float32Array
    for (let i = 0; i < n; i++) {
      const star = stars[i]
      const slot = SLOTS[star.slot]
      const born = activityState.appeared.get(star.id)
      const p = born === undefined ? 1 : Math.min(1, (now - born) / 1100)
      const settle = p >= 1 ? 1 : Math.max(0, easeOutBack(p))
      const y = slot.topY + (slot.y - slot.topY) * settle
      const yaw = slot.seed * Math.PI * 2 + 0.45 * Math.sin(time * 0.5 + slot.seed * 20)
      scratch.quaternion.setFromAxisAngle(scratch.axis, yaw)
      scratch.position.set(slot.x, y, slot.z)
      scratch.scale.setScalar(Math.max(0.001, Math.min(1, p * 1.6)))
      scratch.matrix.compose(scratch.position, scratch.quaternion, scratch.scale)
      mesh.setMatrixAt(i, scratch.matrix)
      const o = i * 6
      cordArray[o] = slot.x
      cordArray[o + 1] = slot.topY
      cordArray[o + 2] = slot.z
      cordArray[o + 3] = slot.x
      cordArray[o + 4] = y + STAR_SIZE * 0.95
      cordArray[o + 5] = slot.z
    }
    if (n === 0) {
      // Keep one invisible instance so the material compiles at load rather
      // than in the frame the first star is hung.
      scratch.matrix.makeScale(0.0001, 0.0001, 0.0001)
      mesh.setMatrixAt(0, scratch.matrix)
    }
    mesh.count = Math.max(1, n)
    mesh.instanceMatrix.needsUpdate = true
    positions.needsUpdate = true
    cordGeometryNow.setDrawRange(0, n * 2)

    // Glow.
    const u = uniformsRef.current
    u.uTime.value = time
    if (activityState.lit) {
      const ramp = Math.min(1, Math.max(0, (now - activityState.litAt) / (LIGHT_RAMP * 1000)))
      const lit = GLOW_LIT_DAY + (GLOW_LIT - GLOW_LIT_DAY) * night
      const before = GLOW_BEFORE * night
      // A brief swell as they catch, then settle.
      const swell = ramp < 1 ? Math.sin(ramp * Math.PI) * 0.8 : 0
      u.uGlow.value = before + (lit - before) * ramp + swell
      u.uTwinkle.value = ramp
    } else {
      u.uGlow.value = GLOW_BEFORE * night
      u.uTwinkle.value = 0
    }

    // Labels, at 8 Hz.
    memo.focusClock += delta
    if (memo.focusClock < FOCUS_EVERY) return
    memo.focusClock = 0
    if (!inWorld || n === 0) {
      if (memo.focusKey !== '') {
        memo.focusKey = ''
        setFocus([])
      }
      return
    }
    camera.getWorldDirection(scratch.forward)
    let best: { star: Star; d: number }[] = []
    for (let i = 0; i < n; i++) {
      const star = stars[i]
      const slot = SLOTS[star.slot]
      const d = Math.hypot(slot.x - localPose.x, slot.z - localPose.z)
      if (d > LABEL_RANGE) continue
      scratch.toStar.set(slot.x, slot.y, slot.z).sub(camera.position).normalize()
      if (scratch.toStar.dot(scratch.forward) < LABEL_FACING) continue
      best.push({ star, d })
    }
    best.sort((a, b) => a.d - b.d)
    best = best.slice(0, LABEL_MAX)
    const key = best.map((b) => b.star.id).join('|')
    if (key !== memo.focusKey) {
      memo.focusKey = key
      setFocus(
        best.map(({ star }) => {
          const slot = SLOTS[star.slot]
          return { id: star.id, x: slot.x, y: slot.y, z: slot.z, text: star.text, name: star.name }
        }),
      )
    }
  })

  return (
    <group>
      <instancedMesh
        ref={(mesh) => {
          meshRef.current = mesh
          // Instance colours from the start, so the program is compiled with
          // them once instead of again when the first star arrives.
          if (mesh && !mesh.instanceColor) mesh.setColorAt(0, new Color('#ffffff'))
        }}
        args={[geometry, material, ROOM_CAP]}
        frustumCulled={false}
        castShadow={false}
      />
      <lineSegments ref={cordsRef} geometry={cordGeometry} frustumCulled={false}>
        <lineBasicMaterial color="#d8c9a6" transparent opacity={0.55} />
      </lineSegments>
      {focus.map((f) => (
        <Html
          key={f.id}
          position={[f.x, f.y - STAR_SIZE - 0.25, f.z]}
          center
          zIndexRange={[12, 11]}
          style={{ pointerEvents: 'none' }}
        >
          <div className="w-max max-w-[16rem] rounded-xl border border-amber-200/50 bg-slate-950/88 px-3.5 py-2 text-center text-white shadow-[0_4px_18px_rgba(0,0,0,0.6)]">
            <p className="text-[0.95rem] leading-snug font-medium break-words">“{f.text}”</p>
            <p className="mt-0.5 text-[0.78rem] font-semibold text-amber-200">— {f.name}</p>
          </div>
        </Html>
      ))}
    </group>
  )
}
