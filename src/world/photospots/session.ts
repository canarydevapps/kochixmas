/**
 * The group photo, start to finish, for this one player.
 *
 *   idle ──E on a spot──▶ countdown ──3 s──▶ framing ──shutter──▶ preview ──Close──▶ idle
 *                ▲                                │
 *       a friend's countdown arrives              └─ Esc / P, or the shutter never fires: back to idle
 *
 * COUNTDOWN. Kept per spot in SERVER time, so everyone at a spot reaches zero
 * on the same frame however late the message reached them. A countdown that
 * arrives for a spot you are not at is still kept: walk onto the marker before
 * it ends and you are in the picture. You only see the toast while you are on
 * the spot, and you are only photographed if you are still there at zero.
 *
 * FRAMING. Reuses photo mode wholesale — it is what hides the HUD and owns the
 * camera — with `groupShot` telling the rig to frame the spot rather than orbit
 * you. Someone already in photo mode is left alone: their shot, their camera.
 *
 * PREVIEW. The picture is encoded once, to a PNG blob, as soon as it is taken.
 * Save downloads that blob; Share hands the same file to the Web Share API,
 * which has to be called straight from the tap (Safari refuses a share that
 * waited on an encode). Nothing is uploaded, ever.
 *
 * No three.js and no React in here: the overlay renders `view()` and calls
 * `tick()` on a timer; the rig reads `groupShot`.
 */

import { serverNow } from '../../net/serverClock'
import { holdInteractions } from '../interact/registry'
import { socialBus } from '../social/bus'
import { photoCaption, photoFilename } from '../social/photo'
import { clearGroupShot, groupShot } from './groupShot'
import { PHOTO_SPOTS, PHOTO_SPOT_COUNT, SPOT_KEEP_RADIUS, SPOT_RADIUS, distanceToSpot } from './sites'
import { GROUP_PHOTO_COOLDOWN_MS, GROUP_PHOTO_COUNTDOWN_MS } from './wire'

export type GroupPhotoPhase = 'idle' | 'countdown' | 'framing' | 'preview'

export type GroupPhoto = {
  url: string
  blob: Blob
  filename: string
  spotName: string
}

export type GroupPhotoView = {
  phase: GroupPhotoPhase
  spot: number
  /** Whole seconds left, 3..1, during the countdown. */
  count: number
  /** The picture, once encoded. Null while it is still being developed. */
  photo: GroupPhoto | null
  /** Short message after something went wrong, shown for a moment. */
  notice: string | null
}

/** How long the camera holds the group before the shutter. "For a moment". */
export const FRAMING_HOLD_MS = 900
/** How long the frozen frame stays up after the shutter, for the flash. */
export const AFTER_SHUTTER_MS = 380
/** If the shutter has not fired by then (tab hidden, context lost), give up. */
export const FRAMING_TIMEOUT_MS = 6000
/** A countdown with less than this left when it arrives is not worth showing. */
const LATE_ARRIVAL_MS = 400
const NOTICE_MS = 3500

export const GROUP_PHOTO_BRAND = 'Kochi 2027 · Marine Drive'

type Clock = { server: () => number; perf: () => number }

const defaultClock: Clock = {
  server: serverNow,
  perf: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
}

const IDLE_VIEW: GroupPhotoView = { phase: 'idle', spot: -1, count: 0, photo: null, notice: null }

export class GroupPhotoSession {
  /** Server-time ms each spot's current countdown reaches zero; 0 for none. */
  private readonly endsAt = new Float64Array(PHOTO_SPOT_COUNT)
  /** Server-time ms each spot's last countdown started; the cooldown. */
  private readonly lastStart = new Float64Array(PHOTO_SPOT_COUNT)
  private readonly listeners = new Set<() => void>()
  private current: GroupPhotoView = IDLE_VIEW
  private sender: ((spot: number) => boolean) | null = null
  private releaseHold: (() => void) | null = null
  private unsubscribeBus: (() => void) | null = null
  private framingSince = 0
  private closeTimer: ReturnType<typeof setTimeout> | null = null
  private noticeTimer: ReturnType<typeof setTimeout> | null = null
  private readonly clock: Clock

  constructor(clock: Clock = defaultClock) {
    this.clock = clock
  }

  // ---- store, for useSyncExternalStore -----------------------------------

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly view = (): GroupPhotoView => this.current

