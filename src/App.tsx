import { Canvas } from '@react-three/fiber'
import { useState } from 'react'
import Hud from './components/Hud'
import Scene from './world/Scene'

export default function App() {
  const [night, setNight] = useState(false)

  return (
    <div className="relative h-full w-full bg-slate-950">
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ position: [34, 22, 34], fov: 50, near: 0.1, far: 500 }}
      >
        <Scene night={night} />
      </Canvas>

      <Hud night={night} onToggleNight={() => setNight((n) => !n)} />
    </div>
  )
}
