import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import {
  DEFAULT_AVATAR_ID,
  avatarPresetOrDefault,
} from '../player/avatarPresets'
import {
  NAME_MAX_LENGTH,
  isValidName,
  loadProfile,
  normalizeName,
  saveProfile,
  type PlayerProfile,
} from '../player/profile'
import AvatarPicker from './AvatarPicker'
import { AvatarSwatch } from './AvatarPreview'

/**
 * The way in.
 *
 * The whole point of this panel is the second visit: the client's complaint was
 * being made to type a name every time. So a returning visitor sees who they
 * already are and one button — no form, no picker, no typing — while a first
 * visitor gets the avatar choice and the name field.
 *
 * Three views, one panel:
 *   setup     — first visit, or "change your look": picker + name + Enter.
 *   saved     — returning: thumbnail, name, "Enter as X", edit icon.
 *   editName  — saved, with the name swapped for an inline field.
 */

type EntryPanelProps = {
  /** Fired with the normalised, already-persisted profile. */
  onEnter: (profile: PlayerProfile) => void
  onLeave: () => void
  inWorld: boolean
}

type View = 'setup' | 'saved' | 'editName'

const PANEL =
  'pointer-events-auto rounded-xl border border-white/15 bg-slate-950/65 text-white shadow-lg backdrop-blur-md'
const PRIMARY =
  'rounded-lg bg-white/90 px-3 py-1.5 text-xs font-medium text-slate-900 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40'
const GHOST =
  'rounded-md border border-white/15 px-2 py-1 text-[0.65rem] text-white/70 transition hover:bg-white/10 hover:text-white'
const FIELD =
  'min-w-0 rounded-md border border-white/15 bg-white/5 px-2 py-1.5 text-xs text-white placeholder-white/35 outline-none focus:border-amber-300/70'

function PencilIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-3.5 w-3.5"
    >
      <path d="M12 20h9" />
      <path d="M16.4 3.6a2.1 2.1 0 0 1 3 3L7.2 18.8 3 20l1.2-4.2Z" />
    </svg>
  )
}

