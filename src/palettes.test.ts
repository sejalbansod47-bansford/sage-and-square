import { describe, expect, it } from 'vitest'
import { findPaletteForEdit, parsePalette } from './palettes'

describe('palette edits', () => {
  const starter = { name: 'Sage studio', colors: ['#123456'] }
  const ocean = { name: 'Ocean', colors: ['#143c78'] }
  const sunset = { name: 'Sunset', colors: ['#f35783'] }

  it('finds the selected palette after other tabs add or remove different palettes', () => {
    expect(findPaletteForEdit([starter, ocean], 1, [starter, ocean, sunset])).toBe(1)
    expect(findPaletteForEdit([starter, ocean, sunset], 2, [starter, sunset])).toBe(1)
  })

  it('rejects stale or ambiguous edits without blocking duplicates in an unchanged list', () => {
    expect(findPaletteForEdit([starter, ocean], 1, [starter, { ...ocean, name: 'New name' }])).toBe(-1)
    expect(findPaletteForEdit([starter, ocean], 1, [starter, ocean, ocean])).toBe(-1)
    expect(findPaletteForEdit([starter, ocean, ocean], 2, [starter, ocean, ocean])).toBe(2)
    expect(findPaletteForEdit([starter, ocean], 0, [starter, ocean])).toBe(-1)
  })
})

describe('palette imports', () => {
  it('gives actionable instructions for both invalid JSON and an invalid palette', () => {
    for (const text of ['not JSON', '{"colors":[]}', 'GIMP Palette\nName: Empty']) {
      expect(() => parsePalette(text)).toThrow('Import a .gpl palette or a JSON list of hex colors.')
    }
  })

  it('opens exported palettes, JSON color lists and GIMP palettes', () => {
    const palette = { name: 'Ocean', colors: ['#143c78'] }
    expect(parsePalette(JSON.stringify(palette))).toEqual(palette)
    expect(parsePalette(JSON.stringify(palette.colors))).toEqual({ ...palette, name: 'Imported palette' })
    expect(parsePalette('GIMP Palette\r\nName: Ocean\r\n20 60 120 Navy')).toEqual(palette)
  })
})
