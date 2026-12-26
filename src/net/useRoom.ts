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
  PING_BURST_COUNT,
  PING_BURST_INTERVAL_MS,
  PING_INTERVAL_MS,
  RESUME_GRACE_MS,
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
  encodePing,
  encodeVoice,
  encodeDance,
  encodeGreet,
  type GreetMessage,
  toPlayerState,
} from './protocol'
import { resolveServerUrl } from './serverUrl'
import { serverClock, serverNow } from './serverClock'
import { localIdentity } from '../player/localIdentity'
import { localPose } from '../player/localPose'
import { deliverDanceFrame, setDanceSender } from '../world/dancegame/wire'
import { friendChannel } from '../world/friends/channel'
import { bindActivitySocket, routeActivityFrame } from '../world/activities/net'
import { bindLanternSender, receiveLanternFrame, sendOnSocket } from '../world/lanterns/store'
import { isLanternFrame } from '../world/lanterns/wire'
import { bindGroupPhotoSocket, isGroupPhotoFrame, receiveGroupPhotoFrame } from '../world/photospots/net'
import { foodFromRoom, foodRoomGone } from '../world/food/foodNet'
import { beachPropsPlayerLeft, bindBeachPropSender, receiveBeachPropFrame } from '../world/beach/props/net'
import { isBeachPropFrame } from '../world/beach/props/wire'
import { bindFlashSender, flashPlayerLeft, flashWelcome, receiveFlashFrame } from '../world/flashtower/store'
import { isFlashFrame } from '../world/flashtower/wire'
import { bindParkSender, parkPlayerLeft, parkWelcome, receiveParkFrame } from '../world/veli/park/play/store'
import { isParkFrame } from '../world/veli/park/play/wire'
import { bindCarnivalSender, carnivalPlayerLeft, carnivalWelcome, receiveCarnivalFrame } from '../world/carnival/store'
import { isCarnivalFrame } from '../world/carnival/wire'
import { bindColumbusSender, columbusPlayerLeft, columbusWelcome, receiveColumbusFrame } from '../world/columbus/store'
import { isColumbusFrame } from '../world/columbus/wire'

export type RoomStatus = 'disabled' | 'connecting' | 'connected' | 'reconnecting' | 'offline'

export type UseRoomOptions = {
  /** Off by default callers can flip once the player has chosen a name. */
  enabled?: boolean
  name: string
  /**
   * The palette tuple. Its third number, the height, is only a default: the
   * handshake sends the height of the person the visitor entered as when there
   * is one. See `handshakeLook`.
   */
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
  /**
   * The server's clock, in milliseconds since the epoch.
   *
   * Use this — never `Date.now()` — for anything the whole world must agree on:
   * the countdown, the moment Pappanji burns, the finale. Safe before any sync
   * and with no server at all, where it falls back to the device clock.
   *
   * Identical to the module-level `serverNow()` in serverClock.ts; exposed here
   * too so a component that already has the room does not need a second import
   * to ask what time it is.
   */
  serverNow: () => number
  /** Milliseconds added to the device clock to get the server's. Zero until the
   *  first probe lands. */
  clockOffsetMs: number
  /** Bound on the error in `clockOffsetMs` — half the best round trip measured.
   *  Infinity before the first probe. */
  clockAccuracyMs: number
  /** Whether the clock has agreed with the server at least once. */
  clockSynced: boolean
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
  /** Sends a preset greeting (index into src/world/greetings/presets.ts) to a
   *  player in this room. False when there is no live socket. Optional only so
   *  hand-built RoomApi objects (Scene's memo, tests) need not carry it. */
  sendGreeting?: (to: string, code: number) => boolean
  /** Inbound greeting frames (cards, sparkles, refusals). Returns unsubscribe. */
  subscribeGreetings?: (listener: (message: GreetMessage) => void) => () => void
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


/**
 * Where the resume key is parked so it survives a page reload.
 *
 * sessionStorage, not localStorage: a key is only good for RESUME_GRACE_MS and
 * belongs to one tab's session. Leaving it in localStorage would mean two tabs
 * fighting over one identity, and the loser being thrown off the server by the
 * winner's takeover — repeatedly.
 */
const RESUME_STORAGE_KEY = 'canary.room.resume'

type StoredResume = { key: string; roomId: string | null; at: number }

/** Reads the parked key, discarding one that is certainly past its grace
 *  window. A stale key is not harmful (the server just refuses it) but asking
 *  costs a round trip in the handshake, which is the one place latency shows. */
function readStoredResume(): StoredResume | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.sessionStorage.getItem(RESUME_STORAGE_KEY)
    if (raw === null) return null
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object') return null
    const value = parsed as Record<string, unknown>
    if (typeof value.key !== 'string' || typeof value.at !== 'number') return null
    if (Date.now() - value.at > RESUME_GRACE_MS) return null
    return {
      key: value.key,
      roomId: typeof value.roomId === 'string' ? value.roomId : null,
      at: value.at,
    }
  } catch {
    // Private browsing, a disabled store, or something else wrote nonsense
    // here. Losing the ability to resume is a worse session, not a broken one.
    return null
  }
}

