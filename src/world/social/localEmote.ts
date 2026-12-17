/**
 * What the local avatar is doing with its body, right now.
 *
 * `ThirdPersonController` already takes an `emote` prop (`'wave' | 'dance' |
 * 'cheer' | null`) and already blends it against movement — that work is done
 * and this module does not duplicate it. What was missing is anything that SETS
 * it, and a way to set it that does not re-render the scene sixty times a
 * second.
 *
 * So, the same shape as `src/player/localPose.ts`: one mutable module object
 * written by whoever triggers an emote, plus one React hook for the single
 * consumer that genuinely needs a re-render — the controller's prop, which
 * changes at most once a second.
 *
 * WHY A HOOK AT ALL, when everything else here is poll-based: the emote pose is
 * a PROP of an existing component owned by another agent, and props need a
 * render. The hook subscribes rather than polls, so the re-render happens on the
 * frame the emote starts and on the frame it ends, and never in between.
 */

import { useEffect, useState } from 'react'

import { EMOTE_DURATION_MS, EMOTE_POSE, type EmoteId } from './emotes'

/** The avatar rig's own vocabulary. Re-exported as a type alias rather than
 *  imported from the rig, so this module does not depend on a file another
 *  agent is editing tonight. Structurally identical to `AvatarEmote`. */
export type AvatarEmotePose = 'wave' | 'dance' | 'cheer'

type LocalEmoteState = {
  emote: EmoteId | null
  pose: AvatarEmotePose | null
  startedAt: number
  endsAt: number
}

export const localEmote: LocalEmoteState = {
  emote: null,
  pose: null,
  startedAt: 0,
  endsAt: 0,
}

type Listener = (pose: AvatarEmotePose | null) => void
const listeners = new Set<Listener>()
let expiryTimer: ReturnType<typeof setTimeout> | null = null

function announce(): void {
  for (const listener of listeners) {
    try {
      listener(localEmote.pose)
    } catch (cause) {
      console.warn('[social] local emote listener threw', cause)
    }
  }
}

/**
 * Starts an emote on the local avatar.
 *
 * Replaces whatever was playing. A timer retires it, because the consumer is a
 * React prop and nothing else would ever tell it the emote had ended — the one
 * place in this module where a timer is the right answer rather than derived
 * expiry.
 */
export function setLocalEmote(emote: EmoteId, atMs = Date.now()): void {
  localEmote.emote = emote
  localEmote.pose = EMOTE_POSE[emote]
  localEmote.startedAt = atMs
  localEmote.endsAt = atMs + EMOTE_DURATION_MS[emote]

  if (expiryTimer !== null) clearTimeout(expiryTimer)
  expiryTimer = setTimeout(() => {
    expiryTimer = null
    // Only clear if nothing newer started: a second emote fired mid-way through
    // the first owns the body now, and this timer belongs to the dead one.
    if (localEmote.endsAt > Date.now()) return
    clearLocalEmote()
  }, EMOTE_DURATION_MS[emote])

  announce()
}

export function clearLocalEmote(): void {
  if (localEmote.pose === null) return
  localEmote.emote = null
  localEmote.pose = null
  localEmote.endsAt = 0
  announce()
}

/**
 * The pose to hand `ThirdPersonController`'s `emote` prop.
 *
 * Returns null when there is nothing to play, which is the controller's
 * documented "ignore me" value. The controller already drops the emote the
 * moment the player moves, so holding a dance while walking is handled there and
 * is not reimplemented here.
 */
export function useLocalEmote(): AvatarEmotePose | null {
  const [pose, setPose] = useState<AvatarEmotePose | null>(localEmote.pose)
  useEffect(() => {
    // Catch an emote that started between render and effect — but only when it
    // actually differs, so the common case does not start a second render pass
    // on every mount.
    setPose((current) => (current === localEmote.pose ? current : localEmote.pose))
    const listener: Listener = (next) => setPose(next)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])
  return pose
}
