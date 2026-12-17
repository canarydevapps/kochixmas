/*
 * Take the measurement in a Chrome of our own, from the command line.
 *
 *     node src/world/perf/measureHeadless.mts [url] [distDir] [frames] [attrFrames] [dump=N]
 *
 * It needs a production build that includes the harness, and a server for it:
 *
 *     PERF_ENTRY=1 npx vite build --outDir dist-perf --minify false
 *     npx vite preview --outDir dist-perf --port 4199 --host 127.0.0.1 &
 *     node src/world/perf/measureHeadless.mts "http://127.0.0.1:4199/?hour=23" dist-perf 48 16
 *
 * `--minify false` so the per-system table shows readable source snippets
 * instead of mangled identifiers, and `?hour=23` to measure the night, which is
 * the expensive case and the one the festival will actually see.
 *
 * `dump=N` lists the drawables of scene child N and measures nothing -- the
 * census prints that index for exactly this. Use it when a subtree costs more
 * than its triangle count can explain; it shows the material flags (double
 * sided, transparent, no depth write, polygon offset, frustum culling off)
 * that are usually the reason.
 *
 * WHY NOT JUST OPEN A TAB. Ten agents share one browser on this machine, and
 * all of a browser's tabs share ONE GPU process. With six tabs each rendering
 * this world on an Intel UHD 630, that process is oversubscribed and every
 * tab's `requestAnimationFrame` collapses -- to the point where a trivial
 * `document.title = 'x'` could not be evaluated inside a 45-second timeout. A
 * separate Chrome instance with its own `--user-data-dir` gets its own GPU
 * process, which does not fix the physical GPU being busy but does stop other
 * tabs' stalls from blocking ours. The calibration baseline is what handles
 * the rest; see `calibration.ts`.
 *
 * WHY NOT REUSE `tests/helpers/cdp.ts`. That driver is excellent and does the
 * same job, but it hard-codes `--use-angle=swiftshader`, deliberately and
 * correctly: its purpose is to prove every shader COMPILES, and software GL is
 * the only way to guarantee a context in headless CI. Software GL is exactly
 * what a GPU measurement must not run on -- it would time a CPU rasteriser and
 * call it a GPU. The two needs are opposite, so this launches its own browser.
 * Counts (draw calls, triangles, programs) are identical either way and could
 * come from that suite; milliseconds could not.
 *
 * WHAT IT PRINTS. The same report as `measure()` in a console, plus the
 * renderer string, so you can see at a glance whether you got real hardware.
 * If Chrome falls back to SwiftShader this script says so loudly and marks
 * every millisecond as software -- it does not quietly hand back a number.
 */

/// <reference types="node" />

