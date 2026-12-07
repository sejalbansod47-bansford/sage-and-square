import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { activeLayerIndex, clamp, composite, frameCount, frameEdit, fromHex, hexColor, history, newLayer, nextLayerName, patchLayer, playbackFrames, push, redo, undo, withCel, type History, type Project, type Tool } from './art'
import { bytesFromData, download, exportGIF, exportPiskel, exportPNG, exportSheet, slug } from './formats'
import { findPaletteForEdit, parsePalette, type Palette } from './palettes'
import { readLocal, writeLocal } from './storage'
import { PixelCanvas, Surface } from './Surface'

const tools: { id: Tool; icon: string; label: string }[] = [
  { id: 'pen', icon: '✎', label: 'Pen' }, { id: 'eraser', icon: '◇', label: 'Eraser' },
  { id: 'fill', icon: '◩', label: 'Fill' }, { id: 'line', icon: '╱', label: 'Line' },
  { id: 'rectangle', icon: '□', label: 'Rectangle' }, { id: 'ellipse', icon: '○', label: 'Ellipse' },
  { id: 'eyedropper', icon: '♢', label: 'Eyedropper' }, { id: 'selection', icon: '⬚', label: 'Select / move' },
]
const swatches = ['#24372d', '#f4f5ee', '#8fb18a', '#c6d6ac', '#e9bc77', '#d07a75', '#ac5471', '#626998', '#7ea9bc', '#406b92', '#614735', '#262235']
const starter = { name: 'Sage studio', colors: swatches }

export function fpsFromInput(input: string, fallback: number) {
  const value = Number(input)
  return input.trim() && Number.isFinite(value) ? clamp(Math.round(value), 1, 60) : fallback
}

type EditorTimeline = History<Project> & { fpsEntry?: { input: string; base: History<Project> } }

export function editFps(state: EditorTimeline, input: string): EditorTimeline {
  const base = state.fpsEntry?.base ?? state
  const fps = fpsFromInput(input, base.current.fps)
  const next = fps === base.current.fps ? base : push(base, state.current.fps === fps ? state.current : { ...base.current, fps })
  return { ...next, fpsEntry: { input, base } }
}

function AnimationPreview({ project, pausedFrame, onPauseFrame }: { project: Project; pausedFrame: number; onPauseFrame: (frame: number) => void }) {
  const [playing, setPlaying] = useState(true)
  const [index, setIndex] = useState(0)
  const frames = playbackFrames(project)
  const playingFrame = frames[index % frames.length]
  useEffect(() => {
    if (!playing || frames.length < 2) return
    const timer = setInterval(() => setIndex(i => (i + 1) % frames.length), 1000 / project.fps)
    return () => clearInterval(timer)
  }, [playing, frames.length, project.fps])
  return <div className="preview-panel">
    <div className="section-title"><h2>Preview</h2><button onClick={() => {
      if (playing) onPauseFrame(playingFrame)
      setPlaying(!playing)
    }}>{playing ? 'Pause' : 'Play'}</button></div>
    <div className="preview-image checker"><PixelCanvas raster={composite(project, playing ? playingFrame : Math.min(pausedFrame, frameCount(project) - 1))} /></div>
  </div>
}

