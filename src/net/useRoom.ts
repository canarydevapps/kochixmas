/**
 * Connects the local player to a room server and exposes everyone else.
 *
 * Shape of the deal with the rest of the app:
 * - `publish()` may be called every frame; it only writes to a ref. A 10 Hz
 *   timer is what actually touches the socket, so frame rate and network rate
 *   are completely decoupled (a 120 Hz phone must not send 120 packets/s).
 * - The timer sends even when nobody moved. The server uses that steady beat to
 *   tell a quiet player from a dead socket, and the client's interpolation
 *   wants evenly spaced samples.
 * - `sample()` is pull-based and allocation-free, so the renderer can call it
 *   inside useFrame without causing React renders.
 * - Nothing here is required for the world to run. With no server configured,
 *   an unreachable host, a blocked WebSocket or a hostile proxy, the hook just
 *   reports `offline` and `sample()` returns 0. Single player keeps working;
 *   that is the whole point of keeping this out of the render path.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { RemoteTracks, type RemotePlayerView } from './interpolation'
import {
  ROOM_CAPACITY,
  STATE,
  TICK_HZ,
  type Appearance,
  type PlayerState,
  type VoiceSignal,
  decodeServerMessage,
  dequantPos,
  dequantYaw,
  encodeHello,
  encodeMove,
  encodeVoice,
  toPlayerState,
} from './protocol'

export type RoomStatus = 'disabled' | 'connecting' | 'connected' | 'reconnecting' | 'offline'

export type UseRoomOptions = {
  /** Off by default callers can flip once the player has chosen a name. */
  enabled?: boolean
  name: string
  appearance: Appearance
  /** Explicit room. Defaults to `?room=` on the page URL, which is how a shared
   *  link drops friends into the same room. */
  roomId?: string | null
  /** Overrides VITE_ROOM_SERVER; mostly useful for tests. */
  url?: string
  /** Where the player currently stands, so the handshake spawns them there
   *  instead of teleporting them to the Parade Ground after a reconnect. */
  spawnX?: number
  spawnZ?: number
}

export type RoomApi = {
  status: RoomStatus
  /** Room we ended up in — not necessarily the one asked for, if it was full. */
  roomId: string | null
  selfId: string | null
  /** Including you, as last reported by the server. */
  playerCount: number
  capacity: number
  /** Last server-sent problem code: 'full' | 'rate' | 'proto' | 'ip'. */
  error: string | null
  /** Link that puts someone else in this room. Null until connected. */
  inviteUrl: string | null
  /** Safe to call every frame. Throttled to 10 Hz internally. */
  publish: (x: number, z: number, yawRadians: number, state: PlayerState) => void
  /** Fills `out` with interpolated remote players; returns how many are valid.
   *  Entries beyond that are stale and must be ignored. */
  sample: (out: RemotePlayerView[]) => number
  /**
   * Sends an opaque voice signalling payload. Returns false when there is no
   * live socket, so the voice layer can give up on a peer instead of queueing
   * negotiation that will never arrive.
   */
  sendVoice: (signal: VoiceSignal) => boolean
  /**
   * Subscribes to inbound voice signals. The listener receives the INNER signal
   * object, not this module's envelope, so src/voice stays ignorant of the wire
   * format. Returns an unsubscribe function.
   */
  subscribeVoice: (listener: (signal: VoiceSignal) => void) => () => void
}

const SEND_INTERVAL_MS = 1000 / TICK_HZ

/** Reconnect backoff. Starts fast (a dropped wifi handover should recover in
 *  under a second) and tops out well short of a minute. */
const BACKOFF_BASE_MS = 600
const BACKOFF_FACTOR = 1.7
const BACKOFF_MAX_MS = 20_000

/** The server keepalives at least every 1.5 s, so silence this long means the
 *  socket is wedged even though the browser still thinks it is open — common on
 *  mobile when the radio changes. Force a reconnect rather than waiting. */
const SILENCE_TIMEOUT_MS = 10_000

const DEFAULT_URL = 'ws://localhost:8787'

/**
 * Turns whatever is in the env var into a WebSocket URL.
 * Accepts `ws(s)://host`, `http(s)://host` and a bare `host:port`, because
 * whoever sets the variable at deploy time should not have to remember which.
 */
function resolveServerUrl(explicit: string | undefined): string {
  // `import.meta.env` is typed loosely by Vite; read it as unknown so no `any`
  // leaks into the rest of the file.
  const configured: unknown = import.meta.env.VITE_ROOM_SERVER
  const raw =
    explicit !== undefined && explicit.length > 0
      ? explicit
      : typeof configured === 'string' && configured.trim().length > 0
        ? configured.trim()
        : DEFAULT_URL

  if (raw.startsWith('ws://') || raw.startsWith('wss://')) return raw
  if (raw.startsWith('https://')) return `wss://${raw.slice('https://'.length)}`
  if (raw.startsWith('http://')) return `ws://${raw.slice('http://'.length)}`
  // Bare host: match the page, because a browser refuses ws:// from https://.
  const secure = typeof window !== 'undefined' && window.location.protocol === 'https:'
  return `${secure ? 'wss' : 'ws'}://${raw}`
}

