import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/**
 * BUILD CONFIGURATION, AND WHY IT IS NOT THE DEFAULT ONE
 *
 * MEASURED, this tree, `vite build`:
 *
 *   before   1 chunk    1,831.79 KB raw   544.70 KB gzipped
 *   after    6 chunks   1,867.42 KB raw   558.46 KB gzipped
 *
 *            three        746.96 KB raw   188.47 KB gz
 *            world        413.29 KB raw   146.44 KB gz
 *            r3f          207.38 KB raw    65.59 KB gz
 *            react        206.47 KB raw    64.34 KB gz
 *            survey-data  193.81 KB raw    59.95 KB gz
 *            index         98.74 KB raw    33.13 KB gz   <- the app shell
 *            runtime        0.77 KB raw     0.44 KB gz
 *
 * The split costs 13.76 KB gzipped (2.5%) in duplicated module boilerplate and
 * lost cross-chunk minification. That is the price, stated plainly, and it buys
 * the caching and the visibility described below.
 *
 * This app shipped as a single 1.83 MB / 545 KB-gzipped JavaScript file. On a
 * festival wifi that is a real wait before anything at all appears, and it is
 * the wrong shape of wait: one file means the browser cannot start on any of it
 * until the last byte of all of it has landed, and a redeploy of one component
 * invalidates the whole thing in everyone's cache.
 *
 * The groups below cut it along the lines the bytes actually change on:
 *
 *   three        The renderer: 747 KB raw, 188 KB gzipped -- 34% of the
 *                payload and the largest single thing we ship. It changes only
 *                when we bump a dependency, which is roughly never, so split
 *                out it is downloaded once per visitor per three.js version
 *                instead of once per deploy.
 *   r3f          react-three-fiber, drei and the reconciler. Same argument.
 *   react        react and react-dom. Same argument again, smaller.
 *   survey-data  The surveyed layout JSON that `src/world/city/layoutData.ts`
 *                imports STATICALLY, which inlines it into JavaScript: 194 KB
 *                raw, 60 KB gzipped, 11% of the payload, parsed as source
 *                rather than as data. See the note at the bottom of this file:
 *                it wants fixing at the import, not here.
 *   world        src/world/**: the scene itself, the part we change hourly.
 *
 * WHAT THIS DOES AND DOES NOT BUY. Splitting a statically-imported graph into
 * five files does NOT make the first paint happen sooner by itself -- all five
 * are still required before the app runs, and the browser fetches them in
 * parallel over one HTTP/2 connection. What it buys is caching that survives a
 * deploy, parallel decompression and parse, and the ability to see which part
 * of the application is actually big. Making the first paint sooner needs a
 * `import()` boundary so the shell can render before the renderer arrives; the
 * prepared one is `src/world/perf/LazyScene.tsx`, and mounting it is a change
 * to `src/App.tsx`, which this agent does not own.
 */
/**
 * `PERF_ENTRY=1` adds the performance harness as a second entry, so a
 * production build can be measured from the console. Off by default and
 * therefore absent from anything we ship -- see `src/world/perf/entry.ts` for
 * why measuring a production build is worth a build flag.
 */
const perfEntry = process.env.PERF_ENTRY === '1'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    /*
     * Measured after the split: three is 747 KB raw, world is 413 KB. The
     * default 500 KB limit fires on three, which is not actionable -- that is
     * simply how big a 3D renderer is. Raised to 800 rather than silenced, so
     * it stays a real signal: it is quiet about three and will shout if the
     * world chunk doubles, which is the growth we actually need to hear about.
     */
    chunkSizeWarningLimit: 800,
    rolldownOptions: {
      input: perfEntry
        ? { index: 'index.html', perf: 'src/world/perf/entry.ts' }
        : undefined,
      output: {
        codeSplitting: {
          groups: [
            // Order matters: the first matching group with the highest
            // priority wins, and `three` has to be matched before the broader
            // node_modules rules would swallow it.
            { name: 'three', test: /[\\/]node_modules[\\/]three[\\/]/, priority: 30 },
            {
              name: 'r3f',
              test: /[\\/]node_modules[\\/](@react-three|react-reconciler|its-fine|zustand|scheduler|suspend-react|use-sync-external-store)[\\/]/,
              priority: 25,
            },
            {
              name: 'react',
              test: /[\\/]node_modules[\\/](react|react-dom)[\\/]/,
              priority: 20,
            },
            // The surveyed layout, inlined by a static JSON import. Isolated so
            // its weight is visible in the build output rather than hidden
            // inside the world chunk.
            { name: 'survey-data', test: /[\\/]data[\\/].*\.json$/, priority: 15 },
            { name: 'vendor', test: /[\\/]node_modules[\\/]/, priority: 10 },
            { name: 'world', test: /[\\/]src[\\/]world[\\/]/, priority: 5 },
          ],
        },
      },
    },
  },
})

/*
 * TWO THINGS THIS FILE CANNOT FIX, recorded here so they are not lost.
 *
 * 1. `src/world/city/layoutData.ts` does
 *        import rawLayout from '../../../data/marine-drive-layout.json'
 *    which turns 208 KB of survey coordinates into JavaScript source: the
 *    engine parses it as a program, not with the much faster JSON parser, and
 *    it is in the critical path of the first paint. Two other modules already
 *    import the SAME file the right way, with `?url`, and fetch it
 *    (`src/world/navigation/layoutSource.ts`, `src/world/traffic/Traffic.tsx`),
 *    and `src/audio/zones.ts` tries `import.meta.glob` -- which the build
 *    reports as INEFFECTIVE, because the static import wins and pins the file
 *    into the bundle regardless. One static import is defeating three modules'
 *    attempts to keep it out.
 *
 *    MEASURED, 2026-12-18: the build now ships the file TWICE. Both
 *        dist/assets/survey-data-*.js             193.67 kB raw / 59.87 kB gz
 *        dist/assets/marine-drive-layout-*.json   207.88 kB raw / 60.65 kB gz
 *    are emitted -- the first because of the static import, the second because
 *    of the two `?url` ones. That is ~120 kB gzipped spent on one 60 kB file,
 *    and the copy on the critical path is the slower of the two to parse.
 *    Pointing `layoutData.ts` at the `?url` asset and fetching it removes a
 *    whole 60 kB from the first load; nothing else in this list is worth as
 *    much on a phone on mobile data.
 *
 * 2. The `<Canvas>` and `<Scene>` are imported statically by `src/App.tsx`, so
 *    three.js, drei and the whole of `src/world` are required before React can
 *    render the countdown, the entry panel or the "your browser cannot do 3D"
 *    fallback. A single `React.lazy` boundary would let the shell paint on the
 *    react chunk alone. Both belong to other modules' owners.
 */