import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DEFAULT_URL = 'http://127.0.0.1:4199/?hour=23'

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  process.env.LOCALAPPDATA === undefined
    ? undefined
    : `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter((path): path is string => typeof path === 'string' && path.length > 0)

function findChrome(): string {
  for (const candidate of CHROME_CANDIDATES) {
    if (existsSync(candidate)) return candidate
  }
  throw new Error(
    `No Chrome or Edge found. Looked at:\n  ${CHROME_CANDIDATES.join('\n  ')}\n` +
      'Set CHROME_PATH.',
  )
}

/**
 * The harness is not imported by the app, so a production build does not
 * contain it unless `PERF_ENTRY=1` put it there as a second entry. Its chunk
 * name is content-hashed, so find it in the built index.html rather than
 * guessing.
 */
function findHarnessChunk(distDir: string): string | null {
  const indexPath = join(distDir, 'index.html')
  if (!existsSync(indexPath)) return null
  const html = readFileSync(indexPath, 'utf8')
  const match = /href="(\/assets\/perf-[^"]+\.js)"/.exec(html)
  return match?.[1] ?? null
}

type Pending = {
  resolve: (value: Record<string, unknown>) => void
  reject: (error: Error) => void
}

async function main(): Promise<void> {
  const url = process.argv[2] ?? DEFAULT_URL
  const distDir = process.argv[3] ?? 'dist-perf'
  /*
   * Low by default. On a machine where several other WebGL contexts are live
   * this page runs at a few frames a second, and a phase is counted in FRAMES,
   * not seconds -- 90 frames at 4 fps is twenty-two seconds of one phase. The
   * statistics do not need many samples to give a usable median, and a run
   * that finishes is worth more than a run with tighter error bars that never
   * returns.
   */
  const frames = Number(process.argv[4] ?? 30)
  /*
   * Pass 0 to skip the hide-and-diff attribution. It is by far the slowest
   * part -- one phase per subtree -- and on a badly loaded machine it is the
   * part that fails, taking the whole run with it. The frame totals, the
   * per-system CPU table and the census are worth having on their own.
   */
  const attributionFrames = Number(process.argv[5] ?? 10)
  /*
   * `dump=<n>` as the sixth argument lists the drawables of scene child n
   * instead of measuring. The census prints that index for exactly this.
   */
  const dumpArg = process.argv[6]
  const dumpIndex =
    typeof dumpArg === 'string' && dumpArg.startsWith('dump=')
      ? Number(dumpArg.slice('dump='.length))
      : null
  const binary = findChrome()
  const port = 9800 + Math.floor(Math.random() * 180)
  const profileDir = mkdtempSync(join(tmpdir(), 'canary-perf-'))

  const child = spawn(
    binary,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-sync',
      '--mute-audio',
      // Fixed so the drawing buffer -- and therefore the fill cost -- is the
      // same from run to run. 1280x800 at dpr 1 is 1.02 Mpx, close to the
      // 1.15 Mpx a 1080p phone gets with this app's dpr clamp of 2.
      '--window-size=1280,800',
      '--force-device-scale-factor=1',
      /*
       * NO `--use-angle=swiftshader` here, on purpose: see the header. These
       * two ask for the real driver in headless mode, where Chrome otherwise
       * leans towards software.
       */
      '--enable-gpu',
      '--ignore-gpu-blocklist',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )

  const cleanup = (): void => {
    child.kill()
    try {
      rmSync(profileDir, { recursive: true, force: true })
    } catch {
      // A locked profile directory on Windows is not worth failing the run for.
    }
  }

  try {
    const endpoint = await waitForEndpoint(port, 30_000)
    const socket = new WebSocket(endpoint)
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true })
      socket.addEventListener('error', () => reject(new Error('CDP socket failed')), {
        once: true,
      })
    })

    const rpc = makeRpc(socket)
    const targets = (await rpc('Target.getTargets', {})) as {
      targetInfos: { targetId: string; type: string }[]
    }
    const page = targets.targetInfos.find((info) => info.type === 'page')
    if (!page) throw new Error('no page target')
    const attached = (await rpc('Target.attachToTarget', {
      targetId: page.targetId,
      flatten: true,
    })) as { sessionId: string }
    const sessionId = attached.sessionId
    const call = (method: string, params: Record<string, unknown> = {}): Promise<
      Record<string, unknown>
    > => rpc(method, params, sessionId)

    await call('Page.enable')
    await call('Runtime.enable')
    await call('Page.navigate', { url })

    const evaluate = async <T,>(expression: string, timeoutMs = 180_000): Promise<T> => {
      const result = await call('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
        timeout: timeoutMs,
      })
      const details = result.exceptionDetails as
        | { exception?: { description?: string }; text?: string }
        | undefined
      if (details) {
        throw new Error(
          `page threw: ${details.exception?.description ?? details.text ?? 'unknown'}`,
        )
      }
      return (result.result as { value?: unknown }).value as T
    }

    // Wait for the document, then for the canvas. A page served from a static
    // build can be slow on a loaded machine, so this polls rather than sleeps.
    await poll(
      () => evaluate<boolean>('document.readyState === "complete"', 20_000),
      60_000,
      'document never finished loading',
    )

    const chunk = findHarnessChunk(distDir)
    const importExpression =
      chunk === null
        ? "import('/src/world/perf/index.ts').then(m => { window.__perfHarness = m; return true })"
        : `import('${chunk}').then(() => Boolean(window.__perfHarness))`
    await evaluate<boolean>(importExpression, 60_000)

    const context = await evaluate<Record<string, unknown>>(
      `(async () => {
         const perf = window.__perfHarness
         const store = await perf.waitForRoot({ settleFrames: 20, timeoutMs: 120000 })
         window.__store = store
         const state = store.getState()
         const gl = state.gl.getContext()
         return {
           renderer: perf.rendererName(gl),
           timing: perf.gpuTimingAvailable(gl),
           buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
           dpr: state.viewport.dpr,
           subscribers: state.internal.subscribers.length,
           programs: state.gl.info.programs ? state.gl.info.programs.length : 0,
         }
       })()`,
      180_000,
    )

    const renderer = String(context.renderer)
    const software = /swiftshader|software|llvmpipe/i.test(renderer)
    console.log(`renderer    ${renderer}`)
    console.log(`buffer      ${JSON.stringify(context.buffer)}  dpr ${String(context.dpr)}`)
    console.log(`subscribers ${String(context.subscribers)}`)
    console.log(`programs    ${String(context.programs)} compiled before measuring`)
    if (software) {
      console.log(
        '\n!!! SOFTWARE RENDERER. Draw calls, triangles and program counts below are\n' +
          '!!! still exact. Every MILLISECOND is a CPU rasteriser and is NOT a GPU\n' +
          '!!! measurement. Do not quote the timings.\n',
      )
    }

    /*
     * `dump` mode: list the drawables of one scene child and stop. For when
     * the aggregate census and the renderer disagree about a subtree and the
     * question is which mesh accounts for it.
     */
    if (dumpIndex !== null) {
      const dump = await evaluate<string>(
        `(() => {
           const perf = window.__perfHarness
           const scene = window.__store.getState().scene
           const child = scene.children[${dumpIndex}]
           if (!child) return 'no child at index ${dumpIndex}'
           const rows = perf.drawablesOf(child)
           const total = rows.reduce((a, r) => a + r.triangles, 0)
           return [
             'child ${dumpIndex}: ' + child.type + ' ' + (child.name || '(unnamed)') +
               '  ' + rows.length + ' drawables, ' + total + ' triangles',
             ...rows.map((r) =>
               '  ' + String(r.triangles).padStart(8) + ' tris x' + r.instances +
               '  ' + (r.indexed ? 'indexed' : '  plain') +
               '  side=' + r.side +
               (r.transparent ? ' transparent' : '') +
               (r.polygonOffset ? ' polyOffset' : '') +
               (r.depthWrite ? '' : ' noDepthWrite') +
               (r.castShadow ? ' cast' : '') +
               (r.receiveShadow ? ' recv' : '') +
               (r.frustumCulled ? '' : ' NOCULL') +
               '  ' + r.material + '  ' + r.path,
             ),
           ].join(String.fromCharCode(10))
         })()`,
        30_000,
      )
      console.log(dump)
      return
    }

    const text = await evaluate<string>(
      `(async () => {
         const perf = window.__perfHarness
         const report = await perf.runPerfProbe(window.__store, {
           frames: ${frames},
           attributionFrames: ${attributionFrames},
           attribute: ${attributionFrames > 0},
         })
         window.__report = report
         /*
          * String.fromCharCode(10), not a backslash-n escape. This whole block
          * is a template literal in a TypeScript file that is then evaluated as
          * JavaScript in the page, so an escape here is consumed by the OUTER
          * string and the page receives a real newline inside a string literal,
          * which is a syntax error. Two levels of quoting, one of them
          * invisible.
          */
         return [
           perf.formatReport(report),
           '',
           perf.formatProjection(report, perf.MIDRANGE_ANDROID),
           '',
           perf.formatProjection(report, perf.FLAGSHIP_ANDROID),
         ].join(String.fromCharCode(10))
       })()`,
      300_000,
    )
    console.log(text)
  } finally {
    cleanup()
  }
}

async function waitForEndpoint(port: number, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs
  let last = 'no attempt'
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`)
      const body = (await response.json()) as { webSocketDebuggerUrl?: string }
      if (typeof body.webSocketDebuggerUrl === 'string') return body.webSocketDebuggerUrl
      last = 'no webSocketDebuggerUrl'
    } catch (error) {
      last = error instanceof Error ? error.message : String(error)
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error(`Chrome never exposed a debugger on ${port}: ${last}`)
}

function makeRpc(
  socket: WebSocket,
): (method: string, params: Record<string, unknown>, sessionId?: string) => Promise<
  Record<string, unknown>
> {
  let nextId = 1
  const pending = new Map<number, Pending>()
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(String((event as MessageEvent).data)) as {
      id?: number
      result?: Record<string, unknown>
      error?: { message?: string }
    }
    if (typeof frame.id !== 'number') return
    const entry = pending.get(frame.id)
    if (!entry) return
    pending.delete(frame.id)
    if (frame.error) entry.reject(new Error(frame.error.message ?? 'CDP error'))
    else entry.resolve(frame.result ?? {})
  })
  return (method, params, sessionId) =>
    new Promise((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve, reject })
      socket.send(JSON.stringify({ id, method, params, sessionId }))
    })
}

async function poll(
  check: () => Promise<boolean>,
  timeoutMs: number,
  message: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(message)
}

await main()
