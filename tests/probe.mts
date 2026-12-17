/**
 * A hand-run diagnostic for the browser suite. Not a test — nothing collects it.
 *
 * When `tests/browser/*.test.ts` fails, the assertion tells you WHAT broke but
 * a vitest diff is a poor place to read a forty-item shader report or a page's
 * console. This prints the whole thing.
 *
 *   node tests/probe.mts shaders   # the full shader report, item by item
 *   node tests/probe.mts page      # what the real page rendered, and its errors
 *
 * It runs under node's own type stripping, which is why `tests/helpers/cdp.ts`
 * avoids constructor parameter properties — keep it that way or this stops
 * working on the night you need it.
 */
import { ChromeSession, DEV_SERVER } from './helpers/cdp.ts'

const target = process.argv[2] ?? 'shaders'
const session = await ChromeSession.launch()

if (target === 'page') {
  await session.goto(DEV_SERVER)
  await new Promise((r) => setTimeout(r, 10000))
  console.log(
    JSON.stringify(
      await session.evaluate(`(() => ({
        rootChildren: document.querySelector('#root')?.children.length ?? -1,
        rootHtml: (document.querySelector('#root')?.innerHTML ?? '').slice(0, 300),
        canvases: document.querySelectorAll('canvas').length,
      }))()`),
      null,
      2,
    ),
  )
  console.log('--- console ---')
  console.log(JSON.stringify(session.consoleRecords, null, 2))
} else {
  await session.goto(`${DEV_SERVER}/tests/browser/shaders.html`)
  await session.waitFor('window.__SHADER_DONE__ === true', 170000)
  const report = await session.evaluate('window.__SHADER_REPORT__ ?? null')
  const fatal = await session.evaluate('window.__SHADER_FATAL__ ?? null')
  console.log('fatal:', fatal)
  console.log(JSON.stringify(report, null, 2))
}

console.log('--- page errors ---')
console.log(JSON.stringify(session.pageErrors, null, 2))
await session.close()
process.exit(0)