type Props = { initial: Project; onChange: (project: Project) => void; error: (message: string) => void }
export function Editor({ initial, onChange, error }: Props) {
  const [timeline, setTimeline] = useState<EditorTimeline>(() => history(initial))
  const project = timeline.current
  const [layerChoice, setLayerChoice] = useState(() => initial.layers[0].id)
  const [frameChoice, setFrameChoice] = useState(0)
  const [pausedFrame, setPausedFrame] = useState(0)
  const layer = activeLayerIndex(project.layers, layerChoice), frame = Math.min(frameChoice, frameCount(project) - 1)
  const selectedFrame = useRef<HTMLButtonElement>(null)
  const selectedLayer = project.layers[layer]
  const opacityInput = useRef<HTMLInputElement>(null)
  const [opacityPreview, setOpacityPreview] = useState<{ id: string; value: number }>()
  const displayProject = opacityPreview?.id === selectedLayer.id ? patchLayer(project, selectedLayer.id, { opacity: opacityPreview.value }) : project
  const [tool, setTool] = useState<Tool>('pen')
  const [primary, setPrimary] = useState(fromHex(swatches[0]))
  const [secondary, setSecondary] = useState(fromHex(swatches[1]))
  const [useSecondary, setUseSecondary] = useState(false)
  const [recent, setRecent] = useState<number[]>([])
  const [palettes, setPalettes] = useState<Palette[]>(() => readLocal('palettes', [starter]))
  const [paletteIndex, setPaletteIndex] = useState(0)
  const palette = palettes[paletteIndex] ?? starter
  const [paletteName, setPaletteName] = useState('')
  const [paletteError, setPaletteError] = useState('')
  const [mirror, setMirror] = useState<'off' | 'horizontal' | 'vertical' | 'both'>('off')
  const [pressure, setPressure] = useState(false)
  const [grid, setGrid] = useState(true)
  const [onion, setOnion] = useState(false)
  const [scale, setScale] = useState(4)
  const [exportType, setExportType] = useState('png')
  const [name, setName] = useState(project.name)
  const [layerName, setLayerName] = useState(selectedLayer.name)

  useLayoutEffect(() => { onChange(project) }, [project, onChange])
  useLayoutEffect(() => {
    const button = selectedFrame.current, list = button?.parentElement
    if (!button || !list) return
    const item = button.getBoundingClientRect(), strip = list.getBoundingClientRect()
    if (item.left < strip.left) list.scrollLeft += Math.floor(item.left - strip.left)
    if (item.right > strip.right) list.scrollLeft += Math.ceil(item.right - strip.right)
  }, [frame])
  useEffect(() => { setName(project.name) }, [project.name])
  useEffect(() => { setLayerName(selectedLayer.name) }, [selectedLayer.id, selectedLayer.name])
  useLayoutEffect(() => {
    const input = opacityInput.current!
    input.value = String(Math.round(selectedLayer.opacity * 100))
    const commit = () => {
      const opacity = Number(input.value) / 100
      setOpacityPreview(undefined)
      setTimeline(state => push(state, patchLayer(state.current, selectedLayer.id, { opacity })))
    }
    input.addEventListener('change', commit)
    return () => input.removeEventListener('change', commit)
  }, [selectedLayer.id, selectedLayer.opacity])

  const change = (edit: (item: Project) => Project) => setTimeline(state => push(state, edit(state.current)))
  const doUndo = () => setTimeline(undo)
  const doRedo = () => setTimeline(redo)
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !['z', 'y'].includes(event.key.toLowerCase()) || (event.target instanceof HTMLElement && event.target.matches('input, select, textarea, [contenteditable]'))) return
      event.preventDefault()
      if (event.shiftKey || event.key.toLowerCase() === 'y') doRedo()
      else doUndo()
    }
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  function choose(color: number, isSecondary = useSecondary) {
    if (isSecondary) setSecondary(color)
    else setPrimary(color)
  }

  function record(color: number) { setRecent(previous => [color, ...previous.filter(c => c !== color)].slice(0, 8)) }

  function savePalettes(updated: Palette[], index: number) {
    try { writeLocal('palettes', updated); setPalettes(updated); setPaletteIndex(index); setPaletteName(''); setPaletteError('') }
    catch { setPaletteError('This browser could not save your palette.') }
  }

  function addPalette(next: Palette) {
    const latest = readLocal('palettes', [starter])
    savePalettes([...latest, next], latest.length)
  }

  function editPalette(name?: string) {
    const latest = readLocal('palettes', [starter])
    const index = findPaletteForEdit(palettes, paletteIndex, latest)
    if (index === -1) {
      setPalettes(latest)
      setPaletteIndex(0)
      setPaletteName('')
      setPaletteError('Palettes changed in another tab. Select a palette and try again.')
      return
    }
    if (name === undefined) savePalettes(latest.filter((_, i) => i !== index), 0)
    else savePalettes(latest.map((item, i) => i === index ? { ...item, name } : item), index)
  }

  function addLayer() {
    const added = newLayer(project.width, project.height, nextLayerName(project.layers), frameCount(project))
    change(current => ({ ...current, layers: [...current.layers, added] }))
    setLayerChoice(added.id)
  }
  function orderLayer(offset: number) {
    const next = layer + offset
    if (next < 0 || next >= project.layers.length) return
    change(current => {
      const layers = current.layers.slice()
      ;[layers[layer], layers[next]] = [layers[next], layers[layer]]
      return { ...current, layers }
    })
    setLayerChoice(selectedLayer.id)
  }
  function selectFrame(index: number) {
    setFrameChoice(index)
    setPausedFrame(index)
  }
  function editFrame(action: Parameters<typeof frameEdit>[2]) {
    change(current => frameEdit(current, frame, action))
    if (action === 'add' || action === 'duplicate') selectFrame(frame + 1)
    if (action === 'delete') selectFrame(Math.max(0, frame - 1))
    if (action === 'left' || action === 'right') selectFrame(clamp(frame + (action === 'left' ? -1 : 1), 0, frameCount(project) - 1))
  }
  function exportArt() {
    const base = slug(project.name)
    try {
      if (exportType === 'piskel') download(new Blob([exportPiskel(project)], { type: 'application/json' }), base + '.piskel')
      else if (exportType === 'gif') download(new Blob([exportGIF(project)], { type: 'image/gif' }), base + '.gif')
      else {
        const data = exportType === 'sheet' ? exportSheet(project, scale) : exportPNG(project, frame, scale)
        download(new Blob([bytesFromData(data)], { type: 'image/png' }), base + (exportType === 'sheet' ? '-sheet' : '') + '.png')
      }
    } catch (err) { error(err instanceof Error ? err.message : 'Could not export the project.') }
  }

  return <main className="editor">
    <div className="editor-header">
      <input className="project-name" aria-label="Project name" value={name} onChange={event => setName(event.target.value)}
        onBlur={() => { const next = name.trim() || project.name; setName(next); if (next !== project.name) change(current => ({ ...current, name: next })) }}
        onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
      <div className="row">
        <button disabled={!timeline.past.length} onClick={doUndo}>↶ Undo</button>
        <button disabled={!timeline.future.length} onClick={doRedo}>↷ Redo</button>
      </div>
    </div>
    <div className="workspace">
      <aside className="tools panel" aria-label="Drawing tools">
        <h2>Tools</h2>
        {tools.map(item => <button key={item.id} aria-pressed={tool === item.id} onClick={() => setTool(item.id)}><span aria-hidden="true">{item.icon}</span>{item.label}</button>)}
      </aside>
      <Surface project={displayProject} layer={layer} frame={frame} tool={tool} color={useSecondary ? secondary : primary} secondary={useSecondary ? primary : secondary}
        mirror={mirror} grid={grid} onion={onion} pressure={pressure} undo={doUndo} redo={doRedo}
        commit={pixels => change(current => withCel(current, layer, frame, pixels))}
        pick={(sample, alternate) => {
          const color = fromHex(hexColor(sample))
          choose(color, alternate ? !useSecondary : useSecondary)
          record(color)
        }} drawn={record} />
      <aside className="properties panel" aria-label="Editor settings">
        <section>
          <h2>Colors</h2>
          <div className="row color-inputs">
            <label><input type="color" value={hexColor(primary)} aria-label="Primary color" onChange={event => { choose(fromHex(event.target.value), false); setUseSecondary(false) }} /> Primary</label>
            <label><input type="color" value={hexColor(secondary)} aria-label="Secondary color" onChange={event => { choose(fromHex(event.target.value), true); setUseSecondary(true) }} /> Secondary</label>
          </div>
          <select aria-label="Drawing color slot" value={useSecondary ? 'secondary' : 'primary'} onChange={event => setUseSecondary(event.target.value === 'secondary')}><option value="primary">Draw with primary</option><option value="secondary">Draw with secondary</option></select>
          <select aria-label="Palette" value={paletteIndex} onChange={event => { setPaletteIndex(Number(event.target.value)); setPaletteName('') }}>
            {palettes.map((item, i) => <option key={i} value={i}>{item.name}</option>)}
          </select>
          <div className="swatches">{palette.colors.map((hex, i) => <button key={i} aria-label={'Palette color ' + hex} style={{ backgroundColor: hex }} onClick={() => choose(fromHex(hex))} />)}</div>
          {recent.length > 0 && <><small>Recent colors</small><div className="swatches">{recent.map(color => <button key={color} aria-label={'Recent color ' + hexColor(color)} style={{ backgroundColor: hexColor(color) }} onClick={() => choose(color)} />)}</div></>}
          <details><summary>Manage palettes</summary>
            <input placeholder="Palette name" aria-label="Palette name" value={paletteName} onChange={event => setPaletteName(event.target.value)} />
            <button onClick={() => {
              addPalette({ name: paletteName.trim() || 'My palette', colors: [...new Set([hexColor(primary), hexColor(secondary), ...recent.map(hexColor)])] })
            }}>Save current colors</button>
            <label className="file-button">Import palette<input type="file" accept=".gpl,.json" onChange={async event => {
              const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''
              if (!file) return
              try { addPalette(parsePalette(await file.text())) }
              catch (err) { setPaletteError(err instanceof Error ? err.message : 'Could not import palette.') }
            }} /></label>
            {paletteError && <small role="alert">{paletteError}</small>}
            <button onClick={() => download(new Blob([JSON.stringify(palette)], { type: 'application/json' }), slug(palette.name) + '.json')}>Export palette</button>
            <button disabled={paletteIndex === 0 || !paletteName.trim()} onClick={() => {
              editPalette(paletteName.trim())
            }}>Rename palette</button>
            <button disabled={paletteIndex === 0} onClick={() => {
              if (window.confirm('Delete the palette “' + palette.name + '”?')) editPalette()
            }}>Delete palette</button>
          </details>
        </section>
        <section>
          <div className="section-title"><h2>Layers</h2><button onClick={addLayer} aria-label="Add layer">+</button></div>
          <div className="layer-list">
            {project.layers.map((item, i) => <div className="layer-row" key={item.id}>
              <button aria-pressed={i === layer} onClick={() => setLayerChoice(item.id)}>{item.name}</button>
              <button aria-label={(item.visible ? 'Hide ' : 'Show ') + item.name} onClick={() => change(current => patchLayer(current, item.id, { visible: !item.visible }))}>{item.visible ? '◉' : '○'}</button>
            </div>).reverse()}
          </div>
          <input aria-label="Layer name" value={layerName} onChange={event => setLayerName(event.target.value)}
            onBlur={() => { const name = layerName.trim() || selectedLayer.name; setLayerName(name); if (name !== selectedLayer.name) change(current => patchLayer(current, selectedLayer.id, { name })) }}
            onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
          <label className="range">Opacity <input ref={opacityInput} type="range" min="0" max="100" defaultValue={Math.round(selectedLayer.opacity * 100)}
            onInput={event => {
              const percent = Number(event.currentTarget.value)
              setOpacityPreview(percent === Math.round(selectedLayer.opacity * 100) ? undefined : { id: selectedLayer.id, value: percent / 100 })
            }} /></label>
          {!selectedLayer.visible && <small>Show this layer to draw on it.</small>}
          <div className="row">
            <button aria-label="Move layer up" disabled={layer === project.layers.length - 1} onClick={() => orderLayer(1)}>↑</button>
            <button aria-label="Move layer down" disabled={layer === 0} onClick={() => orderLayer(-1)}>↓</button>
            <button disabled={project.layers.length === 1} onClick={() => {
              change(current => ({ ...current, layers: current.layers.filter(item => item.id !== selectedLayer.id) }))
              setLayerChoice(project.layers[layer === 0 ? 1 : layer - 1].id)
            }}>Delete layer</button>
          </div>
        </section>
        <section>
          <h2>Canvas options</h2>
          <label>Mirror <select value={mirror} onChange={event => setMirror(event.target.value as typeof mirror)}>
            <option value="off">Off</option><option value="horizontal">Left / right</option><option value="vertical">Top / bottom</option><option value="both">Both axes</option>
          </select></label>
          <label className="toggle"><input type="checkbox" checked={grid} onChange={event => setGrid(event.target.checked)} /> Pixel grid</label>
          <label className="toggle"><input type="checkbox" checked={pressure} onChange={event => setPressure(event.target.checked)} /> Pencil pressure</label>
        </section>
        <section>
          <h2>Export</h2>
          <select aria-label="Export format" value={exportType} onChange={event => setExportType(event.target.value)}>
            <option value="png">PNG (current frame)</option><option value="gif">Animated GIF</option><option value="sheet">Sprite sheet PNG</option><option value="piskel">Piskel source</option>
          </select>
          {(exportType === 'png' || exportType === 'sheet') && <label>Scale <select value={scale} onChange={event => setScale(Number(event.target.value))}>{[1, 2, 4, 8, 16].map(n => <option key={n} value={n}>{n}×</option>)}</select></label>}
          <button onClick={exportArt}>Download</button>
        </section>
      </aside>
    </div>
    <section className="animation panel" aria-label="Animation">
      <div className="frame-editor">
        <div className="section-title"><h2>Frames</h2><label className="toggle"><input type="checkbox" checked={onion} onChange={event => setOnion(event.target.checked)} /> Onion skin</label></div>
        <div className="frames">
          {Array.from({ length: frameCount(project) }, (_, i) => <button className="frame" key={i} ref={frame === i ? selectedFrame : undefined} aria-label={'Frame ' + (i + 1)} aria-pressed={frame === i} onClick={() => selectFrame(i)}>
            <div className="checker"><PixelCanvas raster={composite(displayProject, i)} /></div>{i + 1}{project.hiddenFrames.includes(i) ? ' · hidden' : ''}
          </button>)}
        </div>
        <div className="row frame-actions">
          <button onClick={() => editFrame('add')}>+ Frame</button><button onClick={() => editFrame('duplicate')}>Duplicate</button>
          <button aria-label="Move frame left" disabled={frame === 0} onClick={() => editFrame('left')}>←</button>
          <button aria-label="Move frame right" disabled={frame === frameCount(project) - 1} onClick={() => editFrame('right')}>→</button>
          <button aria-label="Delete frame" disabled={frameCount(project) === 1} onClick={() => editFrame('delete')}>Delete</button>
          <label>FPS <input type="number" min="1" max="60" value={timeline.fpsEntry?.input ?? project.fps} onChange={event => {
            const input = event.target.value
            setTimeline(state => editFps(state, input))
          }} onBlur={() => setTimeline(state => state.fpsEntry ? { ...state, fpsEntry: undefined } : state)}
            onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} /></label>
        </div>
      </div>
      <AnimationPreview project={displayProject} pausedFrame={pausedFrame} onPauseFrame={setPausedFrame} />
    </section>
  </main>
}
