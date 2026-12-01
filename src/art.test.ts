import { describe, expect, it } from 'vitest'
import { composite, floodFill, frameEdit, history, moveSelection, newLayer, newProject, paint, push, redo, rgba, scaleRaster, spriteSheet, undo, withCel } from './art'

describe('drawing', () => {
  it('floods connected pixels without crossing barriers, diagonals or row boundaries', () => {
    const pixels = Uint32Array.of(0, 0, 9, 9, 0, 9, 0, 9, 0)
    floodFill(pixels, 3, 3, { x: 0, y: 0 }, 4)
    expect([...pixels]).toEqual([4, 4, 9, 9, 4, 9, 0, 9, 0])
    floodFill(pixels, 3, 3, { x: 0, y: 0 }, 4)
    floodFill(pixels, 3, 3, { x: -1, y: 1 }, 8)
    expect([...pixels]).toEqual([4, 4, 9, 9, 4, 9, 0, 9, 0])
  })

  it('mirrors strokes on both axes and moves an overlapping selection without mutating the source', () => {
    const pixels = new Uint32Array(16), color = rgba(10, 20, 30)
    paint(pixels, 4, 4, 'pen', { x: 0, y: 0 }, { x: 1, y: 0 }, color, 'both')
    expect([...pixels]).toEqual([color, color, color, color, 0, 0, 0, 0, 0, 0, 0, 0, color, color, color, color])
    const moved = moveSelection(pixels, 4, 4, { x: 0, y: 0, width: 2, height: 2 }, 1, 0)
    expect([...moved.slice(0, 4)]).toEqual([0, color, color, color])
    expect(pixels[0]).toBe(color)
  })
})

describe('project history', () => {
  it('undoes and redoes a cel edit; a new edit beyond undo clears redo', () => {
    const project = newProject('Sketch', 8, 8)
    const pixels = project.layers[0].cels[0].slice()
    pixels[0] = rgba(180, 100, 50)
    const edited = withCel(project, 0, 0, pixels)
    const changed = push(history(project), edited)
    const reverted = undo(changed)
    expect(reverted.current.layers[0].cels[0][0]).toBe(0)
    expect(redo(reverted).current).toBe(edited)
    expect(redo(push(reverted, { ...project, name: 'New' })).current.name).toBe('New')
    expect(withCel(edited, 0, 0, pixels.slice())).toBe(edited)
  })

  it('duplicates, reorders and removes frames across all layers', () => {
    let project = newProject('Frames', 8, 8)
    project.layers.push(newLayer(8, 8, 'Upper'))
    project.layers[1].cels[0][1] = rgba(1, 2, 3)
    project = frameEdit(project, 0, 'duplicate')
    project = frameEdit(project, 1, 'add')
    project = frameEdit(project, 2, 'left')
    expect(project.layers.map(layer => layer.cels.length)).toEqual([3, 3])
    expect(project.layers[1].cels.map(cel => cel[1])).toEqual([rgba(1, 2, 3), 0, rgba(1, 2, 3)])
    project = frameEdit(project, 0, 'delete')
    expect(project.layers[1].cels.map(cel => cel[1])).toEqual([0, rgba(1, 2, 3)])
  })
})

describe('export rasters', () => {
  it('composites layers using visibility and opacity', () => {
    const project = newProject('Test', 8, 8)
    const upper = newLayer(8, 8, 'Upper')
    project.layers.push(upper)
    project.layers[0].cels[0][0] = rgba(200, 0, 0)
    upper.cels[0][0] = rgba(0, 100, 0)
    upper.opacity = 0.5
    expect(composite(project, 0).pixels[0]).toBe(rgba(100, 50, 0))
    upper.visible = false
    expect(composite(project, 0).pixels[0]).toBe(rgba(200, 0, 0))
  })

  it('packs frames in row-major order and scales with nearest-neighbor pixels', () => {
    const frames = [1, 2, 3].map(color => ({ width: 1, height: 1, pixels: Uint32Array.of(color) }))
    const sheet = spriteSheet(frames, 2)
    expect(sheet).toEqual({ width: 2, height: 2, pixels: Uint32Array.of(1, 2, 3, 0) })
    expect([...scaleRaster(sheet, 2).pixels]).toEqual([1, 1, 2, 2, 1, 1, 2, 2, 3, 3, 0, 0, 3, 3, 0, 0])
  })
})
