/**
 * A minimum-dependency driver for real headless Chrome.
 *
 * WHY THIS EXISTS AND NOT PUPPETEER: the single most valuable test in this
 * repo is "does every shader actually compile", and nothing short of a real GL
 * driver can answer it — `tsc` and `vite build` are both green on a shader
 * that never compiles, which has already shipped here once. Puppeteer or
 * Playwright would do the job and would also add a 300 MB browser download to
 * a tree that already has a working Chrome on disk. Node 24 ships a global
 * WebSocket, and the Chrome DevTools Protocol is a WebSocket and a JSON
 * endpoint, so the whole driver is this file.
 *
 * It is deliberately small and deliberately loud: when Chrome cannot be found
 * or will not give out a WebGL context, the caller is told exactly that rather
 * than being handed an empty result set that looks like a pass.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export type ConsoleRecord = {
  level: string
  text: string
}

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  process.env.LOCALAPPDATA === undefined
    ? undefined
    : `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter((p): p is string => typeof p === 'string' && p.length > 0)

export function findChrome(): string | null {
  for (const candidate of CHROME_CANDIDATES) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

async function waitForEndpoint(port: number, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs
  let lastError = 'no attempt made'
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`)
      const body = (await response.json()) as { webSocketDebuggerUrl?: string }
      if (typeof body.webSocketDebuggerUrl === 'string') return body.webSocketDebuggerUrl
      lastError = 'endpoint answered without a webSocketDebuggerUrl'
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
  throw new Error(`Chrome debugging endpoint on port ${port} never came up: ${lastError}`)
}

type Pending = {
  resolve: (value: Record<string, unknown>) => void
  reject: (error: Error) => void
}

/** One CDP session against one browser, driving one tab. */
export class ChromeSession {
  // Written out as fields rather than constructor parameter properties: the
  // project's tsconfig sets `erasableSyntaxOnly`, and parameter properties are
  // also rejected by node's own type-stripping, which this file is useful to
  // run under when diagnosing the browser suite by hand.
  private readonly child: ChildProcess
  private readonly socket: WebSocket
  private readonly profileDir: string

  private constructor(child: ChildProcess, socket: WebSocket, profileDir: string) {
    this.child = child
    this.socket = socket
    this.profileDir = profileDir
  }

  private nextId = 1
  private readonly pending = new Map<number, Pending>()
  private sessionId: string | null = null
  readonly consoleRecords: ConsoleRecord[] = []
  readonly pageErrors: string[] = []

