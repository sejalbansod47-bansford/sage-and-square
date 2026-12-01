import sharp from 'sharp'
import { expect, it } from 'vitest'
import { frameEdit, newProject, rgba, type Raster } from './art'
import { exportGIF, exportPiskel, importPiskel } from './formats'

it('exports a looping GIF with the expected frame count, dimensions, and transparency', async () => {
  let project = newProject('Animation', 8, 8)
  project = frameEdit(project, 0, 'add')
  project.fps = 10
  project.layers[0].cels[0][0] = rgba(160, 20, 30)
  project.layers[0].cels[1][1] = rgba(5, 70, 40)
  const gif = exportGIF(project)
  const image = sharp(gif, { animated: true })
  expect(await image.metadata()).toMatchObject({ format: 'gif', width: 8, pageHeight: 8, pages: 2, delay: [100, 100], loop: 0, hasAlpha: true })
  const { data } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  expect([...data.subarray(0, 4)]).toEqual([160, 20, 30, 255])
  expect(data[7]).toBe(0)
  expect(data[8 * 8 * 4 + 3]).toBe(0)
  expect([...data.subarray(8 * 8 * 4 + 4, 8 * 8 * 4 + 8)]).toEqual([5, 70, 40, 255])
})

it('reads a column-major Piskel v2 chunk and preserves frame order and opacity on round-trip', async () => {
  const pixels = Uint32Array.of(rgba(1, 2, 3), rgba(4, 5, 6), rgba(7, 8, 9), rgba(10, 11, 12))
  const text = JSON.stringify({
    modelVersion: 2,
    piskel: { name: 'Piskel sample', width: 1, height: 1, fps: 24, hiddenFrames: [2], layers: [
      JSON.stringify({ name: 'Piskel layer', opacity: 0.4, frameCount: 4, chunks: [{ base64PNG: 'mock-png', layout: [[1, 0], [3, 2]] }] }),
    ] },
  })
  const imported = await importPiskel(text, async () => ({ width: 2, height: 2, pixels }))
  const layer = imported.layers[0]
  expect(imported).toMatchObject({ name: 'Piskel sample', fps: 24, hiddenFrames: [2] })
  expect(layer.cels.map(cel => cel[0])).toEqual([pixels[2], pixels[0], pixels[3], pixels[1]])
  layer.visible = false
  const images: Raster[] = []
  const exported = exportPiskel(imported, raster => String(images.push(raster) - 1))
  const again = await importPiskel(exported, async data => images[Number(data)])
  expect(again.layers[0]).toMatchObject({ name: layer.name, opacity: 0.4, visible: false, cels: layer.cels })
})

it('rejects a Piskel v2 project with a missing frame', async () => {
  const text = JSON.stringify({ modelVersion: 2, piskel: { width: 8, height: 8, layers: [
    JSON.stringify({ frameCount: 2, chunks: [{ base64PNG: 'mock-png', layout: [[1]] }] }),
  ] } })
  await expect(importPiskel(text, async () => ({ width: 8, height: 8, pixels: new Uint32Array(64) }))).rejects.toThrow('A frame is missing')
})
