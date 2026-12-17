// SCRATCH: compiles and renders the sky module on its own. Delete after use.
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { createRoot } from 'react-dom/client'
import Fireworks from './world/sky'
import { Backwaters } from './world/marine/water'
import { CHANNEL, OPEN_WATER } from './world/marine/composition'
import { useMidnightSequence, liveSequenceSeconds } from './world/pappanji/midnightSequence'

// Catch whoever calls computeBoundingSphere, and on what.
import { BufferGeometry } from 'three'
const originalCompute = BufferGeometry.prototype.computeBoundingSphere
BufferGeometry.prototype.computeBoundingSphere = function patched(this: BufferGeometry) {
  const pos = this.getAttribute('position')
  let bad = 0
  if (pos) for (let i = 0; i < pos.count * pos.itemSize; i++) {
    if (!Number.isFinite((pos.array as Float32Array)[i])) bad++
  }
  console.warn('[skycheck] computeBoundingSphere on', this.name || '(unnamed)',
    'count', pos?.count, 'nonFinite', bad, new Error().stack?.split('\n').slice(1, 5).join(' | '))
  return originalCompute.call(this)
}

function Driver() {
  useMidnightSequence(0)
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera)
  useFrame(() => {
    // Stand where a visitor stands, south of the rain tree, looking north over
    // the water at the barges.
    camera.position.set(-22, 6, -120)
    camera.lookAt(90, 36, -230)
    // Plain window writes, no React state: a setState per frame turns this
    // harness itself into the thing being measured.
    ;(window as unknown as Record<string, unknown>).__skycheck = {
      t: liveSequenceSeconds(),
      drawCalls: gl.info.render.calls,
      points: gl.info.render.points,
      programs: gl.info.programs?.length ?? 0,
      frame: gl.info.render.frame,
    }
  })
  return null
}

function App() {
  return (
    <Canvas camera={{ position: [-22, 40, 60], fov: 55, near: 0.1, far: 900 }}>
      <color attach="background" args={['#05080f']} />
      <ambientLight intensity={0.2} />
      <Driver />
      <Backwaters night={1} shape={[OPEN_WATER, CHANNEL]} level={0.06} reflectorCapacity={8} />
      <group position={[-22, 0, -91]}>
        <Fireworks intensity={2} />
      </group>
    </Canvas>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
