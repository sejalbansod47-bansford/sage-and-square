import { describe, expect, it } from 'vitest'
import { activeLayerIndex, composite, floodFill, frameEdit, history, moveSelection, newLayer, newProject, nextLayerName, paint, patchLayer, push, redo, rgba, scaleRaster, spriteSheet, undo, withCel } from './art'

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

describe('ellipse', () => {
  it('is symmetric inside every small bounding box', () => {
    for (let w = 2; w <= 9; w++) for (let h = 2; h <= 9; h++) {
      const pixels = new Uint32Array(10 * 10)
      paint(pixels, 10, 10, 'ellipse', { x: 0, y: 0 }, { x: w - 1, y: h - 1 }, 1, 'off')
      for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) {
        const on = pixels[y * 10 + x]
        if (x >= w || y >= h) expect(on).toBe(0)
        else {
          expect(pixels[y * 10 + w - 1 - x]).toBe(on)
          expect(pixels[(h - 1 - y) * 10 + x]).toBe(on)
        }
      }
    }
  })
})

describe('project history', () => {
  it('finds the same layer on either side of undoing a reorder', () => {
    const project = newProject('Sketch', 8, 8)
    const upper = newLayer(8, 8, 'Upper')
    project.layers.push(upper)
    const reordered = push(history(project), { ...project, layers: project.layers.slice().reverse() })
    expect(activeLayerIndex(reordered.current.layers, upper.id)).toBe(0)
    expect(activeLayerIndex(undo(reordered).current.layers, upper.id)).toBe(1)
    expect(activeLayerIndex([project.layers[0]], upper.id)).toBe(0)
  })

  it('keeps default names unique when a lower layer has been deleted', () => {
    const project = newProject('Sketch', 8, 8)
    const top = newLayer(8, 8, 'Layer 3')
    expect(nextLayerName([...project.layers, top])).toBe('Layer 4')
  })

  it('previews opacity without changing history and undoes a committed change', () => {
    const project = newProject('Sketch', 8, 8)
    const layer = project.layers[0]
    const state = history(project)
    const preview = patchLayer(project, layer.id, { opacity: .74 })
    expect(preview.layers[0].opacity).toBe(.74)
    expect(state.current.layers[0].opacity).toBe(1)
    const changed = push(state, patchLayer(project, layer.id, { opacity: .5 }))
    expect(undo(changed).current.layers[0].opacity).toBe(1)
    expect(redo(undo(changed)).current.layers[0].opacity).toBe(.5)
    expect(patchLayer(project, layer.id, { opacity: 1 })).toBe(project)
  })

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
