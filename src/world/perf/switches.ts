/**
 * Switch one performance fix off from the address bar, to measure it.
 *
 *     /?nofix=lightcull            that fix off, everything else as shipped
 *     /?nofix=lightcull,warmup     several
 *
 * WHY THIS IS IN THE SHIPPED BUILD. A fix is only known to be worth having if
 * the same build can be run with and without it, on the same machine, in the
 * same minute -- two separate builds differ in more than the fix, and this
 * machine's load moves by tens of percent between one run and the next. The
 * cost of keeping the switch is one string comparison at start-up.
 *
 * Names in use: `warmup`, `preupload` and `shadercheck`
 * (grade/shaderWarmup.ts), `staging` (loading/StagedMount.tsx), `shoregrid`
 * (marine/water/waterSurface.ts), `lightcull`
 * (grade/lightCulling.ts).
 */

let disabled: ReadonlySet<string> | null = null

function read(): ReadonlySet<string> {
  if (typeof window === 'undefined') return new Set()
  const raw = new URLSearchParams(window.location.search).get('nofix')
  if (raw === null || raw === '') return new Set()
  return new Set(raw.split(',').map((name) => name.trim()).filter((name) => name !== ''))
}

/** True when `?nofix=` names this fix. Read once; the URL does not change. */
export function fixDisabled(name: string): boolean {
  if (disabled === null) disabled = read()
  return disabled.has(name)
}
