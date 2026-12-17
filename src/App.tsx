import { Canvas } from '@react-three/fiber'
import { useState } from 'react'
import Countdown from './components/Countdown'
import StaticBackdrop from './components/StaticBackdrop'
import { EVENT, FINALE_DURATION_MS } from './event'
import { useCountdown, type Countdown as CountdownValue } from './hooks/useCountdown'
import { useDaylight } from './hooks/useDaylight'
import { supportsWebGL } from './lib/webgl'
import Scene from './world/Scene'

/** The show builds through the last hour, peaks at midnight, then eases off. */
function fireworkIntensity(countdown: CountdownValue): number {
  if (countdown.arrived) {
    const progress = Math.min(countdown.elapsed / FINALE_DURATION_MS, 1)
    return 3.6 - progress * 2.2
  }

  const minutesLeft = countdown.remaining / 60_000
  if (minutesLeft <= 10) return 2.6
  if (minutesLeft <= 60) return 1.8
  return 1
}

export default function App() {
  const countdown = useCountdown(EVENT.target)
  const daylight = useDaylight()
  // Checked once on mount; a device does not grow a GPU mid-session.
  const [canRender3D] = useState(supportsWebGL)

  return (
    <div className="relative h-full w-full bg-[#050912]">
      {canRender3D ? (
        <Canvas
          shadows
          dpr={[1, 2]}
          camera={{ position: [16, 24, 62], fov: 55, near: 0.1, far: 900 }}
        >
          <Scene daylight={daylight} intensity={fireworkIntensity(countdown)} />
        </Canvas>
      ) : (
        <StaticBackdrop />
      )}

      <Countdown value={countdown} showControlsHint={canRender3D} />
    </div>
  )
}
