import { useState, type FormEvent } from 'react'

type EnterPanelProps = {
  visitor: string | null
  onEnter: (name: string) => void
  onLeave: () => void
}

/** Small card, top right: type a name, press Enter, and you're in the world. */
export default function EnterPanel({ visitor, onEnter, onLeave }: EnterPanelProps) {
  const [name, setName] = useState('')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (trimmed.length === 0) return
    onEnter(trimmed.slice(0, 24))
  }

  if (visitor) {
    return (
      <div className="pointer-events-auto flex items-center gap-2 rounded-lg border border-white/15 bg-slate-950/60 py-1.5 pr-1.5 pl-3 text-xs text-white shadow-lg backdrop-blur-md">
        <span className="max-w-[9rem] truncate">
          <span className="text-white/45">in the world · </span>
          {visitor}
        </span>
        <button
          type="button"
          onClick={onLeave}
          className="rounded-md border border-white/15 px-2 py-1 text-[0.65rem] text-white/70 transition hover:bg-white/10 hover:text-white"
        >
          Leave
        </button>
      </div>
    )
  }

  return (
    <form
      onSubmit={submit}
      className="pointer-events-auto flex items-center gap-1.5 rounded-lg border border-white/15 bg-slate-950/60 p-1.5 shadow-lg backdrop-blur-md"
    >
      <input
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="your name"
        aria-label="Your name"
        maxLength={24}
        className="w-24 bg-transparent px-2 py-1 text-xs text-white placeholder-white/35 outline-none sm:w-28"
      />
      <button
        type="submit"
        className="rounded-md bg-white/90 px-2.5 py-1 text-xs font-medium text-slate-900 transition hover:bg-white disabled:opacity-40"
        disabled={name.trim().length === 0}
      >
        Enter
      </button>
    </form>
  )
}
