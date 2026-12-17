/**
 * The seam between the interface and the world.
 *
 * The emote bar, the midnight prompt and the photo controls are DOM — they live
 * outside the Canvas, because an HTML button is the only control that is
 * accessible, reads at any DPI and works with a screen reader. The things they
 * drive live INSIDE the Canvas, in a render loop that runs sixty times a second
 * and must not re-render React.
 *
 * Threading that through React state would re-render the whole overlay on every
 * frame that the roar changes, which is every frame at midnight. So, following
 * the pattern `src/player/localPose.ts` already sets for exactly this problem:
 * one mutable module-level object.
 *
 *   - INTENTS go in as a tiny queue. A button press enqueues; the render loop
 *     drains it next frame. Bounded, so a stuck key cannot grow an array.
 *   - READOUTS come out as mutable fields written once per frame. The UI polls
 *     them on its own slow timer (4 Hz is plenty for a counter) rather than
 *     being pushed at.
 *   - Only genuinely DISCRETE events — photo mode opened, a capture finished,
 *     the phase changed — go through the listener set, because those are the
 *     only ones a React component should re-render for.
 *
 * Deliberately not a store, not reactive, and not exported as a hook. A reader
 * always sees the latest value and a stale read costs one frame.
 */

import { emptyUnisonReading, type UnisonReading } from './unison'
import type { EmoteId } from './emotes'
import type { MidnightPhase } from './midnight'
import type { PhotoAspectId } from './photo'

/** Queued intents. Four is more than a human can press between two frames; past
 *  it the oldest is dropped, so a jammed key costs nothing. */
const INTENT_CAPACITY = 4

export type SocialReadout = {
  /** Live crowd reading, written every frame by the social layer. */
  unison: UnisonReading
  /** Where the shared moment is. */
  phase: MidnightPhase
  /** 10..1 during the count-in, 0 at the strike, -1 otherwise. */
  count: number
  /** How many people have joined the count. */
  joined: number
  /** Whether the local player is in it. */
  selfJoined: boolean
  /** Seconds until the local player may emote again; 0 when ready. */
  emoteCooldown: number
  /** Name tags currently drawn. Diagnostics, and it is the number the brief
   *  asks to be bounded, so it is worth being able to see. */
  tagsDrawn: number
  /** Emote plumes currently drawn. */
  burstsDrawn: number
  /** Lanterns in the air. */
  lanterns: number
  /** How loud the MOMENT is, 0..1, from the timeline alone — independent of how
   *  many people turned up. See SocialLayer's `onUnison`. */
  moment: number
  /** How hard the ambient crowd should join the roar, 0..1. */
  crowdJoin: number
  /** True while photo mode owns the camera. */
  photoActive: boolean
  /** Emotes this client refused to send because of the rate limiter, and
   *  emotes it refused to show because a sender was flooding. Observable so
   *  abuse is visible rather than merely absent. */
  emotesRefused: number
  emotesDropped: number
}

export type PhotoControls = {
  active: boolean
  aspect: PhotoAspectId
  grid: boolean
  /** Set by the UI, cleared by the render loop on the frame it captures. */
  captureRequested: boolean
  /** Nudges applied by the UI between frames and consumed by the rig. Relative,
   *  so the rig stays the only owner of the absolute camera state. */
  nudgeYaw: number
  nudgePitch: number
  nudgeDistance: number
  nudgeHeight: number
  nudgeFov: number
  nudgeRoll: number
  /** Reset to the default framing on the next frame. */
  resetRequested: boolean
}

export type SocialEvent =
  | { kind: 'photo-open' }
  | { kind: 'photo-close' }
  | { kind: 'photo-captured'; ok: boolean }
  | { kind: 'phase'; phase: MidnightPhase }
  | { kind: 'joined'; count: number }
  | { kind: 'readout' }

type Listener = (event: SocialEvent) => void

class SocialBus {
  /** Pending emote requests, oldest first. */
  private readonly intents: EmoteId[] = []
  private readonly listeners = new Set<Listener>()

  readonly readout: SocialReadout = {
    unison: emptyUnisonReading(),
    phase: 'off',
    count: -1,
    joined: 0,
    selfJoined: false,
    emoteCooldown: 0,
    tagsDrawn: 0,
    burstsDrawn: 0,
    lanterns: 0,
    moment: 0,
    crowdJoin: 0,
    photoActive: false,
    emotesRefused: 0,
    emotesDropped: 0,
  }

