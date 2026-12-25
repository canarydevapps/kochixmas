/**
 * Making resolutions easy to see and read: the example chips (within limits,
 * through the server's filter), the "X hung a resolution" notice throttle, the
 * Resolution board's text layout, and the board's place by the tree.
 */

import { beforeEach, describe, expect, it } from 'vitest'

import * as server from '../../server/activities.mjs'
import { hungNoticeText, NOTICE_GAP_MS, NOTICE_MS, clip, createNoticeFeed, summaryText } from '../../src/world/activities/feed'
import {
  BOARD_ENTRIES,
  boardKey,
  boardName,
  latestStars,
  layoutBoard,
  wrapText,
} from '../../src/world/activities/boardLayout'
import { RESOLUTION_EXAMPLES } from '../../src/world/activities/examples'
import { FILTERED_TEXT, MAX_TEXT, cleanText, type Star } from '../../src/world/activities/protocol'
import { RESOLUTION_BOARD, TREE_SPOT, activitySolids } from '../../src/world/activities/sites'
import {
  activityState,
  applyHung,
  notify,
  pumpNotices,
  resetActivityState,
} from '../../src/world/activities/store'
import { RAIN_TREE } from '../../src/world/marine/composition'
import { buildFestivalSolids, inWater } from '../../src/world/navigation/festivalSolids'

/** A fake monospace measure: every grapheme 10 px. */
const mono = (text: string) => Array.from(text).length * 10

function star(i: number, text = `wish ${i}`, name = `P${i}`): Star {
  return { id: `s${i}`, slot: i, name, text, at: i }
}

describe('resolution examples', () => {
  it('has 8 to 10 chips, all different', () => {
    expect(RESOLUTION_EXAMPLES.length).toBeGreaterThanOrEqual(8)
    expect(RESOLUTION_EXAMPLES.length).toBeLessThanOrEqual(10)
    expect(new Set(RESOLUTION_EXAMPLES).size).toBe(RESOLUTION_EXAMPLES.length)
  })

  it('includes some Malayalam', () => {
    expect(RESOLUTION_EXAMPLES.some((e) => /[\u0d00-\u0d7f]/.test(e))).toBe(true)
  })

  it.each(RESOLUTION_EXAMPLES)('"%s" is within the limit and survives cleaning unchanged', (example) => {
    expect(Array.from(example).length).toBeLessThanOrEqual(MAX_TEXT)
    expect(cleanText(example)).toBe(example)
    expect(server.sanitizeActivityText(example)).toBe(example)
  })

  it.each(RESOLUTION_EXAMPLES)('"%s" passes the server filter', (example) => {
    expect(server.isCleanText(example)).toBe(true)
    expect(server.prepareResolution(example)).toEqual({ text: example, filtered: false })
  })
})

describe('new-star notices', () => {
  it('shows the first at once, by name and words', () => {
    const feed = createNoticeFeed()
    feed.push({ name: 'Anu', text: 'Learn to swim' })
    expect(feed.take(1000)).toBe('⭐ Anu hung a resolution: “Learn to swim”')
    expect(feed.take(1001)).toBeNull()
  })

  it('waits the gap, then summarises a burst', () => {
    const feed = createNoticeFeed()
    feed.push({ name: 'Anu', text: 'a' })
    expect(feed.take(0)).not.toBeNull()
    feed.push({ name: 'Biju', text: 'b' })
    feed.push({ name: 'Chinnu', text: 'c' })
    feed.push({ name: 'Devi', text: 'd' })
    expect(feed.take(NOTICE_GAP_MS - 1)).toBeNull()
    expect(feed.pending()).toBe(3)
    expect(feed.take(NOTICE_GAP_MS)).toBe(summaryText(3))
    expect(feed.take(NOTICE_GAP_MS * 3)).toBeNull()
  })

  it('a single waiting star is still named', () => {
    const feed = createNoticeFeed()
    feed.push({ name: 'Anu', text: 'a' })
    feed.take(0)
    feed.push({ name: 'Biju', text: 'Read 12 books' })
    expect(feed.take(NOTICE_GAP_MS)).toBe('⭐ Biju hung a resolution: “Read 12 books”')
  })

  it('never cuts a notice short', () => {
    expect(NOTICE_GAP_MS).toBeGreaterThanOrEqual(NOTICE_MS)
  })

  it('waits behind the writer’s own confirmation', () => {
    const feed = createNoticeFeed()
    feed.shown(500)
    feed.push({ name: 'Anu', text: 'a' })
    expect(feed.take(600)).toBeNull()
    expect(feed.take(500 + NOTICE_GAP_MS)).not.toBeNull()
  })

  it('clips long words and keeps filtered ones private', () => {
    const long = 'x'.repeat(80)
    const text = hungNoticeText({ name: 'Anu', text: long })
    expect(text.length).toBeLessThan(90)
    expect(text).toContain('…')
    expect(hungNoticeText({ name: 'Anu', text: FILTERED_TEXT, filtered: true })).toBe(
      '⭐ Anu hung a resolution on the tree',
    )
    expect(clip('short', 10)).toBe('short')
  })

  describe('through the store', () => {
    beforeEach(() => resetActivityState())

    it('tells everyone else, not the writer twice', () => {
      applyHung(star(1, 'Learn to swim', 'Anu'), [], false)
      expect(activityState.notice?.text).toBe('⭐ Anu hung a resolution: “Learn to swim”')
      // A second one straight after waits; the overlay's clock pumps it later.
      applyHung(star(2, 'Be kinder to myself', 'Biju'), [], false)
      expect(activityState.notice?.text).toContain('Anu')
      expect(pumpNotices(performance.now() + NOTICE_GAP_MS + 1)).toBe(true)
      expect(activityState.notice?.text).toContain('Biju')
    })

    it('the writer sees their own confirmation', () => {
      applyHung(star(3, 'Walk more', 'Me'), [], true)
      expect(activityState.notice?.text).toBe('Your star is up on the tree.')
      notify('One moment — try again in a few seconds.')
      applyHung(star(4, 'x', 'Anu'), [], false)
      expect(activityState.notice?.text).toBe('One moment — try again in a few seconds.')
    })
  })
})

