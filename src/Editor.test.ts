import { expect, it } from 'vitest'
import { editFps, fpsFromInput } from './Editor'
import { history, newProject, push, redo, rgba, undo, withCel } from './art'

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

it('updates the project as each valid FPS digit is entered but undoes the replacement in one step', () => {
  const project = newProject('Animation')
  const empty = editFps(history(project), '')
  expect(empty.current).toBe(project)
  const first = editFps(empty, '2')
  const final = editFps(first, '24')
  expect(first.current.fps).toBe(2)
  expect(final.current.fps).toBe(24)
  expect(undo(final).current).toBe(project)
})

it('undoes a stroke made during an FPS edit before undoing the FPS change', () => {
  const project = newProject('Animation', 1, 1)
  const entered = editFps(history(project), '24')
  const drawn = push(entered, withCel(entered.current, 0, 0, Uint32Array.of(rgba(1, 2, 3))))
  expect(undo(drawn).current).toBe(entered.current)
  expect(undo(undo(drawn)).current).toBe(project)
})

it('preserves undo and redo history when the FPS is retyped without changing it', () => {
  const project = newProject('Animation')
  const future = { ...project, fps: 24 }
  const base = undo(push(history(project), future))
  const final = editFps(editFps(base, '1'), '12')
  expect(final.current).toBe(project)
  expect(final.past).toBe(base.past)
  expect(redo(final).current).toBe(future)
})

it('restores the starting FPS when an unfinished entry is cleared', () => {
  const project = newProject('Animation')
  const base = history(project)
  const cleared = editFps(editFps(base, '4'), '')
  expect(cleared.fpsEntry?.input).toBe('')
  expect(cleared.current).toBe(project)
  expect(cleared.past).toBe(base.past)
})
