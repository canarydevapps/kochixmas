import {
  byeSignal,
  candidateSignal,
  descriptionSignal,
  isPolitePeer,
  type VoiceCandidate,
  type VoiceSdp,
  type VoiceSend,
  type VoiceSignal,
} from './signalling'

/**
 * peerMesh — the WebRTC side of proximity voice.
 *
 * WHY A MESH AND NOT AN SFU
 * Voice is proximity-limited. You hold an RTCPeerConnection only to players
 * standing within `VOICE_OPEN_RADIUS_M` of your avatar, and we hard-cap at
 * `MAX_PEERS` (8) — the same 8 the spatial graph is allowed to play. So peer
 * count is bounded by how many people can physically crowd around you, not by
 * how many people are in the room: 500 visitors on the promenade still means
 * ≤8 connections per browser. That is what makes a free-tier, server-less media
 * path viable — the room server only ever relays small JSON blobs.
 *
 * WHY HYSTERESIS
 * Two radii, not one. A connection opens at 10 m and does not close until the
 * peer has been beyond 13 m for `CLOSE_GRACE_MS`. Without that, somebody pacing
 * along the 10 m line would make both browsers build and tear down a DTLS/ICE
 * session every couple of seconds — expensive, audible as clicks, and a flood of
 * signalling. The 3 m band plus the grace timer means you have to actually walk
 * away for the connection to go.
 *
 * WHY PERFECT NEGOTIATION
 * Both ends notice each other on the same tick, so simultaneous offers are the
 * normal case here, not an edge case. See `isPolitePeer` in signalling.ts.
 */

/** Open a connection at or inside this distance (metres). Matches the audible range. */
export const VOICE_OPEN_RADIUS_M = 10
/** Only consider closing once the peer is beyond this (metres). */
export const VOICE_CLOSE_RADIUS_M = 13
/** …and has stayed out there this long. */
export const CLOSE_GRACE_MS = 2500
/** Hard ceiling on simultaneous peer connections — same as the playback cap. */
export const MAX_PEERS = 8

/** Mono, ~24 kbps is plenty for speech and keeps a phone on 4G comfortable. */
const OPUS_MAX_BITRATE = 24_000

export type PeerProblem = 'connection-failed' | 'needs-turn'

export type PeerMeshOptions = {
  /** Our own player id — used as the `from` on every signal and for politeness. */
  selfId: string
  /** Puts a signal on the room socket. Supplied by the caller; voice never imports src/net. */
  send: VoiceSend
  /** A remote peer's audio arrived. Hand it to the spatial graph. */
  onStream: (peerId: string, stream: MediaStream) => void
  /** A peer connection went away (walked off, left, blocked, or failed). */
  onPeerClosed: (peerId: string) => void
  /** Optional: surface network trouble to the UI (see TURN notes below). */
  onProblem?: (peerId: string, problem: PeerProblem) => void
}

type Peer = {
  readonly id: string
  readonly pc: RTCPeerConnection
  /** Perfect-negotiation role, derived from the two ids. */
  readonly polite: boolean
  transceiver: RTCRtpTransceiver | null
  makingOffer: boolean
  ignoreOffer: boolean
  answerPending: boolean
  /** Candidates that arrived before we had a remote description. */
  pendingCandidates: VoiceCandidate[]
  /** `performance.now()` when the peer first went beyond the close radius. */
  outsideSince: number | null
}

type TurnEnv = {
  VITE_TURN_URL?: string
  VITE_TURN_USERNAME?: string
  VITE_TURN_CREDENTIAL?: string
  /** '1' to force relay-only, useful for testing the TURN path. */
  VITE_TURN_FORCE_RELAY?: string
}

