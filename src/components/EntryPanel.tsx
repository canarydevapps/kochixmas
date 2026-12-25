import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import {
  DEFAULT_AVATAR_ID,
  avatarPresetOrDefault,
} from '../player/avatarPresets'
import { setLocalIdentity } from '../player/localIdentity'
import {
  NAME_MAX_LENGTH,
  isValidName,
  loadProfile,
  normalizeName,
  saveProfile,
  type PlayerProfile,
} from '../player/profile'
import { useLoadProgress } from '../world/loading/progress'
import AvatarPicker from './AvatarPicker'
import { PersonPortrait } from './AvatarPreview'

/**
 * The way in.
 *
 * The whole point of this panel is the second visit: the client's complaint was
 * being made to type a name every time. So a returning visitor sees who they
 * already are and one button — no form, no picker, no typing — while a first
 * visitor gets the choice of person and the name field.
 *
 * Three views, one panel:
 *   setup     — first visit, or "change your look": picker + name + Enter.
 *   saved     — returning: their face, name, "Enter as X", edit button.
 *   editName  — saved, with the name swapped for an inline field.
 *
 * WHO YOU ARE is a real person, chosen in the picker (AvatarPicker.tsx), and
 * the face on the saved card and the in-world chip is that person's. A visitor
 * whose saved profile predates the real people — it names one of the two old
 * code-built looks — is shown the picker once instead of the one-button card,
 * with a person of the same sex already selected: they keep their name, and
 * they see who they are about to be before they are.
 *
 * TOUCH: every control here is sized from the thumb up, not the cursor down.
 * The `pointer-coarse:` variants push each hit area past 44px on a phone while
 * leaving the desktop panel compact, so the same markup is comfortable with a
 * mouse and usable one-handed at a festival.
 */

type EntryPanelProps = {
  /** Fired with the normalised, already-persisted profile. */
  onEnter: (profile: PlayerProfile) => void
  onLeave: () => void
  inWorld: boolean
  /**
   * Enter was pressed but the world is still loading. The card says it will go
   * in when the world is ready (with the % loaded), and offers Cancel,
   * which calls `onLeave`.
   */
  waiting?: boolean
  /**
   * Icon buttons shown in the in-world chip, before Leave (sound, photo).
   * One anchored cluster per corner instead of a stack of separate controls.
   */
  actions?: ReactNode
}

type View = 'setup' | 'saved' | 'editName'

const PANEL =
  'pointer-events-auto rounded-2xl border border-white/15 bg-slate-950/70 text-white shadow-[0_8px_32px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl motion-safe:animate-rise'
const PRIMARY =
  'flex min-h-9 items-center justify-center rounded-lg bg-white px-3 text-xs font-semibold text-slate-900 transition hover:bg-amber-100 active:bg-amber-200 disabled:cursor-not-allowed disabled:bg-white/40 disabled:text-slate-900/50 pointer-coarse:min-h-11 pointer-coarse:text-sm'
const GHOST =
  'flex min-h-8 items-center rounded-md border border-white/20 px-2.5 text-[0.7rem] text-white/75 transition hover:bg-white/10 hover:text-white pointer-coarse:min-h-10 pointer-coarse:px-3.5'
const FIELD =
  'min-h-9 min-w-0 rounded-lg border border-white/20 bg-white/8 px-2.5 text-xs text-white placeholder-white/40 transition focus:border-amber-300/70 focus:bg-white/12 pointer-coarse:min-h-11 pointer-coarse:text-base'
const QUIET_LINK =
  'self-start rounded text-[0.68rem] text-white/50 underline-offset-2 transition hover:text-white hover:underline pointer-coarse:py-1.5 pointer-coarse:text-xs'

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

