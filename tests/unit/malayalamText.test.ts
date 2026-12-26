import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  fillTextWhole,
  fitFontWhole,
  hasMalayalam,
  MALAYALAM_FONT_STACK,
  malayalamIssues,
  malayalamRuns,
  strokeTextWhole,
} from '../../src/lib/malayalamText'
import { ART_H, ART_W, NOW_PLAYING, paintCard } from '../../src/world/veli/dj/djArt'
import { SET_ARTIST, SET_TRACKS } from '../../src/world/veli/dj/djSet'
import { GREETING_EN, GREETING_ML, paintOverlay } from '../../src/world/veli/dj/videoWall'

const ROOT = new URL('../../', import.meta.url)
const rootPath = decodeURIComponent(ROOT.pathname.replace(/^\/([A-Za-z]:)/, '$1'))

/**
 * A comment spelling a word out sign by sign ("ക ാ ർ ണ ി വ ൽ"), to show its
 * stored order: single code points only, on a comment line, and the word they
 * join up to is itself valid and is in the same file. Never text that is drawn.
 */
function spelledOut(run: string, text: string): boolean {
  const signs = run.split(/[ \t]+/)
  const word = signs.join('')
  if (signs.length < 3 || signs.some((s) => Array.from(s).length !== 1)) return false
  if (malayalamIssues(word).length > 0 || !text.includes(word)) return false
  return text.split('\n').every((line) => !line.includes(run) || /^\s*(\/\/|\/?\*)/.test(line))
}

const codePoints = (s: string): string[] => Array.from(s, (c) => (c.codePointAt(0) ?? 0).toString(16).toUpperCase())

/* ---------------------------------------------------------------- data --- */

describe('Malayalam strings are stored in logical (typed) order', () => {
  it('the validator passes good text and catches visual-order / broken text', () => {
    for (const good of [
      'മറൈൻ ഡ്രൈവ് രാവുകൾ',
      'പുതുവത്സരാശംസകൾ',
      'കായൽ ബൗൺസ്',
      'ഫോർട്ട് കൊച്ചി',
      'ഇപ്പോൾ',
      'ഹൈക്കോടതി',
      'ഉദ്ഘാടനം',
    ]) {
      expect(malayalamIssues(good), good).toEqual([])
    }
    // What the owner typed off the screen: ൈ first, as it is DRAWN.
    expect(malayalamIssues('മറൈൻ ൈഡ്രവ് രാവുകൾ').join()).toMatch(/no consonant before it/)
    expect(malayalamIssues('ൈ').length).toBeGreaterThan(0)
    expect(malayalamIssues('്ര').join()).toMatch(/virama/)
    expect(malayalamIssues('ഡ്ൈ').join()).toMatch(/after a virama/)
    expect(malayalamIssues('കാാ').join()).toMatch(/another vowel sign/)
    expect(malayalamIssues(' ം').length).toBeGreaterThan(0)
    // Decomposed ൊ (െ + ാ) is valid Unicode but not NFC.
    expect(malayalamIssues('കൊ'.normalize('NFD')).join()).toMatch(/NFC/)
    // A spelled-out word is let off in a comment, and nowhere else.
    expect(spelledOut('ക ാ ർ', "/** order: ക ാ ർ */\nconst t = 'കാർ'")).toBe(true)
    expect(spelledOut('ക ാ ർ', "// കാർ\nconst t = 'ക ാ ർ'")).toBe(false)
    expect(spelledOut('ൈ ഡ ്', '// ൈഡ്: ൈ ഡ ്')).toBe(false)
  })

  it('"ഡ്രൈവ്" is ഡ ് ര ൈ വ ്, in that order', () => {
    const marine = SET_TRACKS.find((t) => t.title === 'Marine Drive Nights')
    expect(marine?.titleMl).toBe('മറൈൻ ഡ്രൈവ് രാവുകൾ')
    const drive = marine?.titleMl.split(' ')[1] ?? ''
    expect(codePoints(drive)).toEqual(['D21', 'D4D', 'D30', 'D48', 'D35', 'D4D'])
  })

  it('every DJ title, the greeting and the kicker are valid', () => {
    for (const t of SET_TRACKS) expect(malayalamIssues(t.titleMl), t.titleMl).toEqual([])
    expect(malayalamIssues(GREETING_ML)).toEqual([])
    expect(malayalamIssues(NOW_PLAYING)).toEqual([])
  })

  it('EVERY Malayalam run in src/, server/ and public/ is valid logical order', () => {
    const files: string[] = []
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name.startsWith('.')) continue
        const p = join(dir, name)
        const st = statSync(p)
        if (st.isDirectory()) walk(p)
        else if (/\.(tsx?|mjs|js|json|md|html|css)$/.test(name) && st.size < 4_000_000) files.push(p)
      }
    }
    for (const top of ['src', 'server', 'public']) walk(join(rootPath, top))
    // The helper's own doc comments spell out single marks (ൈ, ്ര) on purpose.
    const self = join(rootPath, 'src', 'lib', 'malayalamText.ts')
    expect(files.length).toBeGreaterThan(50)
    const bad: string[] = []
    let runs = 0
    for (const file of files) {
      if (file === self) continue
      const text = readFileSync(file, 'utf8')
      if (!hasMalayalam(text)) continue
      for (const run of malayalamRuns(text)) {
        runs++
        if (spelledOut(run, text)) continue
        for (const issue of malayalamIssues(run)) bad.push(`${relative(rootPath, file)}: "${run}": ${issue}`)
      }
    }
    expect(runs).toBeGreaterThan(40)
    expect(bad).toEqual([])
  })
})

