import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  isVoiceSignal,
  reportSignal,
  type VoiceReportReason,
  type VoiceSend,
  type VoiceSubscribe,
} from './signalling'
import { MAX_PEERS, PeerMesh, VOICE_OPEN_RADIUS_M, webRtcAvailable, type PeerProblem } from './peerMesh'
import { SpatialVoice, VOICE_PLAYBACK_LIMIT, voiceGainForDistance } from './spatialVoice'
import { voiceBus, type VoiceBusState } from './voiceBus'
import { voiceReachFor } from './voiceReach'

/**
 * useProximityVoice — the one piece of voice the app mounts.
 *
 * It owns three things and nothing else: the peer mesh, the spatial graph, and
 * the ~10 Hz reconcile loop between them. Everything it needs from the rest of
 * the app arrives as parameters — `send`/`subscribe` for the room socket, and a
 * `getSnapshot` closure for positions — so `src/voice` imports nothing from
 * `src/net`, `src/world` or `src/audio`.
 *
 * WHY A POLLED LOOP INSTEAD OF REACT STATE FOR POSITIONS
 * Avatars move every frame. Feeding positions through props would re-render the
 * hook 60 times a second and churn the whole UI. Instead the caller hands us a
 * getter we read on a timer. 10 Hz is ample: at a walking 1.5 m/s that is 15 cm
 * of movement between updates, and the panner's own parameter ramps smooth the
 * steps into continuous motion.
 *
 * MICROPHONE POLICY
 * The mic is off until somebody taps a button. `enableMic` is the only path to
 * `getUserMedia` and it is only ever called from a click handler. Nothing in
 * this file runs it on mount, on entry, on reconnect, or on a timer.
 */

/** How often we reconcile peers, positions and levels. */
const VOICE_TICK_MS = 100
/** Someone talking within this distance ducks the music. */
export const DUCK_RADIUS_M = 5
/** Keep ducking this long after they stop, so pauses between words do not pump the music. */
const DUCK_RELEASE_MS = 600
/** At or above this stage proximity we show the "move away from the stage" hint. */
export const STAGE_HINT_THRESHOLD = 0.5
/** Strongest cut applied to voices right in front of the speaker stack. */
const STAGE_MAX_ATTENUATION = 0.78

export type VoicePeerInput = {
  id: string
  name: string
  /** Avatar position in world metres. */
  x: number
  z: number
}

export type VoiceSnapshot = {
  /**
   * The local AVATAR: position in metres and yaw in radians (forward is
   * (-sin yaw, 0, -cos yaw)). Must be the avatar, not a free camera — see
   * `SpatialVoice.setListener`.
   */
  self: { x: number; z: number; heading: number }
  /** Everyone else in the room. Ids absent from one tick to the next are dropped. */
  peers: readonly VoicePeerInput[]
  /**
   * 0 near silence, 1 standing in front of the DJ stacks. Voices are attenuated
   * by this, because shouting over a PA does not work in real life either.
   */
  stageProximity?: number
}

export type MicStatus = 'idle' | 'requesting' | 'on' | 'denied' | 'unavailable'

export type VoiceSpeaker = {
  id: string
  name: string
  /** Metres from your avatar. */
  distance: number
  speaking: boolean
  muted: boolean
  /** Within the nearest-8 playback budget and inside the 10 m radius. */
  audible: boolean
  /** 0..1 smoothed level, for a meter next to the name. */
  level: number
}

export type ProximityVoiceParams = {
  /** Our player id, or null while we are not in the world (voice stays dormant). */
  selfId: string | null
  /** Room socket send. Only ever receives `VoiceSignal`s. */
  send: VoiceSend
  /** Room socket subscribe. We filter for voice messages ourselves. */
  subscribe: VoiceSubscribe
  /** Read live avatar positions. Called ~10× a second; keep it cheap. */
  getSnapshot: () => VoiceSnapshot
  /** `KeyboardEvent.code` held down to talk. Default 'KeyV' (Space is jump). */
  pushToTalkKey?: string
}