function writeStoredResume(value: StoredResume | null): void {
  if (typeof window === 'undefined') return
  try {
    if (value === null) window.sessionStorage.removeItem(RESUME_STORAGE_KEY)
    else window.sessionStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify(value))
  } catch {
    /* storage unavailable; resume simply will not survive a reload */
  }
}

/**
 * What the handshake says this player looks like.
 *
 * The figure, and the height it stands at, come from `localIdentity`: the entry
 * panel records who the visitor is entering as before it enables the room, and
 * this is read at the moment each socket opens, so a reconnect after "change
 * your look" announces the new person. The palette indices still come from the
 * caller, because an older client in the room draws nothing else.
 *
 * With no identity recorded (nothing has entered through the panel) no figure
 * is sent, and everyone draws this player as the one picked from their id.
 */
export function handshakeLook(configured: Appearance): {
  appearance: Appearance
  person: string | null
} {
  const { person, heightCm } = localIdentity
  return {
    appearance:
      heightCm === null ? configured : [configured[0], configured[1], heightCm],
    person,
  }
}

/**
 * The pose code to put on the wire for a reported one.
 *
 * The move report this hook is given says CHEER for all three of the
 * controller's emotes. Which one it really is is on `localPose.motion`, written
 * by the controller on the same frame, so a wave reaches other players as a
 * wave and a dance as a dance. Anything else passes through untouched, and so
 * does a CHEER when the controller has reported no emote.
 */
