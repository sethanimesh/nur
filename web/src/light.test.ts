import { describe, expect, it } from 'vitest'
import {
  deviceGlyphKind,
  deviceLightPalette,
  effectToKelvin,
  kelvinMoodLabel,
  kelvinPalette,
  roomAtmosphere,
} from './light'
import type { Device } from './domain'

describe('kelvin light physics & device glyph inference', () => {
  it('interpolates warm vs cool kelvin palettes distinctly for obsidian and limestone', () => {
    const warmDark = kelvinPalette(2200, 'obsidian')
    const coolDark = kelvinPalette(6000, 'obsidian')
    expect(warmDark.hi).not.toBe(coolDark.hi)
    // Night-glare cap: cool daylight on dark theme must never be blinding pure #ffffff
    expect(coolDark.hi.toLowerCase()).not.toBe('#ffffff')

    // Daylight contrast safety: cool daylight on limestone shifts to distinct architectural slate
    const coolLight = kelvinPalette(6000, 'limestone')
    expect(coolLight.mid.toLowerCase()).not.toBe('#ffffff')
    expect(coolLight.mid).not.toBe(coolDark.mid)
  })

  it('infers kelvin from effect names and human mood labels', () => {
    expect(effectToKelvin('Warm white')).toBe(2700)
    expect(effectToKelvin('Daylight')).toBe(4600)
    expect(effectToKelvin('Cool white')).toBe(6200)
    expect(kelvinMoodLabel(2200)).toBe('Candle')
    expect(kelvinMoodLabel(2400)).toBe('Candle')
    expect(kelvinMoodLabel(2700)).toBe('Warm')
    expect(kelvinMoodLabel(4600)).toBe('Daylight')
    expect(kelvinMoodLabel(6200)).toBe('Crisp')
  })

  it('respects rgb colour over kelvin when device has active rgb', () => {
    const pal = deviceLightPalette(
      { current: { rgb: [180, 120, 240], kelvin: 2700 }, bounds: [2000, 6500] },
      'obsidian',
    )
    expect(pal.isRgb).toBe(true)
  })

  it('computes room atmosphere summary from lit lights only', () => {
    const devices: Device[] = [
      {
        id: 'lamp',
        name: 'Table Lamp',
        room: 'Main Room',
        domain: 'light',
        controls: ['power', 'brightness', 'kelvin'],
        bounds: [2000, 6500],
        state: 'on',
        current: { power: true, brightness: 30, kelvin: 2300 },
        routes: ['r1'],
      },
      {
        id: 'tube',
        name: 'Tube Light',
        room: 'Main Room',
        domain: 'light',
        controls: ['power', 'brightness'],
        state: 'off',
        current: { power: false },
        routes: ['r2'],
      },
    ]
    const atmo = roomAtmosphere(devices, 'obsidian')
    expect(atmo.litCount).toBe(1)
    expect(atmo.totalLights).toBe(2)
    expect(atmo.avgBrightness).toBe(30)
    expect(atmo.caption).toBe('Candlelight sanctuary')
  })

  it('chooses recognizable architectural icons for room fixtures', () => {
    expect(deviceGlyphKind({ domain: 'light', name: 'Tube light' })).toBe('tube')
    expect(deviceGlyphKind({ domain: 'light', name: 'Ceiling Light' })).toBe('ceiling')
    expect(deviceGlyphKind({ domain: 'light', name: 'Mi Bedside Lamp 2' })).toBe('lamp')
    expect(deviceGlyphKind({ domain: 'media_player', name: 'Samsung TV 55"' })).toBe('tv')
    expect(deviceGlyphKind({ domain: 'switch', name: 'Monitor' })).toBe('monitor')
    expect(deviceGlyphKind({ domain: 'switch', name: 'USB Light' }, 'Swayam USB')).toBe('usb')
    expect(deviceGlyphKind({ domain: 'switch', name: 'Socket 2' })).toBe('plug')
  })
})
