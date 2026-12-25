/**
 * The DOM half of the player activities: the two "press E" spots, the write
 * panels, the short notices, and the "Let it go" moment at the burn.
 *
 *   Rain tree  anywhere under most of the crown: "Hang your resolution".
 *              A paper star with your words goes up on the branch nearest
 *              you, for everyone in the room. Three each; a fourth replaces
 *              your oldest. Type your own words or pick an example. Every
 *              player in the room gets a short notice ("Anu hung a
 *              resolution: …", throttled, see feed.ts), the Resolution board
 *              beside the tree shows the latest, and "Read all" lists them.
 *   Board      near the Resolution board: "Read all resolutions".
 *   Wish box   on the south bank facing the Pappanji: "Leave something from
 *              2026 behind". Private: only "a slip was dropped" is sent; your
 *              words stay on this device and are shown back to you, fading
 *              into the fire, when the box burns at midnight.
 *
 * E and the pill come from the shared interaction registry
 * (src/world/interact), which App already mounts.
 */

import { useEffect, useState, useSyncExternalStore } from 'react'

import { localPose } from '../../player/localPose'
import { dropSlip, hangResolution } from '../../world/activities/actions'
import { RESOLUTION_EXAMPLES } from '../../world/activities/examples'
import { NOTICE_MS } from '../../world/activities/feed'
import { MOMENT_MS } from '../../world/activities/midnight'
import { RESOLUTION_BOARD, TREE_SPOT, WISH_BOX } from '../../world/activities/sites'
import {
  activityState,
  activityVersion,
  pumpNotices,
  subscribeActivities,
} from '../../world/activities/store'
import { registerInteraction } from '../../world/interact/registry'
import LetItGoMoment from './LetItGoMoment'
import ResolutionList from './ResolutionList'
import WritePanel from './WritePanel'

type Open = 'resolution' | 'wish' | 'list' | null
/** Players further than this from the box see the burn without the moment,
 *  unless they dropped a slip themselves. */
const MOMENT_RANGE = 90

export default function ActivitiesOverlay({ inWorld, name }: { inWorld: boolean; name: string }) {
  const [open, setOpen] = useState<Open>(null)
  // Re-render on store changes (notices, the moment).
  useSyncExternalStore(subscribeActivities, activityVersion, activityVersion)
  const [now, setNow] = useState(0)

  useEffect(() => {
    if (!inWorld) return
    const offTree = registerInteraction({
      id: 'resolution-tree',
      x: TREE_SPOT.x,
      z: TREE_SPOT.z,
      radius: TREE_SPOT.radius,
      label: () =>
        activityState.mine.length >= 3 ? 'Hang a new resolution' : 'Hang your resolution',
      onUse: () => setOpen('resolution'),
    })
    const offBox = registerInteraction({
      id: 'wish-box',
      x: WISH_BOX.x,
      z: WISH_BOX.z,
      radius: WISH_BOX.radius,
      // Nearer and smaller than the tree's spot; wins if both are in range.
      priority: 1,
      label: 'Leave something from 2026 behind',
      onUse: () => setOpen('wish'),
    })
    const offBoard = registerInteraction({
      id: 'resolution-board',
      x: RESOLUTION_BOARD.x,
      z: RESOLUTION_BOARD.z,
      radius: RESOLUTION_BOARD.radius,
      // Inside the tree's spot; wins while you stand at the board.
      priority: 1,
      label: 'Read all resolutions',
      onUse: () => setOpen('list'),
    })
    return () => {
      offTree()
      offBox()
      offBoard()
    }
  }, [inWorld])

  // Close the panel on leaving the world.
  const shownOpen = inWorld ? open : null

  // A coarse clock, so notices and the moment expire on their own. A notice
  // newer than the last tick counts as live (its age reads negative).
  useEffect(() => {
    if (!inWorld) return
    const timer = window.setInterval(() => {
      // A queued "X hung a resolution" goes up once the last notice is done.
      pumpNotices()
      setNow(performance.now())
    }, 400)
    return () => window.clearInterval(timer)
  }, [inWorld])
  const notice = activityState.notice
  const moment = activityState.moment
  const noticeLive = notice !== null && now - notice.at < NOTICE_MS
  const momentLive =
    moment !== null &&
    now - moment.at < MOMENT_MS &&
    (moment.words.length > 0 ||
      Math.hypot(localPose.x - WISH_BOX.x, localPose.z - WISH_BOX.z) < MOMENT_RANGE)

  if (!inWorld) return null

  return (
    <>
      {shownOpen === 'resolution' && (
        <WritePanel
          title="Your resolution for 2027"
          hint="Everyone in the festival sees it: it hangs on the tree as a paper star, shows on the Resolution board, and lights up at midnight."
          placeholder="This year I will…"
          action="Hang it"
          footnote="Public: shown with your name."
          inputLabel="Type your own"
          examples={RESOLUTION_EXAMPLES}
          aside={
            <button
              type="button"
              className="shrink-0 rounded-md px-1.5 py-0.5 text-[0.68rem] font-semibold text-amber-200/90 underline-offset-2 hover:bg-white/10 hover:underline"
              onClick={() => setOpen('list')}
            >
              Read all ({activityState.stars.length})
            </button>
          }
          onClose={() => setOpen(null)}
          onSubmit={(text) => {
            const result = hangResolution(text, name, localPose.x, localPose.z)
            if (result !== 'wait') setOpen(null)
          }}
        />
      )}
      {shownOpen === 'list' && (
        <ResolutionList
          stars={activityState.stars}
          onHang={() => setOpen('resolution')}
          onClose={() => setOpen(null)}
        />
      )}
      {shownOpen === 'wish' && (
        <WritePanel
          title="Leave something from 2026 behind"
          hint="Write it on a slip and drop it in. At midnight it burns with the Pappanji."
          placeholder="I'm letting go of…"
          action="Drop it in"
          footnote="Private. Nobody else ever sees it."
          onClose={() => setOpen(null)}
          onSubmit={(text) => {
            const result = dropSlip(text)
            if (result !== 'wait') setOpen(null)
          }}
        />
      )}
      {noticeLive && notice && (
        <div
          className={`pointer-events-none absolute inset-x-0 z-30 flex justify-center px-4 ${
            shownOpen === null
              ? 'bottom-40 sm:bottom-44'
              : shownOpen === 'wish'
                ? 'bottom-[19rem] sm:bottom-[20rem]'
                : 'top-20'
          }`}
        >
          <p
            className="max-w-full rounded-full border border-amber-200/30 bg-slate-950/75 px-4 py-1.5 text-center text-xs text-amber-100 shadow-lg backdrop-blur-md sm:text-[0.8rem]"
            role="status"
          >
            {notice.text}
          </p>
        </div>
      )}
      {momentLive && moment && <LetItGoMoment moment={moment} />}
    </>
  )
}
