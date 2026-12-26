import { Canvas } from '@react-three/fiber'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { stageProximityAt } from './audio/site'
import { useSpatialAudio } from './audio/useSpatialAudio'
import Attribution from './components/Attribution'
import AudioControls from './components/AudioControls'
import DjSoundHint from './components/DjSoundHint'
import EntryPanel from './components/EntryPanel'
import HideInPhotoMode from './components/HideInPhotoMode'
import HintLine from './components/HintLine'
import Hud from './components/Hud'
import PhotoButton from './components/PhotoButton'
import StaticBackdrop from './components/StaticBackdrop'
import TouchJoystick from './components/TouchJoystick'
import VoiceConsent from './components/VoiceConsent'
import VoiceControls from './components/VoiceControls'

import { EVENT, FINALE_DURATION_MS } from './event'
import { useCoarsePointer } from './hooks/useCoarsePointer'
import { useCountdown, type Countdown as CountdownValue } from './hooks/useCountdown'
import { useDaylight, useKochiHour } from './hooks/useDaylight'
import { supportsWebGL } from './lib/webgl'
import { useRoom } from './net/useRoom'
import { appearanceOf, avatarPresetOrDefault } from './player/avatarPresets'
import { localPose } from './player/localPose'
import type { PlayerProfile } from './player/profile'
import { useProximityVoice, type VoicePeerInput } from './voice/useProximityVoice'
import type { RemotePlayerView } from './net/interpolation'
import Scene from './world/Scene'
import { markWorldReady } from './world/loading/progress'
import { SocialOverlay } from './world/social'
import { BoatPassPrompt } from './world/marine/jetty'
import InteractPrompt from './world/interact/InteractPrompt'
import FlashTowerHud from './components/flashtower/FlashTowerHud'
import ParkPlayHud from './components/park/ParkPlayHud'
import CarnivalHud from './components/carnival/CarnivalHud'
import ColumbusHud from './components/columbus/ColumbusHud'
import ResetButtons from './components/ResetButtons'
import FoodStalls from './components/food/FoodStalls'
import DanceGameOverlay from './components/dancegame/DanceGameOverlay'
import FriendsCorner from './components/friends/FriendsCorner'
import FriendPointers from './components/friends/FriendPointers'
import { CardsButton, GreetingsOverlay } from './components/greetings'
import PassportHud from './components/passport/PassportHud'
import StarHuntHud from './components/starhunt/StarHuntHud'
import ActivitiesOverlay from './components/activities/ActivitiesOverlay'
import MidnightMoment from './components/midnight/MidnightMoment'
import StallGameOverlay from './components/stallgames/StallGameOverlay'
import LanternPanel from './components/lanterns/LanternPanel'
import GroupPhotoOverlay from './components/photospots/GroupPhotoOverlay'
/*
 * NOT lazy, and `src/LazyScene.tsx` is NOT mounted, because measuring it
 * showed it buys nothing yet.
 *
 * React.lazy only defers a chunk the entry does not otherwise need, and the
 * entry needs this one: `src/audio` statically imports five modules out of
 * `src/world` (avatar/body/gait, marine/composition, shops/stallLayout,
 * veli/dj/beat, veli/dj/danceZone) and `src/components` imports
 * avatar/AvatarRig. vite groups everything under `src/world/` into one chunk,
 * so any single one of those six edges makes the whole world chunk a static
 * dependency of the entry, and the browser must fetch and execute it before
 * React paints regardless of how Scene is imported.
 *
 * Measured, after moving the lazy boundary out of the world chunk and making
 * the social overlay lazy too: the entry STILL carried a static import of 30
 * symbols from world-*.js, and index.html still preloaded it.
 *
 * The prepared component is kept at `src/LazyScene.tsx`. Mounting it is worth
 * doing ONCE those six edges are cut -- either by giving the handful of pure
 * data modules that audio and components need their own chunk group, or by
 * moving them out of `src/world/`. Two of the six are shared constants added
 * deliberately to stop three copies of SPRINT_SPEED and a stale stall radius,
 * so the answer is a chunk boundary, not putting the copies back.
 */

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
  // The LOOK: a fixed preset (world/look.ts). The clock hour below is the
  // event timeline's, and keeps moving while the look stands still.
  const daylight = useDaylight()
  const clockHour = useKochiHour()
  // Thumbs or a mouse. Decides which controls the help card teaches; the touch
  // stick makes the same call for itself, so the two never disagree.
  const coarsePointer = useCoarsePointer()
  // Checked once on mount; a device does not grow a GPU mid-session.
  const [canRender3D] = useState(supportsWebGL)
  const [visitor, setVisitor] = useState<PlayerProfile | null>(null)
  /*
   * False until the world has drawn its first frame. The scene's shader
   * programs compile in the background now rather than freezing the page (see
   * world/grade/shaderWarmup.ts), so for the first seconds the canvas is
   * transparent and empty; the still backdrop stands in under it until then.
   * The state setter is stable, which Scene's memo depends on.
   */
  const [worldDrawn, setWorldDrawn] = useState(false)
  const markWorldDrawn = useCallback(() => {
    setWorldDrawn(true)
    // The opening screen's loading line fades out (world/loading/progress.ts).
    markWorldReady()
  }, [])
  /*
   * The canvas mounts one painted frame AFTER the lobby. Building the scene
   * is a single main-thread freeze of several seconds (measured 9.9 s cold);
   * mounted in the same task as the lobby, the browser could not paint
   * anything first, so the visitor stared at the static boot shell. Waiting
   * two animation frames lets the lobby, its loading bar and the bar's moving
   * highlight (which the compositor keeps running through the freeze) reach
   * the screen first. The timeout covers a background tab, where animation
   * frames do not run.
   */
  const [lobbyPainted, setLobbyPainted] = useState(false)
  useEffect(() => {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setLobbyPainted(true))
    })
    const fallback = setTimeout(() => setLobbyPainted(true), 250)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(fallback)
    }
  }, [])
  /*
   * Enter clicked before the world is on screen: the choice is kept, the entry
   * card says it will go in when the world is ready, and it does -- the
   * visitor is not dropped into a dark canvas, and the click is not lost.
   * Without 3D there is nothing to wait for.
   */
  const arrived = visitor !== null && (worldDrawn || !canRender3D)
  const present = arrived ? visitor : null
  const waitingToEnter = visitor !== null && !arrived
  /*
   * The mic consent dialog waits for the first tap on Talk instead of opening
   * the moment you arrive. Hearing other people does not wait for it: the
   * Enter click starts voice playback (see onEnter below).
   */
  const [talkRequested, setTalkRequested] = useState(false)
  /*
   * Lives up here, not in Scene, because the mixer UI sits outside the Canvas
   * while the per-frame listener update has to happen inside it. One engine,
   * handed to both.
   *
   * `autoUnlock: false` is deliberate and load-bearing. With it on, the engine
   * armed a window-wide pointerdown/keydown listener, so the click that enters
   * the world — the one gesture every single visitor makes — started the
   * soundtrack. Nobody ever chose that. Sound now starts only from the "Turn on
   * sound" control in AudioControls, which is also the gesture that unmutes.
   * The mix itself defaults to muted; see DEFAULT_MIX in AudioEngine.ts.
   */
  const audio = useSpatialAudio({ autoUnlock: false })

  /*
   * The room connects only once you are actually in the world. With no server
   * running it reports 'offline', sample() returns 0 and nothing throws, so the
   * single-player experience is unaffected by a missing or sleeping backend.
   */
  const room = useRoom({
    enabled: present !== null,
    name: present?.name ?? '',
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
      /*
       * The field `useProximityVoice` has asked for since it was written and
       * that nothing ever supplied — so every voice was mixed as if the PA were
       * not there, including a conversation held in front of the stacks. See
       * `stageProximityAt`: the centre and the falloff are both derived from the
       * DJ rig's own published geometry, not typed here.
       *
       * Computed in this closure rather than inside src/voice because that
       * module imports nothing from src/world by design (see above).
       */
      stageProximity: stageProximityAt(localPose.x, localPose.z),
    }),
  })

  // Third person only: the brief rules out an eye-level view, and the client
  // confirmed the framing against a GTA V screenshot.
  const inWorld = present !== null && canRender3D
  const avatarId = present?.avatarId
  const appearance = useMemo(() => appearanceOf(avatarPresetOrDefault(avatarId)), [avatarId])

  /*
   * Scene is memoised and must not re-render on the HUD's once-a-second tick:
   * a whole-world re-render costs ~140 ms on an integrated GPU laptop. useRoom
   * returns a fresh object every render, so rebuild it only when a field does.
   */
  const {
    status, roomId, selfId, playerCount, capacity, error, inviteUrl, serverNow,
    clockOffsetMs, clockAccuracyMs, clockSynced, publish, sample, sendVoice, subscribeVoice,
  } = room
  const sceneRoom = useMemo(
    () => ({
      status, roomId, selfId, playerCount, capacity, error, inviteUrl, serverNow,
      clockOffsetMs, clockAccuracyMs, clockSynced, publish, sample, sendVoice, subscribeVoice,
    }),
    [
      status, roomId, selfId, playerCount, capacity, error, inviteUrl, serverNow,
      clockOffsetMs, clockAccuracyMs, clockSynced, publish, sample, sendVoice, subscribeVoice,
    ],
  )
  // Quantised so they change every couple of minutes, not every second: the
  // crowd fill and firework density do not need finer steps than this.
  const phase = Math.round(eveningPhase(clockHour, countdown) * 200) / 200
  const intensity = Math.round(fireworkIntensity(countdown) * 20) / 20
  // Blocked players are neither heard nor seen. The voice layer owns the list;
  // the renderer is told, so a blocked person's body and name tag go too.
  const blockedIds = useMemo(() => new Set(voice.blockedIds), [voice.blockedIds])

  return (
    <div className="relative h-full w-full bg-[#050912]">
      {/* Under the canvas, and gone the moment the canvas has something on it. */}
      {canRender3D && !worldDrawn && <StaticBackdrop />}
      {canRender3D ? (
        lobbyPainted && <Canvas
          /*
           * Touch devices get a lighter frame: pixel ratio capped at 1.5 (a
           * DPR-3 phone otherwise renders 2.25x the pixels of 2) and no shadow
           * pass, which re-draws every caster. Desktop is unchanged. Not yet
           * measured on a phone; see MEGA_COOK.md.
           */
          shadows={!coarsePointer}
          dpr={coarsePointer ? [1, 1.5] : [1, 2]}
          camera={{ position: [30, 26, 108], fov: 38, near: 0.1, far: 700 }}
        >
          <Scene
            daylight={daylight}
            intensity={intensity}
            inWorld={inWorld}
            appearance={appearance}
            audio={audio}
            room={sceneRoom}
            blockedIds={blockedIds}
            phase={phase}
            onFirstFrame={markWorldDrawn}
          />
        </Canvas>
      ) : (
        <StaticBackdrop />
      )}

      {/*
        THE OVERLAY. Every corner is spoken for, and each one earns its place:

          top-left      the wordmark and the clock (Hud)
          top-right     who you are — enter, leave, sound
          bottom-left   the thumbstick, with the map credit beneath it
          bottom-right  voice, and the people near you
          bottom-centre the lobby countdown, which is gone once you walk

        Nothing is centred at the TOP: that is the one place a wordmark would
        collide with the entry panel at every width under a laptop.

        Layers, bottom to top: canvas, Hud (z-10), interactive panels (z-20),
        the OpenStreetMap credit (z-45, above photo mode's letterbox), the mic dialog
        (z-50). Each wrapper is `pointer-events-none` so a drag that starts on
        empty overlay still reaches the canvas and turns the camera; the panels
        themselves opt back in.
      */}
      <HideInPhotoMode>
        <Hud
          value={countdown}
          inWorld={inWorld}
          canRender3D={canRender3D}
          coarsePointer={coarsePointer}
        />
      </HideInPhotoMode>

      {/*
        Top-right, right-aligned, in reading order: who you are, then how loud
        it is. The entry panel is 17rem, which clears a 320px screen with the
        padding — it does not need a second mobile layout.
      */}
      <HideInPhotoMode>
        <div className="pointer-events-none absolute top-0 right-0 z-20 flex max-w-full flex-col items-end gap-2 pt-[calc(0.75rem+env(safe-area-inset-top))] pr-[calc(0.75rem+env(safe-area-inset-right))] pb-3 pl-3 sm:pt-[calc(1.5rem+env(safe-area-inset-top))] sm:pr-[calc(1.5rem+env(safe-area-inset-right))] sm:pb-6 sm:pl-6">
          <EntryPanel
            inWorld={inWorld}
            waiting={waitingToEnter}
            onEnter={(profile) => {
              // Inside the Enter click, which browsers count as a gesture: start
              // hearing people now, since the consent dialog no longer opens here.
              voice.startListening()
              setVisitor(profile)
            }}
            onLeave={() => {
              setVisitor(null)
              setTalkRequested(false)
            }}
            actions={
              inWorld ? (
                <>
                  <AudioControls variant="icon" onEnable={audio.unlock} inWorld />
                  <PhotoButton />
                  <CardsButton />
                </>
              ) : undefined
            }
          />

          {/* In the world, sound is an icon in the identity chip above. */}
          {!inWorld && <AudioControls onEnable={audio.unlock} />}
          {/* Invite link, friends here, meet at the rain tree. src/components/friends. */}
          <FriendsCorner inWorld={inWorld} status={status} selfId={selfId} playerCount={playerCount} capacity={capacity} />
        </div>
      </HideInPhotoMode>

      {/* Near the big stage with the sound off: "Tap to hear the DJ". */}
      <HideInPhotoMode>{inWorld && <DjSoundHint audio={audio} />}</HideInPhotoMode>

      {/*
        Bottom-right: the mic, and who is within earshot. Diagonally opposite
        the thumbstick so a two-thumbed grip never has to choose between them.
      */}
      <HideInPhotoMode>
        {inWorld && (
          <div className="pointer-events-none absolute right-0 bottom-0 z-20 flex justify-end pt-3 pr-[calc(0.75rem+env(safe-area-inset-right))] pb-[calc(0.75rem+env(safe-area-inset-bottom))] pl-3 sm:pt-6 sm:pr-[calc(1.5rem+env(safe-area-inset-right))] sm:pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pl-6">
            <VoiceControls voice={voice} onRequestTalk={() => setTalkRequested(true)} />
          </div>
        )}
      </HideInPhotoMode>

      {/*
        Touch steering. Shows itself only on a coarse pointer, and feeds the
        same input state the keyboard and gamepad write to, so the controller
        never has to know where a movement came from.
      */}
      {inWorld && <TouchJoystick />}

      {/* ODbL. Required to be visible, so it outranks everything but the dialog. */}
      {/*
        Emote bar, crowd meter, the midnight prompt and the photo pill. Each
        piece anchors itself absolutely, so it can sit anywhere in the root.
        Binds 1-5, P, Enter and Esc, all ignored while a text field has focus.
      */}
      {/* Hides itself in photo mode: unmounting it would reset its state. */}
      {inWorld && <HintLine />}

      <SocialOverlay inWorld={inWorld} />
      {/* Midnight: the cheer at zero, the title card and the "I was there"
          badge. Always mounted so it hears T-0; draws only in the world. */}
      <MidnightMoment inWorld={inWorld} />
      {/* The boat pass. Positions itself bottom-centre clear of the emote bar
          and binds KeyE; inert until you are at the jetty kiosk. */}
      <BoatPassPrompt inWorld={inWorld} />
      {/* The one shared "press E" for every activity: src/world/interact. */}
      <InteractPrompt inWorld={inWorld} />
      {/* Riding the Flash Tower: height, auto/manual, up, down, drop, get off. src/world/flashtower. */}
      <FlashTowerHud inWorld={inWorld} />
      <ParkPlayHud inWorld={inWorld} />
      <CarnivalHud inWorld={inWorld} />
      <ColumbusHud inWorld={inWorld} />
      {/* Unstuck: centre of this area (R) and back to start (H). src/world/avatar/resetCentre. */}
      <HideInPhotoMode>
        <ResetButtons inWorld={inWorld} />
      </HideInPhotoMode>
      {/* Food at the stalls: menu, and what you are holding. */}
      <FoodStalls inWorld={inWorld} />
      {/* Dance game at the Veli DJ: rhythm panel, dance-off invites, toasts. */}
      <DanceGameOverlay inWorld={inWorld} />
      {/* Group photo spots: countdown and preview. src/world/photospots. */}
      <GroupPhotoOverlay inWorld={inWorld} />
      {/* Screen-edge pointers to friends and the meeting spot; moved by FriendsLayer. */}
      <FriendPointers inWorld={inWorld} />
      {/* Ring toss and balloon shoot at the food frontage: src/world/stallgames. */}
      <StallGameOverlay inWorld={inWorld} />
      {/* Greeting cards (G): chip, menu, received cards. src/components/greetings. */}
      <GreetingsOverlay inWorld={inWorld} room={room} blockedIds={blockedIds} />
      {/* Festival passport: button (B), book, stamps. src/components/passport. */}
      <PassportHud inWorld={inWorld} />
      {/* Star hunt: counter (above the passport button), hint, toasts. src/components/starhunt. */}
      <HideInPhotoMode>
        <StarHuntHud inWorld={inWorld} playerName={visitor?.name ?? null} />
      </HideInPhotoMode>
      {/* Resolution stars and the wish box: panels, notices, "Let it go". src/components/activities. */}
      <ActivitiesOverlay inWorld={inWorld} name={visitor?.name ?? ''} />
      {/* Sky lanterns at the walkway stand: wish, let go (free). src/components/lanterns. */}
      <LanternPanel inWorld={inWorld} />

      <Attribution />

      <VoiceConsent
        open={inWorld && voice.consentNeeded && talkRequested}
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
