export type Point = { x: number; y: number }
export type Rect = { x: number; y: number; width: number; height: number }
export type Raster = { width: number; height: number; pixels: Uint32Array }
export type Layer = { id: string; name: string; visible: boolean; opacity: number; cels: Uint32Array[] }
export type Project = { id: string; name: string; description: string; width: number; height: number; fps: number; layers: Layer[]; hiddenFrames: number[] }
export type Tool = 'pen' | 'eraser' | 'fill' | 'line' | 'rectangle' | 'ellipse' | 'eyedropper' | 'selection'

export const rgba = (r: number, g: number, b: number, a = 255) => (r | g << 8 | b << 16 | a << 24) >>> 0
export const fromHex = (s: string) => {
  const hex = s.replace(/^#/, '')
  if (!/^(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex)) return 0
  const expanded = hex.length === 3 ? [...hex].map(c => c + c).join('') : hex
  return rgba(parseInt(expanded.slice(0, 2), 16), parseInt(expanded.slice(2, 4), 16), parseInt(expanded.slice(4, 6), 16), expanded.length === 8 ? parseInt(expanded.slice(6), 16) : 255)
}
export const hexColor = (color: number) => '#' + [color & 255, color >>> 8 & 255, color >>> 16 & 255].map(c => c.toString(16).padStart(2, '0')).join('')
export const blank = (width: number, height: number) => new Uint32Array(width * height)
export const frameCount = (project: Project) => project.layers[0].cels.length
export const inside = (p: Point, width: number, height: number) => p.x >= 0 && p.y >= 0 && p.x < width && p.y < height
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function newLayer(width: number, height: number, name: string, frames = 1): Layer {
  return { id: crypto.randomUUID(), name, visible: true, opacity: 1, cels: Array.from({ length: frames }, () => blank(width, height)) }
}

export function newProject(name: string, width = 32, height = 32): Project {
  return { id: crypto.randomUUID(), name, description: '', width, height, fps: 12, layers: [newLayer(width, height, 'Layer 1')], hiddenFrames: [] }
}

export function activeLayerIndex(layers: Layer[], id: string) {
  const index = layers.findIndex(layer => layer.id === id)
  return index === -1 ? layers.length - 1 : index
}

export function nextLayerName(layers: Layer[]) {
  const names = new Set(layers.map(layer => layer.name))
  let number = layers.length + 1
  while (names.has('Layer ' + number)) number++
  return 'Layer ' + number
}

export function patchLayer(project: Project, id: string, patch: Partial<Pick<Layer, 'name' | 'visible' | 'opacity'>>): Project {
  const index = project.layers.findIndex(layer => layer.id === id)
  if (index === -1) return project
  const layer = project.layers[index]
  const updated = { ...layer, ...patch }
  if (updated.name === layer.name && updated.visible === layer.visible && updated.opacity === layer.opacity) return project
  const layers = project.layers.slice()
  layers[index] = updated
  return { ...project, layers }
}

export function withCel(project: Project, layer: number, frame: number, pixels: Uint32Array): Project {
  if (pixels.every((color, i) => color === project.layers[layer].cels[frame][i])) return project
  return { ...project, layers: project.layers.map((item, i) => i === layer ? { ...item, cels: item.cels.map((cel, j) => j === frame ? pixels : cel) } : item) }
}

export function rectBetween(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x) + 1, height: Math.abs(a.y - b.y) + 1 }
}

export function contains(rect: Rect, p: Point) {
  return p.x >= rect.x && p.y >= rect.y && p.x < rect.x + rect.width && p.y < rect.y + rect.height
}

export function moveSelection(source: Uint32Array, width: number, height: number, rect: Rect, dx: number, dy: number) {
  const pixels = source.slice()
  for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) {
    if (inside({ x, y }, width, height)) pixels[y * width + x] = 0
  }
  for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) {
    if (!inside({ x, y }, width, height) || !inside({ x: x + dx, y: y + dy }, width, height)) continue
    const color = source[y * width + x]
    if (color >>> 24) pixels[(y + dy) * width + x + dx] = color
  }
  return pixels
}

export function floodFill(pixels: Uint32Array, width: number, height: number, p: Point, color: number) {
  if (!inside(p, width, height)) return
  const start = p.y * width + p.x, previous = pixels[start]
  if (color === previous) return
  const queue = [start]
  pixels[start] = color
  function visit(i: number) {
    if (pixels[i] !== previous) return
    pixels[i] = color
    queue.push(i)
  }
  for (let k = 0; k < queue.length; k++) {
    const i = queue[k], x = i % width
    if (x > 0) visit(i - 1)
    if (x + 1 < width) visit(i + 1)
    if (i >= width) visit(i - width)
    if (i + width < pixels.length) visit(i + width)
  }
}

function line(a: Point, b: Point, plot: (x: number, y: number) => void) {
  let { x, y } = a
  const dx = Math.abs(b.x - x), sx = x < b.x ? 1 : -1
  const dy = -Math.abs(b.y - y), sy = y < b.y ? 1 : -1
  let error = dx + dy
  while (true) {
    plot(x, y)
    if (x === b.x && y === b.y) return
    const next = 2 * error
    if (next >= dy) { error += dy; x += sx }
    if (next <= dx) { error += dx; y += sy }
  }
}

