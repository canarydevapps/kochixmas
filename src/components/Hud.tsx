type HudProps = {
  night: boolean
  onToggleNight: () => void
}

export default function Hud({ night, onToggleNight }: HudProps) {
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="pointer-events-auto rounded-xl border border-white/15 bg-slate-950/55 px-4 py-3 text-white shadow-lg backdrop-blur-md">
          <h1 className="text-lg font-semibold tracking-tight sm:text-xl">
            Canary World
          </h1>
          <p className="mt-0.5 text-xs text-white/60">
            React + Vite + Tailwind + Three.js
          </p>
        </div>

        <button
          type="button"
          onClick={onToggleNight}
          className="pointer-events-auto rounded-xl border border-white/15 bg-slate-950/55 px-4 py-2.5 text-sm font-medium text-white shadow-lg backdrop-blur-md transition hover:bg-slate-950/75 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          {night ? 'Switch to day' : 'Switch to night'}
        </button>
      </header>

      <footer className="flex flex-wrap items-end justify-between gap-3">
        <div className="pointer-events-auto rounded-xl border border-white/15 bg-slate-950/55 px-4 py-3 text-xs text-white/70 shadow-lg backdrop-blur-md">
          <ul className="space-y-1">
            <li>
              <span className="text-white/90">Drag</span> — orbit the world
            </li>
            <li>
              <span className="text-white/90">Scroll</span> — zoom
            </li>
            <li>
              <span className="text-white/90">Right-drag</span> — pan
            </li>
          </ul>
        </div>

        <div className="pointer-events-auto rounded-xl border border-white/15 bg-slate-950/55 px-4 py-3 text-xs text-white/70 shadow-lg backdrop-blur-md">
          Scene: <span className="text-white/90">{night ? 'Night' : 'Day'}</span>
        </div>
      </footer>
    </div>
  )
}
