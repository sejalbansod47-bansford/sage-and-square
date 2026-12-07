import { expect, it } from 'vitest'
import { fpsFromInput } from './Editor'

it('keeps the saved FPS while the entry is empty or invalid', () => {
  expect(fpsFromInput('', 12)).toBe(12)
  expect(fpsFromInput(' ', 12)).toBe(12)
  expect(fpsFromInput('invalid', 12)).toBe(12)
})

it('accepts a replacement FPS and normalizes committed values to integer bounds', () => {
  expect(fpsFromInput('24', 12)).toBe(24)
  expect(fpsFromInput('24.6', 12)).toBe(25)
  expect(fpsFromInput('0', 12)).toBe(1)
  expect(fpsFromInput('61', 12)).toBe(60)
})
