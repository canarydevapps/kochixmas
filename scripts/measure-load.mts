/*
 * How long does the world take to OPEN? Measured in a Chrome of our own.
 *
 *     node scripts/measure-load.mts [url] [runs=1] [--profile] [--warm]
 *
 * Launches a separate headless Chrome on the real GPU (its own profile, so its
 * own GPU process -- see src/world/perf/measureHeadless.mts for why), loads the
 * page, and waits for the `world:first-frame` User Timing mark that NightGrade
 * sets on the first frame the world is actually drawn. Prints:
 *
 *   - navigation timings (DOMContentLoaded, load)
 *   - every User Timing mark the app sets, in order
 *   - main-thread long tasks (> 50 ms) up to the first frame, and their sum
 *   - shader program count when the first frame landed
 *   - bytes transferred by type
 *   - with --programs, every shader program the scene uses and who asks for it
 *   - with --profile-settle as well, the profile runs on through the settle
 *   - with --profile, a CPU profile from navigation to first frame, its self
 *     time summed per source file and per function (top 25 each)
 *
 * `--warm` re-uses the profile for a second load in the same Chrome, which is a
 * returning visitor: HTTP cache and GPU shader cache both warm.
 */

/// <reference types="node" />

import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const args = process.argv.slice(2)
const flags = new Set(args.filter((a) => a.startsWith('--')))
const positional = args.filter((a) => !a.startsWith('--'))
const url = positional[0] ?? 'http://localhost:5173/'
const runs = Number(positional[1] ?? 1)
const wantProfile = flags.has('--profile')
const warm = flags.has('--warm')
const wantPrograms = flags.has('--programs')

const CHROME = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
].find((p) => typeof p === 'string' && existsSync(p))
if (!CHROME) throw new Error('no chrome')

type Rpc = (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>

const INIT = `
  window.__long = [];
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__long.push([Math.round(e.startTime), Math.round(e.duration)]);
    }).observe({ type: 'longtask', buffered: true });
  } catch {}
`

async function once(rpc: Rpc, label: string): Promise<void> {
  if (wantProfile) {
    await rpc('Profiler.enable')
    await rpc('Profiler.setSamplingInterval', { interval: 500 })
    await rpc('Profiler.start')
  }
  const t0 = Date.now()
  await rpc('Page.navigate', { url })
  const evaluate = async <T,>(expression: string): Promise<T> => {
    const r = await rpc('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    return (r.result as { value?: unknown }).value as T
  }
  let first = 0
  const deadline = Date.now() + 240_000
  while (Date.now() < deadline) {
    const v = await evaluate<number>(
      "(performance.getEntriesByName('world:first-frame')[0] || {startTime: 0}).startTime",
    ).catch(() => 0)
    if (v > 0) {
      first = v
      break
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  let profile: unknown = null
  // `--profile-settle`: keep profiling through the settle, to see what freezes AFTER the first frame.
  const settle = flags.has('--profile-settle')
  if (wantProfile && !settle) profile = ((await rpc('Profiler.stop')) as { profile: unknown }).profile
  // Let the staggered/streamed parts finish, then read everything.
  await new Promise((r) => setTimeout(r, 6000))
  if (wantProfile && settle) profile = ((await rpc('Profiler.stop')) as { profile: unknown }).profile
  const info = await evaluate<Record<string, unknown>>(`(() => {
    const nav = performance.getEntriesByType('navigation')[0] || {};
    const marks = performance.getEntriesByType('mark').map(m => [m.name, Math.round(m.startTime), m.detail ?? null]);
    const measures = performance.getEntriesByType('measure').map(m => [m.name, Math.round(m.duration)]);
    const res = performance.getEntriesByType('resource');
    const bytes = {};
    let total = 0;
    for (const r of res) {
      const ext = (r.name.split('?')[0].match(/\\.([a-z0-9]+)$/i) || [,'other'])[1];
      bytes[ext] = (bytes[ext] || 0) + (r.transferSize || r.encodedBodySize || 0);
      total += (r.transferSize || r.encodedBodySize || 0);
    }
    const big = res.map(r => [r.name.replace(location.origin, ''), Math.round((r.transferSize || r.encodedBodySize || 0)/1024), Math.round(r.responseEnd)])
      .sort((a, b) => b[1] - a[1]).slice(0, 12);
    const long = window.__long || [];
    const first = (performance.getEntriesByName('world:first-frame')[0] || {}).startTime || 0;
    const before = long.filter(([s]) => s < first);
    const after = long.filter(([s]) => s >= first);
    return {
      dcl: Math.round(nav.domContentLoadedEventEnd || 0),
      load: Math.round(nav.loadEventEnd || 0),
      marks, measures, bytes, total, big, requests: res.length,
      longBefore: before.length, longBeforeMs: before.reduce((a, [, d]) => a + d, 0),
      longTop: [...before].sort((a, b) => b[1] - a[1]).slice(0, 8),
      longAfter: after.length, longAfterMs: after.reduce((a, [, d]) => a + d, 0),
      longAfterTop: [...after].sort((a, b) => b[1] - a[1]).slice(0, 6),
      programs: window.__worldPrograms ?? null,
    };
  })()`)
  console.log(`\n=== ${label}: first world frame ${Math.round(first)} ms (wall ${Date.now() - t0} ms incl. 6 s settle)`)
  console.log(JSON.stringify(info, null, 1))
  if (profile) summarise(profile as Profile, first)
  // PROFILE_OUT=file.cpuprofile: keep the raw profile (opens in DevTools' Performance panel).
  if (profile && process.env.PROFILE_OUT) writeFileSync(process.env.PROFILE_OUT, JSON.stringify(profile))
  // MEASURE_EVAL='expr': print one more page expression after the settle.
  if (process.env.MEASURE_EVAL) console.log('\n-- eval\n' + JSON.stringify(await evaluate(process.env.MEASURE_EVAL), null, 1))
  if (wantPrograms) {
    // perf/programCensus.ts: every program the scene uses, and who asks for it.
    const rows = await evaluate<{ program: string; key: string; flags: string; uses: number; examples: string[] }[] | null>(
      'window.__worldProgramReport ? window.__worldProgramReport() : null',
    )
    console.log(`\n-- programs in use by the scene: ${rows?.length ?? 'n/a'}`)
    for (const r of rows ?? []) {
      console.log(`${String(r.uses).padStart(5)}  ${r.key.padEnd(8)} ${r.program.padEnd(22)} ${r.flags}\n         ${r.examples.join(' | ')}`)
    }
  }
}

type Node = {
  id: number
  callFrame: { functionName: string; url: string; lineNumber: number }
  children?: number[]
}
type Profile = { nodes: Node[]; samples: number[]; timeDeltas: number[]; startTime: number }

function summarise(profile: Profile, _first: number): void {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]))
  const self = new Map<number, number>()
  for (let i = 0; i < profile.samples.length; i++) {
    const dt = profile.timeDeltas[i] ?? 0
    self.set(profile.samples[i], (self.get(profile.samples[i]) ?? 0) + dt / 1000)
  }
  const perFile = new Map<string, number>()
  const perFn = new Map<string, number>()
  for (const [id, ms] of self) {
    const n = byId.get(id)!
    const file = n.callFrame.url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, '') || `(${n.callFrame.functionName || 'native'})`
    perFile.set(file, (perFile.get(file) ?? 0) + ms)
    const fn = `${n.callFrame.functionName || '(anon)'} ${file}:${n.callFrame.lineNumber + 1}`
    perFn.set(fn, (perFn.get(fn) ?? 0) + ms)
  }
  // Inclusive time per file: walk parents, count each sample once per file on its stack.
  const parent = new Map<number, number>()
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id)
  const incl = new Map<string, number>()
  for (const [id, ms] of self) {
    const seen = new Set<string>()
    let cur: number | undefined = id
    while (cur !== undefined) {
      const n = byId.get(cur)!
      const file = n.callFrame.url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, '')
      if (file && !seen.has(file)) {
        seen.add(file)
        incl.set(file, (incl.get(file) ?? 0) + ms)
      }
      cur = parent.get(cur)
    }
  }
  const top = (m: Map<string, number>, k: number) =>
    [...m].sort((a, b) => b[1] - a[1]).slice(0, k).map(([n, ms]) => `${String(Math.round(ms)).padStart(7)} ms  ${n}`).join('\n')
  console.log('\n-- self time per file (nav -> first frame)\n' + top(perFile, 30))
  console.log('\n-- inclusive time per file\n' + top(incl, 40))
  console.log('\n-- self time per function\n' + top(perFn, 30))
}