  private set(next: Partial<GroupPhotoView>): void {
    const merged = { ...this.current, ...next }
    if (
      merged.phase === this.current.phase &&
      merged.spot === this.current.spot &&
      merged.count === this.current.count &&
      merged.photo === this.current.photo &&
      merged.notice === this.current.notice
    ) {
      return
    }
    this.current = merged
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (cause) {
        console.warn('[photospots] listener threw', cause)
      }
    }
  }

  // ---- network -----------------------------------------------------------

  /** useRoom hands over a sender while a socket is up. Returns the unbind. */
  bindSender(send: (spot: number) => boolean): () => void {
    this.sender = send
    return () => {
      if (this.sender === send) this.sender = null
    }
  }

  /** A countdown someone else started. `startedAt` is server time. */
  receiveRemote(spot: number, startedAt: number): void {
    if (!Number.isInteger(spot) || spot < 0 || spot >= PHOTO_SPOT_COUNT) return
    if (!Number.isFinite(startedAt)) return
    const now = this.clock.server()
    const ends = startedAt + GROUP_PHOTO_COUNTDOWN_MS
    if (this.lastStart[spot] < startedAt) this.lastStart[spot] = startedAt
    if (ends - now < LATE_ARRIVAL_MS) return
    // Two people pressed at once: keep whichever zero comes first, so the
    // group is photographed once.
    const existing = this.endsAt[spot]
    if (existing > now && existing <= ends) return
    this.endsAt[spot] = ends
  }

  // ---- the prompt ----------------------------------------------------------

  /** Seconds before this spot can start another countdown; 0 when it can. */
  cooldownLeft(spot: number): number {
    const left = this.lastStart[spot] + GROUP_PHOTO_COOLDOWN_MS - this.clock.server()
    return left > 0 ? Math.ceil(left / 1000) : 0
  }

  /** Whether the "press E" pill should offer this spot at all. Hidden while a
   *  countdown there is already running (the toast says what is happening),
   *  while this player is busy with a photo, and in photo mode. */
  promptEnabled(spot: number): boolean {
    if (this.current.phase !== 'idle' && this.current.phase !== 'countdown') return false
    if (this.endsAt[spot] > this.clock.server()) return false
    return !socialBus.photo.active
  }

  promptLabel(spot: number): string {
    const wait = this.cooldownLeft(spot)
    return wait > 0 ? `Next group photo in ${wait} s` : 'Take a group photo'
  }

  /** E on a spot. Returns true if a countdown started. */
  startLocal(spot: number): boolean {
    if (!this.promptEnabled(spot)) return false
    if (this.cooldownLeft(spot) > 0) return false
    const now = this.clock.server()
    this.lastStart[spot] = now
    this.endsAt[spot] = now + GROUP_PHOTO_COUNTDOWN_MS
    try {
      this.sender?.(spot)
    } catch {
      /* offline is fine: the photo is still yours */
    }
    this.set({ phase: 'countdown', spot, count: Math.ceil(GROUP_PHOTO_COUNTDOWN_MS / 1000), notice: null })
    return true
  }

  // ---- the clock -----------------------------------------------------------

  /** Called about ten times a second with where the player stands. */
  tick(x: number, z: number): void {
    const phase = this.current.phase
    if (phase === 'framing') {
      if (this.clock.perf() - this.framingSince > FRAMING_TIMEOUT_MS) this.cancelFraming('The photo did not work. Try again.')
      return
    }
    if (phase === 'preview') return

    const now = this.clock.server()
    let showing = -1
    for (let i = 0; i < PHOTO_SPOT_COUNT; i++) {
      const ends = this.endsAt[i]
      if (ends === 0) continue
      const distance = distanceToSpot(i, x, z)
      if (now >= ends) {
        this.endsAt[i] = 0
        if (distance <= SPOT_KEEP_RADIUS && this.beginFraming(i)) return
        continue
      }
      // On the spot (or one that is just stepping off it): show the count.
      const radius = this.current.phase === 'countdown' && this.current.spot === i ? SPOT_KEEP_RADIUS : SPOT_RADIUS
      if (distance <= radius && showing === -1) showing = i
    }

    if (showing >= 0) {
      const count = Math.max(1, Math.ceil((this.endsAt[showing] - now) / 1000))
      this.set({ phase: 'countdown', spot: showing, count })
    } else if (phase === 'countdown') {
      this.set({ phase: 'idle', spot: -1, count: 0 })
    }
  }

  private beginFraming(spot: number): boolean {
    if (socialBus.photo.active) {
      this.set({ phase: 'idle', spot: -1, count: 0 })
      return false
    }
    const place = PHOTO_SPOTS[spot]
    const taken = new Date(this.clock.server())
    this.releaseHold = holdInteractions()
    this.framingSince = this.clock.perf()

    groupShot.spot = spot
    groupShot.captureAt = this.framingSince + FRAMING_HOLD_MS
    groupShot.fired = false
    groupShot.brand = GROUP_PHOTO_BRAND
    groupShot.caption = photoCaption(taken, place.name)
    groupShot.onCaptured = (picture) => this.captured(spot, picture, taken)

    this.set({ phase: 'framing', spot, count: 0, photo: null, notice: null })
    // Photo mode closing under us (Esc, P) before the shutter means "never mind".
    this.unsubscribeBus = socialBus.subscribe((event) => {
      if (event.kind === 'photo-close' && this.current.phase === 'framing') this.cancelFraming(null)
    })
    socialBus.openPhoto()
    return true
  }

  /** From the shutter, inside the render loop. Quick, then async. */
  private captured(spot: number, picture: HTMLCanvasElement | null, taken: Date): void {
    groupShot.onCaptured = null
    if (picture === null) {
      this.cancelFraming('The photo did not work. Try again.')
      return
    }
    this.stopWatchingBus()
    // Preview first, so the photo-close this causes is not read as a cancel.
    this.set({ phase: 'preview', spot, count: 0, photo: null })
    this.closeTimer = setTimeout(() => {
      this.closeTimer = null
      clearGroupShot()
      socialBus.closePhoto()
    }, AFTER_SHUTTER_MS)

    const spotName = PHOTO_SPOTS[spot]?.name ?? 'Marine Drive'
    const filename = photoFilename(taken, 'kochi2027')
    try {
      picture.toBlob((blob) => {
        if (this.current.phase !== 'preview' || this.current.photo !== null) return
        if (blob === null) {
          this.closePreview('The photo did not work. Try again.')
          return
        }
        this.set({ photo: { url: URL.createObjectURL(blob), blob, filename, spotName } })
      }, 'image/png')
    } catch {
      this.closePreview('The photo did not work. Try again.')
    }
  }

  private stopWatchingBus(): void {
    this.unsubscribeBus?.()
    this.unsubscribeBus = null
  }

  private release(): void {
    this.releaseHold?.()
    this.releaseHold = null
  }

  private cancelFraming(notice: string | null): void {
    this.stopWatchingBus()
    clearGroupShot()
    if (socialBus.photo.active) socialBus.closePhoto()
    this.release()
    this.set({ phase: 'idle', spot: -1, count: 0, photo: null })
    this.showNotice(notice)
  }

  /** Close on the preview. Revokes the picture's URL: it was only ever here. */
  closePreview(notice: string | null = null): void {
    const photo = this.current.photo
    if (photo !== null) URL.revokeObjectURL(photo.url)
    if (this.closeTimer !== null) {
      clearTimeout(this.closeTimer)
      this.closeTimer = null
      clearGroupShot()
      if (socialBus.photo.active) socialBus.closePhoto()
    }
    this.release()
    this.set({ phase: 'idle', spot: -1, count: 0, photo: null })
    this.showNotice(notice)
  }

  private showNotice(notice: string | null): void {
    if (this.noticeTimer !== null) clearTimeout(this.noticeTimer)
    this.noticeTimer = null
    this.set({ notice })
    if (notice !== null) {
      this.noticeTimer = setTimeout(() => {
        this.noticeTimer = null
        this.set({ notice: null })
      }, NOTICE_MS)
    }
  }

  /** Leaving the world. Nothing from this session survives it. */
  reset(): void {
    if (this.current.phase === 'framing') this.cancelFraming(null)
    if (this.current.phase === 'preview') this.closePreview(null)
    if (this.noticeTimer !== null) clearTimeout(this.noticeTimer)
    this.noticeTimer = null
    this.endsAt.fill(0)
    this.current = IDLE_VIEW
    for (const listener of this.listeners) listener()
  }
}

/** The one instance. */
export const groupPhoto = new GroupPhotoSession()
