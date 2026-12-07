import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { clamp, composite, contains, inside, moveSelection, paint, rectBetween, type Point, type Project, type Raster, type Rect, type Tool } from './art'
import { drawRaster } from './formats'
import { CanvasTouches } from './touches'

type View = { zoom: number; x: number; y: number }
type Stroke = { id: number; start: Point; last: Point; base: Uint32Array; pixels: Uint32Array; color: number; rect?: Rect }
type Props = {
  project: Project; layer: number; frame: number; tool: Tool; color: number; secondary: number
  mirror: Parameters<typeof paint>[7]; pressure: boolean; grid: boolean; onion: boolean
  undo: () => void; redo: () => void; commit: (pixels: Uint32Array) => void
  pick: (color: number, secondary: boolean) => void; drawn: (color: number) => void
}

export function PixelCanvas({ className, raster }: { className?: string; raster: Raster }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => { drawRaster(canvas.current!, raster) }, [raster])
  return <canvas className={className} ref={canvas} aria-hidden="true" />
}

const fit: View = { zoom: 1, x: 0, y: 0 }

export function Surface(props: Props) {
  const { project, layer, frame, tool, color, secondary, mirror, pressure, grid, onion } = props
  const { width, height } = project
  const layerId = project.layers[layer].id
  const viewport = useRef<HTMLDivElement>(null)
  const scene = useRef<HTMLDivElement>(null)
  const stroke = useRef<Stroke | null>(null)
  const pen = useRef<number | null>(null)
  const [touches] = useState(() => new CanvasTouches())
  const transform = useRef<View>(fit)
  const [view, setView] = useState<View>(fit)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [draft, setDraft] = useState<Uint32Array>()
  const [selection, setSelection] = useState<Rect>()
  const [hover, setHover] = useState<Point>()
  const committed = useRef<Uint32Array>(undefined)
  const cel = project.layers[layer].cels[frame]
  const scale = Math.max(0.1, Math.min((size.width - 46) / width, (size.height - 46) / height)) * view.zoom

  useLayoutEffect(() => {
    const el = viewport.current!
    const observer = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    stroke.current = null
    setDraft(undefined)
    setSelection(undefined)
  }, [layer, layerId, frame, tool])

  useEffect(() => {
    if (cel !== committed.current) setSelection(undefined)
    committed.current = undefined
  }, [cel])

  function commit(pixels: Uint32Array) {
    committed.current = pixels
    props.commit(pixels)
  }

  function setTransform(next: View) { transform.current = next; setView(next) }

  function zoomAt(factor: number, x = size.width / 2, y = size.height / 2, dx = 0, dy = 0) {
    const current = transform.current, zoom = clamp(current.zoom * factor, 0.4, 12), ratio = zoom / current.zoom
    const px = x - size.width / 2, py = y - size.height / 2
    setTransform({ zoom, x: px - (px - current.x) * ratio + dx, y: py - (py - current.y) * ratio + dy })
  }

  function position(clientX: number, clientY: number, bounded: boolean) {
    const bounds = scene.current!.getBoundingClientRect()
    const x = Math.floor((clientX - bounds.left) * width / bounds.width), y = Math.floor((clientY - bounds.top) * height / bounds.height)
    return bounded ? { x: clamp(x, 0, width - 1), y: clamp(y, 0, height - 1) } : { x, y }
  }

  function updateStroke(event: PointerEvent<HTMLDivElement>, current: Stroke) {
    const next = position(event.clientX, event.clientY, tool === 'selection')
    if (tool === 'selection') {
      if (current.rect) {
        const dx = next.x - current.start.x, dy = next.y - current.start.y
        current.pixels = moveSelection(current.base, width, height, current.rect, dx, dy)
        setDraft(current.pixels)
        setSelection({ ...current.rect, x: current.rect.x + dx, y: current.rect.y + dy })
      } else setSelection(rectBetween(current.start, next))
    } else {
      const free = tool === 'pen' || tool === 'eraser'
      const brush = pressure && event.pointerType === 'pen' && free ? clamp(Math.ceil((event.pressure || 0) * 4), 1, 4) : 1
      if (!free) current.pixels = current.base.slice()
      paint(current.pixels, width, height, tool, free ? current.last : current.start, next, current.color, mirror, brush)
      setDraft(current.pixels.slice())
    }
    current.last = next
  }

  function down(event: PointerEvent<HTMLDivElement>) {
    const { pointerId, pointerType, clientX, clientY } = event
    if (pointerType === 'touch') {
      if (!stroke.current && pen.current === null
        && touches.down(pointerId, { x: clientX, y: clientY }, event.width, event.height, performance.now())) {
        setHover(undefined)
        event.currentTarget.setPointerCapture(pointerId)
      }
      return
    }
    if (stroke.current || pen.current !== null || !(event.button === 0 || event.button === 2)) return
    if (pointerType === 'pen') {
      pen.current = pointerId
      touches.reset()
      event.currentTarget.setPointerCapture(pointerId)
    }
    const start = position(clientX, clientY, false)
    if (!inside(start, width, height)) return
    touches.reset()
    event.preventDefault()
    const isRight = event.button === 2, used = isRight ? secondary : color
    if (tool === 'eyedropper') {
      const sampled = composite(project, frame).pixels[start.y * width + start.x]
      if (sampled >>> 24) props.pick(sampled, isRight)
      return
    }
    if (!project.layers[layer].visible && tool !== 'selection') return
    const base = project.layers[layer].cels[frame]
    if (tool === 'fill') {
      const pixels = base.slice()
      paint(pixels, width, height, tool, start, start, used, mirror)
      commit(pixels)
      props.drawn(used)
      return
    }
    const rect = selection && contains(selection, start) && project.layers[layer].visible ? selection : undefined
    const current = stroke.current = { id: pointerId, start, last: start, base, pixels: base.slice(), rect, color: used }
    if (pointerType !== 'pen') event.currentTarget.setPointerCapture(pointerId)
    updateStroke(event, current)
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const { pointerId, clientX, clientY, pointerType } = event
    if (pointerType === 'touch') {
      const change = touches.move(pointerId, { x: clientX, y: clientY })
      if (change) {
        const { previous, next } = change, bounds = viewport.current!.getBoundingClientRect()
        zoomAt(next.distance / Math.max(previous.distance, 1), previous.x - bounds.left, previous.y - bounds.top, next.x - previous.x, next.y - previous.y)
      }
      return
    }
    const p = position(clientX, clientY, false)
    setHover(inside(p, width, height) ? p : undefined)
    if (stroke.current?.id === pointerId) updateStroke(event, stroke.current)
  }

  function end(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const { pointerId } = event
    if (pen.current === pointerId) pen.current = null
    const action = touches.up(pointerId, { x: event.clientX, y: event.clientY }, cancelled, performance.now())
    if (action) props[action]()
    const current = stroke.current
    if (current?.id !== pointerId) return
    if (!cancelled) {
      if (event.clientX !== 0 || event.clientY !== 0) updateStroke(event, current)
      if (tool !== 'selection' || current.rect) commit(current.pixels)
      if (tool !== 'selection' && tool !== 'eraser') props.drawn(current.color)
    } else if (tool === 'selection') setSelection(current.rect)
    stroke.current = null
    setDraft(undefined)
  }

  useEffect(() => {
    const el = viewport.current!
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      const bounds = el.getBoundingClientRect()
      zoomAt(Math.exp(-event.deltaY / 300), event.clientX - bounds.left, event.clientY - bounds.top)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [size])

  return <section className="surface-panel" aria-label="Drawing area">
    <div className="surface" data-testid="drawing-surface" role="application" aria-label="Pixel canvas — use Pencil or mouse to draw" ref={viewport}
      onContextMenu={event => event.preventDefault()} onPointerDown={down} onPointerMove={move}
      onPointerUp={event => end(event)} onPointerCancel={event => end(event, true)} onLostPointerCapture={event => end(event, true)}
      onPointerLeave={() => setHover(undefined)}>
      <div className="scene" ref={scene} style={{ width: width * scale, height: height * scale, left: size.width / 2 + view.x, top: size.height / 2 + view.y }}>
        {onion && frame > 0 && <PixelCanvas className="onion" raster={composite(project, frame - 1)} />}
        <PixelCanvas raster={composite(project, frame, draft ? { pixels: draft, layer } : undefined)} />
        {grid && scale >= 6 && <div className="pixel-grid" style={{ backgroundSize: scale + 'px ' + scale + 'px' }} />}
        {selection && <div className="selection" style={{ left: selection.x * scale, top: selection.y * scale, width: selection.width * scale, height: selection.height * scale }} />}
        {hover && <div className="hover-pixel" style={{ left: hover.x * scale, top: hover.y * scale, width: scale, height: scale }} />}
      </div>
    </div>
    <div className="zoom-bar">
      <span>{width} × {height} px</span>
      <div className="row">
        <button onClick={() => zoomAt(0.8)} aria-label="Zoom out">−</button>
        <button onClick={() => setTransform(fit)} title="Reset canvas view">{Math.round(view.zoom * 100)}%</button>
        <button onClick={() => zoomAt(1.25)} aria-label="Zoom in">+</button>
      </div>
    </div>
  </section>
}
