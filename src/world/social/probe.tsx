// SCRATCH probe — minimal. Delete with social-probe.html.
import { Canvas } from '@react-three/fiber'
import { createRoot } from 'react-dom/client'

import SocialLayer from './SocialLayer'
import type { RemotePlayerView } from '../../net/interpolation'

const stage = (globalThis as unknown as { __stage?: string })
stage.__stage = new URLSearchParams(location.search).get('stage') ?? 'layer'

const fake: RemotePlayerView[] = Array.from({ length: 24 }, (_, i) => ({
  id: `p${i.toString(36)}`,
  name: 'Name' + i,
  appearance: [i % 8, i % 4, 150 + (i % 7) * 7] as [number, number, number],
  x: Math.cos((i / 24) * Math.PI * 2) * (4 + (i % 5) * 2.5),
  z: -6 - Math.sin((i / 24) * Math.PI * 2) * (4 + (i % 5) * 2.5),
  yaw: 0,
  state: 0,
}))
const getSelf = () => ({ x: 0, z: 0, heading: 0 })
const sample = (out: RemotePlayerView[]) => {
  for (let i = 0; i < fake.length; i++) {
    const v = out[i]
    if (v === undefined) out.push({ ...fake[i] })
    else Object.assign(v, fake[i])
  }
  return fake.length
}

function Probe() {
  return (
    <Canvas dpr={1} camera={{ position: [0, 6, 10], fov: 38, near: 0.1, far: 700 }}>
      <ambientLight intensity={0.6} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, -8]}>
        <planeGeometry args={[80, 80]} />
        <meshStandardMaterial color="#1b2436" />
      </mesh>
      <SocialLayer active selfId="me" getSelf={getSelf} sample={sample} secondsToMidnight={45} />
    </Canvas>
  )
}

createRoot(document.getElementById('root')!).render(<Probe />)
