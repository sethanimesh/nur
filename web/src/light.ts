import { on, type Device, type Endpoint } from './domain'
import type { ResolvedTheme } from './theme'

export interface LightPalette {
  hi: string
  mid: string
  lo: string
  glowRgb: string
  kelvin: number
  isRgb: boolean
}

export interface KelvinMood {
  id: string
  label: string
  kelvin: number
  swatch: string
}

export const KELVIN_MOODS: KelvinMood[] = [
  { id: 'candle', label: 'Candle', kelvin: 2200, swatch: '#efaa5a' },
  { id: 'warm', label: 'Warm', kelvin: 2700, swatch: '#f6d299' },
  { id: 'daylight', label: 'Daylight', kelvin: 4600, swatch: '#f4f0e6' },
  { id: 'crisp', label: 'Crisp', kelvin: 6200, swatch: '#c8ddf2' },
]

export const CURATED_SWATCHES: Array<{ name: string; hex: string }> = [
  { name: 'Terracotta', hex: '#d47c58' },
  { name: 'Honey', hex: '#f2b866' },
  { name: 'Apricot', hex: '#e99b74' },
  { name: 'Champagne', hex: '#f1d494' },
  { name: 'Sage', hex: '#88ad8e' },
  { name: 'Nordic Slate', hex: '#7a9bb8' },
  { name: 'Smoked Dusk', hex: '#9280aa' },
]

type Rgb = [number, number, number]

interface Stop {
  k: number
  hi: Rgb
  mid: Rgb
  lo: Rgb
  glow: Rgb
}

// Dark themes (Obsidian & Deep Teal): balanced luminous alabaster-to-amber stops.
// Radiant enough to feel like honest emitted light, yet luminance-capped so a 75%
// daylight fixture stays calm frosted porcelain rather than a glaring flashlight.
const DARK_STOPS: Stop[] = [
  {
    k: 1800,
    hi: [248, 188, 124],
    mid: [232, 146, 74],
    lo: [194, 104, 42],
    glow: [240, 146, 70],
  },
  {
    k: 2200,
    hi: [252, 212, 154],
    mid: [240, 176, 98],
    lo: [208, 136, 62],
    glow: [244, 174, 94],
  },
  {
    k: 2700,
    hi: [252, 228, 188],
    mid: [244, 200, 136],
    lo: [216, 166, 98],
    glow: [246, 198, 130],
  },
  {
    k: 3600,
    hi: [248, 238, 216],
    mid: [236, 220, 188],
    lo: [208, 188, 152],
    glow: [240, 224, 190],
  },
  {
    k: 4600,
    hi: [232, 228, 218],
    mid: [212, 207, 196],
    lo: [180, 174, 162],
    glow: [224, 218, 204],
  },
  {
    k: 5600,
    hi: [226, 235, 244],
    mid: [202, 216, 232],
    lo: [168, 188, 210],
    glow: [200, 218, 238],
  },
  {
    k: 6500,
    hi: [214, 228, 246],
    mid: [184, 206, 232],
    lo: [148, 178, 212],
    glow: [178, 206, 238],
  },
]

// Limestone daylight theme: warm travertine well (#DDD5C7) lets 4600K daylight glow
// as sunlit champagne-alabaster milk-glass (never heavy steel-blue!), transitioning
// gently to crisp sky-alabaster only above 5400K.
const LIGHT_STOPS: Stop[] = [
  {
    k: 1800,
    hi: [246, 176, 102],
    mid: [226, 136, 58],
    lo: [194, 104, 38],
    glow: [226, 136, 56],
  },
  {
    k: 2200,
    hi: [250, 198, 126],
    mid: [234, 164, 78],
    lo: [204, 130, 48],
    glow: [232, 160, 74],
  },
  {
    k: 2700,
    hi: [250, 216, 158],
    mid: [238, 186, 108],
    lo: [212, 154, 74],
    glow: [230, 176, 94],
  },
  {
    k: 3600,
    hi: [252, 236, 204],
    mid: [238, 214, 170],
    lo: [214, 186, 136],
    glow: [222, 194, 144],
  },
  {
    k: 4600,
    hi: [252, 250, 245],
    mid: [238, 233, 223],
    lo: [212, 206, 194],
    glow: [198, 180, 152],
  },
  {
    k: 5600,
    hi: [232, 241, 250],
    mid: [204, 222, 240],
    lo: [176, 198, 222],
    glow: [164, 190, 218],
  },
  {
    k: 6500,
    hi: [216, 232, 248],
    mid: [182, 208, 236],
    lo: [150, 182, 216],
    glow: [142, 176, 212],
  },
]