/**
 * ICE configuration.
 *
 * STUN is free public infrastructure and is all that most people need: two
 * browsers on ordinary home or mobile networks connect directly, peer to peer,
 * costing us nothing.
 *
 * TURN relays media through a server and is only needed behind symmetric NAT or
 * strict corporate firewalls (realistically a single-digit percentage of
 * visitors). We do not run one by default. Point `VITE_TURN_URL` at a free-tier
 * or self-hosted coturn with `VITE_TURN_USERNAME` / `VITE_TURN_CREDENTIAL` and
 * those visitors start connecting too.
 *
 * WITHOUT TURN we degrade gracefully rather than hanging: the connection
 * attempt fails, we report `needs-turn`, the UI says voice could not connect on
 * this network, and everything else in the world keeps working. We never block
 * entry on voice.
 */
export function buildIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [
    {
      urls: [
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
        'stun:stun.cloudflare.com:3478',
      ],
    },
  ]
  // Cast rather than index `import.meta.env` directly: vite/client types it with
  // an `any` index signature, which this codebase does not allow.
  const env = import.meta.env as unknown as TurnEnv
  const url = env.VITE_TURN_URL?.trim()
  if (url) {
    servers.push({
      urls: url.split(',').map((part) => part.trim()).filter(Boolean),
      username: env.VITE_TURN_USERNAME ?? '',
      credential: env.VITE_TURN_CREDENTIAL ?? '',
    })
  }
  return servers
}

function forceRelay(): boolean {
  const env = import.meta.env as unknown as TurnEnv
  return env.VITE_TURN_FORCE_RELAY === '1' && Boolean(env.VITE_TURN_URL)
}

/** True when the browser can do WebRTC at all (old Safari, locked-down WebViews). */
export function webRtcAvailable(): boolean {
  return typeof RTCPeerConnection === 'function'
}

/**
 * Nudge Opus towards cheap, intelligible mono speech.
 *
 * `stereo=0` / `sprop-stereo=0`  — one channel; the spatial position comes from
 *                                  our own PannerNode, so stereo capture would
 *                                  only waste bits and fight the panning.
 * `maxaveragebitrate`            — speech does not need music bitrates.
 * `useinbandfec=1`               — survive packet loss on patchy mobile data.
 * `usedtx=1`                     — stop sending while silent. In a crowd most
 *                                  of your 8 peers are quiet most of the time,
 *                                  so this is the single biggest saving.
 * `a=red` is filtered out of codec preferences: Chrome's RED wrapper roughly
 * doubles the bitrate for redundancy we do not need on top of FEC.
 */
