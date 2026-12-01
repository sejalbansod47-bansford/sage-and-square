import { GIFEncoder, applyPalette, quantize } from 'gifenc'
import { blank, clamp, composite, frameCount, fromHex, newLayer, newProject, playbackFrames, rgba, scaleRaster, spriteSheet, type Project, type Raster } from './art'

export function createCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

export function drawRaster(canvas: HTMLCanvasElement, raster: Raster) {
  if (canvas.width !== raster.width) canvas.width = raster.width
  if (canvas.height !== raster.height) canvas.height = raster.height
  const context = canvas.getContext('2d')!
  const image = context.createImageData(raster.width, raster.height)
  raster.pixels.forEach((color, i) => {
    image.data.set([color & 255, color >>> 8 & 255, color >>> 16 & 255, color >>> 24], i * 4)
  })
  context.putImageData(image, 0, 0)
}

function rasterCanvas(raster: Raster) {
  const canvas = createCanvas(raster.width, raster.height)
  drawRaster(canvas, raster)
  return canvas
}

export function pngData(raster: Raster): string {
  const data = rasterCanvas(raster).toDataURL('image/png')
  if (!data.startsWith('data:image/png;')) throw new Error('Image is too large to export. Try a smaller scale or fewer frames.')
  return data
}

export function bytesFromData(data: string) {
  return Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), c => c.charCodeAt(0))
}

export function exportPNG(project: Project, frame: number, scale: number) {
  return pngData(scaleRaster(composite(project, frame), scale))
}

export function exportSheet(project: Project, scale: number) {
  const frames = Array.from({ length: frameCount(project) }, (_, i) => composite(project, i))
  const columns = Math.min(frames.length, Math.ceil(Math.sqrt(frames.length * project.height / project.width)))
  if (project.width * columns * scale * project.height * Math.ceil(frames.length / columns) * scale > 16_777_216) {
    throw new Error('Sprite sheet is too large. Try a smaller export scale.')
  }
  return pngData(scaleRaster(spriteSheet(frames, columns), scale))
}

export function exportGIF(project: Project) {
  const encoder = GIFEncoder()
  for (const frame of playbackFrames(project)) {
    const { pixels, width, height } = composite(project, frame)
    const rgb = new Uint8Array(pixels.length * 4)
    pixels.forEach((color, i) => rgb.set([color & 255, color >>> 8 & 255, color >>> 16 & 255, 255], i * 4))
    const palette = quantize(rgb, 255)
    const indexed = applyPalette(rgb, palette)
    const transparentIndex = palette.length
    palette.push([0, 0, 0])
    pixels.forEach((color, i) => { if ((color >>> 24) < 128) indexed[i] = transparentIndex })
    encoder.writeFrame(indexed, width, height, { palette, transparent: true, transparentIndex, delay: 1000 / project.fps, repeat: 0, dispose: 2 })
  }
  encoder.finish()
  return encoder.bytes()
}

type PNGDecoder = (data: string) => Promise<Raster>
export const decodePNG: PNGDecoder = async data => {
  if (!/^data:image\/png;base64,/i.test(data)) throw new Error('Only embedded PNG images are supported in Piskel files.')
  const image = new Image()
  image.src = data
  await image.decode()
  const canvas = createCanvas(image.naturalWidth, image.naturalHeight), context = canvas.getContext('2d')!
  context.drawImage(image, 0, 0)
  const bytes = context.getImageData(0, 0, canvas.width, canvas.height).data
  const pixels = blank(canvas.width, canvas.height)
  for (let i = 0; i < pixels.length; i++) pixels[i] = rgba(bytes[i * 4], bytes[i * 4 + 1], bytes[i * 4 + 2], bytes[i * 4 + 3])
  return { pixels, width: canvas.width, height: canvas.height }
}

export function exportPiskel(project: Project, encode = pngData): string {
  const { name, description, width, height, fps, hiddenFrames } = project
  return JSON.stringify({
    modelVersion: 2,
    piskel: {
      name, description, width, height, fps, hiddenFrames,
      layers: project.layers.map(layer => JSON.stringify({
        name: layer.name,
        opacity: layer.visible ? layer.opacity : 0,
        sageVisible: layer.visible,
        sageOpacity: layer.opacity,
        frameCount: layer.cels.length,
        chunks: Array.from({ length: Math.ceil(layer.cels.length / 16) }, (_, chunkIndex) => {
          const start = chunkIndex * 16, frames = layer.cels.slice(start, start + 16).map(pixels => ({ width, height, pixels }))
          return { layout: frames.map((_, i) => [start + i]), base64PNG: encode(spriteSheet(frames)) }
        }),
      })),
    },
  })
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Piskel document.')
  return value as Record<string, unknown>
}