export type ProximityVoice = {
  micEnabled: boolean
  micStatus: MicStatus
  /** Call from a click/tap handler only. Requests the mic and starts audio. */
  enableMic: () => Promise<void>
  /** Give the mic back; connections stay up so you can still hear people. */
  disableMic: () => void
  /** "Not now": no mic, but start the audio context so you can hear others. */
  declineMic: () => void
  /**
   * Start hearing people, with no mic and no consent question. Call from a
   * click/tap handler (the Enter click): the consent dialog now waits for the
   * first tap on Talk, so hearing others must not depend on answering it.
   */
  startListening: () => void
  /** The mic consent question has not been answered yet. */
  consentNeeded: boolean
  pttActive: boolean
  pushToTalk: boolean
  setPushToTalk: (on: boolean) => void
  /** For the on-screen push-to-talk button (pointerdown → true, pointerup → false). */
  setPttActive: (active: boolean) => void
  /** Nearby players, nearest first — the speaking indicator list. */
  speakers: VoiceSpeaker[]
  /** Toggle, or force with the second argument. Local only, instant. */
  mute: (playerId: string, muted?: boolean) => void
  /** Blocked players are neither heard nor seen (published on voiceBus). */
  block: (playerId: string, blocked?: boolean) => void
  /** Sends a moderation report to the server and mutes them for you straight away. */
  report: (playerId: string, reason: VoiceReportReason, note?: string) => void
  mutedIds: string[]
  blockedIds: string[]
  /** True near the DJ stage: show "move away from the stage to talk". */
  nearStage: boolean
  /** False when the browser cannot do WebRTC at all — hide the UI entirely. */
  available: boolean
  /** Set when a connection failed in a way a TURN server would have fixed. */
  networkWarning: boolean
}

const CONSENT_KEY = 'canarymas.voice.consent'

function readConsent(): 'allow' | 'later' | null {
  try {
    const stored = window.localStorage.getItem(CONSENT_KEY)
    return stored === 'allow' || stored === 'later' ? stored : null
  } catch {
    // Private mode / storage disabled — just show the modal.
    return null
  }
}

function writeConsent(value: 'allow' | 'later'): void {
  try {
    window.localStorage.setItem(CONSENT_KEY, value)
  } catch {
    // Not worth caring about.
  }
}

function distance2d(ax: number, az: number, bx: number, bz: number): number {
  const dx = ax - bx
  const dz = az - bz
  return Math.sqrt(dx * dx + dz * dz)
}

/** Coarse signature so the UI re-renders on real changes, not on every 15 cm. */
function speakerSignature(speakers: readonly VoiceSpeaker[]): string {
  return speakers
    .map(
      (s) =>
        `${s.id}:${Math.round(s.distance * 2)}:${s.speaking ? 1 : 0}:${s.muted ? 1 : 0}:${s.audible ? 1 : 0}`,
    )
    .join('|')
}