export function preferMonoOpus(sdp: string): string {
  const rtpmap = /a=rtpmap:(\d+) opus\/48000\/2/i.exec(sdp)
  if (!rtpmap) return sdp
  const pt = rtpmap[1]
  const wanted = `stereo=0;sprop-stereo=0;maxaveragebitrate=${OPUS_MAX_BITRATE};useinbandfec=1;usedtx=1`
  const fmtp = new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`)
  if (fmtp.test(sdp)) {
    return sdp.replace(fmtp, (_match, params: string) => {
      const kept = params
        .split(';')
        .map((p) => p.trim())
        .filter(
          (p) =>
            p.length > 0 &&
            !/^(stereo|sprop-stereo|maxaveragebitrate|useinbandfec|usedtx)=/i.test(p),
        )
      return `a=fmtp:${pt} ${[...kept, wanted].join(';')}`
    })
  }
  return sdp.replace(rtpmap[0], `${rtpmap[0]}\r\na=fmtp:${pt} ${wanted}`)
}

function withMonoOpus(description: RTCSessionDescriptionInit): VoiceSdp {
  return {
    type: description.type,
    sdp: description.sdp ? preferMonoOpus(description.sdp) : description.sdp,
  }
}

// Return type inferred: the DOM lib names this `RTCRtpCodecCapability[]` in some
// versions and `RTCRtpCodec[]` in others.
function audioCodecPreferences() {
  // `typeof` on the bare global first: older WebViews do not declare it at all,
  // and property access on an undeclared identifier throws.
  if (typeof RTCRtpReceiver === 'undefined') return null
  if (typeof RTCRtpReceiver.getCapabilities !== 'function') return null
  const caps = RTCRtpReceiver.getCapabilities('audio')
  if (!caps) return null
  const usable = caps.codecs.filter((codec) => !/\/red$/i.test(codec.mimeType))
  const opus = usable.filter((codec) => /\/opus$/i.test(codec.mimeType))
  if (opus.length === 0) return null
  return [...opus, ...usable.filter((codec) => !/\/opus$/i.test(codec.mimeType))]
}

export class PeerMesh {
  readonly #opts: PeerMeshOptions
  readonly #peers = new Map<string, Peer>()
  readonly #blocked = new Set<string>()
  #localTrack: MediaStreamTrack | null = null
  #sawRelayCandidate = false
  #closed = false

  constructor(options: PeerMeshOptions) {
    this.#opts = options
  }

  get peerIds(): string[] {
    return [...this.#peers.keys()]
  }

  get peerCount(): number {
    return this.#peers.size
  }

  /**
   * Attach (or detach, with `null`) the microphone track.
   *
   * Connections exist whether or not we are talking — a listener with the mic
   * off still needs to receive. So every peer starts `recvonly` and flips to
   * `sendrecv` here, which triggers one renegotiation. Push-to-talk does NOT go
   * through this path: it toggles `track.enabled`, which costs nothing.
   */
  setLocalTrack(track: MediaStreamTrack | null): void {
    this.#localTrack = track
    for (const peer of this.#peers.values()) this.#applyLocalTrack(peer)
  }

  /** Blocked peers are disconnected at once and refused on the way back in. */
  setBlocked(ids: Iterable<string>): void {
    this.#blocked.clear()
    for (const id of ids) {
      this.#blocked.add(id)
      if (this.#peers.has(id)) this.#closePeer(id, true)
    }
  }

  /**
   * Reconcile open connections against who is nearby. Call on a timer (~5–10 Hz
   * is plenty; this is not a per-frame job).
   *
   * @param distances player id → metres from our avatar. Ids absent from the
   *        map are treated as gone from the room and dropped immediately.
   */
  syncPeers(distances: ReadonlyMap<string, number>): void {
    if (this.#closed) return
    const now = performance.now()

    for (const peer of [...this.#peers.values()]) {
      const distance = distances.get(peer.id)
      if (distance === undefined) {
        this.#closePeer(peer.id, true)
        continue
      }
      if (distance > VOICE_CLOSE_RADIUS_M) {
        peer.outsideSince ??= now
        if (now - peer.outsideSince > CLOSE_GRACE_MS) this.#closePeer(peer.id, true)
      } else {
        peer.outsideSince = null
      }
    }

    // Open towards the nearest newcomers first, so the people you are standing
    // next to win the 8 slots over someone at the edge of the radius.
    const candidates = [...distances.entries()]
      .filter(([id, d]) => d <= VOICE_OPEN_RADIUS_M && !this.#peers.has(id) && !this.#blocked.has(id) && id !== this.#opts.selfId)
      .sort((a, b) => a[1] - b[1])

    for (const [id] of candidates) {
      if (this.#peers.size >= MAX_PEERS) break
      this.#openPeer(id)
    }

    // If incoming offers pushed us over the cap, drop the farthest away.
    if (this.#peers.size > MAX_PEERS) {
      const farthest = [...this.#peers.keys()]
        .map((id) => [id, distances.get(id) ?? Number.POSITIVE_INFINITY] as const)
        .sort((a, b) => b[1] - a[1])
      for (const [id] of farthest.slice(0, this.#peers.size - MAX_PEERS)) {
        this.#closePeer(id, true)
      }
    }
  }

  /** Feed every room message that `isVoiceSignal` accepted and is addressed to us. */
  handleSignal(signal: VoiceSignal): void {
    if (this.#closed) return
    if (signal.to !== this.#opts.selfId) return
    if (signal.from === this.#opts.selfId) return
    if (this.#blocked.has(signal.from)) return

    switch (signal.type) {
      case 'voice/desc':
        void this.#onDescription(signal.from, signal.description)
        break
      case 'voice/ice':
        void this.#onCandidate(signal.from, signal.candidate)
        break
      case 'voice/bye':
        this.#closePeer(signal.from, false)
        break
      case 'voice/report':
        // Reports are server-side only; clients never receive them.
        break
    }
  }

  /** Tear the whole mesh down (leaving the world, mic revoked, unmount). */
  close(): void {
    this.#closed = true
    for (const id of [...this.#peers.keys()]) this.#closePeer(id, true)
  }

  // ── internals ───────────────────────────────────────────────────────────────

  #openPeer(id: string): Peer | null {
    if (!webRtcAvailable()) return null
    const existing = this.#peers.get(id)
    if (existing) return existing

    const pc = new RTCPeerConnection({
      iceServers: buildIceServers(),
      iceTransportPolicy: forceRelay() ? 'relay' : 'all',
      // Speech is a trickle; a small pool keeps gathering snappy without the
      // battery cost of pre-gathering for a connection we may never make.
      iceCandidatePoolSize: 1,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    })

    const peer: Peer = {
      id,
      pc,
      polite: isPolitePeer(this.#opts.selfId, id),
      transceiver: null,
      makingOffer: false,
      ignoreOffer: false,
      answerPending: false,
      pendingCandidates: [],
      outsideSince: null,
    }
    this.#peers.set(id, peer)

    // One audio transceiver per connection. Both ends add one; during
    // setRemoteDescription an unassociated transceiver of the same kind is
    // matched to the offer's m-line, so simultaneous setup still yields a
    // single audio stream rather than two.
    try {
      peer.transceiver = pc.addTransceiver('audio', {
        direction: this.#localTrack ? 'sendrecv' : 'recvonly',
      })
      const preferences = audioCodecPreferences()
      if (preferences && typeof peer.transceiver.setCodecPreferences === 'function') {
        peer.transceiver.setCodecPreferences(preferences)
      }
      this.#applyLocalTrack(peer)
    } catch (error) {
      console.warn('[voice] could not set up transceiver', error)
    }

    pc.onnegotiationneeded = () => {
      void this.#negotiate(peer)
    }

    pc.onicecandidate = (event) => {
      if (!event.candidate) {
        this.#opts.send(candidateSignal(this.#opts.selfId, id, null))
        return
      }
      const json = event.candidate.toJSON()
      if (typeof json.candidate !== 'string' || json.candidate.length === 0) return
      if (event.candidate.type === 'relay') this.#sawRelayCandidate = true
      this.#opts.send(
        candidateSignal(this.#opts.selfId, id, {
          candidate: json.candidate,
          sdpMid: json.sdpMid,
          sdpMLineIndex: json.sdpMLineIndex,
          usernameFragment: json.usernameFragment,
        }),
      )
    }

    pc.ontrack = (event) => {
      const stream = event.streams[0] ?? new MediaStream([event.track])
      this.#opts.onStream(id, stream)
    }

    pc.oniceconnectionstatechange = () => {
      // A walk behind a building is a network path change, not a hang-up:
      // restart ICE once before giving up on the connection.
      if (pc.iceConnectionState === 'failed') {
        try {
          pc.restartIce()
        } catch (error) {
          console.warn('[voice] restartIce failed', error)
        }
      }
    }

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        // No relay candidate ever showed up and the direct path failed — this is
        // exactly the NAT case a TURN server would have fixed.
        const problem: PeerProblem = this.#sawRelayCandidate ? 'connection-failed' : 'needs-turn'
        this.#opts.onProblem?.(id, problem)
        this.#closePeer(id, true)
      } else if (pc.connectionState === 'closed') {
        this.#closePeer(id, false)
      }
    }

    return peer
  }

  #applyLocalTrack(peer: Peer): void {
    const transceiver = peer.transceiver
    if (!transceiver) return
    const sender = transceiver.sender
    void sender
      .replaceTrack(this.#localTrack)
      .then(() => {
        if (this.#localTrack) {
          if (transceiver.direction === 'recvonly') transceiver.direction = 'sendrecv'
          this.#tuneSender(sender)
        } else if (transceiver.direction === 'sendrecv') {
          transceiver.direction = 'recvonly'
        }
      })
      .catch((error: unknown) => {
        console.warn('[voice] replaceTrack failed', error)
      })
  }

  #tuneSender(sender: RTCRtpSender): void {
    try {
      const params = sender.getParameters()
      if (!params.encodings || params.encodings.length === 0) return
      params.encodings[0] = {
        ...params.encodings[0],
        maxBitrate: OPUS_MAX_BITRATE,
        networkPriority: 'high',
        priority: 'high',
      }
      void sender.setParameters(params).catch((error: unknown) => {
        console.warn('[voice] setParameters failed', error)
      })
    } catch (error) {
      console.warn('[voice] getParameters failed', error)
    }
  }

  async #negotiate(peer: Peer): Promise<void> {
    if (this.#closed || !this.#peers.has(peer.id)) return
    try {
      peer.makingOffer = true
      const offer = await peer.pc.createOffer()
      const munged = withMonoOpus(offer)
      await peer.pc.setLocalDescription(munged as RTCSessionDescriptionInit)
      this.#opts.send(descriptionSignal(this.#opts.selfId, peer.id, munged))
    } catch (error) {
      console.warn('[voice] negotiation failed', error)
    } finally {
      peer.makingOffer = false
    }
  }

  async #onDescription(from: string, description: VoiceSdp): Promise<void> {
    if (this.#peers.size >= MAX_PEERS && !this.#peers.has(from)) {
      // Already as crowded as we allow. Say no politely so the far end stops
      // waiting instead of sitting in 'connecting' until ICE times out.
      this.#opts.send(byeSignal(this.#opts.selfId, from))
      return
    }
    const peer = this.#peers.get(from) ?? this.#openPeer(from)
    if (!peer) return
    const { pc } = peer

    const readyForOffer = !peer.makingOffer && (pc.signalingState === 'stable' || peer.answerPending)
    const offerCollision = description.type === 'offer' && !readyForOffer
    peer.ignoreOffer = !peer.polite && offerCollision
    if (peer.ignoreOffer) return

    try {
      peer.answerPending = description.type === 'answer'
      await pc.setRemoteDescription(description as RTCSessionDescriptionInit)
      peer.answerPending = false

      // Candidates can legally arrive before the description they belong to.
      const queued = peer.pendingCandidates
      peer.pendingCandidates = []
      for (const candidate of queued) {
        try {
          await pc.addIceCandidate(candidate)
        } catch (error) {
          console.warn('[voice] queued candidate rejected', error)
        }
      }

      if (description.type === 'offer') {
        const answer = await pc.createAnswer()
        const munged = withMonoOpus(answer)
        await pc.setLocalDescription(munged as RTCSessionDescriptionInit)
        this.#opts.send(descriptionSignal(this.#opts.selfId, from, munged))
      }
    } catch (error) {
      peer.answerPending = false
      console.warn('[voice] setRemoteDescription failed', error)
    }
  }

  async #onCandidate(from: string, candidate: VoiceCandidate | null): Promise<void> {
    const peer = this.#peers.get(from)
    if (!peer) return
    if (candidate === null) {
      try {
        await peer.pc.addIceCandidate()
      } catch {
        // End-of-candidates is advisory; some browsers reject the empty form.
      }
      return
    }
    if (!peer.pc.remoteDescription) {
      peer.pendingCandidates.push(candidate)
      return
    }
    try {
      await peer.pc.addIceCandidate(candidate)
    } catch (error) {
      // Expected when we deliberately ignored a colliding offer.
      if (!peer.ignoreOffer) console.warn('[voice] candidate rejected', error)
    }
  }

  #closePeer(id: string, announce: boolean): void {
    const peer = this.#peers.get(id)
    if (!peer) return
    this.#peers.delete(id)
    peer.pc.onnegotiationneeded = null
    peer.pc.onicecandidate = null
    peer.pc.ontrack = null
    peer.pc.oniceconnectionstatechange = null
    peer.pc.onconnectionstatechange = null
    try {
      peer.pc.close()
    } catch (error) {
      console.warn('[voice] close failed', error)
    }
    if (announce) this.#opts.send(byeSignal(this.#opts.selfId, id))
    this.#opts.onPeerClosed(id)
  }
}
