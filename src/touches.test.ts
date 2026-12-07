import { describe, expect, it } from 'vitest'
import { CanvasTouches } from './touches'

const left = { x: 30, y: 40 }
const right = { x: 70, y: 40 }
const third = { x: 50, y: 60 }

function pair(touches: CanvasTouches) {
  touches.down(1, left, 8, 8, 0)
  touches.down(2, right, 8, 8, 10)
}

describe('canvas touches', () => {
  it('waits for every contact to lift and recognizes two- and three-finger taps', () => {
    const touches = new CanvasTouches()
    pair(touches)
    expect(touches.up(1, left, false, 30)).toBeUndefined()
    expect(touches.up(2, right, false, 40)).toBe('undo')

    pair(touches)
    touches.down(3, third, 8, 8, 20)
    expect(touches.up(2, right, false, 30)).toBeUndefined()
    expect(touches.up(3, third, false, 40)).toBeUndefined()
    expect(touches.up(1, left, false, 50)).toBe('redo')
  })

  it('rejects a broad touch without counting it toward a tap', () => {
    const touches = new CanvasTouches()
    expect(touches.down(3, third, 28, 52, 0)).toBe(false)
    touches.down(1, left, 8, 8, 10)
    expect(touches.up(3, third, false, 20)).toBeUndefined()
    expect(touches.up(1, left, false, 30)).toBeUndefined()
  })

  it.each([true, false])('cancels a tap with a palm-sized contact (palm first: %s)', palmFirst => {
    const touches = new CanvasTouches()
    if (palmFirst) expect(touches.down(3, third, 40, 8, 0)).toBe(false)
    pair(touches)
    if (!palmFirst) expect(touches.down(3, third, 40, 8, 20)).toBe(false)
    expect(touches.up(3, third, false, 30)).toBeUndefined()
    expect(touches.up(1, left, false, 40)).toBeUndefined()
    expect(touches.up(2, right, false, 50)).toBeUndefined()

    touches.down(1, left, 8, 8, 60)
    touches.down(2, right, 8, 8, 70)
    expect(touches.up(1, left, false, 80)).toBeUndefined()
    expect(touches.up(2, right, false, 90)).toBe('undo')
  })

  it('rejects a rolling tap where a new finger lands after another has lifted', () => {
    const touches = new CanvasTouches()
    pair(touches)
    touches.up(1, left, false, 20)
    touches.down(3, third, 8, 8, 30)
    expect(touches.move(3, { ...third, x: 65 })).toBeUndefined()
    touches.up(2, right, false, 40)
    expect(touches.up(3, third, false, 50)).toBeUndefined()
  })

  it('does not issue shortcuts for cancelled, long or reset gestures', () => {
    const touches = new CanvasTouches()
    for (const [cancelled, now] of [[true, 100], [false, 400]] as const) {
      pair(touches)
      touches.up(1, left, cancelled, now)
      expect(touches.up(2, right, false, now)).toBeUndefined()
    }
    pair(touches)
    touches.reset()
    expect(touches.up(1, left, false, 100)).toBeUndefined()
    expect(touches.up(2, right, false, 100)).toBeUndefined()
  })

  it('accumulates motion from the start of the pinch once it clears tap slop', () => {
    const touches = new CanvasTouches()
    pair(touches)
    expect(touches.move(1, { x: 27, y: 40 })).toBeUndefined()
    expect(touches.move(2, { x: 73, y: 40 })).toBeUndefined()
    expect(touches.move(1, { x: 20, y: 40 })).toEqual({
      previous: { x: 50, y: 40, distance: 40 },
      next: { x: 46.5, y: 40, distance: 53 },
    })
    expect(touches.move(2, { x: 80, y: 40 })).toEqual({
      previous: { x: 46.5, y: 40, distance: 53 },
      next: { x: 50, y: 40, distance: 60 },
    })
    touches.up(1, left, false, 50)
    expect(touches.up(2, right, false, 60)).toBeUndefined()
  })
})