/** `?room=` from the page URL, sanitised to what the server will accept. */
function roomFromLocation(): string | null {
  if (typeof window === 'undefined') return null
  const value = new URLSearchParams(window.location.search).get('room')
  if (value === null) return null
  const cleaned = value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24)
  return cleaned.length > 0 ? cleaned : null
}

function inviteUrlFor(roomId: string): string | null {
  if (typeof window === 'undefined') return null
  try {
    const url = new URL(window.location.href)
    url.searchParams.set('room', roomId)
    url.hash = ''
    return url.toString()
  } catch {
    return null
  }
}

export function useRoom(options: UseRoomOptions): RoomApi {
  const { enabled = true, name, appearance, roomId: requestedRoomId, url } = options

  // Socket-level status only. The exposed `status` derives 'disabled' from the
  // `enabled` flag instead of writing it from an effect, which would start a
  // second render pass for something already known during the first.
  const [socketStatus, setStatus] = useState<RoomStatus>('offline')
  const [roomId, setRoomId] = useState<string | null>(null)
  const [selfId, setSelfId] = useState<string | null>(null)
  const [playerCount, setPlayerCount] = useState(0)
  const [capacity, setCapacity] = useState(ROOM_CAPACITY)
  const [error, setError] = useState<string | null>(null)

  const tracks = useMemo(() => new RemoteTracks(), [])

  /** Latest local pose. Written by publish() every frame, read by the 10 Hz
   *  timer. A plain mutable object so publish() allocates nothing. */
  const local = useRef({
    x: options.spawnX ?? 0,
    z: options.spawnZ ?? 0,
    yaw: 0,
    state: STATE.IDLE as PlayerState,
  })

  /** Identity for the handshake, kept in a ref so changing a name does not tear
   *  the socket down mid-session. Written from an effect rather than during
   *  render: a ref mutation during render is invisible to React and misleads
   *  anyone reading it (and the linter rightly objects). This effect is
   *  declared before the connect effect below, so the identity is already
   *  current by the time the handshake runs. */
  const identity = useRef({ name, appearance })
  useEffect(() => {
    identity.current.name = name
    identity.current.appearance = appearance
  }, [name, appearance])

  const socketRef = useRef<WebSocket | null>(null)

  /** Inbound voice listeners. A Set in a ref, so subscribing does not re-render
   *  and the connect effect does not depend on the listener list. */
  const voiceListeners = useRef(new Set<(signal: VoiceSignal) => void>())

  const target = resolveServerUrl(url)
  const wantedRoom = requestedRoomId !== undefined ? requestedRoomId : roomFromLocation()

  useEffect(() => {
    // Nothing to tear down and nothing to announce: `status` already reports
    // 'disabled' by derivation.
    if (!enabled) return

    let disposed = false
    let socket: WebSocket | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let sendTimer: ReturnType<typeof setInterval> | null = null
    let silenceTimer: ReturnType<typeof setInterval> | null = null
    let attempt = 0
    let lastMessageAt = Date.now()
    let hasConnectedOnce = false

    const clearTimers = () => {
      if (sendTimer !== null) {
        clearInterval(sendTimer)
        sendTimer = null
      }
      if (silenceTimer !== null) {
        clearInterval(silenceTimer)
        silenceTimer = null
      }
    }

    const scheduleRetry = () => {
      if (disposed) return
      clearTimers()
      setStatus(hasConnectedOnce ? 'reconnecting' : 'offline')
      // Jitter so fifty phones knocked off the same wifi do not all come back
      // in the same millisecond.
      const base = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * BACKOFF_FACTOR ** attempt)
      const delay = base * (0.75 + Math.random() * 0.5)
      attempt++
      retryTimer = setTimeout(connect, delay)
    }

    const connect = () => {
      if (disposed) return
      retryTimer = null
      setStatus(hasConnectedOnce ? 'reconnecting' : 'connecting')

      const query = wantedRoom !== null && wantedRoom.length > 0 ? `?room=${wantedRoom}` : ''

      try {
        // Can throw synchronously: malformed URL, mixed content, or a page CSP
        // that forbids connect-src. All of those mean "no multiplayer", not
        // "crash the world".
        socket = new WebSocket(`${target}${query}`)
      } catch {
        socket = null
        socketRef.current = null
        scheduleRetry()
        return
      }

      socketRef.current = socket

      socket.onopen = () => {
        if (disposed || socket === null) return
        attempt = 0
        lastMessageAt = Date.now()
        try {
          socket.send(
            encodeHello(
              identity.current.name,
              identity.current.appearance,
              local.current.x,
              local.current.z,
            ),
          )
        } catch {
          scheduleRetry()
          return
        }

        // Fixed-rate publisher. setInterval rather than rAF on purpose: a
        // backgrounded tab still needs to report in, and the send rate must not
        // follow the display refresh.
        sendTimer = setInterval(() => {
          const live = socketRef.current
          if (live === null || live.readyState !== WebSocket.OPEN) return
          try {
            live.send(
              encodeMove(local.current.x, local.current.z, local.current.yaw, local.current.state),
            )
          } catch {
            // Closing socket; onclose will handle the reconnect.
          }
        }, SEND_INTERVAL_MS)

        silenceTimer = setInterval(() => {
          if (Date.now() - lastMessageAt < SILENCE_TIMEOUT_MS) return
          const live = socketRef.current
          if (live !== null) {
            try {
              live.close(4000, 'silent')
            } catch {
              /* already gone */
            }
          }
        }, SILENCE_TIMEOUT_MS / 2)
      }

      socket.onmessage = (event: MessageEvent) => {
        if (disposed) return
        if (typeof event.data !== 'string') return
        lastMessageAt = Date.now()

        const message = decodeServerMessage(event.data)
        if (message === null) return

        switch (message.kind) {
          case 'welcome': {
            hasConnectedOnce = true
            setStatus('connected')
            setError(null)
            setRoomId(message.roomId)
            setSelfId(message.selfId)
            setCapacity(message.capacity)
            // A reconnect lands in a room with a fresh roster; drop the old one
            // rather than leaving ghosts from the previous session.
            tracks.clear()
            for (const player of message.players) {
              if (player.id === message.selfId) continue
              tracks.upsert(player.id, player.name, player.appearance)
              tracks.push(
                player.id,
                lastMessageAt,
                player.x,
                player.z,
                player.yaw,
                player.state,
              )
            }
            setPlayerCount(message.players.length)
            break
          }
          case 'join': {
            tracks.upsert(message.player.id, message.player.name, message.player.appearance)
            tracks.push(
              message.player.id,
              lastMessageAt,
              message.player.x,
              message.player.z,
              message.player.yaw,
              message.player.state,
            )
            setPlayerCount((count) => count + 1)
            break
          }
          case 'leave': {
            tracks.remove(message.id)
            setPlayerCount((count) => (count > 1 ? count - 1 : 1))
            break
          }
          case 'snapshot': {
            for (const row of message.rows) {
              const id = row[0]
              // A snapshot can overtake its join frame after a reconnect; a
              // nameless placeholder is better than a missing avatar, and the
              // join frame fills the name in a moment later.
              if (!tracks.has(id)) tracks.upsert(id, '', [0, 0, 170])
              tracks.push(
                id,
                lastMessageAt,
                dequantPos(row[1]),
                dequantPos(row[2]),
                dequantYaw(row[3]),
                toPlayerState(row[4]),
              )
            }
            break
          }
          case 'keepalive': {
            if (message.playerCount > 0) setPlayerCount(message.playerCount)
            break
          }
          case 'error': {
            setError(message.code)
            break
          }
          case 'voice': {
            // Hand on the inner signal only. A throwing listener must not stop
            // the others, and must never kill the socket's message handler.
            for (const listener of voiceListeners.current) {
              try {
                listener(message.signal)
              } catch (cause) {
                console.warn('[room] voice listener threw', cause)
              }
            }
            break
          }
        }
      }

      socket.onerror = () => {
        // Browsers deliberately give no detail here. onclose follows, which is
        // where the retry is scheduled.
      }

      socket.onclose = () => {
        if (disposed) return
        socketRef.current = null
        socket = null
        tracks.clear()
        setSelfId(null)
        setPlayerCount(0)
        scheduleRetry()
      }
    }

    connect()

    return () => {
      disposed = true
      clearTimers()
      if (retryTimer !== null) clearTimeout(retryTimer)
      const live = socketRef.current
      socketRef.current = null
      if (live !== null) {
        // Drop the handlers first: a close we asked for must not trigger the
        // reconnect path (React StrictMode mounts effects twice in dev).
        live.onopen = null
        live.onmessage = null
        live.onerror = null
        live.onclose = null
        try {
          live.close(1000, 'leaving')
        } catch {
          /* already gone */
        }
      }
      tracks.clear()
      setRoomId(null)
      setSelfId(null)
      setPlayerCount(0)
    }
  }, [enabled, target, wantedRoom, tracks])

  const publish = useCallback(
    (x: number, z: number, yawRadians: number, state: PlayerState) => {
      local.current.x = x
      local.current.z = z
      local.current.yaw = yawRadians
      local.current.state = state
    },
    [],
  )

  const sample = useCallback(
    (out: RemotePlayerView[]) => tracks.sample(Date.now(), out),
    [tracks],
  )

  const sendVoice = useCallback((signal: VoiceSignal) => {
    const live = socketRef.current
    if (live === null || live.readyState !== WebSocket.OPEN) return false
    try {
      live.send(encodeVoice(signal))
      return true
    } catch {
      return false
    }
  }, [])

  const subscribeVoice = useCallback((listener: (signal: VoiceSignal) => void) => {
    const listeners = voiceListeners.current
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])

  return {
    status: enabled ? socketStatus : 'disabled',
    roomId,
    selfId,
    playerCount,
    capacity,
    error,
    inviteUrl: roomId === null ? null : inviteUrlFor(roomId),
    publish,
    sample,
    sendVoice,
    subscribeVoice,
  }
}