export function paint(pixels: Uint32Array, width: number, height: number, tool: Tool, a: Point, b: Point, color: number, mirror: 'off' | 'horizontal' | 'vertical' | 'both', size = 1) {
  const horizontal = mirror === 'horizontal' || mirror === 'both', vertical = mirror === 'vertical' || mirror === 'both'
  const xs = (x: number) => horizontal ? [x, width - 1 - x] : [x]
  const ys = (y: number) => vertical ? [y, height - 1 - y] : [y]
  if (tool === 'fill') {
    const original = pixels.slice()
    for (const x of xs(b.x)) for (const y of ys(b.y)) {
      const start = y * width + x
      if (pixels[start] === original[start]) floodFill(pixels, width, height, { x, y }, color)
    }
    return
  }
  const plot = (x: number, y: number) => {
    for (let oy = 0; oy < size; oy++) for (let ox = 0; ox < size; ox++) {
      for (const sx of xs(x + ox - Math.floor(size / 2))) for (const sy of ys(y + oy - Math.floor(size / 2))) {
        if (inside({ x: sx, y: sy }, width, height)) pixels[sy * width + sx] = tool === 'eraser' ? 0 : color
      }
    }
  }
  const bounds = rectBetween(a, b)
  const right = bounds.x + bounds.width - 1, bottom = bounds.y + bounds.height - 1
  if (tool === 'rectangle') {
    for (let x = bounds.x; x <= right; x++) { plot(x, bounds.y); plot(x, bottom) }
    for (let y = bounds.y + 1; y < bottom; y++) { plot(bounds.x, y); plot(right, y) }
  } else if (tool === 'ellipse' && bounds.width > 1 && bounds.height > 1) {
    const rx = (bounds.width - 1) / 2, ry = (bounds.height - 1) / 2
    const cx = bounds.x + rx, cy = bounds.y + ry
    for (let x = bounds.x; x <= right; x++) {
      const top = Math.round(cy - ry * Math.sqrt(Math.max(0, 1 - ((x - cx) / rx) ** 2)))
      plot(x, top); plot(x, bounds.y + bottom - top)
    }
    for (let y = bounds.y; y <= bottom; y++) {
      const left = Math.round(cx - rx * Math.sqrt(Math.max(0, 1 - ((y - cy) / ry) ** 2)))
      plot(left, y); plot(bounds.x + right - left, y)
    }
  } else line(a, b, plot)
}

function over(bottom: number, top: number, opacity: number) {
  const a = (top >>> 24) / 255 * opacity
  if (!a) return bottom
  const remaining = (bottom >>> 24) / 255 * (1 - a)
  const sum = a + remaining
  const channel = (shift: number) => Math.round(((top >>> shift & 255) * a + (bottom >>> shift & 255) * remaining) / sum)
  return rgba(channel(0), channel(8), channel(16), Math.round(sum * 255))
}

export function composite(project: Project, frame: number, draft?: { layer: number; pixels: Uint32Array }): Raster {
  const { width, height } = project, pixels = blank(width, height)
  project.layers.forEach((layer, index) => {
    if (!layer.visible) return
    const cel = draft?.layer === index ? draft.pixels : layer.cels[frame]
    for (let i = 0; i < pixels.length; i++) pixels[i] = over(pixels[i], cel[i], layer.opacity)
  })
  return { width, height, pixels }
}

export function spriteSheet(frames: Raster[], columns = frames.length): Raster {
  const fw = frames[0].width, fh = frames[0].height
  const width = fw * columns, height = fh * Math.ceil(frames.length / columns)
  const pixels = blank(width, height)
  frames.forEach((frame, i) => {
    for (let y = 0; y < fh; y++) pixels.set(frame.pixels.subarray(y * fw, (y + 1) * fw), (Math.floor(i / columns) * fh + y) * width + i % columns * fw)
  })
  return { width, height, pixels }
}

export function scaleRaster(raster: Raster, scale: number): Raster {
  const width = raster.width * scale, height = raster.height * scale, pixels = blank(width, height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels[y * width + x] = raster.pixels[Math.floor(y / scale) * raster.width + Math.floor(x / scale)]
  return { width, height, pixels }
}

export function playbackFrames(project: Project) {
  const frames = Array.from({ length: frameCount(project) }, (_, i) => i).filter(i => !project.hiddenFrames.includes(i))
  return frames.length ? frames : [0]
}

export function frameEdit(project: Project, index: number, action: 'add' | 'duplicate' | 'delete' | 'left' | 'right'): Project {
  const count = frameCount(project), to = index + (action === 'left' ? -1 : 1)
  if ((action === 'delete' && count === 1) || ((action === 'left' || action === 'right') && (to < 0 || to >= count))) return project
  const order = Array.from({ length: count }, (_, i) => i)
  if (action === 'add' || action === 'duplicate') order.splice(index + 1, 0, action === 'duplicate' ? index : -1)
  else if (action === 'delete') order.splice(index, 1)
  else [order[index], order[to]] = [order[to], order[index]]
  return {
    ...project,
    layers: project.layers.map(layer => ({ ...layer, cels: order.map(i => layer.cels[i] ?? blank(project.width, project.height)) })),
    hiddenFrames: order.flatMap((original, i) => project.hiddenFrames.includes(original) ? [i] : []),
  }
}

export type History<T> = { past: T[]; current: T; future: T[] }
export function history<T>(current: T): History<T> { return { past: [], current, future: [] } }
export function push<T>(state: History<T>, current: T): History<T> {
  return state.current === current ? state : { past: [...state.past.slice(-49), state.current], current, future: [] }
}
export function undo<T>(state: History<T>): History<T> {
  return state.past.length ? { past: state.past.slice(0, -1), current: state.past.at(-1)!, future: [state.current, ...state.future] } : state
}
export function redo<T>(state: History<T>): History<T> {
  return state.future.length ? { past: [...state.past, state.current], current: state.future[0], future: state.future.slice(1) } : state
}
