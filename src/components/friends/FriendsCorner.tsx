import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'

import { useCoarsePointer } from '../../hooks/useCoarsePointer'
import type { RoomStatus } from '../../net/useRoom'
import { localPose } from '../../player/localPose'
import { friendChannel } from '../../world/friends/channel'
import { formatDistance } from '../../world/friends/edge'
import { MEET_COOLDOWN_MS, inviteLinkFor } from '../../world/friends/protocol'
import { FRIEND_POSITION_STALE_MS, friendStore } from '../../world/friends/store'
import { displayName } from '../../world/social/nameTags'

/**
 * "Meet your friends": the Friends pill under the identity chip, its panel
 * (invite link, who is here and how far, meet at the rain tree), and the short
 * notices about invites and meetings.
 *
 * The world half — markers over friends' heads and pointers at the screen edge
 * — is `FriendsLayer` and `FriendPointers`; this file is all DOM.
 */

type FriendsCornerProps = {
  inWorld: boolean
  status: RoomStatus
  selfId: string | null
  playerCount: number
  capacity: number
}

const PANEL =
  'pointer-events-auto rounded-2xl border border-white/15 bg-slate-950/75 text-white shadow-[0_8px_32px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl'
const PRIMARY =
  'flex min-h-9 w-full items-center justify-center gap-2 rounded-lg bg-white px-3 text-xs font-semibold text-slate-900 transition hover:bg-amber-100 active:bg-amber-200 disabled:cursor-not-allowed disabled:bg-white/40 disabled:text-slate-900/50 pointer-coarse:min-h-11 pointer-coarse:text-sm'
const SECONDARY =
  'flex min-h-9 w-full items-center justify-center gap-2 rounded-lg border border-amber-300/50 px-3 text-xs font-medium text-amber-100 transition hover:bg-amber-300/10 disabled:cursor-not-allowed disabled:border-white/15 disabled:text-white/40 pointer-coarse:min-h-11 pointer-coarse:text-sm'
const GHOST =
  'flex min-h-8 items-center rounded-md border border-white/20 px-2.5 text-[0.7rem] text-white/75 transition hover:bg-white/10 hover:text-white pointer-coarse:min-h-10 pointer-coarse:px-3.5'

const SHARE_TEXT = "Come and find me at the New Year's Eve festival on Marine Drive"

/** Re-render on any change the store announces. */
function useFriendStore(): number {
  return useSyncExternalStore(friendStore.subscribe, friendStore.getVersion, friendStore.getVersion)
}

type FriendRow = { id: string; name: string; distance: string }

function readFriendRows(): FriendRow[] {
  const now = performance.now()
  return friendStore.list.map((friend) => {
    const known =
      Number.isFinite(friend.x) && Number.isFinite(friend.z) && now - friend.seenAt <= FRIEND_POSITION_STALE_MS
    const metres = known ? Math.hypot(friend.x - localPose.x, friend.z - localPose.z) : NaN
    const name = displayName(friend.name)
    return {
      id: friend.id,
      name: name.length > 0 ? name : 'Friend',
      distance: known ? `${formatDistance(metres)} away` : 'away for now',
    }
  })
}

function outcomeNotice(outcome: string): string | null {
  switch (outcome) {
    case 'full':
      return "Your friend's room is full (50 people max), so you've joined the next room. Send them your own invite link to meet here."
    case 'gone':
      return "That invite link has ended, so you're in a new room. Ask your friend for a fresh link."
    case 'busy':
      return "Lots of people joined by link from your network just now, so you're in another room. Open the link again in a minute."
    default:
      return null
  }
}

