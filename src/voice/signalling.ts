/**
 * Proximity voice signalling contract.
 *
 * ──────────────────────────────────────────────────────────────────────────────
 * FOR WHOEVER OWNS THE ROOM SERVER / `src/net/*`
 * ──────────────────────────────────────────────────────────────────────────────
 * Voice needs exactly one thing from the room: a way to hand a small JSON blob
 * to one named player in the same room, and to receive the ones addressed to me.
 * There is no voice state on the server, no rooms-within-rooms, no SFU.
 *
 * Four message types, all flat, all JSON, all discriminated on `type`:
 *
 *   voice/desc    an SDP offer or answer      { to, from, description }
 *   voice/ice     one ICE candidate           { to, from, candidate }
 *   voice/bye     "I closed our connection"   { to, from }
 *   voice/report  a moderation report         { to, from, reason, note? }
 *
 * Server responsibilities:
 *
 *  1. ROUTE, don't interpret. For `voice/desc`, `voice/ice` and `voice/bye`:
 *     forward the message verbatim to the socket whose player id === `to`, if
 *     that player is in the same room as the sender. Drop it otherwise. Never
 *     broadcast — these are point-to-point by definition.
 *  2. STAMP `from`. Overwrite the client-supplied `from` with the authenticated
 *     sender id before forwarding. Otherwise a client can impersonate a peer and
 *     hijack a negotiation. The client fills `from` in only so the shape is
 *     uniform; treat the incoming value as untrusted.
 *  3. RATE LIMIT. A healthy client sends on the order of 30–60 messages per new
 *     peer (mostly ICE candidates) and then goes quiet. Something like 120
 *     voice/* messages per 10 s per socket is generous; above that, drop.
 *  4. SIZE CAP. An SDP blob is a few KB. Reject `voice/desc` over ~16 KB and
 *     `voice/ice` over ~1 KB.
 *  5. `voice/report` is the exception: it is NOT forwarded to `to` (that would
 *     tell the reported player they were reported). Log it server-side with both
 *     ids, the room, and a timestamp, for a human to look at later.
 *  6. DISCONNECTS. When a player leaves the room, the server does not need to
 *     tell voice anything special — the existing presence/leave message is
 *     enough, the hook reads the player list. `voice/bye` is only a courtesy
 *     "tear down now" so the far end does not wait for an ICE timeout.
 *
 * Nothing here imports from `src/net`. The hook is handed `send` and
 * `subscribe` as parameters, so these types are the entire coupling surface —
 * `VoiceSignal` can be unioned straight into the room protocol's message type.
 *
 * ──────────────────────────────────────────────────────────────────────────────
 * WHY A MESH IS FINE HERE (the thing that makes all of this cheap)
 * ──────────────────────────────────────────────────────────────────────────────
 * A full mesh normally scales terribly: n players means n-1 connections each.
 * But voice here is proximity-limited — you only ever hold a connection to
 * someone standing within ~10 m of you, and playback is capped at the 8 nearest
 * speakers. Physical crowding, not room size, bounds the peer count: in a
 * 10 m radius you can only fit so many people before nobody can move, and we
 * hard-cap at 8 peers anyway. So a 200-player room still means ≤8 peer
 * connections per client, and the signalling traffic stays proportional to how
 * much people walk around, not to how many of them there are. No SFU, no media
 * server, no per-minute bill.
 */

/** SDP blob. Structurally the same as the DOM's `RTCSessionDescriptionInit`, but
 *  spelled out so the server can typecheck this file without the DOM lib. */
export type VoiceSdp = {
  type: 'offer' | 'answer' | 'pranswer' | 'rollback'
  sdp?: string
}

/** One ICE candidate. Structurally the same as `RTCIceCandidateInit`. */
export type VoiceCandidate = {
  candidate: string
  sdpMid?: string | null
  sdpMLineIndex?: number | null
  usernameFragment?: string | null
}

export type VoiceReportReason = 'abuse' | 'harassment' | 'spam' | 'other'

type Addressed = {
  /** Player id this is for. The server routes on this. */
  to: string
  /** Sender's player id. The server MUST overwrite this with the real sender. */
  from: string
}