function parse(value: unknown): unknown { return typeof value === 'string' ? JSON.parse(value) : value }
function natural(value: unknown, min: number, max: number): value is number { return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max }

function legacyFrame(value: unknown, width: number, height: number) {
  const columns = parse(value)
  if (!Array.isArray(columns) || columns.length !== width || !columns.every(column => Array.isArray(column) && column.length === height)) throw new Error('Invalid legacy Piskel frame.')
  const pixels = blank(width, height)
  columns.forEach((column, x) => column.forEach((color: unknown, y: number) => {
    pixels[y * width + x] = typeof color === 'string' ? fromHex(color) : typeof color === 'number' ? color : 0
  }))
  return pixels
}

export async function importPiskel(text: string, decode: PNGDecoder = decodePNG): Promise<Project> {
  const value: unknown = JSON.parse(text)
  if (Array.isArray(value)) {
    const first = parse(value[0])
    if (!Array.isArray(first) || !Array.isArray(first[0]) || !natural(first.length, 1, 256) || !natural(first[0].length, 1, 256)) throw new Error('Invalid legacy Piskel dimensions.')
    const project = newProject('Imported Piskel', first.length, first[0].length)
    project.layers[0].cels = value.map(frame => legacyFrame(frame, project.width, project.height))
    return project
  }
  const root = record(value), file = record(root.piskel)
  const { width, height } = file
  if (!natural(width, 1, 256) || !natural(height, 1, 256)) throw new Error('Piskel dimensions must be 1–256 pixels.')
  if (!Array.isArray(file.layers) || !file.layers.length || ![1, 2].includes(Number(root.modelVersion))) throw new Error('Unsupported Piskel format.')
  const project = newProject(typeof file.name === 'string' && file.name.trim() ? file.name : 'Imported Piskel', width, height)
  project.description = typeof file.description === 'string' ? file.description : ''
  project.fps = typeof file.fps === 'number' ? clamp(file.fps || 1, 1, 60) : 12
  project.layers = []
  for (const rawLayer of file.layers) {
    const data = record(parse(rawLayer))
    const layer = newLayer(width, height, typeof data.name === 'string' ? data.name : 'Layer')
    if (root.modelVersion === 1 && Array.isArray(data.frames) && data.frames.length) {
      layer.cels = data.frames.map(frame => legacyFrame(frame, width, height))
    } else {
      const count = data.frameCount
      if (!natural(count, 1, Math.floor(16_777_216 / (width * height)))) throw new Error('Piskel file contains too many pixels in a layer.')
      const chunks = Array.isArray(data.chunks) ? data.chunks : [{ base64PNG: data.base64PNG, layout: Array.from({ length: count }, (_, i) => [i]) }]
      const cels: Uint32Array[] = []
      for (const value of chunks) {
        const chunk = record(value), layout = chunk.layout
        if (typeof chunk.base64PNG !== 'string' || !Array.isArray(layout) || !layout.length || !Array.isArray(layout[0]) || !layout[0].length) throw new Error('Invalid Piskel image layout.')
        const image = await decode(chunk.base64PNG)
        const rows = layout[0].length
        if (image.width !== width * layout.length || image.height !== height * rows) throw new Error('Piskel image dimensions do not match its frame layout.')
        layout.forEach((column, x) => {
          if (!Array.isArray(column) || column.length !== rows) throw new Error('Invalid Piskel layout column.')
          column.forEach((index, y) => {
            if (!natural(index, 0, count - 1) || cels[index]) throw new Error('Invalid Piskel frame index.')
            const pixels = blank(width, height)
            for (let py = 0; py < height; py++) {
              const start = (y * height + py) * image.width + x * width
              pixels.set(image.pixels.subarray(start, start + width), py * width)
            }
            cels[index] = pixels
          })
        })
      }
      if (cels.filter(Boolean).length !== count) throw new Error('A frame is missing from the Piskel file.')
      layer.cels = cels
    }
    layer.visible = data.sageVisible !== false
    const opacity = data.sageOpacity ?? data.opacity
    layer.opacity = typeof opacity === 'number' ? clamp(opacity, 0, 1) : 1
    if (project.layers.length && layer.cels.length !== frameCount(project)) throw new Error('Piskel layers must have equal frame counts.')
    project.layers.push(layer)
  }
  project.hiddenFrames = Array.isArray(file.hiddenFrames) ? file.hiddenFrames.filter(i => natural(i, 0, frameCount(project) - 1)) : []
  return project
}

export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'pixel-art'

export function download(data: Blob, filename: string) {
  const url = URL.createObjectURL(data), anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
