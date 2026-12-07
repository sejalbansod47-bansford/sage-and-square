import { describe, expect, it } from 'vitest'
import { parsePalette } from './palettes'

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