export default function FriendsCorner({ inWorld, status, selfId, playerCount, capacity }: FriendsCornerProps) {
  useFriendStore()
  const coarse = useCoarsePointer()
  const panelId = useId()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const linkRef = useRef<HTMLInputElement>(null)

  const [open, setOpen] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [manualLink, setManualLink] = useState<string | null>(null)
  const [rows, setRows] = useState<FriendRow[]>([])
  const [ackedOutcome, setAckedOutcome] = useState(false)
  const [ackedJoined, setAckedJoined] = useState(false)
  const [coolingDown, setCoolingDown] = useState(false)

  const connected = status === 'connected' && selfId !== null
  const friendCount = friendStore.list.length

  // The list belongs to one session; the store resets it when the id changes.
  useEffect(() => {
    friendStore.syncSelf(selfId)
  }, [selfId])

  // Leaving the world forgets this visit's friends.
  useEffect(() => {
    if (!inWorld) friendStore.reset()
  }, [inWorld])

  // Ask for our code as soon as the panel opens, so the Invite tap already has
  // it: share sheets and the clipboard both want the tap itself, not a tap
  // followed by a network round trip.
  useEffect(() => {
    if (open && connected && friendStore.code === null) friendChannel.requestInviteCode()
  }, [open, connected])

  // Distances in the list, twice a second while it is open.
  useEffect(() => {
    if (!open) return
    const refresh = () => setRows(readFriendRows())
    refresh()
    const timer = window.setInterval(refresh, 500)
    return () => window.clearInterval(timer)
  }, [open, friendCount])

  // Esc closes and hands focus back to the button.
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      buttonRef.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  useEffect(() => {
    if (manualLink !== null) linkRef.current?.select()
  }, [manualLink])

  const invite = useCallback(async () => {
    if (!connected || busy) return
    setBusy(true)
    setManualLink(null)
    try {
      friendChannel.requestInviteCode()
      const code = friendStore.code ?? (await friendStore.waitForCode(4000))
      const link = code === null ? null : inviteLinkFor(code, window.location.href)
      if (link === null) {
        setNote("Couldn't get a link from the server. Try again in a moment.")
        return
      }
      // Phones: the share sheet (WhatsApp, Messages...). Desktop: the clipboard.
      if (coarse && typeof navigator.share === 'function') {
        try {
          await navigator.share({ title: 'Meet me on Marine Drive', text: SHARE_TEXT, url: link })
          setNote('Invite sent. Friends who open it land in this room.')
          return
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError') return
          // Share refused for another reason: fall back to copying.
        }
      }
      try {
        await navigator.clipboard.writeText(link)
        setNote('Link copied. Friends who open it land in this room.')
      } catch {
        setManualLink(link)
        setNote('Copy this link and send it to your friends.')
      }
    } finally {
      setBusy(false)
    }
  }, [busy, coarse, connected])

  const meet = useCallback(() => {
    if (!connected) return
    if (!friendChannel.sendMeet('tree')) {
      setNote('Not connected right now. Try again in a moment.')
      return
    }
    setNote(null)
    // The server takes one request per player per cooldown; say so with the
    // button rather than by silently dropping the next tap.
    setCoolingDown(true)
  }, [connected])

  useEffect(() => {
    if (!coolingDown) return
    const timer = window.setTimeout(() => setCoolingDown(false), MEET_COOLDOWN_MS)
    return () => window.clearTimeout(timer)
  }, [coolingDown])

  if (!inWorld) return null

  const meetState = friendStore.meet
  const outcome = outcomeNotice(friendStore.outcome)
  const showOutcome = outcome !== null && !ackedOutcome
  const showJoined = friendStore.joinedFriends && !ackedJoined && !showOutcome
  const incomingMeet = meetState !== null && !meetState.self ? meetState : null
  const ownMeet = meetState !== null && meetState.self ? meetState : null

  let meetNote: string | null = null
  if (ownMeet !== null) {
    if (ownMeet.delivered === null) meetNote = 'Asking your friends to meet at the rain tree...'
    else if (ownMeet.delivered === 0)
      meetNote = "None of your friends is here right now. The gold arrow still shows you the way to the tree."
    else
      meetNote = `Asked ${ownMeet.delivered === 1 ? '1 friend' : `${ownMeet.delivered} friends`} to meet at the rain tree. Follow the gold arrow.`
  }

  let connectionNote: string | null = null
  if (!connected) {
    connectionNote =
      status === 'connecting' || status === 'reconnecting'
        ? 'Connecting to the festival server...'
        : "Inviting friends needs a connection to the festival server, and it can't be reached right now. You can still explore on your own."
  }

  return (
    <div className="pointer-events-none flex max-w-[min(20rem,calc(100vw-1.5rem))] flex-col items-end gap-2">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className={`${PANEL} flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-white/85 transition hover:bg-slate-900/80 hover:text-white pointer-coarse:min-h-11 pointer-coarse:px-4`}
      >
        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="9" cy="8" r="3.2" />
          <path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" />
          <circle cx="17" cy="9" r="2.5" />
          <path d="M16 14.2c2.5-.3 4.2 1.3 4.6 4.3" />
        </svg>
        <span>Friends</span>
        {friendCount > 0 && (
          <span className="rounded-full bg-amber-400 px-1.5 text-[0.65rem] leading-4 font-semibold text-slate-950">
            <span className="sr-only">: </span>
            {friendCount}
          </span>
        )}
      </button>

      {open && (
        <div
          id={panelId}
          role="region"
          aria-label="Friends"
          className={`${PANEL} motion-safe:animate-rise flex w-72 max-w-full flex-col gap-3 p-3 text-xs`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">Meet your friends</h2>
              <p className="mt-0.5 text-white/60">
                {connected
                  ? `This room: ${playerCount} of ${capacity} people.`
                  : 'Playing on your own for now.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                buttonRef.current?.focus()
              }}
              className={GHOST}
            >
              Close
            </button>
          </div>

          {connectionNote !== null && <p className="text-amber-100/85">{connectionNote}</p>}

          <button type="button" onClick={() => void invite()} disabled={!connected || busy} className={PRIMARY}>
            {busy ? 'Getting your link...' : 'Invite friends'}
          </button>

          {manualLink !== null && (
            <label className="flex flex-col gap-1 text-white/70">
              <span>Your invite link</span>
              <input
                ref={linkRef}
                readOnly
                value={manualLink}
                onFocus={(event) => event.currentTarget.select()}
                className="min-h-9 rounded-lg border border-white/20 bg-white/8 px-2.5 text-xs text-white pointer-coarse:min-h-11 pointer-coarse:text-base"
              />
            </label>
          )}

          <div>
            <h3 className="mb-1 text-[0.7rem] font-semibold tracking-wide text-white/55 uppercase">
              Friends here
            </h3>
            {friendCount === 0 ? (
              <p className="text-white/60">
                Nobody yet. Friends who open your link join this room and get a gold marker.
              </p>
            ) : (
              <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto">
                {rows.map((row) => (
                  <li key={row.id} className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span aria-hidden="true" className="h-2 w-2 shrink-0 rotate-45 bg-amber-400" />
                      <span className="truncate text-white/90">{row.name}</span>
                    </span>
                    <span className="shrink-0 text-white/55">{row.distance}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <button
            type="button"
            onClick={meet}
            disabled={!connected || friendCount === 0 || coolingDown}
            className={SECONDARY}
          >
            Meet at the rain tree
          </button>
        </div>
      )}

      {/* Notices. Polite: none of these needs to interrupt anything. */}
      <div role="status" aria-live="polite" className="flex w-72 max-w-full flex-col items-end gap-2">
        {open && note !== null && <Notice text={note} onClose={() => setNote(null)} />}
        {meetNote !== null && (
          <Notice text={meetNote} onClose={() => friendStore.dismissMeet()} closeLabel="Stop" />
        )}
        {incomingMeet !== null && (
          <Notice
            text={`${displayName(incomingMeet.name) || 'A friend'} wants to meet at the rain tree. Follow the gold arrow.`}
            onClose={() => friendStore.dismissMeet()}
            closeLabel="Dismiss"
          />
        )}
        {showOutcome && outcome !== null && <Notice text={outcome} onClose={() => setAckedOutcome(true)} />}
        {showJoined && (
          <Notice
            text="You're in your friend's room. Friends have a gold marker, and arrows at the screen edge point to them."
            onClose={() => setAckedJoined(true)}
          />
        )}
      </div>
    </div>
  )
}

function Notice({ text, onClose, closeLabel = 'OK' }: { text: string; onClose: () => void; closeLabel?: string }) {
  return (
    <div className={`${PANEL} motion-safe:animate-rise flex w-full items-start gap-2 p-2.5 text-xs text-white/90`}>
      <span aria-hidden="true" className="mt-1 h-2 w-2 shrink-0 rotate-45 bg-amber-400" />
      <p className="min-w-0 flex-1 leading-snug">{text}</p>
      <button type="button" onClick={onClose} className={GHOST}>
        {closeLabel}
      </button>
    </div>
  )
}
