import { Canvas } from '@react-three/fiber'
import { useMemo, useState } from 'react'
import { useSpatialAudio } from './audio/useSpatialAudio'
import Attribution from './components/Attribution'
import AudioControls from './components/AudioControls'
import Countdown from './components/Countdown'
import EntryPanel from './components/EntryPanel'
import StaticBackdrop from './components/StaticBackdrop'
import TouchJoystick from './components/TouchJoystick'
import VoiceConsent from './components/VoiceConsent'
import VoiceControls from './components/VoiceControls'
import { EVENT, FINALE_DURATION_MS } from './event'
import { useCountdown, type Countdown as CountdownValue } from './hooks/useCountdown'
import { useDaylight } from './hooks/useDaylight'
import { supportsWebGL } from './lib/webgl'
import { useRoom } from './net/useRoom'
import { appearanceOf, avatarPresetOrDefault } from './player/avatarPresets'
import { localPose } from './player/localPose'
import type { PlayerProfile } from './player/profile'
import { useProximityVoice, type VoicePeerInput } from './voice/useProximityVoice'
import type { RemotePlayerView } from './net/interpolation'
import Scene from './world/Scene'

/**
 * How far through the evening we are, 0 to 1. This is what fills the world:
 * the dance floor in front of the DJ, the play park, the stalls and the stage
 * all read it, and at 0 the ground is nearly empty.
 *
 * Keyed to the KOCHI CLOCK, not to the countdown. The countdown is thirteen
 * days out, so driving this from it would pin the world at "nobody here yet"
 * every day until the 31st — you would never see the festival you are building.
 * An evening in Kochi should look like an evening in Kochi.
 *
 * Runs 17:00 (empty) to midnight (packed), holds through the small hours while
 * the after-party thins, and is flat and empty through the day.
 */
function eveningPhase(hour: number, countdown: CountdownValue): number {
  // On the night itself the last six hours take over, so the fill tracks the
  // real approach to midnight rather than the wall clock alone.
  if (!countdown.arrived) {
    const SPAN_MS = 6 * 60 * 60 * 1000
    if (countdown.remaining < SPAN_MS) {
      return 1 - countdown.remaining / SPAN_MS
    }
  }

  if (hour >= 17) return Math.min((hour - 17) / 7, 1)
  // After midnight: still busy at 00:00, emptying by 03:00.
  if (hour < 3) return Math.max(1 - hour / 3, 0.2)
  return 0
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

  /*
   * The room connects only once you are actually in the world. With no server
   * running it reports 'offline', sample() returns 0 and nothing throws, so the
   * single-player experience is unaffected by a missing or sleeping backend.
   */
  const room = useRoom({
    enabled: visitor !== null,
    name: visitor?.name ?? '',
    appearance: [2, 3, 170],
    spawnX: localPose.x,
    spawnZ: localPose.z,
  })

  /*
   * Proximity voice rides the same socket. It is given closures rather than
   * props so src/voice imports nothing from src/net or src/world, and it polls
   * positions at 10 Hz instead of re-rendering on every frame of movement.
   */
  const voice = useProximityVoice({
    selfId: room.selfId,
    send: room.sendVoice,
    subscribe: room.subscribeVoice,
    getSnapshot: () => ({
      self: localPose,
      peers: readVoicePeers(room.sample),
    }),
  })

  // Third person only: the brief rules out an eye-level view, and the client
  // confirmed the framing against a GTA V screenshot.
  const inWorld = visitor !== null && canRender3D
  const appearance = appearanceOf(avatarPresetOrDefault(visitor?.avatarId))
  // Blocked players are neither heard nor seen. The voice layer owns the list;
  // the renderer is told, so a blocked person's body and name tag go too.
  const blockedIds = useMemo(() => new Set(voice.blockedIds), [voice.blockedIds])

  return (
    <div className="relative h-full w-full bg-[#050912]">
      {canRender3D ? (
        <Canvas
          shadows
          dpr={[1, 2]}
          camera={{ position: [30, 26, 108], fov: 38, near: 0.1, far: 700 }}
        >
          <Scene
            daylight={daylight}
            intensity={fireworkIntensity(countdown)}
            inWorld={inWorld}
            appearance={appearance}
            audio={audio}
            room={room}
            blockedIds={blockedIds}
            phase={eveningPhase(daylight.hour, countdown)}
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

        {inWorld && (
          <VoiceControls voice={voice} />
        )}

        {/*
          Touch steering. Shows itself only on a coarse pointer, and feeds the
          same input state the keyboard and gamepad write to, so the controller
          never has to know where a movement came from.
        */}
        {inWorld && <TouchJoystick />}
      </div>

      <VoiceConsent
        open={inWorld && voice.consentNeeded}
        onAllow={() => void voice.enableMic()}
        onDecline={voice.declineMic}
      />
    </div>
  )
}

/*
 * The room reuses its view array and the objects in it between frames, so this
 * copies out the two fields voice needs rather than handing over references
 * that will be overwritten under it. The target array is reused for the same
 * reason — this runs ten times a second for the whole evening.
 */
const voicePeers: VoicePeerInput[] = []
const peerViews: RemotePlayerView[] = []

function readVoicePeers(
  sample: (out: RemotePlayerView[]) => number,
): readonly VoicePeerInput[] {
  const n = sample(peerViews)
  voicePeers.length = 0
  for (let i = 0; i < n; i++) {
    const v = peerViews[i]
    voicePeers.push({ id: v.id, name: v.name, x: v.x, z: v.z })
  }
  return voicePeers
}
