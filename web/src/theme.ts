export type ResolvedTheme = 'obsidian' | 'limestone' | 'teal'
export type ThemeMode = 'auto' | ResolvedTheme

export const THEMES: ThemeMode[] = ['auto', 'obsidian', 'limestone', 'teal']

export const THEME_META: Record<ResolvedTheme, { label: string; color: string }> = {
  obsidian: { label: 'Obsidian', color: '#07080b' },
  limestone: { label: 'Limestone', color: '#f4f0e8' },
  teal: { label: 'Deep Teal', color: '#051616' },
}

export const DAY_START_HOUR = 6
export const NIGHT_START_HOUR = 18

const THEME_KEY = 'nur.theme'
const THEME_EXPLICIT_KEY = 'nur.themeExplicit'

export function resolveTheme(
  mode: ThemeMode,
  now: Date = new Date(),
  ambientTheme?: ResolvedTheme | null,
): ResolvedTheme {
  if (mode !== 'auto') return mode
  if (ambientTheme === 'obsidian' || ambientTheme === 'limestone') {
    return ambientTheme
  }
  const hour = now.getHours()
  return hour >= DAY_START_HOUR && hour < NIGHT_START_HOUR ? 'limestone' : 'obsidian'
}

export function msUntilNextThemeChange(now: Date = new Date()): number {
  const next = new Date(now.getTime())
  const hour = now.getHours()
  if (hour < DAY_START_HOUR) {
    next.setHours(DAY_START_HOUR, 0, 0, 250)
  } else if (hour < NIGHT_START_HOUR) {
    next.setHours(NIGHT_START_HOUR, 0, 0, 250)
  } else {
    next.setDate(next.getDate() + 1)
    next.setHours(DAY_START_HOUR, 0, 0, 250)
  }
  return Math.max(250, next.getTime() - now.getTime())
}

export function readThemeMode(storage: Pick<Storage, 'getItem'> = localStorage): ThemeMode {
  const saved = storage.getItem(THEME_KEY)
  const explicit = storage.getItem(THEME_EXPLICIT_KEY) === '1'
  if (saved === 'auto') return 'auto'
  if (explicit && (saved === 'obsidian' || saved === 'limestone' || saved === 'teal')) {
    return saved
  }
  return 'auto'
}

export function saveThemeMode(
  mode: ThemeMode,
  storage: Pick<Storage, 'setItem'> = localStorage,
): void {
  storage.setItem(THEME_KEY, mode)
  storage.setItem(THEME_EXPLICIT_KEY, '1')
}

export function themeLabel(mode: ThemeMode, resolved: ResolvedTheme): string {
  return mode === 'auto' ? `Auto (${THEME_META[resolved].label})` : THEME_META[mode].label
}

export function formatAmbientThemeCaption(
  resolved: ResolvedTheme,
  lightSensorAvailable: boolean,
  lux?: number,
  condition?: string,
): string {
  const current = THEME_META[resolved].label
  if (!lightSensorAvailable) {
    return `Limestone 6 AM–6 PM · Obsidian 6 PM–6 AM · Now ${current}`
  }
  if (lux !== undefined && lux >= 0) {
    const reading = `${condition ? condition + ' · ' : ''}${Math.round(lux)} lx`
    return `Follows room light · ${reading} · Now ${current}`
  }
  return `Follows room light · Now ${current}`
}

export function formatTimeoutDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  return `${Math.round(minutes / 60)} hr`
}
