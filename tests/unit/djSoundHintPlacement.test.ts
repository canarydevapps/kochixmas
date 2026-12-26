import { describe, expect, it } from 'vitest'
import { HINT_PLACEMENT } from '../../src/components/DjSoundHint'

/*
 * The "Tap to hear the DJ" pill used to be centred at top-[22%], right on top
 * of the Pappanji countdown board and the DJ stage. It now sits on the right
 * edge above the locate/home buttons. These guard against it drifting back.
 */
describe('the "Tap to hear the DJ" pill placement', () => {
  const classes = HINT_PLACEMENT.split(/\s+/)

  it('is not centred across the screen any more', () => {
    expect(classes).not.toContain('top-[22%]')
    expect(classes).not.toContain('inset-x-0')
    expect(classes).not.toContain('justify-center')
  })

  it('is anchored to the right edge, just above the locate/home buttons', () => {
    expect(classes).toContain('right-0')
    expect(classes).toContain('bottom-[calc(50%+3.5rem)]')
    expect(classes).toContain('justify-end')
  })

  it('moves beside the buttons on short (landscape phone) screens', () => {
    expect(classes).toContain('[@media(max-height:500px)]:top-1/2')
    expect(classes).toContain('[@media(max-height:500px)]:bottom-auto')
  })

  it('lets drags through everywhere but the button itself', () => {
    expect(classes).toContain('pointer-events-none')
  })
})
