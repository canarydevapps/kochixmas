/**
 * Faint floating stamp rings over the landmarks you have not stamped yet.
 *
 * ONE draw call: a single `THREE.Points` with one point per landmark and a
 * sprite drawn once to a canvas. Points always face the camera, so there is no
 * billboarding to do. Each point's alpha (vertex colour .a) fades in from 60 m
 * and out again when you are right on top of it; collected landmarks go to 0.
 *
 * Per frame: one sine for the bob. The alpha pass runs at about 6 Hz and only
 * touches the GPU when a value actually changed. No allocation in either.
 *
 * Mounted in WORLD metres (outside Scene's Veli offset group), the same frame
 * as `localPose` and the landmark list.
 */

import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'

import { localPose } from '../../player/localPose'
import { LANDMARKS } from './landmarks'
import { hasStamp, subscribePassport } from './store'

/** Fully visible inside NEAR_FULL, gone past FAR. */
const FAR = 60
const NEAR_FULL = 45
/** Fades out when you are this close, so it never sits in your face. */
const CLOSE = 5
const MAX_ALPHA = 0.72
const UPDATE_EVERY_S = 0.16

function makeSprite(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const g = canvas.getContext('2d')
  if (!g) return null
  const c = size / 2
  g.clearRect(0, 0, size, size)
  // Soft glow behind, so it reads at night without needing bloom.
  const glow = g.createRadialGradient(c, c, 10, c, c, c)
  glow.addColorStop(0, 'rgba(255, 214, 120, 0.35)')
  glow.addColorStop(1, 'rgba(255, 214, 120, 0)')
  g.fillStyle = glow
  g.fillRect(0, 0, size, size)
  // Double ring, like the stamp in the book.
  g.strokeStyle = 'rgba(255, 236, 190, 1)'
  g.lineWidth = 6
  g.beginPath()
  g.arc(c, c, 44, 0, Math.PI * 2)
  g.stroke()
  g.lineWidth = 2.5
  g.beginPath()
  g.arc(c, c, 35, 0, Math.PI * 2)
  g.stroke()
  // A five-point star in the middle.
  g.fillStyle = 'rgba(255, 220, 130, 1)'
  g.beginPath()
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 22 : 9
    const a = -Math.PI / 2 + (i * Math.PI) / 5
    const x = c + Math.cos(a) * r
    const y = c + Math.sin(a) * r
    if (i === 0) g.moveTo(x, y)
    else g.lineTo(x, y)
  }
  g.closePath()
  g.fill()
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

export default function PassportMarkers({ active }: { active: boolean }) {
  const groupRef = useRef<THREE.Group>(null)
  const pointsRef = useRef<THREE.Points>(null)
  const since = useRef(UPDATE_EVERY_S)
  const collectedDirty = useRef(true)
  const collected = useRef(new Uint8Array(LANDMARKS.length))

  const { geometry, material } = useMemo(() => {
    const positions = new Float32Array(LANDMARKS.length * 3)
    const colors = new Float32Array(LANDMARKS.length * 4)
    LANDMARKS.forEach((landmark, i) => {
      positions[i * 3] = landmark.marker[0]
      positions[i * 3 + 1] = landmark.marker[1]
      positions[i * 3 + 2] = landmark.marker[2]
      colors[i * 4] = 1
      colors[i * 4 + 1] = 1
      colors[i * 4 + 2] = 1
      colors[i * 4 + 3] = 0
    })
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    const colorAttr = new THREE.BufferAttribute(colors, 4)
    colorAttr.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('color', colorAttr)
    geo.computeBoundingSphere()
    const mat = new THREE.PointsMaterial({
      size: 1.7,
      sizeAttenuation: true,
      map: makeSprite(),
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    })
    return { geometry: geo, material: mat }
  }, [])

  useEffect(
    () => () => {
      geometry.dispose()
      material.map?.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useEffect(() => {
    const read = () => {
      LANDMARKS.forEach((landmark, i) => {
        collected.current[i] = hasStamp(landmark.id) ? 1 : 0
      })
      collectedDirty.current = true
    }
    read()
    return subscribePassport(read)
  }, [])

  useFrame((state, delta) => {
    const group = groupRef.current
    if (!group || !active) return
    group.position.y = Math.sin(state.clock.elapsedTime * 1.6) * 0.18

    since.current += delta
    if (since.current < UPDATE_EVERY_S && !collectedDirty.current) return
    since.current = 0
    collectedDirty.current = false

    const attr = geometry.getAttribute('color') as THREE.BufferAttribute
    const array = attr.array as Float32Array
    let changed = false
    for (let i = 0; i < LANDMARKS.length; i++) {
      let alpha = 0
      if (collected.current[i] === 0) {
        const marker = LANDMARKS[i].marker
        const d = Math.hypot(marker[0] - localPose.x, marker[2] - localPose.z)
        if (d < FAR) {
          const far = Math.min(1, (FAR - d) / (FAR - NEAR_FULL))
          const near = Math.min(1, Math.max(0, (d - CLOSE) / CLOSE))
          alpha = MAX_ALPHA * far * near
        }
      }
      const slot = i * 4 + 3
      if (Math.abs(array[slot] - alpha) > 0.01) {
        array[slot] = alpha
        changed = true
      }
    }
    if (changed) attr.needsUpdate = true
  })

  if (!active) return null

  return (
    <group ref={groupRef}>
      <points ref={pointsRef} geometry={geometry} material={material} frustumCulled={false} renderOrder={5} />
    </group>
  )
}