export function useProximityVoice({
  selfId,
  send,
  subscribe,
  getSnapshot,
  pushToTalkKey = 'KeyV',
}: ProximityVoiceParams): ProximityVoice {
  const available = useMemo(() => webRtcAvailable(), [])

  const [micStatus, setMicStatus] = useState<MicStatus>('idle')
  const [pttActive, setPttActiveState] = useState(false)
  const [pushToTalk, setPushToTalkState] = useState(false)
  const [speakers, setSpeakers] = useState<VoiceSpeaker[]>([])
  const [mutedIds, setMutedIds] = useState<string[]>([])
  const [blockedIds, setBlockedIds] = useState<string[]>([])
  const [nearStage, setNearStage] = useState(false)
  const [networkWarning, setNetworkWarning] = useState(false)
  const [consentAnswered, setConsentAnswered] = useState(() =>
    typeof window === 'undefined' ? true : readConsent() === 'later',
  )

  // Live values the tick reads without being a dependency of anything. Seeded
  // with the first render's values and refreshed after every render, so the
  // interval always calls the newest closures without restarting.
  const sendRef = useRef(send)
  const subscribeRef = useRef(subscribe)
  const snapshotRef = useRef(getSnapshot)
  useEffect(() => {
    sendRef.current = send
    subscribeRef.current = subscribe
    snapshotRef.current = getSnapshot
  })

  const meshRef = useRef<PeerMesh | null>(null)
  const spatialRef = useRef<SpatialVoice | null>(null)
  const micStreamRef = useRef<MediaStream | null>(null)
  const mutedRef = useRef<Set<string>>(new Set())
  const blockedRef = useRef<Set<string>>(new Set())
  const speakerSigRef = useRef('')
  const duckUntilRef = useRef(0)
  const talkingRef = useRef(false)

  const spatial = useCallback((): SpatialVoice => {
    spatialRef.current ??= new SpatialVoice()
    return spatialRef.current
  }, [])

  // ── mesh lifecycle ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (!available || !selfId) return
    const graph = spatial()
    const mesh = new PeerMesh({
      selfId,
      send: (signal) => {
        sendRef.current(signal)
      },
      onStream: (peerId, stream) => {
        graph.attach(peerId, stream)
      },
      onPeerClosed: (peerId) => {
        graph.detach(peerId)
      },
      onProblem: (_peerId, problem: PeerProblem) => {
        if (problem === 'needs-turn') setNetworkWarning(true)
      },
    })
    mesh.setBlocked(blockedRef.current)
    meshRef.current = mesh

    const unsubscribe = subscribeRef.current((message) => {
      // Everything off the wire is untrusted; `isVoiceSignal` is the gate.
      if (isVoiceSignal(message)) mesh.handleSignal(message)
    })

    return () => {
      unsubscribe()
      mesh.close()
      meshRef.current = null
      voiceBus.reset()
    }
  }, [available, selfId, spatial])

  // Tear the audio graph and microphone down when we leave the world entirely.
  useEffect(() => {
    if (selfId) return
    micStreamRef.current?.getTracks().forEach((track) => {
      track.stop()
    })
    micStreamRef.current = null
    spatialRef.current?.dispose()
    spatialRef.current = null
    setMicStatus('idle')
    setSpeakers([])
    speakerSigRef.current = ''
  }, [selfId])

  // ── the reconcile loop ──────────────────────────────────────────────────────
  useEffect(() => {
    if (!available || !selfId) return
    const graph = spatial()

    const tick = () => {
      const mesh = meshRef.current
      if (!mesh) return
      const snapshot = snapshotRef.current()
      const { self } = snapshot
      const stageProximity = Math.max(0, Math.min(1, snapshot.stageProximity ?? 0))
      const blocked = blockedRef.current
      const muted = mutedRef.current

      // 1. Who is near enough to be worth a connection?
      const distances = new Map<string, number>()
      const nearby: { peer: VoicePeerInput; distance: number; metres: number }[] = []
      for (const peer of snapshot.peers) {
        if (peer.id === selfId || blocked.has(peer.id)) continue
        const metres = distance2d(self.x, self.z, peer.x, peer.z)
        // Friends carry further (voiceReach.ts): opened, ranked and panned as
        // if they stood closer. 1 for everyone else, so nothing else changes.
        const d = metres / voiceReachFor(peer.id)
        distances.set(peer.id, d)
        if (d <= VOICE_OPEN_RADIUS_M) nearby.push({ peer, distance: d, metres })
      }
      mesh.syncPeers(distances)

      // 2. Listener follows the avatar.
      graph.setListener(self.x, self.z, self.heading)

      // 3. Nearest-8 wins the playback budget; the rest are silenced but stay
      //    connected, so stepping back towards them is instant.
      nearby.sort((a, b) => a.distance - b.distance)
      const stageGain = 1 - STAGE_MAX_ATTENUATION * stageProximity
      const audible = new Set<string>()
      nearby.forEach(({ peer }, index) => {
        const withinBudget = index < VOICE_PLAYBACK_LIMIT
        const isMuted = muted.has(peer.id)
        const gain = withinBudget && !isMuted ? stageGain : 0
        if (withinBudget && !isMuted) audible.add(peer.id)
        const reach = voiceReachFor(peer.id)
        graph.setVoice(
          peer.id,
          self.x + (peer.x - self.x) / reach,
          self.z + (peer.z - self.z) / reach,
          gain,
        )
      })

      // 4. Levels → speaking indicators and ducking.
      const { remote, localSpeaking } = graph.sampleSpeaking()
      const speakingSet = new Set(remote)
      const speakingIds: string[] = []
      if (localSpeaking && talkingRef.current) speakingIds.push(selfId)

      let duckNow = false
      const next: VoiceSpeaker[] = nearby.map(({ peer, distance, metres }) => {
        const speaking = speakingSet.has(peer.id)
        if (speaking) speakingIds.push(peer.id)
        if (speaking && !muted.has(peer.id) && distance <= DUCK_RADIUS_M) duckNow = true
        return {
          id: peer.id,
          name: peer.name,
          distance: metres,
          speaking,
          muted: muted.has(peer.id),
          audible: audible.has(peer.id),
          level: speaking ? Math.min(1, voiceGainForDistance(distance) + 0.25) : 0,
        }
      })

      const now = performance.now()
      if (duckNow) duckUntilRef.current = now + DUCK_RELEASE_MS
      const ducking = now < duckUntilRef.current

      const busState: VoiceBusState = {
        ducking,
        speakingIds,
        blockedIds: [...blocked],
      }
      voiceBus.publish(busState)

      // 5. Push to React only when something a human would notice changed.
      const signature = speakerSignature(next)
      if (signature !== speakerSigRef.current) {
        speakerSigRef.current = signature
        setSpeakers(next)
      }
      setNearStage(stageProximity >= STAGE_HINT_THRESHOLD)
    }

    const handle = window.setInterval(tick, VOICE_TICK_MS)
    tick()
    return () => {
      window.clearInterval(handle)
    }
  }, [available, selfId, spatial])

  // ── microphone ──────────────────────────────────────────────────────────────

  /** Apply "should my track actually be sending right now?" */
  const applyTalkState = useCallback((talking: boolean) => {
    talkingRef.current = talking
    const stream = micStreamRef.current
    if (!stream) return
    for (const track of stream.getAudioTracks()) track.enabled = talking
  }, [])

  useEffect(() => {
    if (micStatus !== 'on') {
      applyTalkState(false)
      return
    }
    applyTalkState(!pushToTalk || pttActive)
  }, [micStatus, pushToTalk, pttActive, applyTalkState])

  const disableMic = useCallback(() => {
    const stream = micStreamRef.current
    micStreamRef.current = null
    meshRef.current?.setLocalTrack(null)
    spatialRef.current?.attachLocal(null)
    if (stream) {
      for (const track of stream.getTracks()) {
        track.onended = null
        track.stop()
      }
    }
    setMicStatus('idle')
  }, [])

  // `track.onended` needs the latest `disableMic` without re-running the effect
  // that installed it.
  const disableMicRef = useRef(disableMic)
  useEffect(() => {
    disableMicRef.current = disableMic
  }, [disableMic])

  const enableMic = useCallback(async () => {
    setConsentAnswered(true)
    writeConsent('allow')
    if (!available) {
      setMicStatus('unavailable')
      return
    }
    // The audio context can only start inside the gesture that got us here, and
    // we want it running even if the mic request is then refused — so start it
    // first, and keep hearing people either way.
    const graph = spatial()
    await graph.start()
    // Left the world while the audio was starting: do not ask for a microphone.
    if (spatialRef.current !== graph) return

    const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices
    if (!media?.getUserMedia) {
      setMicStatus('unavailable')
      return
    }
    if (micStreamRef.current) {
      setMicStatus('on')
      return
    }

    setMicStatus('requesting')
    try {
      const stream = await media.getUserMedia({
        audio: {
          // A crowd is a hard room: both of these matter more than fidelity.
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          // Mono — the spatial position comes from our panner, not the capture.
          channelCount: 1,
        },
        video: false,
      })
      if (spatialRef.current !== graph) {
        // Left the world while the permission prompt was up: nothing else would
        // ever switch this microphone off.
        for (const track of stream.getTracks()) track.stop()
        return
      }
      micStreamRef.current = stream
      const [track] = stream.getAudioTracks()
      if (!track) {
        setMicStatus('unavailable')
        return
      }
      // Start muted when push-to-talk is on, so enabling the mic never opens a
      // live channel the person did not expect.
      track.enabled = !pushToTalk
      track.onended = () => {
        // Headset unplugged or permission revoked mid-session.
        disableMicRef.current()
      }
      meshRef.current?.setLocalTrack(track)
      graph.attachLocal(stream)
      setMicStatus('on')
    } catch (error) {
      // NotAllowedError (denied), NotFoundError (no mic), anything else — all
      // land in the same place: we carry on without a microphone.
      const denied = error instanceof DOMException && error.name === 'NotAllowedError'
      setMicStatus(denied ? 'denied' : 'unavailable')
    }
  }, [available, pushToTalk, spatial])

  const declineMic = useCallback(() => {
    setConsentAnswered(true)
    writeConsent('later')
    // "Not now" is still a user gesture — use it to start the audio context so
    // the person can hear the people around them without any microphone.
    void spatial().start()
  }, [spatial])

  const startListening = useCallback(() => {
    void spatial().start()
  }, [spatial])

  // ── push to talk ────────────────────────────────────────────────────────────
  const setPttActive = useCallback((active: boolean) => {
    setPttActiveState(active)
  }, [])

  const setPushToTalk = useCallback((on: boolean) => {
    setPushToTalkState(on)
    if (on) setPttActiveState(false)
  }, [])

  useEffect(() => {
    if (!pushToTalk || micStatus !== 'on') return
    const isTyping = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false
      return (
        target.isContentEditable ||
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT'
      )
    }
    const down = (event: KeyboardEvent) => {
      if (event.code !== pushToTalkKey || event.repeat || isTyping(event.target)) return
      setPttActiveState(true)
    }
    const up = (event: KeyboardEvent) => {
      if (event.code !== pushToTalkKey) return
      setPttActiveState(false)
    }
    // Releasing the key while the tab is not focused never fires keyup, which
    // would leave the mic open. Treat losing focus as letting go.
    const release = () => {
      setPttActiveState(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', release)
    document.addEventListener('visibilitychange', release)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', release)
      document.removeEventListener('visibilitychange', release)
      setPttActiveState(false)
    }
  }, [pushToTalk, micStatus, pushToTalkKey])

  // ── mute / block / report ───────────────────────────────────────────────────
  const mute = useCallback((playerId: string, muted?: boolean) => {
    const set = mutedRef.current
    const next = muted ?? !set.has(playerId)
    if (next) set.add(playerId)
    else set.delete(playerId)
    setMutedIds([...set])
    // Force the next tick to repaint the list even if nothing else moved.
    speakerSigRef.current = ''
  }, [])

  const block = useCallback((playerId: string, blocked?: boolean) => {
    const set = blockedRef.current
    const next = blocked ?? !set.has(playerId)
    if (next) set.add(playerId)
    else set.delete(playerId)
    setBlockedIds([...set])
    // Hear nothing: drop the connection and the audio node immediately rather
    // than waiting for the next proximity tick.
    meshRef.current?.setBlocked(set)
    if (next) spatialRef.current?.detach(playerId)
    // See nothing: published on the bus for the avatar renderer.
    voiceBus.publish({ ...voiceBus.state, blockedIds: [...set] })
    speakerSigRef.current = ''
  }, [])

  const report = useCallback(
    (playerId: string, reason: VoiceReportReason, note?: string) => {
      if (!selfId) return
      sendRef.current(reportSignal(selfId, playerId, reason, note))
      // Reporting someone and then still having to listen to them would be
      // absurd — mute is implied.
      mute(playerId, true)
    },
    [selfId, mute],
  )

  const micEnabled = micStatus === 'on'

  return {
    micEnabled,
    micStatus,
    enableMic,
    disableMic,
    declineMic,
    startListening,
    consentNeeded: available && selfId !== null && !consentAnswered,
    pttActive,
    pushToTalk,
    setPushToTalk,
    setPttActive,
    speakers,
    mute,
    block,
    report,
    mutedIds,
    blockedIds,
    nearStage,
    available,
    networkWarning,
  }
}

/** Re-exported so UI can show "8 nearest" without importing the mesh internals. */
export { MAX_PEERS, VOICE_PLAYBACK_LIMIT }