  readonly photo: PhotoControls = {
    active: false,
    aspect: 'free',
    grid: true,
    captureRequested: false,
    nudgeYaw: 0,
    nudgePitch: 0,
    nudgeDistance: 0,
    nudgeHeight: 0,
    nudgeFov: 0,
    nudgeRoll: 0,
    resetRequested: false,
  }

  /** Enqueue an emote. Safe to call from a click, a key, or a gamepad. */
  requestEmote(emote: EmoteId): void {
    if (this.intents.length >= INTENT_CAPACITY) this.intents.shift()
    this.intents.push(emote)
  }

  /**
   * Takes the queued emotes. Returns how many were written into `out`.
   *
   * Drains everything rather than one per frame: the rate limiter downstream is
   * the thing that decides what actually goes out, and leaving intents in the
   * queue would mean a refused emote firing three seconds later, which feels
   * like the game pressing the button for you.
   */
  drainEmotes(out: EmoteId[]): number {
    const n = this.intents.length
    for (let i = 0; i < n; i++) out[i] = this.intents[i]
    this.intents.length = 0
    return n
  }

  get pendingEmotes(): number {
    return this.intents.length
  }

  openPhoto(): void {
    if (this.photo.active) return
    this.photo.active = true
    this.photo.resetRequested = true
    this.readout.photoActive = true
    this.emit({ kind: 'photo-open' })
  }

  closePhoto(): void {
    if (!this.photo.active) return
    this.photo.active = false
    this.photo.captureRequested = false
    this.readout.photoActive = false
    this.emit({ kind: 'photo-close' })
  }

  togglePhoto(): void {
    if (this.photo.active) this.closePhoto()
    else this.openPhoto()
  }

  requestCapture(): void {
    if (!this.photo.active) return
    this.photo.captureRequested = true
  }

  /** Accumulates a relative camera nudge. Additive so several inputs in one
   *  frame — a drag and a wheel — both land. */
  nudgeCamera(delta: Partial<Omit<PhotoControls, 'active' | 'aspect' | 'grid' | 'captureRequested' | 'resetRequested'>>): void {
    if (delta.nudgeYaw !== undefined) this.photo.nudgeYaw += delta.nudgeYaw
    if (delta.nudgePitch !== undefined) this.photo.nudgePitch += delta.nudgePitch
    if (delta.nudgeDistance !== undefined) this.photo.nudgeDistance += delta.nudgeDistance
    if (delta.nudgeHeight !== undefined) this.photo.nudgeHeight += delta.nudgeHeight
    if (delta.nudgeFov !== undefined) this.photo.nudgeFov += delta.nudgeFov
    if (delta.nudgeRoll !== undefined) this.photo.nudgeRoll += delta.nudgeRoll
  }

  /** Zeroes the nudges. Called by the rig once it has applied them. */
  consumeNudges(): void {
    this.photo.nudgeYaw = 0
    this.photo.nudgePitch = 0
    this.photo.nudgeDistance = 0
    this.photo.nudgeHeight = 0
    this.photo.nudgeFov = 0
    this.photo.nudgeRoll = 0
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** A throwing listener must not break the others, and must never take the
   *  render loop down with it. */
  emit(event: SocialEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch (cause) {
        console.warn('[social] listener threw', cause)
      }
    }
  }

  /** Full reset. Called when the player leaves the world, so nothing from the
   *  last session is still on screen when they come back. */
  reset(): void {
    this.intents.length = 0
    this.closePhoto()
    this.readout.unison = emptyUnisonReading()
    this.readout.phase = 'off'
    this.readout.count = -1
    this.readout.joined = 0
    this.readout.selfJoined = false
    this.readout.emoteCooldown = 0
    this.readout.tagsDrawn = 0
    this.readout.burstsDrawn = 0
    this.readout.lanterns = 0
    this.readout.moment = 0
    this.readout.crowdJoin = 0
    this.readout.emotesRefused = 0
    this.readout.emotesDropped = 0
  }
}

/** The one instance. */
export const socialBus = new SocialBus()
