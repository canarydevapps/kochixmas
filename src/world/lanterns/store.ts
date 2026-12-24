/**
 * The lantern feature's one piece of shared state, outside React.
 *
 * Three parties meet here and none of them imports the others:
 *   - the room socket (`src/net/useRoom.ts`) binds a sender and hands inbound
 *     lantern frames to `receiveLanternFrame`;
 *   - the panel (`src/components/lanterns`) opens, asks whether a lantern can
 *     be bought, and calls `releaseLantern`;
 *   - the renderer (`LanternLayer`) reads `lanternSky` every frame.
 *
 * PRIVACY. A wish is typed into the panel, kept in this module's memory for the
 * rest of the visit and shown back only to the person who wrote it. It is never
 * written to storage and never handed to the sender: `encodeLanternRelease`
 * does not take text, so there is nothing to leak it through.
 */

import { spendTokens, walletState } from '../tokens/wallet'
import { socialBus } from '../social/bus'
import {
  HANDS_AHEAD,
  HANDS_Y,
  LANTERN_COOLDOWN_MS,
  LANTERN_COST,
  LANTERN_ROOM_CAP,
  LANTERN_SEED_MAX,
  WISH_MAX_CHARS,
} from './config'
import { LanternSky } from './sky'
import { decodeLanternFrame, encodeLanternRelease } from './wire'
import { dequantPos, quantPos } from '../../net/protocol'

/** Every player lantern this client knows is in the air, its own included. */
export const lanternSky = new LanternSky()

/** The owner key the local player's lanterns are filed under. The server never
 *  echoes our own release back, so this cannot collide with a real id. */
const SELF = '~self'

type Sender = (text: string) => boolean

let sender: Sender | null = null
let lastReleaseAt = Number.NEGATIVE_INFINITY
const wishes: string[] = []
const MAX_KEPT_WISHES = 20

/* ---------------------------------------------------------------- events --- */

type Listener = () => void
const listeners = new Set<Listener>()
let version = 0

function emit(): void {
  version++
  for (const listener of listeners) listener()
}

/** For `useSyncExternalStore`. Changes on open/close and on every release. */
export function lanternVersion(): number {
  return version
}

export function subscribeLanterns(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/* ----------------------------------------------------------------- panel --- */

let panelOpen = false

export function isLanternPanelOpen(): boolean {
  return panelOpen
}

export function openLanternPanel(): void {
  if (panelOpen) return
  panelOpen = true
  emit()
}

export function closeLanternPanel(): void {
  if (!panelOpen) return
  panelOpen = false
  emit()
}

/* ---------------------------------------------------------------- socket --- */

/**
 * Called by the room hook with a function that writes to the live socket and
 * returns false when there is none. Returns the unbind.
 */
export function bindLanternSender(send: Sender): () => void {
  sender = send
  return () => {
    if (sender === send) sender = null
  }
}

/**
 * A sender that writes to whatever socket `ref` holds right now, and reports
 * false when there is none or it is not open. For the room hook.
 */
export function sendOnSocket(ref: { readonly current: WebSocket | null }): Sender {
  return (text) => {
    const live = ref.current
    // 1 is WebSocket.OPEN; the constant is not on every test environment's global.
    if (live === null || live.readyState !== 1) return false
    try {
      live.send(text)
      return true
    } catch {
      return false
    }
  }
}

/** Hands one inbound server frame to the sky. Returns whether it was used. */
export function receiveLanternFrame(text: string, nowMs = Date.now()): boolean {
  const lantern = decodeLanternFrame(text)
  if (lantern === null) return false
  return lanternSky.release(lantern.id, lantern.x, HANDS_Y, lantern.z, lantern.seed, nowMs - lantern.ageMs)
}

/* --------------------------------------------------------------- release --- */

export type LanternCheck =
  | { ok: true }
  | { ok: false; reason: 'cooldown'; waitS: number }
  | { ok: false; reason: 'tokens'; short: number }
  | { ok: false; reason: 'full' }

/** Whether a lantern can be bought right now, and if not, why. */
export function checkLantern(nowMs = Date.now()): LanternCheck {
  const since = nowMs - lastReleaseAt
  if (since < LANTERN_COOLDOWN_MS) {
    return { ok: false, reason: 'cooldown', waitS: Math.ceil((LANTERN_COOLDOWN_MS - since) / 1000) }
  }
  if (lanternSky.aliveCount(nowMs) >= LANTERN_ROOM_CAP) return { ok: false, reason: 'full' }
  const balance = walletState().balance
  if (balance < LANTERN_COST) return { ok: false, reason: 'tokens', short: LANTERN_COST - balance }
  return { ok: true }
}

/** Trims a wish to what the panel promises: one line, at most WISH_MAX_CHARS. */
export function cleanWish(value: string): string {
  const flat = value
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return Array.from(flat).slice(0, WISH_MAX_CHARS).join('').trim()
}

export type ReleaseRequest = {
  /** Kept on this device only. */
  wish: string
  /** The player's feet and facing, from `localPose`. */
  x: number
  z: number
  heading: number
  nowMs?: number
  /** Override for tests; defaults to a random seed. */
  seed?: number
}

export type ReleaseResult = LanternCheck & {
  /** True when the release frame went out on a live socket. */
  shared?: boolean
}

/**
 * Buys and lets go of one lantern. Checks, charges, launches locally, then
 * tells the room -- in that order, so a player with no connection still gets
 * the whole thing and a player who cannot pay gets nothing at all.
 */
export function releaseLantern(request: ReleaseRequest): ReleaseResult {
  const nowMs = request.nowMs ?? Date.now()
  const check = checkLantern(nowMs)
  if (!check.ok) return check
  if (!spendTokens(LANTERN_COST)) {
    return { ok: false, reason: 'tokens', short: LANTERN_COST - walletState().balance }
  }

  // From the hands: half a metre ahead of the body. Quantised to the wire's
  // decimetres BEFORE launching, so the flight on this screen is the exact
  // flight everyone else computes from the frame.
  const hx = dequantPos(quantPos(request.x - Math.sin(request.heading) * HANDS_AHEAD))
  const hz = dequantPos(quantPos(request.z - Math.cos(request.heading) * HANDS_AHEAD))
  const seed =
    request.seed !== undefined
      ? Math.min(LANTERN_SEED_MAX, Math.max(0, Math.round(request.seed)))
      : Math.floor(Math.random() * (LANTERN_SEED_MAX + 1))

  lanternSky.release(SELF, hx, HANDS_Y, hz, seed, nowMs)
  lastReleaseAt = nowMs

  const wish = cleanWish(request.wish)
  if (wish.length > 0) {
    wishes.unshift(wish)
    if (wishes.length > MAX_KEPT_WISHES) wishes.length = MAX_KEPT_WISHES
  }

  // The avatar cheers as it lets go. Goes through the emote system's own rate
  // limit, so it cannot be used to spam emotes.
  socialBus.requestEmote('cheer')

  let shared = false
  if (sender !== null) {
    try {
      shared = sender(encodeLanternRelease(hx, hz, seed))
    } catch {
      shared = false
    }
  }
  emit()
  return { ok: true, shared }
}

/** This visit's wishes, newest first. Only ever shown to the person who wrote them. */
export function myWishes(): readonly string[] {
  return wishes
}

/** For tests: forget everything. */
export function resetLanterns(): void {
  lanternSky.clear()
  lastReleaseAt = Number.NEGATIVE_INFINITY
  wishes.length = 0
  panelOpen = false
  sender = null
  emit()
}
