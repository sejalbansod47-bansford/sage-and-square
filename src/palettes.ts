import { clamp, hexColor, rgba } from './art'

export type Palette = { name: string; colors: string[] }

export function findPaletteForEdit(previous: Palette[], index: number, latest: Palette[]) {
  if (index <= 0 || index >= previous.length) return -1
  if (JSON.stringify(previous) === JSON.stringify(latest)) return index
  const selected = JSON.stringify(previous[index])
  const matches = (palette: Palette, index: number) => index > 0 && JSON.stringify(palette) === selected
  if (previous.filter(matches).length !== 1 || latest.filter(matches).length !== 1) return -1
  return latest.findIndex(matches)
}

export function parsePalette(text: string): Palette {
  if (text.startsWith('GIMP Palette')) {
    const colors = text.split(/\r?\n/).flatMap(line => {
      const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)/)
      return match ? [hexColor(rgba(...match.slice(1).map(n => clamp(Number(n), 0, 255)) as [number, number, number]))] : []
    })
    if (colors.length) return { name: text.match(/^Name:\s*(.+)$/m)?.[1].trim() || 'Imported palette', colors }
  } else {
    let value
    try { value = JSON.parse(text) } catch { value = undefined }
    const colors: unknown = Array.isArray(value) ? value : value?.colors
    if (Array.isArray(colors) && colors.length && colors.every(s => typeof s === 'string' && /^#[\da-f]{6}$/i.test(s))) {
      return { name: typeof value?.name === 'string' ? value.name : 'Imported palette', colors }
    }
  }
  throw new Error('Import a .gpl palette or a JSON list of hex colors.')
}
