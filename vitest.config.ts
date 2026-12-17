import { defineConfig } from 'vitest/config'

/**
 * TEST RUNNER CONFIGURATION
 *
 * Deliberately NOT `vite.config.ts`. The build config loads @vitejs/plugin-react
 * and @tailwindcss/vite; neither does anything for a node-environment unit test
 * and both cost startup time on every run. Vitest resolves TypeScript, JSON and
 * `?url` imports on its own, which is all these tests need.
 *
 * Two projects, because they have genuinely different requirements:
 *
 *   unit     node environment. Imports the real geometry / simulation /
 *            protocol modules and asserts invariants over what they emit.
 *            No DOM, no WebGL. Fast — this is the suite you run on every save.
 *
 *   browser  spawns real headless Chrome over the Chrome DevTools Protocol and
 *            points it at the already-running Vite dev server. This is the only
 *            way to actually COMPILE the GLSL: `tsc` and `vite build` are both
 *            green on a shader that never compiles, which has already shipped
 *            in this tree once. Slower, and skips itself with a loud message
 *            when Chrome or the dev server is missing rather than silently
 *            passing.
 *
 * `npm test` runs both. `npm run test:unit` runs only the fast half.
 */
export default defineConfig({
  test: {
    // The default `include` would also pick up src/world/perf/perf.test.ts,
    // which belongs to the perf module's owner and is not ours to run or fix.
    projects: [
      {
        test: {
          name: 'unit',
          root: import.meta.dirname,
          include: ['tests/unit/**/*.test.ts'],
          environment: 'node',
          /*
           * 60 s, not the 5 s default and not the 20 s this started at. These
           * are not micro-tests: several of them raster the real 880x690 m
           * survey, build the real nav graph, or fuzz tens of thousands of
           * controller positions against it. On an unloaded box the whole
           * project runs in well under a minute; on this one, with fourteen
           * agents building at once, the field raster alone has been measured
           * between 600 ms and 1.2 s and the controller fuzz in
           * playerNav.test.ts went over 20 s. A budget that fails on machine
           * load teaches people to ignore red, which is worse than a slow test.
           */
          testTimeout: 60_000,
        },
      },
      {
        test: {
          name: 'browser',
          root: import.meta.dirname,
          include: ['tests/browser/**/*.test.ts'],
          environment: 'node',
          // Launching Chrome and compiling ~40 programs is not a 5 s job.
          testTimeout: 180_000,
          hookTimeout: 180_000,
          /*
           * One browser at a time. Two headless Chromes fighting over the same
           * software-GL process produce flaky link failures that are not real
           * bugs. `fileParallelism` is a top-level option only and would also
           * serialise the fast unit files, so the browser project is pinned to
           * a single fork instead, which is per-project and leaves `unit`
           * parallel.
           */
          poolOptions: { forks: { singleFork: true } },
        },
      },
    ],
  },
})
