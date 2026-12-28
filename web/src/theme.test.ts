import { describe, expect, it } from 'vitest'
import {
  formatAmbientThemeCaption,
  formatTimeoutDuration,
  msUntilNextThemeChange,
  readThemeMode,
  resolveTheme,
  saveThemeMode,
  themeLabel,
} from './theme'

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
  }
}

describe('time-based and ambient-light auto theme', () => {
  it('uses limestone during daytime (06:00–17:59) and obsidian at night (18:00–05:59) as fallback', () => {
    expect(resolveTheme('auto', new Date(2026, 11, 22, 5, 59))).toBe('obsidian')
    expect(resolveTheme('auto', new Date(2026, 11, 22, 6, 0))).toBe('limestone')
    expect(resolveTheme('auto', new Date(2026, 11, 22, 13, 30))).toBe('limestone')
    expect(resolveTheme('auto', new Date(2026, 11, 22, 17, 59))).toBe('limestone')
    expect(resolveTheme('auto', new Date(2026, 11, 22, 18, 0))).toBe('obsidian')
    expect(resolveTheme('auto', new Date(2026, 11, 22, 23, 15))).toBe('obsidian')
    expect(resolveTheme('auto', new Date(2026, 11, 22, 0, 0))).toBe('obsidian')
  })

  it('prefers live room ambient light over clock time when in auto mode', () => {
    const noon = new Date(2026, 11, 22, 12, 0)
    const midnight = new Date(2026, 11, 22, 0, 0)
    // Curtains drawn at noon -> obsidian; bright room lights at midnight -> limestone.
    expect(resolveTheme('auto', noon, 'obsidian')).toBe('obsidian')
    expect(resolveTheme('auto', midnight, 'limestone')).toBe('limestone')
    // Null ambient falls back to clock time.
    expect(resolveTheme('auto', noon, null)).toBe('limestone')
    expect(resolveTheme('auto', midnight, null)).toBe('obsidian')
  })

  it('respects explicit manual themes regardless of time of day or room lighting', () => {
    const noon = new Date(2026, 11, 22, 12, 0)
    const midnight = new Date(2026, 11, 22, 0, 0)
    expect(resolveTheme('obsidian', noon, 'limestone')).toBe('obsidian')
    expect(resolveTheme('limestone', midnight, 'obsidian')).toBe('limestone')
    expect(resolveTheme('teal', noon, 'limestone')).toBe('teal')
  })

  it('computes exact delay until the next 06:00 or 18:00 boundary', () => {
    expect(msUntilNextThemeChange(new Date(2026, 11, 22, 5, 59, 0, 0))).toBe(60_250)
    expect(msUntilNextThemeChange(new Date(2026, 11, 22, 17, 59, 30, 0))).toBe(30_250)
    expect(msUntilNextThemeChange(new Date(2026, 11, 22, 23, 0, 0, 0))).toBe(
      7 * 60 * 60 * 1000 + 250,
    )
  })

  it('migrates legacy storage to auto while preserving explicit picks made after auto launched', () => {
    expect(readThemeMode(memoryStorage())).toBe('auto')
    expect(readThemeMode(memoryStorage({ 'nur.theme': 'obsidian' }))).toBe('auto')
    expect(readThemeMode(memoryStorage({ 'nur.theme': 'limestone' }))).toBe('auto')
    expect(readThemeMode(memoryStorage({ 'nur.theme': 'teal' }))).toBe('auto')

    const store = memoryStorage()
    saveThemeMode('limestone', store)
    expect(readThemeMode(store)).toBe('limestone')
    saveThemeMode('obsidian', store)
    expect(readThemeMode(store)).toBe('obsidian')
    saveThemeMode('auto', store)
    expect(readThemeMode(store)).toBe('auto')
  })

  it('formats auto, ambient captions, and system timeout labels cleanly', () => {
    expect(themeLabel('auto', 'obsidian')).toBe('Auto (Obsidian)')
    expect(themeLabel('auto', 'limestone')).toBe('Auto (Limestone)')
    expect(themeLabel('teal', 'teal')).toBe('Deep Teal')

    expect(formatAmbientThemeCaption('obsidian', false)).toBe(
      'Limestone 6 AM–6 PM · Obsidian 6 PM–6 AM · Now Obsidian',
    )
    expect(formatAmbientThemeCaption('obsidian', true, 7.4, 'Dim')).toBe(
      'Follows room light · Dim · 7 lx · Now Obsidian',
    )
    expect(formatAmbientThemeCaption('limestone', true, -1, '')).toBe(
      'Follows room light · Now Limestone',
    )
    expect(formatTimeoutDuration(15_000)).toBe('15s')
    expect(formatTimeoutDuration(120_000)).toBe('2 min')
    expect(formatTimeoutDuration(3_600_000)).toBe('1 hr')
  })
})