export type VoiceDescriptionSignal = Addressed & {
  type: 'voice/desc'
  description: VoiceSdp
}

export type VoiceCandidateSignal = Addressed & {
  type: 'voice/ice'
  /** `null` means "end of candidates" — pass it through unchanged. */
  candidate: VoiceCandidate | null
}

export type VoiceByeSignal = Addressed & {
  type: 'voice/bye'
}

export type VoiceReportSignal = Addressed & {
  type: 'voice/report'
  reason: VoiceReportReason
  /** Optional free text, already length-capped client-side. */
  note?: string
}

export type VoiceSignal =
  | VoiceDescriptionSignal
  | VoiceCandidateSignal
  | VoiceByeSignal
  | VoiceReportSignal

export const VOICE_SIGNAL_TYPES = ['voice/desc', 'voice/ice', 'voice/bye', 'voice/report'] as const

/** Longest note we will ever send with a report, so the server can cap it too. */
export const VOICE_REPORT_NOTE_MAX = 280

/** A function that puts a message on the room socket. Supplied by the caller. */
export type VoiceSend = (signal: VoiceSignal) => void

/**
 * A function that subscribes to room messages and returns an unsubscribe.
 * Deliberately typed as `unknown` — voice does not care about the rest of the
 * protocol and filters with `isVoiceSignal` itself, so the room server's message
 * union can change freely without touching anything in `src/voice`.
 */
export type VoiceSubscribe = (listener: (message: unknown) => void) => () => void

// ── construction helpers ──────────────────────────────────────────────────────

export function descriptionSignal(
  from: string,
  to: string,
  description: VoiceSdp,
): VoiceDescriptionSignal {
  return { type: 'voice/desc', from, to, description }
}

export function candidateSignal(
  from: string,
  to: string,
  candidate: VoiceCandidate | null,
): VoiceCandidateSignal {
  return { type: 'voice/ice', from, to, candidate }
}

export function byeSignal(from: string, to: string): VoiceByeSignal {
  return { type: 'voice/bye', from, to }
}

export function reportSignal(
  from: string,
  to: string,
  reason: VoiceReportReason,
  note?: string,
): VoiceReportSignal {
  const trimmed = note?.trim().slice(0, VOICE_REPORT_NOTE_MAX)
  return trimmed ? { type: 'voice/report', from, to, reason, note: trimmed } : { type: 'voice/report', from, to, reason }
}

// ── validation ────────────────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * Narrow an arbitrary room message to a voice signal. Everything arriving off
 * the wire goes through this — a malformed `description` handed to
 * `setRemoteDescription` throws, and a thrown error inside a message handler can
 * take the whole socket listener down with it.
 */
export function isVoiceSignal(message: unknown): message is VoiceSignal {
  if (!isRecord(message)) return false
  const { type, to, from } = message
  if (typeof to !== 'string' || typeof from !== 'string') return false
  switch (type) {
    case 'voice/desc': {
      const description = message.description
      if (!isRecord(description)) return false
      const kind = description.type
      return (
        (kind === 'offer' || kind === 'answer' || kind === 'pranswer' || kind === 'rollback') &&
        (description.sdp === undefined || typeof description.sdp === 'string')
      )
    }
    case 'voice/ice': {
      const candidate = message.candidate
      if (candidate === null || candidate === undefined) return true
      return isRecord(candidate) && typeof candidate.candidate === 'string'
    }
    case 'voice/bye':
      return true
    case 'voice/report':
      return (
        message.reason === 'abuse' ||
        message.reason === 'harassment' ||
        message.reason === 'spam' ||
        message.reason === 'other'
      )
    default:
      return false
  }
}

/**
 * Who makes the offer when both sides notice each other at the same instant.
 *
 * We use "perfect negotiation": the peer with the lexicographically smaller id
 * is *impolite* (it never backs down from its own offer), the other is *polite*
 * (it rolls back and accepts). Both sides compute this from the two ids alone,
 * so no extra handshake message is needed and glare — which is routine here,
 * because two people walking towards each other cross the 10 m line on the same
 * frame — resolves without a stuck connection.
 */
export function isPolitePeer(selfId: string, peerId: string): boolean {
  return selfId > peerId
}
