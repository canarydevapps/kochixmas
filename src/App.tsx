import { Canvas } from '@react-three/fiber'
import { useState } from 'react'
import { useSpatialAudio } from './audio/useSpatialAudio'
import Attribution from './components/Attribution'
import AudioControls from './components/AudioControls'
import Countdown from './components/Countdown'
import EntryPanel from './components/EntryPanel'
import StaticBackdrop from './components/StaticBackdrop'
import TouchJoystick from './components/TouchJoystick'
import { EVENT, FINALE_DURATION_MS } from './event'
import { useCountdown, type Countdown as CountdownValue } from './hooks/useCountdown'
import { useDaylight } from './hooks/useDaylight'
import { supportsWebGL } from './lib/webgl'
import { appearanceOf, avatarPresetOrDefault } from './player/avatarPresets'
import type { PlayerProfile } from './player/profile'
import Scene from './world/Scene'

/**
 * How far through the evening we are, 0 to 1, over the last six hours before
 * midnight. Drives who is still about: families and children early, a thinner
 * and older crowd as it gets late. Queues empty out, benches fill up.
 */
function eveningPhase(countdown: CountdownValue): number {
  if (countdown.arrived) return 1
  const SPAN_MS = 6 * 60 * 60 * 1000
  if (countdown.remaining >= SPAN_MS) return 0
  return 1 - countdown.remaining / SPAN_MS
}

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
  const [visitor, setVisitor] = useState<PlayerProfile | null>(null)
  /*
   * Lives up here, not in Scene, because the mixer UI sits outside the Canvas
   * while the per-frame listener update has to happen inside it. One engine,
   * handed to both. Browsers refuse to start audio without a real gesture, so
   * nothing is audible until someone taps.
   */
  const audio = useSpatialAudio({ autoUnlock: true })

  // Third person only: the brief rules out an eye-level view, and the client
  // confirmed the framing against a GTA V screenshot.
  const inWorld = visitor !== null && canRender3D
  const appearance = appearanceOf(avatarPresetOrDefault(visitor?.avatarId))

  return (
    <div className="relative h-full w-full bg-[#050912]">
      {canRender3D ? (
        <Canvas
          shadows
          dpr={[1, 2]}
          camera={{ position: [30, 26, 108], fov: 55, near: 0.1, far: 900 }}
        >
          <Scene
            daylight={daylight}
            intensity={fireworkIntensity(countdown)}
            inWorld={inWorld}
            appearance={appearance}
            audio={audio}
            phase={eveningPhase(countdown)}
            secondsToMidnight={
              countdown.arrived
                ? -countdown.elapsed / 1000
                : countdown.remaining / 1000
            }
          />
        </Canvas>
      ) : (
        <StaticBackdrop />
      )}

      <Attribution />

      <Countdown
        value={countdown}
        showControlsHint={canRender3D}
        firstPerson={inWorld}
      />

      {/* Overlay chrome sits above the countdown layer. */}
      <div className="pointer-events-none absolute inset-0 p-5 sm:p-8">
        <AudioControls
          className="absolute bottom-5 left-5 sm:bottom-8 sm:left-8"
          onEnable={audio.unlock}
        />

        <div className="flex justify-end">
          <EntryPanel
            inWorld={inWorld}
            onEnter={setVisitor}
            onLeave={() => setVisitor(null)}
          />
        </div>

        {/*
          Touch steering. Shows itself only on a coarse pointer, and feeds the
          same input state the keyboard and gamepad write to, so the controller
          never has to know where a movement came from.
        */}
        {inWorld && <TouchJoystick />}
      </div>
    </div>
  )
}
