/**
 * A build entry whose only job is to put the harness on `window`.
 *
 * WHY IT EXISTS. Measuring the DEV server is measuring a moving target: ten
 * agents are saving files, every save is a hot update, and a page that reloads
 * halfway through a run produces nothing. Worse, same-origin tabs share one
 * renderer main thread in Chrome, so another agent's benchmark tab blocks this
 * one's JavaScript outright -- which looks exactly like a frozen page and is
 * not.
 *
 * The fix is to measure a PRODUCTION build, served from an origin of its own:
 * no hot reload, no shared process, and -- more to the point -- the bundle a
 * visitor actually gets. But a production build contains only what the app
 * imports, and nothing imports the harness, so there would be no harness to
 * call. Hence this: a second entry, included only when `PERF_ENTRY` is set at
 * build time (see `vite.config.ts`), so the shipped bundle is untouched.
 *
 *     PERF_ENTRY=1 npx vite build --outDir dist-perf --minify false
 *     npx vite preview --outDir dist-perf --port 4199 --host 127.0.0.1
 *     # then, on http://127.0.0.1:4199/?hour=23
 *     await window.__perfHarness.ready
 *     console.log(await window.__perfHarness.measure())
 *
 * `--minify false` matters: the per-system CPU table names callbacks from their
 * source text, which minification destroys.
 */

import * as harness from './index.ts'

declare global {
  interface Window {
    __perfHarness?: typeof harness
  }
}

window.__perfHarness = harness