export function wirePose(reported: PlayerState): PlayerState {
  if (reported !== STATE.CHEER) return reported
  if (localPose.motion === 'wave') return STATE.WAVE
  if (localPose.motion === 'dance') return STATE.DANCE
  return reported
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
  /**
   * Clock readout for the UI. Written at most once per probe, and only when the
   * numbers actually moved — `serverNow()` reads the estimator directly, so
   * nothing that needs the time depends on this re-render. It exists for the
   * status line and for tests, not for the countdown.
   */
  const [clock, setClock] = useState(() => serverClock.read())

  const tracks = useMemo(() => new RemoteTracks(), [])

  /**
   * The resume key from our last welcome, and the room it belongs to.
   *
   * A ref, because the reconnect loop inside the effect must read the CURRENT
   * key without the effect re-running (re-running would tear the socket down,
   * which is the one thing a reconnect must not do). Seeded from sessionStorage
   * so a page reload — a phone killing a backgrounded tab, someone pulling to
   * refresh — also comes back as the same player.
   */
  const resumeRef = useRef<StoredResume | null>(readStoredResume())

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
  // The activities send on this socket; see src/world/activities/net.ts.
  useEffect(() => bindActivitySocket(() => socketRef.current), [])
  // So do sky lanterns; see src/world/lanterns/store.ts.
  useEffect(() => bindLanternSender(sendOnSocket(socketRef)), [])
  // And group photo countdowns; see src/world/photospots/net.ts.
  useEffect(() => bindGroupPhotoSocket(() => socketRef.current), [])
  // And the beach toys; see src/world/beach/props/net.ts.
  useEffect(() => bindBeachPropSender(sendOnSocket(socketRef)), [])
  // And the Flash Tower's seats; see src/world/flashtower/store.ts.
  useEffect(() => bindFlashSender(sendOnSocket(socketRef)), [])
  // And the park's swings, seesaws and slides; see src/world/veli/park/play/store.ts.
  useEffect(() => bindParkSender(sendOnSocket(socketRef)), [])
  // And the carnival's rides; see src/world/carnival/store.ts.
  useEffect(() => bindCarnivalSender(sendOnSocket(socketRef)), [])
  // And the Columbus ride's seats; see src/world/columbus/store.ts.
  useEffect(() => bindColumbusSender(sendOnSocket(socketRef)), [])

  /** Inbound voice listeners. A Set in a ref, so subscribing does not re-render
   *  and the connect effect does not depend on the listener list. */
  const voiceListeners = useRef(new Set<(signal: VoiceSignal) => void>())
  const greetListeners = useRef(new Set<(message: GreetMessage) => void>())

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
    let pingTimer: ReturnType<typeof setTimeout> | null = null
    let pingsSent = 0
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
      if (pingTimer !== null) {
        clearTimeout(pingTimer)
        pingTimer = null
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

      // Ask for, in order: the room explicitly requested, then the room we were
      // last in. The second is what puts a reconnecting phone back among the
      // same people even when its resume key has expired — without it, coming
      // back after a minute away would drop you into whichever room the server
      // is currently packing, alone.
      const preferredRoom =
        wantedRoom !== null && wantedRoom.length > 0 ? wantedRoom : resumeRef.current?.roomId
      const query =
        preferredRoom !== null && preferredRoom !== undefined && preferredRoom.length > 0
          ? `?room=${preferredRoom}`
          : ''

      try {
        // Can throw synchronously: malformed URL, mixed content, or a page CSP
        // that forbids connect-src. All of those mean "no multiplayer", not
        // "crash the world".
        // `friendChannel.inviteQuery` adds `join=<code>` from a friend's invite link.
        socket = new WebSocket(`${target}${query}${friendChannel.inviteQuery(query.length > 0)}`)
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
          const look = handshakeLook(identity.current.appearance)
          socket.send(
            encodeHello(
              identity.current.name,
              look.appearance,
              local.current.x,
              local.current.z,
              resumeRef.current?.key ?? null,
              look.person,
            ),
          )
        } catch {
          scheduleRetry()
          return
        }
        friendChannel.bind(socket)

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

        /*
         * Clock sync. A burst of probes first — five of them 220 ms apart —
         * because the estimate is only as good as the least-delayed sample it
         * has seen, and one sample on a mobile link is quite likely to be the
         * delayed one. After the burst, one probe every 15 s is plenty: a phone
         * crystal drifts tens of parts per million, which is well under a
         * millisecond between probes.
         *
         * A self-rescheduling timeout rather than two intervals, so the switch
         * from burst to cruise needs no second timer to tear down.
         */
        pingsSent = 0
        const probe = () => {
          pingTimer = null
          const live = socketRef.current
          if (live === null || live.readyState !== WebSocket.OPEN) return
          try {
            // Date.now(), not performance.now(): we are correcting the wall
            // clock, so the probe has to be stamped in the same time base.
            live.send(encodePing(Date.now()))
            pingsSent++
          } catch {
            return
          }
          pingTimer = setTimeout(
            probe,
            pingsSent < PING_BURST_COUNT ? PING_BURST_INTERVAL_MS : PING_INTERVAL_MS,
          )
        }
        probe()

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
        // Resolution stars and the wish box ('a…' frames): src/world/activities.
        if (routeActivityFrame(event.data)) return
        // Sky lanterns ('sl' frames): src/world/lanterns/store.ts.
        if (isLanternFrame(event.data)) {
          receiveLanternFrame(event.data)
          return
        }
        // Beach toys ('bp' frames): src/world/beach/props/net.ts.
        if (isBeachPropFrame(event.data)) {
          receiveBeachPropFrame(event.data)
          return
        }
        // Flash Tower seats ('ft' frames): src/world/flashtower/store.ts.
        if (isFlashFrame(event.data)) {
          receiveFlashFrame(event.data, serverNow())
          return
        }
        // Park play slots ('pp' frames): src/world/veli/park/play/store.ts.
        if (isParkFrame(event.data)) {
          receiveParkFrame(event.data, serverNow())
          return
        }
        // Carnival seats ('cv' frames): src/world/carnival/store.ts.
        if (isCarnivalFrame(event.data)) {
          receiveCarnivalFrame(event.data, serverNow())
          return
        }
        // Columbus ride seats ('cb' frames): src/world/columbus/store.ts.
        if (isColumbusFrame(event.data)) {
          receiveColumbusFrame(event.data, serverNow())
          return
        }
        // Group photo countdowns ('ph' frames): src/world/photospots/net.ts.
        if (isGroupPhotoFrame(event.data)) {
          receiveGroupPhotoFrame(event.data)
          return
        }

        const message = decodeServerMessage(event.data)
        // Not ours: perhaps a friends frame (src/world/friends/channel.ts).
        if (message === null) {
          friendChannel.receive(event.data)
          return
        }
        // Who holds what from the food stalls: src/world/food/foodNet.ts.
        foodFromRoom(message, socket)

        switch (message.kind) {
          case 'welcome': {
            hasConnectedOnce = true
            setStatus('connected')
            setError(null)
            // Park the new key immediately. Keys rotate on every welcome, so
            // the one we just used is already dead and holding it would cost a
            // wasted round trip on the next reconnect.
            resumeRef.current =
              message.resumeKey === null
                ? null
                : { key: message.resumeKey, roomId: message.roomId, at: Date.now() }
            writeStoredResume(resumeRef.current)
            setRoomId(message.roomId)
            setSelfId(message.selfId)
            // The room re-sends who rides which Flash Tower seat; claim ours again.
            flashWelcome()
            parkWelcome()
            carnivalWelcome()
            columbusWelcome()
            setCapacity(message.capacity)
            // A reconnect lands in a room with a fresh roster; drop the old one
            // rather than leaving ghosts from the previous session.
            tracks.clear()
            for (const player of message.players) {
              if (player.id === message.selfId) continue
              tracks.upsert(player.id, player.name, player.appearance, player.person)
              // 0 for the server stamp: a welcome carries no tick time, and the
              // interpolator falls back to arrival spacing for the first sample
              // of a track anyway.
              tracks.push(
                player.id,
                lastMessageAt,
                0,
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
            tracks.upsert(
              message.player.id,
              message.player.name,
              message.player.appearance,
              message.player.person,
            )
            tracks.push(
              message.player.id,
              lastMessageAt,
              0,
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
            beachPropsPlayerLeft(message.id, serverNow())
            flashPlayerLeft(message.id)
            parkPlayerLeft(message.id)
            carnivalPlayerLeft(message.id)
            columbusPlayerLeft(message.id)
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
              // The snapshot's own tick stamp is what lets the interpolator
              // take the network's jitter back out of the spacing. Only its
              // DIFFERENCES are used, so no clock agreement is required.
              tracks.push(
                id,
                lastMessageAt,
                message.serverTime,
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
          case 'pong': {
            /*
             * One completed round trip. `lastMessageAt` was stamped at the top
             * of this handler, which is the earliest moment the answer could be
             * observed — reading the clock again here would charge the client's
             * own JSON parse to the network and bias the offset late.
             */
            if (serverClock.addSample(message.clientTime, message.serverTime, lastMessageAt)) {
              const reading = serverClock.read()
              // Re-render only when the numbers moved enough to be worth
              // telling anyone about. The countdown reads the estimator
              // directly, so this is purely a status readout.
              setClock((previous) =>
                previous.synced !== reading.synced ||
                Math.abs(previous.offsetMs - reading.offsetMs) > 1 ||
                Math.abs(previous.accuracyMs - reading.accuracyMs) > 1
                  ? reading
                  : previous,
              )
            }
            break
          }
          case 'error': {
            setError(message.code)
            friendChannel.noteRoomError(message.code)
            break
          }
          case 'greet': {
            for (const listener of greetListeners.current) {
              try {
                listener(message)
              } catch (cause) {
                console.warn('[room] greet listener threw', cause)
              }
            }
            break
          }
          case 'dance': {
            // Dance-offs: validated and dispatched in src/world/dancegame/wire.ts.
            deliverDanceFrame(message.payload)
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
        // The samples behind the current offset were measured over a path that
        // has just gone away. Drop them — a route change is exactly the case
        // where a stale minimum round trip is worse than none — but KEEP the
        // offset itself, so the countdown stays right while we reconnect.
        serverClock.invalidate()
        tracks.clear()
        foodRoomGone()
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
      foodRoomGone()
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
      local.current.state = wirePose(state)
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

  // Dance-off frames go out through this one sender (src/world/dancegame/wire.ts).
  useEffect(
    () =>
      setDanceSender((payload) => {
        const live = socketRef.current
        if (live === null || live.readyState !== WebSocket.OPEN) return false
        live.send(encodeDance(payload))
        return true
      }),
    [],
  )

  const sendGreeting = useCallback((to: string, code: number) => {
    const live = socketRef.current
    if (live === null || live.readyState !== WebSocket.OPEN) return false
    try {
      live.send(encodeGreet(to, code))
      return true
    } catch {
      return false
    }
  }, [])

  const subscribeGreetings = useCallback((listener: (message: GreetMessage) => void) => {
    const listeners = greetListeners.current
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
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
    serverNow,
    clockOffsetMs: clock.offsetMs,
    clockAccuracyMs: clock.accuracyMs,
    clockSynced: clock.synced,
    publish,
    sample,
    sendVoice,
    subscribeVoice,
    sendGreeting,
    subscribeGreetings,
  }
}
