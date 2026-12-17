/**
 * Polling the social layer from React, cheaply.
 *
 * The render loop writes `socialBus.readout` every frame. The interface needs
 * perhaps five of those numbers, and needs them to the nearest tenth. Pushing
 * them through React state would re-render the overlay sixty times a second at
 * exactly the moment the frame budget matters most — midnight — for a counter
 * that nobody can read faster than four times a second.
 *
 * So: poll, slowly, and only re-render when something a HUMAN would notice has
 * changed. The comparison is the whole point of this file. Without it, polling
 * is just a slower push.
 */

import { useEffect, useRef, useState } from 'react'

import { socialBus, type SocialReadout } from '../bus'
import type { MidnightPhase } from '../midnight'
import type { PhotoAspectId } from '../photo'

/** 4 Hz. Fast enough that the "12 counting" number never looks stuck, slow
 *  enough to be free. */
const POLL_MS = 250

export type SocialSnapshot = {
  roar: number
  cheerers: number
  phase: MidnightPhase
  count: number
  joined: number
  selfJoined: boolean
  emoteCooldown: number
  tagsDrawn: number
  lanterns: number
  photoActive: boolean
  /** Photo mode's own settings, read from the bus rather than mirrored into a
   *  component's state — see the note on `same()` below. */
  photoAspect: PhotoAspectId
  photoGrid: boolean
}

function snapshot(readout: SocialReadout): SocialSnapshot {
  return {
    // Quantised to a tenth: the roar drives a width and an opacity, and a
    // change below a tenth is not a change anyone can see.
    roar: Math.round(readout.unison.roar * 10) / 10,
    cheerers: readout.unison.cheerers,
    phase: readout.phase,
    count: readout.count,
    joined: readout.joined,
    selfJoined: readout.selfJoined,
    // Rounded UP to the half second, so a cooldown pill ticks rather than
    // jitters, and never reads 0 while the button is still refusing.
    emoteCooldown: Math.ceil(readout.emoteCooldown * 2) / 2,
    tagsDrawn: readout.tagsDrawn,
    lanterns: readout.lanterns,
    photoActive: readout.photoActive,
    photoAspect: socialBus.photo.aspect,
    photoGrid: socialBus.photo.grid,
  }
}

function same(a: SocialSnapshot, b: SocialSnapshot): boolean {
  return (
    a.roar === b.roar &&
    a.cheerers === b.cheerers &&
    a.phase === b.phase &&
    a.count === b.count &&
    a.joined === b.joined &&
    a.selfJoined === b.selfJoined &&
    a.emoteCooldown === b.emoteCooldown &&
    a.tagsDrawn === b.tagsDrawn &&
    a.lanterns === b.lanterns &&
    a.photoActive === b.photoActive &&
    a.photoAspect === b.photoAspect &&
    a.photoGrid === b.photoGrid
  )
}

export function useSocialReadout(pollMs = POLL_MS): SocialSnapshot {
  const [value, setValue] = useState(() => snapshot(socialBus.readout))
  const latest = useRef(value)

  useEffect(() => {
    // setInterval, not requestAnimationFrame: a backgrounded tab should stop
    // polling, and rAF at 4 Hz needs its own timer anyway.
    const timer = window.setInterval(() => {
      const next = snapshot(socialBus.readout)
      if (same(next, latest.current)) return
      latest.current = next
      setValue(next)
    }, Math.max(60, pollMs))

    // Discrete events skip the poll entirely — opening photo mode should not
    // wait a quarter of a second to hide the interface.
    const unsubscribe = socialBus.subscribe(() => {
      const next = snapshot(socialBus.readout)
      if (same(next, latest.current)) return
      latest.current = next
      setValue(next)
    })

    return () => {
      window.clearInterval(timer)
      unsubscribe()
    }
  }, [pollMs])

  return value
}