  static async launch(options: { port?: number } = {}): Promise<ChromeSession> {
    const binary = findChrome()
    if (binary === null) {
      throw new Error(
        `No Chrome or Edge binary found. Looked at:\n  ${CHROME_CANDIDATES.join('\n  ')}\n` +
          'Set CHROME_PATH to point at one.',
      )
    }
    // A random high port, so a second suite running at the same time does not
    // attach to the first one's browser and read its console.
    const port = options.port ?? 9400 + Math.floor(Math.random() * 400)
    const profileDir = mkdtempSync(join(tmpdir(), 'canary-cdp-'))

    const child = spawn(
      binary,
      [
        '--headless=new',
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${profileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-sync',
        '--mute-audio',
        '--window-size=1280,800',
        // WebGL in headless Chrome: ANGLE over SwiftShader is the software
        // path. Recent Chrome refuses software WebGL unless you say that you
        // know it is software, hence the last flag. Without these three the
        // page gets a null context and every shader "passes" by never being
        // compiled at all, which is precisely the failure mode this suite
        // exists to prevent — so shaderCompile asserts the renderer string.
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        'about:blank',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )

    let endpoint: string
    try {
      endpoint = await waitForEndpoint(port, 30_000)
    } catch (error) {
      child.kill()
      rmSync(profileDir, { recursive: true, force: true })
      throw error
    }

    const socket = new WebSocket(endpoint)
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true })
      socket.addEventListener(
        'error',
        () => reject(new Error(`Could not open the CDP socket at ${endpoint}`)),
        { once: true },
      )
    })

    const session = new ChromeSession(child, socket, profileDir)
    session.attachSocketHandlers()
    await session.attachToPage()
    return session
  }

  private attachSocketHandlers(): void {
    this.socket.addEventListener('message', (event) => {
      const raw: unknown = JSON.parse(String(event.data))
      if (raw === null || typeof raw !== 'object') return
      const frame = raw as Record<string, unknown>

      if (typeof frame.id === 'number') {
        const waiting = this.pending.get(frame.id)
        if (waiting === undefined) return
        this.pending.delete(frame.id)
        if (frame.error !== undefined) {
          const detail = frame.error as { message?: string }
          waiting.reject(new Error(`CDP error: ${detail.message ?? JSON.stringify(frame.error)}`))
        } else {
          waiting.resolve((frame.result ?? {}) as Record<string, unknown>)
        }
        return
      }

      if (frame.method === 'Runtime.consoleAPICalled') {
        const params = frame.params as {
          type?: string
          args?: { value?: unknown; description?: string }[]
        }
        const text = (params.args ?? [])
          .map((arg) => (arg.value === undefined ? (arg.description ?? '') : String(arg.value)))
          .join(' ')
        this.consoleRecords.push({ level: params.type ?? 'log', text })
      }

      if (frame.method === 'Runtime.exceptionThrown') {
        const params = frame.params as {
          exceptionDetails?: { exception?: { description?: string }; text?: string }
        }
        const detail = params.exceptionDetails as
          | {
              exception?: { description?: string }
              text?: string
              url?: string
              lineNumber?: number
              columnNumber?: number
            }
          | undefined
        const where =
          detail?.url === undefined
            ? ''
            : ` [${detail.url}:${detail.lineNumber ?? 0}:${detail.columnNumber ?? 0}]`
        this.pageErrors.push(
          `${detail?.exception?.description ?? detail?.text ?? 'unknown page exception'}${where}`,
        )
      }
    })
  }

  private send(
    method: string,
    params: Record<string, unknown> = {},
    useSession = true,
  ): Promise<Record<string, unknown>> {
    const id = this.nextId++
    const message: Record<string, unknown> = { id, method, params }
    if (useSession && this.sessionId !== null) message.sessionId = this.sessionId
    this.socket.send(JSON.stringify(message))
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`CDP call ${method} timed out after 120 s`))
      }, 120_000)
    })
  }

  private async attachToPage(): Promise<void> {
    const created = await this.send('Target.createTarget', { url: 'about:blank' }, false)
    const targetId = created.targetId as string
    const attached = await this.send(
      'Target.attachToTarget',
      { targetId, flatten: true },
      false,
    )
    this.sessionId = attached.sessionId as string
    await this.send('Runtime.enable')
    await this.send('Page.enable')
  }

  /** Navigates and waits for the load event. */
  async goto(url: string, timeoutMs = 60_000): Promise<void> {
    const loaded = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Timed out waiting for ${url} to load`)),
        timeoutMs,
      )
      const onMessage = (event: MessageEvent): void => {
        const frame = JSON.parse(String(event.data)) as { method?: string }
        if (frame.method === 'Page.loadEventFired') {
          clearTimeout(timer)
          this.socket.removeEventListener('message', onMessage as EventListener)
          resolve()
        }
      }
      this.socket.addEventListener('message', onMessage as EventListener)
    })
    await this.send('Page.navigate', { url })
    await loaded
  }

  /**
   * Evaluates an expression in the page and returns its value by JSON value.
   * Rejects on a thrown exception rather than returning undefined, because a
   * silently-undefined result is how a broken harness passes.
   */
  async evaluate<T>(expression: string, timeoutMs = 120_000): Promise<T> {
    const result = await Promise.race([
      this.send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
        // The harness builds real GL programs; some take a while.
        timeout: timeoutMs,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Runtime.evaluate timed out')), timeoutMs + 5_000),
      ),
    ])
    const details = result.exceptionDetails as
      | { exception?: { description?: string }; text?: string }
      | undefined
    if (details !== undefined) {
      throw new Error(
        `Page threw while evaluating: ${details.exception?.description ?? details.text ?? '?'}`,
      )
    }
    const value = result.result as { value?: unknown }
    return value.value as T
  }

  /**
   * Polls until `expression` is truthy. Used instead of a fixed sleep so a
   * slow software-GL machine does not fail on timing alone.
   */
  async waitFor(expression: string, timeoutMs = 120_000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const ready = await this.evaluate<boolean>(`Boolean(${expression})`, 10_000)
      if (ready) return
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    throw new Error(`Timed out after ${timeoutMs} ms waiting for: ${expression}`)
  }

  errorConsole(): ConsoleRecord[] {
    return this.consoleRecords.filter(
      (record) => record.level === 'error' || record.level === 'assert',
    )
  }

  async close(): Promise<void> {
    try {
      this.socket.close()
    } catch {
      // Already gone; nothing to do.
    }
    this.child.kill()
    // Give Chrome a moment to release its profile lock before we delete it.
    await new Promise((resolve) => setTimeout(resolve, 400))
    try {
      rmSync(this.profileDir, { recursive: true, force: true })
    } catch {
      // A leftover temp profile is untidy, not a test failure.
    }
  }
}

/** The dev server the browser tests point at. Already running; never started here. */
export const DEV_SERVER = process.env.CANARY_DEV_URL ?? 'http://localhost:5173'

export async function devServerIsUp(): Promise<boolean> {
  try {
    const response = await fetch(DEV_SERVER, { signal: AbortSignal.timeout(4_000) })
    return response.ok
  } catch {
    return false
  }
}
