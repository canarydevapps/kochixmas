// SCRATCH probe. Mounts the social layer against a bare canvas so the shaders
// are compiled by a real driver. Delete with social-probe.html.
import { Canvas, useFrame } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import '../../index.css'

import SocialLayer from './SocialLayer'
import PhotoModeRig from './PhotoModeRig'
import SocialOverlay from './ui/SocialOverlay'
import { socialBus } from './bus'
import { EMOTES } from './emotes'
import type { RemotePlayerView } from '../../net/interpolation'

const params = new URLSearchParams(location.search)
const COUNT = Number(params.get('n') ?? 24)
const START = Number(params.get('t') ?? 6)

const fake: RemotePlayerView[] = Array.from({ length: COUNT }, (_, i) => ({
  id: `p${i.toString(36)}`,
  name: ['Shahin', 'Anu', 'Devi', 'Rahul', 'Meera', 'Jo'][i % 6] + (i > 5 ? i : ''),
  appearance: [i % 8, i % 4, 150 + (i % 7) * 7] as [number, number, number],
  x: Math.cos((i / COUNT) * Math.PI * 2) * (4 + (i % 5) * 2.2),
  z: -8 - Math.sin((i / COUNT) * Math.PI * 2) * (4 + (i % 5) * 2.2),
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

const clock = { seconds: START }
;(globalThis as unknown as { __social?: unknown }).__social = socialBus
;(globalThis as unknown as { __clock?: unknown }).__clock = clock
const emoteFeed: ((batch: { serverTime: number; rows: [string, number][]; roomCount: number }) => void)[] = []

function Probe() {
  const camRef = useRef(0)
  useFrame(({ camera }, dt) => {
    camRef.current += dt * 0.12
    camera.position.set(Math.sin(camRef.current) * 15, 5.5, Math.cos(camRef.current) * 15 - 8)
    camera.lookAt(0, 1.6, -8)
  })
  return null
}

function App() {
  useEffect(() => {
    // Everyone emotes; the clock walks to midnight.
    let k = 0
    const emotes = window.setInterval(() => {
      const rows: [string, number][] = []
      for (let i = 0; i < fake.length; i++) {
        if ((i + k) % 2 === 0) rows.push([fake[i].id, (i + k) % EMOTES.length])
      }
      for (const f of emoteFeed) f({ serverTime: Date.now(), rows, roomCount: rows.length })
      socialBus.requestEmote(EMOTES[k % EMOTES.length])
      k++
    }, 700)
    const tick = window.setInterval(() => { clock.seconds -= 0.5 }, 250)
    if (params.get('photo') === '1') {
      window.setTimeout(() => {
        socialBus.openPhoto()
        socialBus.photo.aspect = (params.get('aspect') ?? 'square') as 'square'
      }, 1200)
    }
    if (params.get('shot') === '1') {
      window.setTimeout(() => socialBus.requestCapture(), 3000)
    }
    return () => { window.clearInterval(emotes); window.clearInterval(tick) }
  }, [])

  return (
    <div className="relative h-full w-full">
      <Canvas dpr={1} camera={{ position: [0, 6, 12], fov: 38, near: 0.1, far: 700 }}>
        <ambientLight intensity={0.9} />
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, -8]}>
          <planeGeometry args={[90, 90]} />
          <meshStandardMaterial color="#2a3550" />
        </mesh>
        <Probe />
        <SocialLayer
          active
          selfId="me"
          getSelf={getSelf}
          sample={sample}
          getSecondsToMidnight={() => clock.seconds}
          subscribeEmotes={(listener) => {
            emoteFeed.push(listener)
            return () => { emoteFeed.length = 0 }
          }}
        />
        <PhotoModeRig getSelf={getSelf} />
      </Canvas>
      <SocialOverlay inWorld />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