/* ------------------------------------------------------------- drawing --- */

type Call = { op: 'fill' | 'stroke'; text: string; letterSpacing: string; font: string }

/**
 * A 2D context that records every text draw and accepts every other call, so
 * the real painting code runs in Node.
 */
function recordingContext(): { ctx: CanvasRenderingContext2D; calls: Call[] } {
  const calls: Call[] = []
  const gradient = { addColorStop() {} }
  const state: Record<string | symbol, unknown> = {
    font: '10px sans-serif',
    letterSpacing: '0px',
    fillText(text: string) {
      calls.push({ op: 'fill', text, letterSpacing: String(state.letterSpacing), font: String(state.font) })
    },
    strokeText(text: string) {
      calls.push({ op: 'stroke', text, letterSpacing: String(state.letterSpacing), font: String(state.font) })
    },
    measureText(text: string) {
      const px = Number(/(\d+)px/.exec(String(state.font))?.[1] ?? 10)
      return { width: Array.from(text).length * px * 0.55 }
    },
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
  }
  const ctx = new Proxy(state, {
    get(target, prop) {
      if (prop in target) return target[prop]
      return () => undefined
    },
    set(target, prop, value) {
      target[prop] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

/** Every drawn string with Malayalam in it is one of the WHOLE strings handed in. */
function expectWholeRuns(calls: Call[], whole: readonly string[]): void {
  const ml = calls.filter((c) => hasMalayalam(c.text))
  expect(ml.length).toBeGreaterThan(0)
  for (const c of ml) {
    expect(whole.some((w) => c.text.includes(w)), `"${c.text}" is a piece, not a whole string`).toBe(true)
    expect(malayalamIssues(c.text)).toEqual([])
    expect(c.letterSpacing).toBe('0px')
    expect(c.font).toContain('Nirmala UI')
  }
}

describe('Malayalam reaches the canvas as whole strings', () => {
  it('the helpers draw a string in ONE call and clear letter spacing', () => {
    const { ctx, calls } = recordingContext()
    ctx.letterSpacing = '6px'
    fitFontWhole(ctx, 'മറൈൻ ഡ്രൈവ് രാവുകൾ', 800, 150, 400)
    strokeTextWhole(ctx, 'മറൈൻ ഡ്രൈവ് രാവുകൾ', 0, 0)
    fillTextWhole(ctx, 'മറൈൻ ഡ്രൈവ് രാവുകൾ', 0, 0, 500)
    expect(calls.map((c) => c.text)).toEqual(['മറൈൻ ഡ്രൈവ് രാവുകൾ', 'മറൈൻ ഡ്രൈവ് രാവുകൾ'])
    expect(calls.every((c) => c.letterSpacing === '0px')).toBe(true)
    // Shrunk to fit, measured on the whole string.
    expect(Number(/(\d+)px/.exec(ctx.font)?.[1])).toBeLessThan(150)
  })

  it('the font stack leads with system fonts that shape Malayalam', () => {
    const order = ['Nirmala UI', 'Kartika', 'Noto Sans Malayalam', 'Manjari']
    const at = order.map((f) => MALAYALAM_FONT_STACK.indexOf(f))
    expect(at.every((i) => i >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(MALAYALAM_FONT_STACK.trim().endsWith('sans-serif')).toBe(true)
  })

  it('the "now playing" card draws every set title whole', () => {
    expect(ART_W / ART_H).toBeGreaterThan(2)
    for (const [i, t] of SET_TRACKS.entries()) {
      const { ctx, calls } = recordingContext()
      paintCard(ctx, { motif: 'chenda', theme: i, titleMl: t.titleMl, titleEn: t.title, artist: SET_ARTIST, tag: 'DROP' }, 7)
      expectWholeRuns(calls, [t.titleMl, NOW_PLAYING])
      // The title is drawn exactly twice: its outline and its fill.
      expect(calls.filter((c) => c.text.includes(t.titleMl)).map((c) => c.op)).toEqual(['stroke', 'fill'])
    }
  })

  it('the LED wall strip draws the greeting and the title whole', () => {
    for (const t of SET_TRACKS) {
      const { ctx, calls } = recordingContext()
      const title = `♪  ${t.titleMl}  ·  ${t.title}`
      paintOverlay(ctx, title, `NOW PLAYING  ·  ${SET_ARTIST}`)
      expectWholeRuns(calls, [GREETING_ML, title])
      expect(calls.filter((c) => c.text === title)).toHaveLength(2)
      expect(calls.filter((c) => c.text === GREETING_ML)).toHaveLength(2)
      expect(calls.some((c) => c.text === GREETING_EN)).toBe(true)
    }
  })
})