function lerp(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t)
}

function lerpRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
}

function toHex([r, g, b]: Rgb): string {
  return (
    '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('')
  )
}

function toRgbTriplet([r, g, b]: Rgb): string {
  return `${Math.max(0, Math.min(255, r))}, ${Math.max(0, Math.min(255, g))}, ${Math.max(0, Math.min(255, b))}`
}

function mixRgb(a: Rgb, b: Rgb, ratio: number): Rgb {
  return lerpRgb(a, b, ratio)
}

export function effectToKelvin(effect?: string): number | undefined {
  if (!effect) return undefined
  const s = effect.toLowerCase()
  if (/candle|ember|fire|sunset/.test(s)) return 2100
  if (/night|sleep|cozy|relax/.test(s)) return 2300
  if (/warm/.test(s)) return 2700
  if (/soft|reading|neutral|focus/.test(s)) return 3500
  if (/daylight|\bday\b|sun/.test(s)) return 4600
  if (/cool|crisp|cold|bright/.test(s)) return 6200
  return undefined
}

export function kelvinMoodId(
  kelvin?: number,
): 'candle' | 'warm' | 'daylight' | 'crisp' | undefined {
  if (kelvin === undefined) return undefined
  if (kelvin <= 2450) return 'candle'
  if (kelvin <= 3600) return 'warm'
  if (kelvin <= 5400) return 'daylight'
  return 'crisp'
}

export function kelvinMoodLabel(kelvin?: number, effect?: string): string {
  const id = kelvinMoodId(kelvin)
  if (!id) return effect ?? ''
  return KELVIN_MOODS.find((m) => m.id === id)?.label ?? ''
}

export function kelvinPalette(kelvin: number, theme: ResolvedTheme): LightPalette {
  const stops = theme === 'limestone' ? LIGHT_STOPS : DARK_STOPS
  const clamped = Math.max(stops[0].k, Math.min(stops[stops.length - 1].k, kelvin))
  let loStop = stops[0]
  let hiStop = stops[stops.length - 1]
  for (let i = 0; i < stops.length - 1; i++) {
    if (clamped >= stops[i].k && clamped <= stops[i + 1].k) {
      loStop = stops[i]
      hiStop = stops[i + 1]
      break
    }
  }
  const span = Math.max(1, hiStop.k - loStop.k)
  const t = (clamped - loStop.k) / span
  const hi = lerpRgb(loStop.hi, hiStop.hi, t)
  const mid = lerpRgb(loStop.mid, hiStop.mid, t)
  const lo = lerpRgb(loStop.lo, hiStop.lo, t)
  const glow = lerpRgb(loStop.glow, hiStop.glow, t)
  return {
    hi: toHex(hi),
    mid: toHex(mid),
    lo: toHex(lo),
    glowRgb: toRgbTriplet(glow),
    kelvin: Math.round(clamped),
    isRgb: false,
  }
}

export function rgbPalette(rgb: number[], theme: ResolvedTheme): LightPalette {
  const base: Rgb = [
    Math.max(0, Math.min(255, rgb[0] ?? 242)),
    Math.max(0, Math.min(255, rgb[1] ?? 184)),
    Math.max(0, Math.min(255, rgb[2] ?? 102)),
  ]
  const whiteAnchor: Rgb = theme === 'limestone' ? [248, 244, 236] : [236, 232, 224]
  const deepAnchor: Rgb = theme === 'limestone' ? [70, 58, 44] : [36, 30, 26]
  const hi = mixRgb(base, whiteAnchor, theme === 'limestone' ? 0.28 : 0.32)
  const mid = mixRgb(base, whiteAnchor, 0.1)
  const lo = mixRgb(base, deepAnchor, 0.22)
  return {
    hi: toHex(hi),
    mid: toHex(mid),
    lo: toHex(lo),
    glowRgb: toRgbTriplet(mid),
    kelvin: 2700,
    isRgb: true,
  }
}

export function deviceLightPalette(
  item: Pick<Endpoint, 'current' | 'bounds'>,
  theme: ResolvedTheme,
  override?: { kelvin?: number; rgb?: number[] },
): LightPalette {
  const rgb = override?.rgb ?? item.current.rgb
  const kelvin =
    override?.kelvin ??
    item.current.kelvin ??
    effectToKelvin(item.current.effect) ??
    (item.bounds ? Math.round((item.bounds[0] + item.bounds[1]) / 2) : 2700)
  if (rgb && rgb.length === 3 && override?.kelvin === undefined) {
    return rgbPalette(rgb, theme)
  }
  return kelvinPalette(kelvin, theme)
}