describe('board layout', () => {
  it('wraps on words within the width', () => {
    expect(wrapText('Call my parents every week', 100, mono, 3)).toEqual(['Call my', 'parents', 'every week'])
    for (const line of wrapText('Call my parents every week', 100, mono, 3)) {
      expect(mono(line)).toBeLessThanOrEqual(100)
    }
  })

  it('truncates with an ellipsis past the last line', () => {
    const lines = wrapText('one two three four five six seven eight', 100, mono, 2)
    expect(lines).toHaveLength(2)
    expect(lines[1].endsWith('…')).toBe(true)
    expect(mono(lines[1])).toBeLessThanOrEqual(100)
  })

  it('breaks a word longer than a line', () => {
    const lines = wrapText('abcdefghijklmnopqrstuvwxyz', 100, mono, 3)
    expect(lines).toEqual(['abcdefghij', 'klmnopqrst', 'uvwxyz'])
    const cut = wrapText('a'.repeat(80), 100, mono, 3)
    expect(cut).toHaveLength(3)
    expect(cut[2].endsWith('…')).toBe(true)
    expect(mono(cut[2])).toBeLessThanOrEqual(100)
  })

  it('fits text that is exactly full without an ellipsis', () => {
    expect(wrapText('abcde fghij', 50, mono, 2)).toEqual(['abcde', 'fghij'])
  })

  it('does not split Malayalam letters from their vowel signs', () => {
    const word = 'ഞായറാഴ്ച'.repeat(3)
    const lines = wrapText(word, 60, mono, 6)
    for (const line of lines) {
      // No line starts with a combining vowel sign or virama.
      expect(/^[\u0d3e-\u0d4d\u0d57]/.test(line)).toBe(false)
    }
    expect(lines.join('')).toBe(word)
  })

  it('shows the latest eight, newest first, with names', () => {
    const stars = Array.from({ length: 12 }, (_, i) => star(i))
    const latest = latestStars(stars)
    expect(latest).toHaveLength(BOARD_ENTRIES)
    expect(latest[0].id).toBe('s11')
    expect(latest[7].id).toBe('s4')
    const cards = layoutBoard(stars, 200, mono)
    expect(cards[0]).toEqual({ id: 's11', lines: ['“wish 11”'], name: 'P11' })
  })

  it('cuts long names and hides filtered words', () => {
    expect(boardName('A very long name indeed for a board')).toHaveLength(18)
    expect(boardName('   ')).toBe('guest')
    const cards = layoutBoard([star(1, FILTERED_TEXT)], 200, mono)
    expect(cards[0].lines).toEqual(['★ (kept private)'])
  })

  it('its key changes only when what it shows changes', () => {
    const stars = Array.from({ length: 9 }, (_, i) => star(i))
    const key = boardKey(stars)
    expect(boardKey(stars.slice())).toBe(key)
    expect(boardKey([...stars, star(9)])).not.toBe(key)
    // A star below the top eight leaving does not change the board.
    expect(boardKey(stars.slice(1))).toBe(key)
  })
})

describe('the board by the tree', () => {
  const solids = buildFestivalSolids()
  const board = activitySolids()[1]

  it('stands near the tree, under its prompt, on dry land', () => {
    const d = Math.hypot(RESOLUTION_BOARD.x - RAIN_TREE[0], RESOLUTION_BOARD.z - RAIN_TREE[1])
    expect(d).toBeGreaterThan(10)
    expect(d).toBeLessThan(TREE_SPOT.radius)
    expect(inWater(RESOLUTION_BOARD.x, RESOLUTION_BOARD.z)).toBe(false)
  })

  it('is a solid', () => {
    expect(solids).toContainEqual(board)
    expect(board.hu).toBeGreaterThan(RESOLUTION_BOARD.width / 2)
  })

  it('keeps 3 m clear of everything else that is solid', () => {
    const corners = [-1, 1].flatMap((su) =>
      [-1, 1].map((sv) => {
        const ux = board.cu
        const uz = board.su
        return [board.x + su * board.hu * ux - sv * board.hv * uz, board.z + su * board.hu * uz + sv * board.hv * ux]
      }),
    )
    for (const s of solids) {
      if (s === board || (s.kind === 'box' && s.x === board.x && s.z === board.z)) continue
      for (const [x, z] of [...corners, [board.x, board.z]]) {
        let d: number
        if (s.kind === 'circle') d = Math.hypot(x - s.x, z - s.z) - s.r
        else if (s.kind === 'capsule') {
          const dx = s.bx - s.ax
          const dz = s.bz - s.az
          const l = dx * dx + dz * dz
          const t = l === 0 ? 0 : Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / l))
          d = Math.hypot(x - s.ax - t * dx, z - s.az - t * dz) - s.r
        } else d = Math.hypot(x - s.x, z - s.z) - Math.hypot(s.hu, s.hv)
        expect(d, `${s.tag} at ${JSON.stringify(s)}`).toBeGreaterThan(3)
      }
    }
  })
})
