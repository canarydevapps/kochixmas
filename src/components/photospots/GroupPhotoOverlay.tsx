/**
 * Group photos, on screen: the spots' "press E" prompts, the 3-2-1 toast, and
 * the preview with Save / Share / Close.
 *
 * DOM, outside the Canvas. The state lives in `world/photospots/session`; this
 * registers the spots with the shared interact prompt, ticks the session ten
 * times a second from `localPose`, and draws whatever the session says.
 *
 * The picture stays on this device. Save is a download of the PNG already in
 * memory; Share hands that same file to the phone's share sheet.
 */

import { useEffect, useId, useMemo, useRef, useSyncExternalStore, type KeyboardEvent } from 'react'

import { useCoarsePointer } from '../../hooks/useCoarsePointer'
import { localPose } from '../../player/localPose'
import { registerInteraction } from '../../world/interact/registry'
import { PHOTO_SPOTS, SPOT_RADIUS } from '../../world/photospots/sites'
import { GROUP_PHOTO_BRAND, groupPhoto, type GroupPhoto } from '../../world/photospots/session'

const TICK_MS = 100

const PANEL =
  'pointer-events-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl border border-amber-200/30 bg-slate-950/85 p-3.5 text-white shadow-[0_8px_32px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl'
const PRIMARY =
  'flex min-h-9 items-center justify-center rounded-lg bg-amber-300 px-4 text-xs font-semibold text-stone-900 transition hover:bg-amber-200 active:bg-amber-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white pointer-coarse:min-h-11 pointer-coarse:text-sm'
const GHOST =
  'flex min-h-9 items-center justify-center rounded-lg border border-white/20 px-3 text-xs text-white/80 transition hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 pointer-coarse:min-h-11 pointer-coarse:text-sm'

export default function GroupPhotoOverlay({ inWorld }: { inWorld: boolean }) {
  const view = useSyncExternalStore(groupPhoto.subscribe, groupPhoto.view, groupPhoto.view)
  const coarse = useCoarsePointer()

  // The spots, on the one shared "press E" prompt. Priority 1 so standing on a
  // marker under the rain tree offers the photo, not the tree's own activity.
  useEffect(() => {
    if (!inWorld) return
    const offs = PHOTO_SPOTS.map((spot) =>
      registerInteraction({
        id: `photo-spot-${spot.id}`,
        x: spot.x,
        z: spot.z,
        radius: SPOT_RADIUS,
        priority: 1,
        label: () => groupPhoto.promptLabel(spot.index),
        enabled: () => groupPhoto.promptEnabled(spot.index),
        onUse: () => {
          groupPhoto.startLocal(spot.index)
        },
      }),
    )
    const timer = window.setInterval(() => groupPhoto.tick(localPose.x, localPose.z), TICK_MS)
    return () => {
      window.clearInterval(timer)
      for (const off of offs) off()
      groupPhoto.reset()
    }
  }, [inWorld])

  if (!inWorld) return null

  const spotName = view.spot >= 0 ? (PHOTO_SPOTS[view.spot]?.name ?? '') : ''

  return (
    <>
      {view.phase === 'countdown' && (
        <div className="pointer-events-none absolute inset-x-0 top-[22%] z-30 flex justify-center px-4">
          <div
            role="status"
            aria-live="assertive"
            className="rounded-2xl border border-amber-200/30 bg-slate-950/75 px-5 py-3 text-center text-white shadow-lg backdrop-blur-md"
          >
            <p className="text-[0.7rem] font-semibold tracking-wide text-amber-200/90">
              Group photo · {spotName}
            </p>
            <p className="mt-0.5 text-3xl font-bold tabular-nums">Photo in {view.count}…</p>
            <p className="mt-1 text-[0.7rem] text-white/70">
              {coarse ? 'Strike a pose: tap an emote' : 'Strike a pose: press 1 to 5'}
            </p>
          </div>
        </div>
      )}

      {view.notice !== null && view.phase === 'idle' && (
        <div className="pointer-events-none absolute inset-x-0 top-[22%] z-30 flex justify-center px-4">
          <p
            role="status"
            className="rounded-full bg-slate-950/80 px-4 py-2 text-xs text-white/90 shadow-lg backdrop-blur-md"
          >
            {view.notice}
          </p>
        </div>
      )}

      {view.phase === 'preview' && <Preview photo={view.photo} spotName={spotName} />}
    </>
  )
}

function Preview({ photo, spotName }: { photo: GroupPhoto | null; spotName: string }) {
  const id = useId()
  const saveButton = useRef<HTMLButtonElement>(null)
  const file = useMemo(
    () => (photo === null || typeof File === 'undefined' ? null : new File([photo.blob], photo.filename, { type: 'image/png' })),
    [photo],
  )
  const canShare = useMemo(() => {
    if (file === null || typeof navigator === 'undefined') return false
    try {
      return typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] }) === true
    } catch {
      return false
    }
  }, [file])

  // Keyboard lands on Save the moment the picture is ready.
  useEffect(() => {
    if (photo !== null) saveButton.current?.focus()
  }, [photo])

  const onKeyDown = (event: KeyboardEvent) => {
    // Nothing bound on window (walking, emotes, photo mode) sees these.
    event.stopPropagation()
    if (event.key === 'Escape') {
      event.preventDefault()
      groupPhoto.closePreview()
    }
  }

  // Esc works even before anything inside has focus.
  useEffect(() => {
    const onWindowKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      groupPhoto.closePreview()
    }
    window.addEventListener('keydown', onWindowKey)
    return () => window.removeEventListener('keydown', onWindowKey)
  }, [])

  const save = () => {
    if (photo === null) return
    const link = document.createElement('a')
    link.href = photo.url
    link.download = photo.filename
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
  }

  const share = () => {
    if (file === null) return
    // Called straight from the tap: Safari refuses a share that awaited anything.
    navigator
      .share({ files: [file], title: 'Kochi 2027', text: GROUP_PHOTO_BRAND })
      .catch(() => {
        /* cancelled, or the share sheet failed; Save still works */
      })
  }

  return (
    <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className={PANEL}
        onKeyDown={onKeyDown}
      >
        <p id={`${id}-title`} className="text-sm font-semibold text-amber-200">
          Group photo · {spotName}
        </p>
        <div className="mt-2.5 flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-black/50 ring-1 ring-white/10">
          {photo === null ? (
            <p className="text-xs text-white/70" role="status">
              Developing…
            </p>
          ) : (
            <img
              src={photo.url}
              alt={`Group photo at the ${spotName}, Kochi 2027`}
              className="h-full w-full object-contain"
              draggable={false}
            />
          )}
        </div>
        <p className="mt-1.5 text-[0.65rem] text-white/55">Saved only on this device.</p>
        <div className="mt-2.5 flex justify-end gap-2">
          <button type="button" className={GHOST} onClick={() => groupPhoto.closePreview()}>
            Close
          </button>
          {canShare && (
            <button type="button" className={GHOST} onClick={share} disabled={photo === null}>
              Share
            </button>
          )}
          <button
            ref={saveButton}
            type="button"
            className={PRIMARY}
            onClick={save}
            disabled={photo === null}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  )
}