export function lightStyleVars(
  palette: LightPalette,
  brightnessPct: number,
): Record<string, string> {
  const b = Math.max(0, Math.min(1, brightnessPct / 100))
  return {
    '--k-hi': palette.hi,
    '--k-mid': palette.mid,
    '--k-lo': palette.lo,
    '--k-glow-rgb': palette.glowRgb,
    '--k-b': b.toFixed(2),
  }
}

export interface RoomAtmosphere {
  glowRgb: string
  strength: number
  caption: string
  avgBrightness: number
  litCount: number
  totalLights: number
}

export function roomAtmosphere(devices: Device[], theme: ResolvedTheme): RoomAtmosphere {
  const lights = devices.filter((d) => d.domain === 'light')
  const lit = lights.filter(on)
  if (lit.length === 0) {
    return {
      glowRgb: theme === 'limestone' ? '214, 150, 68' : '235, 182, 106',
      strength: 0,
      caption: lights.length > 0 ? 'All lights resting' : 'Ready to configure',
      avgBrightness: 0,
      litCount: 0,
      totalLights: lights.length,
    }
  }

  let rSum = 0
  let gSum = 0
  let bSum = 0
  let brightSum = 0
  let kelvinSum = 0
  let kelvinCount = 0
  let anyRgb = false

  for (const d of lit) {
    const pal = deviceLightPalette(d, theme)
    const [r, g, b] = pal.glowRgb.split(',').map((n) => Number(n.trim()))
    const level = d.current.brightness ?? 85
    const weight = Math.max(0.25, level / 100)
    rSum += r * weight
    gSum += g * weight
    bSum += b * weight
    brightSum += level
    if (pal.isRgb) {
      anyRgb = true
    } else {
      kelvinSum += pal.kelvin
      kelvinCount++
    }
  }

  const totalWeight = lit.reduce(
    (acc, d) => acc + Math.max(0.25, (d.current.brightness ?? 85) / 100),
    0,
  )
  const avgRgb = `${Math.round(rSum / totalWeight)}, ${Math.round(gSum / totalWeight)}, ${Math.round(bSum / totalWeight)}`
  const avgBrightness = Math.round(brightSum / lit.length)
  const avgKelvin = kelvinCount > 0 ? Math.round(kelvinSum / kelvinCount) : 2700

  let caption = 'Warm evening glow'
  if (anyRgb && kelvinCount === 0) {
    caption = avgBrightness <= 40 ? 'Soft ambient colour' : 'Vivid colour mood'
  } else if (avgKelvin <= 2500) {
    caption = avgBrightness <= 35 ? 'Candlelight sanctuary' : 'Warm amber glow'
  } else if (avgKelvin <= 3500) {
    caption = avgBrightness <= 40 ? 'Soft evening glow' : 'Warm alabaster light'
  } else if (avgKelvin <= 5000) {
    caption = avgBrightness >= 70 ? 'Bright studio clarity' : 'Balanced neutral light'
  } else {
    caption = 'Crisp daylight tone'
  }

  return {
    glowRgb: avgRgb,
    strength: Math.max(0.28, Math.min(1, avgBrightness / 100)),
    caption,
    avgBrightness,
    litCount: lit.length,
    totalLights: lights.length,
  }
}

export type DeviceGlyphKind =
  'lamp' | 'tube' | 'ceiling' | 'bulb' | 'tv' | 'monitor' | 'usb' | 'plug'

export function deviceGlyphKind(d: Pick<Device, 'domain' | 'name'>, outlet = ''): DeviceGlyphKind {
  if (d.domain === 'media_player') return 'tv'
  const text = `${d.name} ${outlet}`.toLowerCase()
  if (d.domain === 'switch') {
    if (/monitor|screen|display|desk/.test(text) && !/light|lamp|bar/.test(text)) return 'monitor'
    if (/\busb\b|light\s*bar|monitor\s*light/.test(text)) return 'usb'
    return 'plug'
  }
  if (/tube|strip|bar|linear/.test(text)) return 'tube'
  if (/ceiling|overhead|chandelier|pendant|downlight/.test(text)) return 'ceiling'
  if (/lamp|bedside|table|floor|desk/.test(text)) return 'lamp'
  return 'bulb'
}