async function main(): Promise<void> {
  const port = 9600 + Math.floor(Math.random() * 300)
  const dir = mkdtempSync(join(tmpdir(), 'canary-load-'))
  const child = spawn(
    CHROME!,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${dir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--mute-audio',
      '--window-size=1280,800',
      '--force-device-scale-factor=1',
      '--enable-gpu',
      '--ignore-gpu-blocklist',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
  try {
    let ws = ''
    for (let i = 0; i < 200 && !ws; i++) {
      try {
        const r = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as {
          webSocketDebuggerUrl?: string
        }
        ws = r.webSocketDebuggerUrl ?? ''
      } catch {
        await new Promise((r) => setTimeout(r, 150))
      }
    }
    const socket = new WebSocket(ws)
    await new Promise((r) => socket.addEventListener('open', r, { once: true }))
    let id = 1
    const pending = new Map<number, (v: Record<string, unknown>) => void>()
    socket.addEventListener('message', (e) => {
      const f = JSON.parse(String((e as MessageEvent).data))
      if (typeof f.id === 'number' && pending.has(f.id)) {
        pending.get(f.id)!(f.result ?? { error: f.error })
        pending.delete(f.id)
      }
    })
    const raw = (method: string, params: Record<string, unknown> = {}, sessionId?: string) =>
      new Promise<Record<string, unknown>>((resolve) => {
        const n = id++
        pending.set(n, resolve)
        socket.send(JSON.stringify({ id: n, method, params, sessionId }))
      })
    const targets = (await raw('Target.getTargets')) as { targetInfos: { targetId: string; type: string }[] }
    const page = targets.targetInfos.find((t) => t.type === 'page')!
    const { sessionId } = (await raw('Target.attachToTarget', { targetId: page.targetId, flatten: true })) as {
      sessionId: string
    }
    const rpc: Rpc = (m, p = {}) => raw(m, p, sessionId)
    await rpc('Page.enable')
    await rpc('Runtime.enable')
    await rpc('Page.addScriptToEvaluateOnNewDocument', { source: INIT })
    const r = await rpc('Runtime.evaluate', {
      expression: `(() => { const c = document.createElement('canvas').getContext('webgl2'); const d = c && c.getExtension('WEBGL_debug_renderer_info'); return d ? c.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'n/a' })()`,
      returnByValue: true,
    })
    console.log('renderer', (r.result as { value?: unknown }).value)
    for (let i = 0; i < runs; i++) await once(rpc, `run ${i + 1} (cold profile${i > 0 ? ', warm cache' : ''})`)
    if (warm) await once(rpc, 'warm reload')
    socket.close()
  } finally {
    child.kill()
    await new Promise((r) => setTimeout(r, 500))
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      /* locked on Windows */
    }
  }
}

await main()