export default function EntryPanel({ onEnter, onLeave, inWorld, waiting = false, actions }: EntryPanelProps) {
  // Lazy initialiser: one read of localStorage for the life of the panel, and
  // it happens before first paint so there is never a flash of the empty form.
  const [profile, setProfile] = useState<PlayerProfile | null>(loadProfile)
  // Derived from the initial read above, not a second one — one storage hit.
  // `chosen` is false for a profile saved before the people were real.
  const [view, setView] = useState<View>(
    profile === null || !profile.chosen ? 'setup' : 'saved',
  )

  const [draftName, setDraftName] = useState(() => profile?.name ?? '')
  const [avatarId, setAvatarId] = useState(() => profile?.avatarId ?? DEFAULT_AVATAR_ID)
  /*
   * Set only once someone has tried and failed to enter. WHY: a field that goes
   * red the instant it is focused and empty is scolding a visitor for a mistake
   * they have not made yet. Nothing is wrong until they say they are done.
   */
  const [showNameError, setShowNameError] = useState(false)

  const nameInput = useRef<HTMLInputElement>(null)
  const headingId = useId()
  const nameHintId = useId()

  // Reaching for the field is the only reason anyone opens the inline editor,
  // so put the caret there, with the old name selected and ready to replace.
  useEffect(() => {
    if (view === 'editName') nameInput.current?.select()
  }, [view])

  const nameOk = isValidName(draftName)

  /** Persist then hand up. Both callers want exactly this, in this order. */
  const commitAndEnter = (name: string, chosenAvatarId: string) => {
    const saved = saveProfile(name, chosenAvatarId)
    setProfile(saved)
    setDraftName(saved.name)
    setAvatarId(saved.avatarId)
    setView('saved')
    setShowNameError(false)
    // Before `onEnter`, which is what switches the room on: the handshake
    // reads this to tell everyone else which person just walked in.
    setLocalIdentity(saved.avatarId)
    onEnter(saved)
  }

  /* ---------------- in the world ---------------- */

  if (inWorld) {
    const shownName = profile?.name ?? draftName
    return (
      <div
        className={`${PANEL} flex items-center gap-2 py-1.5 pr-1.5 pl-2.5 text-xs`}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {/* The SAVED person: `avatarId` is the picker's draft. */}
          <PersonPortrait
            preset={avatarPresetOrDefault(profile?.avatarId ?? avatarId)}
            className="h-6 w-6"
          />
          {/*
            Short on a phone on purpose: this chip and the clock pill opposite
            have to share 320px between them, and a name is the only part of
            either that can give.
          */}
          {/* Below `sm` only the avatar shows: with the sound and photo icons
              the chip no longer fits beside the clock pill on a 360px phone.
              The name stays for screen readers, and is over your head anyway. */}
          <span className="max-w-[4.5rem] truncate font-medium max-sm:sr-only sm:max-w-[8rem]" title={shownName}>
            {shownName}
          </span>
        </span>
        {actions && <span className="flex items-center gap-1">{actions}</span>}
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
      if (!nameOk) {
        setShowNameError(true)
        nameInput.current?.focus()
        return
      }
      commitAndEnter(draftName, avatarId)
    }

    return (
      <form
        onSubmit={submit}
        aria-labelledby={headingId}
        className={`${PANEL} w-[17rem] max-w-full p-3.5 sm:w-[18.5rem]`}
      >
        <p
          id={headingId}
          className="text-[0.6rem] tracking-[0.2em] text-white/55 uppercase"
        >
          Who are you?
        </p>

        {/*
          A returning visitor lands here only when their saved look is one of
          the old code-built pair. Say why they are being asked, once.
        */}
        {profile !== null && !profile.chosen && (
          <p className="mt-1 text-[0.68rem] leading-snug text-white/70">
            Welcome back, {profile.name}. Everyone here is a real person now — pick yours.
          </p>
        )}

        <AvatarPicker value={avatarId} onChange={setAvatarId} className="mt-2.5" />

        <div className="mt-3 flex items-start gap-2">
          <div className="flex min-w-0 flex-1 flex-col">
            <input
              ref={nameInput}
              value={draftName}
              onChange={(event) => {
                setDraftName(event.target.value)
                // Forgiving: the warning clears the moment it stops being true,
                // rather than sitting there until the next submit.
                if (showNameError && isValidName(event.target.value)) {
                  setShowNameError(false)
                }
              }}
              placeholder="your name"
              aria-label="Your name"
              aria-describedby={nameHintId}
              aria-invalid={showNameError}
              autoComplete="nickname"
              autoCapitalize="words"
              autoCorrect="off"
              spellCheck={false}
              // Phone keyboards show "Go" instead of a newline key, so Enter on
              // a touch keyboard submits the form like it does on a laptop.
              enterKeyHint="go"
              maxLength={NAME_MAX_LENGTH}
              className={`${FIELD} w-full ${showNameError ? 'border-amber-300/80' : ''}`}
            />
            <p
              id={nameHintId}
              className={`mt-1 text-[0.6rem] leading-tight ${
                showNameError ? 'text-amber-200' : 'text-white/40'
              }`}
            >
              {showNameError
                ? 'Pick any name — one letter is enough.'
                : `Shown above your head. Up to ${NAME_MAX_LENGTH} characters.`}
            </p>
          </div>

          {/*
            Never disabled. A dead button tells a visitor nothing about WHY it
            is dead; a live one that explains itself on the first tap tells them
            exactly what to fix. Validity is still enforced in `submit`.
          */}
          <button type="submit" className={PRIMARY}>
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
              setShowNameError(false)
              setView('saved')
            }}
            className={`${QUIET_LINK} mt-2`}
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
      // their own empty name field has not already told them.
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
    <div
      role="group"
      aria-label="Your saved visitor profile"
      className={`${PANEL} flex w-[15.5rem] max-w-full flex-col p-3 sm:w-60`}
    >
      <div className="flex items-center gap-2.5">
        {/* The saved person, not the picker's draft `avatarId`. */}
        <PersonPortrait preset={avatarPresetOrDefault(profile.avatarId)} className="h-12 w-12" />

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
            autoCapitalize="words"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            maxLength={NAME_MAX_LENGTH}
            className={`${FIELD} flex-1`}
          />
        ) : (
          <>
            <span className="min-w-0 flex-1">
              <span className="block text-[0.55rem] tracking-[0.2em] text-white/50 uppercase">
                Welcome back
              </span>
              <span className="block truncate text-sm font-semibold" title={profile.name}>
                {profile.name}
              </span>
            </span>
            {/*
              Icon AND word. A lone pencil in a corner panel is a guess; "Edit"
              beside it is not, and the brief asked for obvious.
            */}
            <button
              type="button"
              aria-label={`Edit your name, currently ${profile.name}`}
              onClick={() => {
                setDraftName(profile.name)
                setView('editName')
              }}
              className={`${GHOST} shrink-0 gap-1.5`}
            >
              <PencilIcon />
              <span aria-hidden="true">Edit</span>
            </button>
          </>
        )}
      </div>

      {/* The one click that is the whole point of this panel. */}
      {waiting ? (
        <WaitingToEnter name={profile.name} />
      ) : (
        <button
          type="button"
          onClick={() => commitAndEnter(editing ? draftName : profile.name, profile.avatarId)}
          disabled={editing && !nameOk}
          className={`${PRIMARY} mt-3 w-full`}
        >
          <span className="block truncate">
            Enter as {editing ? normalizeName(draftName) || profile.name : profile.name}
          </span>
        </button>
      )}

      {waiting ? (
        <button type="button" onClick={onLeave} className={`${QUIET_LINK} mt-2 self-center`}>
          Cancel
        </button>
      ) : (
        <button
          type="button"
          onClick={() => {
            setDraftName(profile.name)
            setAvatarId(profile.avatarId)
            setShowNameError(false)
            setView('setup')
          }}
          className={`${QUIET_LINK} mt-2 self-center`}
        >
          Change your look
        </button>
      )}
    </div>
  )
}

/**
 * Enter was pressed while the world is still loading. Not a disabled button
 * and not a silent wait: it says what will happen, and how far the load is.
 * Its own component so only it re-renders with the progress (5 Hz at most).
 */
function WaitingToEnter({ name }: { name: string }) {
  const { percent, ready } = useLoadProgress()
  return (
    <div className="mt-3 flex min-h-9 w-full cursor-wait flex-col items-center justify-center gap-0.5 rounded-lg bg-amber-100 px-3 py-1.5 text-xs font-semibold text-slate-900 pointer-coarse:min-h-11 pointer-coarse:text-sm">
      <span role="status" className="flex max-w-full items-center gap-1.5">
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500 motion-safe:animate-pulse"
        />
        <span className="truncate">Entering as {name}…</span>
      </span>
      <span className="text-[0.62rem] font-normal text-slate-700 tabular-nums">
        {ready ? 'now' : 'when the world is ready'}
        {!ready && <span aria-hidden="true"> · {percent}</span>}
      </span>
    </div>
  )
}