export default function EntryPanel({ onEnter, onLeave, inWorld }: EntryPanelProps) {
  // Lazy initialiser: one read of localStorage for the life of the panel, and
  // it happens before first paint so there is never a flash of the empty form.
  const [profile, setProfile] = useState<PlayerProfile | null>(loadProfile)
  // Derived from the initial read above, not a second one — one storage hit.
  const [view, setView] = useState<View>(profile === null ? 'setup' : 'saved')

  const [draftName, setDraftName] = useState(() => profile?.name ?? '')
  const [avatarId, setAvatarId] = useState(() => profile?.avatarId ?? DEFAULT_AVATAR_ID)

  const nameInput = useRef<HTMLInputElement>(null)

  // Reaching for the field is the only reason anyone clicks the pencil, so put
  // the caret there for them.
  useEffect(() => {
    if (view === 'editName') nameInput.current?.select()
  }, [view])

  const preset = avatarPresetOrDefault(avatarId)

  /** Persist then hand up. Both callers want exactly this, in this order. */
  const commitAndEnter = (name: string, chosenAvatarId: string) => {
    const saved = saveProfile(name, chosenAvatarId)
    setProfile(saved)
    setDraftName(saved.name)
    setAvatarId(saved.avatarId)
    setView('saved')
    onEnter(saved)
  }

  /* ---------------- in the world ---------------- */

  if (inWorld) {
    const shownName = profile?.name ?? draftName
    return (
      <div className={`${PANEL} flex items-center gap-2 py-1.5 pr-1.5 pl-3 text-xs`}>
        <span className="flex items-center gap-1.5">
          <AvatarSwatch preset={preset} className="h-4 w-4" />
          <span className="max-w-[8rem] truncate">{shownName}</span>
        </span>
        <button type="button" onClick={onLeave} className={GHOST}>
          Leave
        </button>
      </div>
    )
  }

  /* ---------------- first visit / change your look ---------------- */

  if (view === 'setup') {
    const submit = (event: FormEvent) => {
      event.preventDefault()
      if (!isValidName(draftName)) return
      commitAndEnter(draftName, avatarId)
    }

    return (
      <form onSubmit={submit} className={`${PANEL} w-[16.5rem] p-3 sm:w-72`}>
        <p className="text-[0.6rem] tracking-[0.2em] text-white/45 uppercase">Who are you?</p>

        <AvatarPicker value={avatarId} onChange={setAvatarId} className="mt-2 justify-center" />

        <div className="mt-3 flex items-center gap-1.5">
          <input
            value={draftName}
            onChange={(event) => setDraftName(event.target.value)}
            placeholder="your name"
            aria-label="Your name"
            autoComplete="nickname"
            maxLength={NAME_MAX_LENGTH}
            className={`${FIELD} flex-1`}
          />
          <button type="submit" className={PRIMARY} disabled={!isValidName(draftName)}>
            Enter
          </button>
        </div>

        {/* Only offered once there is something to go back to. */}
        {profile !== null && (
          <button
            type="button"
            onClick={() => {
              setDraftName(profile.name)
              setAvatarId(profile.avatarId)
              setView('saved')
            }}
            className="mt-2 text-[0.65rem] text-white/45 underline-offset-2 transition hover:text-white/80 hover:underline"
          >
            Cancel
          </button>
        )}
      </form>
    )
  }

  /* ---------------- returning visitor ---------------- */

  // Unreachable with a null profile — 'saved' and 'editName' are only ever set
  // where one exists — but narrowing beats asserting.
  if (profile === null) return null

  const editing = view === 'editName'

  const commitNameEdit = () => {
    const name = normalizeName(draftName)
    if (name.length === 0) {
      // Empty is a cancel, not an error: there is nothing to tell them that
      // their own name field has not already told them.
      setDraftName(profile.name)
      setView('saved')
      return
    }
    const saved = saveProfile(name, profile.avatarId)
    setProfile(saved)
    setDraftName(saved.name)
    setView('saved')
  }

  return (
    <div className={`${PANEL} w-[15rem] p-2.5 sm:w-56`}>
      <div className="flex items-center gap-2">
        <AvatarSwatch preset={preset} className="h-9 w-9" />

        {editing ? (
          <input
            ref={nameInput}
            value={draftName}
            onChange={(event) => setDraftName(event.target.value)}
            onBlur={commitNameEdit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commitNameEdit()
              } else if (event.key === 'Escape') {
                event.preventDefault()
                setDraftName(profile.name)
                setView('saved')
              }
            }}
            aria-label="Your name"
            maxLength={NAME_MAX_LENGTH}
            className={`${FIELD} flex-1`}
          />
        ) : (
          <>
            <span className="min-w-0 flex-1">
              <span className="block text-[0.55rem] tracking-[0.2em] text-white/40 uppercase">
                Welcome back
              </span>
              <span className="block truncate text-sm font-medium">{profile.name}</span>
            </span>
            <button
              type="button"
              aria-label={`Edit your name, currently ${profile.name}`}
              title="Edit your name"
              onClick={() => {
                setDraftName(profile.name)
                setView('editName')
              }}
              className="shrink-0 rounded-md border border-white/15 p-1.5 text-white/65 transition hover:bg-white/10 hover:text-white"
            >
              <PencilIcon />
            </button>
          </>
        )}
      </div>

      {/* The one click that is the whole point of this panel. */}
      <button
        type="button"
        onClick={() => commitAndEnter(editing ? draftName : profile.name, profile.avatarId)}
        disabled={editing && !isValidName(draftName)}
        className={`${PRIMARY} mt-2.5 w-full`}
      >
        <span className="block truncate">Enter as {editing ? draftName : profile.name}</span>
      </button>

      <button
        type="button"
        onClick={() => {
          setDraftName(profile.name)
          setAvatarId(profile.avatarId)
          setView('setup')
        }}
        className="mt-1.5 w-full text-[0.65rem] text-white/45 underline-offset-2 transition hover:text-white/80 hover:underline"
      >
        Change your look
      </button>
    </div>
  )
}
