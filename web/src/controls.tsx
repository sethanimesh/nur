import { useEffect, useRef, useState } from 'preact/hooks'
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  CornerUpLeft,
  Ellipsis,
  House,
  LayoutGrid,
  LoaderCircle,
  Pause,
  Pencil,
  PinOff,
  Play,
  Power,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
  Sun,
  SunDim,
  Tv,
  Volume2,
  VolumeX,
  WifiOff,
  Workflow,
  X,
  Zap,
} from 'lucide-preact'
import {
  activePreset,
  available,
  fromHex,
  lightCount,
  on,
  rgbHex,
  sceneMatchStats,
  sceneTargets,
  type Device,
  type Endpoint,
  type LayoutItem,
  type Rule,
  type Settings,
  type TileSize,
} from './domain'
import { DeviceIconGlyph, SceneIconGlyph } from './icons'
import {
  CURATED_SWATCHES,
  KELVIN_MOODS,
  deviceGlyphKind,
  deviceLightPalette,
  kelvinMoodId,
  kelvinMoodLabel,
  lightStyleVars,
} from './light'
import type { ResolvedTheme } from './theme'

export type Apply = (values: Settings) => Promise<boolean>

const VOLUME_SEGMENTS = 12

function useOptimisticRange(value: number, apply: (n: number) => Promise<boolean>) {
  const [moving, set] = useState<number>()
  const generation = useRef(0)
  const dragging = useRef(false)
  const latest = useRef(value)
  latest.current = value
  const timer = useRef<number>()
  const frame = useRef<number>()

  function cancel() {
    generation.current++
    clearTimeout(timer.current)
    if (frame.current !== undefined) cancelAnimationFrame(frame.current)
  }

  useEffect(() => cancel, [])

  function settle(from: number) {
    cancel()
    const start = performance.now()
    if (from === latest.current || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      set(undefined)
      return
    }
    function tick(now: number) {
      const remaining = Math.max(0, 1 - (now - start) / 200)
      if (!remaining) return set(undefined)
      set(Math.round(latest.current + (from - latest.current) * remaining ** 3))
      frame.current = requestAnimationFrame(tick)
    }
    frame.current = requestAnimationFrame(tick)
  }

  async function commit(target: number) {
    cancel()
    dragging.current = false
    set(target)
    const request = generation.current
    timer.current = window.setTimeout(() => settle(target), 10000)
    const ok = await apply(target)
    if (request !== generation.current) return
    clearTimeout(timer.current)
    // The command reply can arrive before the subscription publishes the new state.
    if (ok && latest.current !== target) {
      timer.current = window.setTimeout(() => settle(target), 900)
    } else settle(target)
  }

  function previewValue(n: number) {
    cancel()
    dragging.current = true
    set(n)
  }

  function releaseUncommitted() {
    if (dragging.current) set(undefined)
  }

  return { moving, shown: moving ?? value, previewValue, commit, releaseUncommitted }
}

export function Slider({
  name,
  value,
  min = 1,
  max = 100,
  apply,
  unit = '%',
  temperature = false,
  luminous = false,
  unknown = false,
  preset,
  minLabel,
  maxLabel,
  onPreview,
}: {
  unknown?: boolean
  preset?: string
  name: string
  value: number
  min?: number
  max?: number
  apply: (n: number) => Promise<boolean>
  unit?: string
  temperature?: boolean
  luminous?: boolean
  minLabel?: string
  maxLabel?: string
  onPreview?: (n: number | undefined) => void
}) {
  const { moving, shown, previewValue, commit, releaseUncommitted } = useOptimisticRange(
    value,
    apply,
  )
  useEffect(() => {
    onPreview?.(moving)
  }, [moving, onPreview])
  const missing = unknown && moving === undefined
  const label = missing ? (preset ?? 'Not reported') : String(shown) + unit
  const pct = Math.max(0, Math.min(100, (100 * (shown - min)) / (max - min)))
  return (
    <label class="slider">
      <span>
        {name}
        <b class="tabular">{label}</b>
      </span>
      <input
        aria-label={name}
        aria-valuetext={label}
        data-unreported={missing ? '' : undefined}
        class={temperature ? 'temperature' : luminous ? 'luminous' : ''}
        style={{ '--position': pct + '%' }}
        type="range"
        min={min}
        max={max}
        value={shown}
        onInput={(e) => previewValue(e.currentTarget.valueAsNumber)}
        onChange={(e) => void commit(e.currentTarget.valueAsNumber)}
        onBlur={releaseUncommitted}
      />
      {(minLabel || maxLabel) && (
        <div class="slider-scale tabular" aria-hidden="true">
          <span>{minLabel}</span>
          <span>{maxLabel}</span>
        </div>
      )}
    </label>
  )
}

const ROTARY_TICKS = 96
const ROTARY_RING_R = 102
const ROTARY_RING_C = 2 * Math.PI * ROTARY_RING_R

function RotaryLightDial({
  value,
  interactive,
  unknown,
  caption,
  colorHi,
  colorMid,
  apply,
  onPreview,
}: {
  value: number
  interactive: boolean
  unknown: boolean
  caption: string
  colorHi: string
  colorMid: string
  apply: (n: number) => Promise<boolean>
  onPreview: (n: number | undefined) => void
}) {
  const { moving, shown, previewValue, commit, releaseUncommitted } = useOptimisticRange(
    value,
    apply,
  )
  const dialRef = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const lastVal = useRef(shown)

  useEffect(() => {
    onPreview(moving)
  }, [moving, onPreview])

  const pct = Math.max(1, Math.min(100, shown))
  const missing = unknown && moving === undefined
  const activeTicks = Math.round((pct / 100) * ROTARY_TICKS)
  const dashOffset = ROTARY_RING_C * (1 - pct / 100)
  const leadRad = ((pct / 100) * 360 - 90) * (Math.PI / 180)
  const beadX = 120 + ROTARY_RING_R * Math.cos(leadRad)
  const beadY = 120 + ROTARY_RING_R * Math.sin(leadRad)

  function valueFromPointer(clientX: number, clientY: number): number {
    const rect = dialRef.current?.getBoundingClientRect()
    if (!rect) return lastVal.current
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2
    const rad = Math.atan2(clientY - cy, clientX - cx)
    // Shift so 12 o'clock (-PI/2) is 0 and sweep clockwise 0..1
    let norm = (rad + Math.PI / 2) / (2 * Math.PI)
    if (norm < 0) norm += 1
    const candidate = Math.max(1, Math.min(100, Math.round(norm * 100) || 1))
    // Prevent accidental wrap across 12 o'clock while scrubbing
    if (dragging.current) {
      if (lastVal.current >= 82 && candidate <= 18) return 100
      if (lastVal.current <= 18 && candidate >= 82) return 1
    }
    return candidate
  }

  function onPointerDown(e: PointerEvent) {
    if (!interactive) return
    e.preventDefault()
    dragging.current = true
    const next = valueFromPointer(e.clientX, e.clientY)
    lastVal.current = next
    previewValue(next)
    try {
      dialRef.current?.setPointerCapture(e.pointerId)
    } catch {
      // Ignore on older WebViews.
    }
  }

  function onPointerMove(e: PointerEvent) {
    if (!dragging.current) return
    e.preventDefault()
    const next = valueFromPointer(e.clientX, e.clientY)
    lastVal.current = next
    previewValue(next)
  }

  function onPointerUp() {
    if (!dragging.current) return
    dragging.current = false
    void commit(lastVal.current)
  }

  function onPointerCancel() {
    if (!dragging.current) return
    dragging.current = false
    releaseUncommitted()
  }

  function onKeyDown(e: KeyboardEvent) {
    if (!interactive) return
    let next: number | undefined
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') next = Math.min(100, pct + 5)
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') next = Math.max(1, pct - 5)
    else if (e.key === 'Home') next = 1
    else if (e.key === 'End') next = 100
    if (next !== undefined) {
      e.preventDefault()
      lastVal.current = next
      void commit(next)
    }
  }

  return (
    <div class="rotary-stage">
      <div
        ref={dialRef}
        class={'rotary-dial' + (interactive ? ' is-interactive' : '')}
        role={interactive ? 'slider' : undefined}
        tabIndex={interactive ? 0 : undefined}
        aria-label={interactive ? 'Brightness' : undefined}
        aria-valuemin={interactive ? 1 : undefined}
        aria-valuemax={interactive ? 100 : undefined}
        aria-valuenow={interactive ? pct : undefined}
        aria-valuetext={interactive ? (missing ? 'Not reported' : `${pct}%`) : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onKeyDown={onKeyDown}
      >
        <div class="rotary-ambient" aria-hidden="true" />
        <svg class="rotary-svg" viewBox="0 0 240 240" aria-hidden="true">
          <g class="rotary-ticks">
            {Array.from({ length: ROTARY_TICKS }, (_, i) => {
              const angle = ((i / ROTARY_TICKS) * 360 - 90) * (Math.PI / 180)
              const major = i % 12 === 0
              const rIn = major ? 80 : 83
              const rOut = major ? 96 : 93
              const x1 = 120 + rIn * Math.cos(angle)
              const y1 = 120 + rIn * Math.sin(angle)
              const x2 = 120 + rOut * Math.cos(angle)
              const y2 = 120 + rOut * Math.sin(angle)
              const lit = i < activeTicks
              const progress = lit ? (i + 1) / Math.max(1, activeTicks) : 0
              const opacity = lit ? 0.42 + 0.58 * Math.pow(progress, 1.18) : undefined
              return (
                <line
                  key={i}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  class={lit ? 'rotary-tick is-lit' : 'rotary-tick'}
                  stroke={lit ? colorMid : undefined}
                  stroke-opacity={opacity}
                  stroke-width={major ? 1.55 : 1.15}
                />
              )
            })}
          </g>
          <circle class="rotary-track-ring" cx="120" cy="120" r={ROTARY_RING_R} />
          <circle
            class="rotary-active-ring"
            cx="120"
            cy="120"
            r={ROTARY_RING_R}
            stroke={colorHi}
            stroke-dasharray={ROTARY_RING_C}
            stroke-dashoffset={dashOffset}
            transform="rotate(-90 120 120)"
          />
          {interactive && (
            <g class="rotary-handle">
              <circle
                class="rotary-bead-halo"
                cx={beadX}
                cy={beadY}
                r="9.5"
                fill={colorHi}
                fill-opacity="0.24"
              />
              <circle class="rotary-bead" cx={beadX} cy={beadY} r="4.8" fill={colorHi} />
            </g>
          )}
        </svg>

        <div class="rotary-plate">
          <div class="rotary-core-glow" aria-hidden="true" />
          <span class="rotary-readout tabular">
            {interactive ? (missing ? 'On' : `${pct}%`) : 'On'}
          </span>
          <span class="rotary-sub">{caption}</span>
          {interactive && <span class="rotary-hint">Drag ring</span>}
        </div>
      </div>
    </div>
  )
}

export function LightControls({
  items,
  apply,
  theme = 'obsidian',
}: {
  items: Endpoint[]
  apply: Apply
  theme?: ResolvedTheme
}) {
  const dim = items.filter((i) => i.controls.includes('brightness'))
  const white = items.filter((i) => i.bounds)
  const colors = items.filter((i) => i.controls.includes('rgb'))
  const lo = white.length > 0 ? Math.min(...white.map((d) => d.bounds![0])) : 2000
  const hi = white.length > 0 ? Math.max(...white.map((d) => d.bounds![1])) : 6500
  const avg = (values: number[]) =>
    Math.round(values.reduce((sum, n) => sum + n, 0) / values.length)
  const baseBrightness = dim.length > 0 ? avg(dim.map((i) => i.current.brightness ?? 100)) : 80
  const baseKelvin =
    white.length > 0 ? avg(white.map((i) => i.current.kelvin ?? Math.round((lo + hi) / 2))) : 2700

  const [previewBrightness, setPreviewBrightness] = useState<number>()
  const [previewKelvin, setPreviewKelvin] = useState<number>()

  const liveBrightness = previewBrightness ?? baseBrightness
  const liveKelvin = previewKelvin ?? baseKelvin
  const activeHex = colors.length > 0 ? rgbHex(colors[0].current.rgb ?? [242, 184, 102]) : ''
  const effects = items.length === 1 ? (items[0].effects ?? []) : []

  const orbPalette = deviceLightPalette(
    items[0] ?? { current: { brightness: liveBrightness, kelvin: liveKelvin } },
    theme,
    previewKelvin !== undefined ? { kelvin: previewKelvin } : undefined,
  )
  const orbVars = lightStyleVars(orbPalette, liveBrightness)

  const moodPresets =
    white.length > 0 && lo < hi
      ? KELVIN_MOODS.map((m) => ({
          ...m,
          target: Math.max(lo, Math.min(hi, m.kelvin)),
        })).filter(
          (m, idx, arr) => arr.findIndex((x) => Math.abs(x.target - m.target) < 250) === idx,
        )
      : []

  const moodCaption = orbPalette.isRgb
    ? 'Custom colour'
    : white.length > 0
      ? `${liveKelvin} K · ${kelvinMoodLabel(liveKelvin)}`
      : items[0]?.current.effect || 'Warm glow'

  const activeMoodId =
    !orbPalette.isRgb && white.some((i) => i.current.kelvin !== undefined)
      ? kelvinMoodId(liveKelvin)
      : undefined

  return (
    <div class="drawer-controls" style={orbVars}>
      <RotaryLightDial
        value={baseBrightness}
        interactive={dim.length > 0}
        unknown={dim.some((i) => i.current.brightness === undefined)}
        caption={moodCaption}
        colorHi={orbPalette.hi}
        colorMid={orbPalette.mid}
        onPreview={setPreviewBrightness}
        apply={(brightness) => apply({ brightness })}
      />

      {white.length > 0 && lo < hi && (
        <Slider
          name="White temperature"
          min={lo}
          max={hi}
          temperature
          preset={activePreset(white)}
          unit=" K"
          minLabel={`${lo} K`}
          maxLabel={`${hi} K`}
          unknown={white.some((i) => i.current.kelvin === undefined)}
          value={baseKelvin}
          onPreview={setPreviewKelvin}
          apply={(kelvin) => apply({ kelvin })}
        />
      )}

      {moodPresets.length > 0 && (
        <div class="effect-row">
          <span class="field-label">Moods</span>
          <div class="mood-grid">
            {moodPresets.map((m) => {
              const selected = activeMoodId === m.id
              return (
                <button
                  key={m.id}
                  type="button"
                  class={'pill-option mood-chip' + (selected ? ' active' : '')}
                  aria-pressed={selected}
                  onClick={() => void apply({ kelvin: m.target })}
                >
                  <span class="mood-dot" style={{ background: m.swatch }} aria-hidden="true" />
                  <span>{m.label}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {colors.length > 0 && (
        <div class="colour-row">
          <span class="field-label">Colour</span>
          <div class="swatches">
            {CURATED_SWATCHES.map((s) => (
              <button
                key={s.hex}
                type="button"
                class={'swatch' + (activeHex.toLowerCase() === s.hex ? ' selected' : '')}
                style={{ '--swatch': s.hex }}
                title={s.name}
                aria-label={s.name}
                aria-pressed={activeHex.toLowerCase() === s.hex}
                onClick={() => void apply({ rgb: fromHex(s.hex) })}
              />
            ))}
            <label class="swatch-wheel" title="Custom colour">
              <input
                type="color"
                aria-label="Colour"
                value={activeHex}
                onChange={(e) => void apply({ rgb: fromHex(e.currentTarget.value) })}
              />
            </label>
          </div>
        </div>
      )}

      {effects.length > 0 && (
        <div class="effect-row">
          <span class="field-label">Effect</span>
          <div class="pill-group">
            {effects.map((f) => {
              const selected = items[0].current.effect === f
              return (
                <button
                  key={f}
                  type="button"
                  class={'pill-option' + (selected ? ' active' : '')}
                  aria-pressed={selected}
                  onClick={() => void apply({ effect: f })}
                >
                  {f}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

function TvDrawerControls({ d, apply }: { d: Device; apply: Apply }) {
  const can = (key: string) => d.controls.includes(key)
  const playback = (
    [
      ['previous', SkipBack, 'Previous'],
      ['play', Play, 'Play'],
      ['pause', Pause, 'Pause'],
      ['stop', Square, 'Stop'],
      ['next', SkipForward, 'Next'],
    ] as const
  ).filter(([key]) => can(key))
  const hasPad = can('key')
  const volRange = useOptimisticRange(d.current.volume ?? 0, (volume) => apply({ volume }))
  const volText = d.current.mute
    ? 'Muted'
    : d.current.volume !== undefined || volRange.moving !== undefined
      ? `${volRange.shown}%`
      : '—'
  const litSegs = d.current.mute ? 0 : Math.round((volRange.shown / 100) * VOLUME_SEGMENTS)

  return (
    <div class="tv-studio">
      <div class="tv-stage-card">
        <div class="tv-stage-sheen" aria-hidden="true" />
        <div class="spread tv-stage-head">
          <div>
            <span class="tv-stage-source">{d.current.source || 'Active'}</span>
            <small>{d.state === 'playing' ? 'Playing' : 'On'}</small>
          </div>
          {can('volume') && <span class="tv-stage-vol tabular">{volText}</span>}
        </div>
        {can('volume') && (
          <div class="tv-vol-wrap tv-stage-meter">
            <div class="tv-vol-bars" aria-hidden="true">
              {Array.from({ length: VOLUME_SEGMENTS }, (_, i) => (
                <span key={i} class={'tv-vol-seg' + (i < litSegs ? ' lit' : '')} />
              ))}
            </div>
            <input
              class="dimmer-native-input horizontal"
              type="range"
              aria-label="Volume"
              aria-valuetext={volText}
              min={0}
              max={100}
              value={volRange.shown}
              onInput={(e) => volRange.previewValue(e.currentTarget.valueAsNumber)}
              onChange={(e) => void volRange.commit(e.currentTarget.valueAsNumber)}
              onBlur={volRange.releaseUncommitted}
            />
          </div>
        )}
      </div>

      <div class={'tv-drawer-grid' + (hasPad ? ' has-pad' : '')}>
        {hasPad && (
          <div class="remote-console">
            <div class="remote-wheel" role="group" aria-label="Directional pad">
              <span class="wheel-cross" aria-hidden="true" />
              <button
                type="button"
                class="wheel-dir wheel-up"
                aria-label="Up"
                onClick={() => void apply({ key: 'KEY_UP' })}
              >
                <ChevronUp />
              </button>
              <button
                type="button"
                class="wheel-dir wheel-left"
                aria-label="Left"
                onClick={() => void apply({ key: 'KEY_LEFT' })}
              >
                <ChevronLeft />
              </button>
              <button
                type="button"
                class="wheel-ok"
                aria-label="Enter"
                onClick={() => void apply({ key: 'KEY_ENTER' })}
              >
                OK
              </button>
              <button
                type="button"
                class="wheel-dir wheel-right"
                aria-label="Right"
                onClick={() => void apply({ key: 'KEY_RIGHT' })}
              >
                <ChevronRight />
              </button>
              <button
                type="button"
                class="wheel-dir wheel-down"
                aria-label="Down"
                onClick={() => void apply({ key: 'KEY_DOWN' })}
              >
                <ChevronDown />
              </button>
            </div>

            <div class="remote-nav-strip" role="group" aria-label="TV navigation">
              <button
                type="button"
                class="remote-key-pill"
                onClick={() => void apply({ key: 'KEY_RETURN' })}
              >
                <CornerUpLeft />
                <span>Back</span>
              </button>
              <button
                type="button"
                class="remote-key-pill"
                onClick={() => void apply({ key: 'KEY_HOME' })}
              >
                <House />
                <span>Home</span>
              </button>
              {can('mute') && (
                <button
                  type="button"
                  class={'remote-key-pill' + (d.current.mute ? ' active' : '')}
                  aria-pressed={!!d.current.mute}
                  onClick={() => void apply({ mute: !d.current.mute })}
                >
                  {d.current.mute ? <Volume2 /> : <VolumeX />}
                  <span>{d.current.mute ? 'Unmute' : 'Mute'}</span>
                </button>
              )}
            </div>

            <div class="remote-rockers">
              <div class="rocker-pill" role="group" aria-label="Volume rocker">
                <button
                  type="button"
                  class="rocker-end"
                  aria-label="Volume up"
                  onClick={() => void apply({ key: 'KEY_VOLUP' })}
                >
                  +
                </button>
                <span class="rocker-mid">VOL</span>
                <button
                  type="button"
                  class="rocker-end"
                  aria-label="Volume down"
                  onClick={() => void apply({ key: 'KEY_VOLDOWN' })}
                >
                  −
                </button>
              </div>
              <div class="rocker-utility">
                <button
                  type="button"
                  class="rkey-btn"
                  onClick={() => void apply({ key: 'KEY_MENU' })}
                >
                  Menu
                </button>
                <button
                  type="button"
                  class="rkey-btn"
                  onClick={() => void apply({ key: 'KEY_EXIT' })}
                >
                  Exit
                </button>
              </div>
              <div class="rocker-pill" role="group" aria-label="Channel rocker">
                <button
                  type="button"
                  class="rocker-end"
                  aria-label="Channel up"
                  onClick={() => void apply({ key: 'KEY_CHUP' })}
                >
                  <ChevronUp />
                </button>
                <span class="rocker-mid">CH</span>
                <button
                  type="button"
                  class="rocker-end"
                  aria-label="Channel down"
                  onClick={() => void apply({ key: 'KEY_CHDOWN' })}
                >
                  <ChevronDown />
                </button>
              </div>
            </div>
          </div>
        )}

        <div class="tv-col">
          {!hasPad && can('mute') && (
            <button
              type="button"
              class={'mute-pill' + (d.current.mute ? ' active' : '')}
              aria-pressed={!!d.current.mute}
              onClick={() => void apply({ mute: !d.current.mute })}
            >
              {d.current.mute ? <Volume2 /> : <VolumeX />}
              <span>{d.current.mute ? 'Unmute' : 'Mute'}</span>
            </button>
          )}
          {can('source') && !!d.sources?.length && (
            <div class="effect-row">
              <span class="field-label">Input</span>
              <div class="pill-group sources">
                {d.sources.map((src) => {
                  const selected = d.current.source === src
                  return (
                    <button
                      key={src}
                      type="button"
                      class={'pill-option' + (selected ? ' active' : '')}
                      aria-pressed={selected}
                      onClick={() => void apply({ source: src })}
                    >
                      {src}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          {playback.length > 0 && (
            <div class="effect-row">
              <span class="field-label">Playback</span>
              <div class="playback-row">
                {playback.map(([k, Icon, label]) => (
                  <button
                    key={k}
                    type="button"
                    class="icon-pill"
                    aria-label={label}
                    title={label}
                    onClick={() => void apply({ playback: k })}
                  >
                    <Icon />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function rgbTint(rgb?: number[]) {
  if (!rgb || rgb.length !== 3) return undefined
  return `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]})`
}

export function DeviceView({
  d,
  apply,
  edit,
  openDetails,
  powerPending,
  variant = 'tall',
  size,
  drawerOpen = false,
  minimal = false,
  editing = false,
  outlet = '',
  showRoom = true,
  theme = 'obsidian',
  onLongPress,
}: {
  d: Device
  apply: Apply
  edit: () => void
  openDetails: () => void
  powerPending: boolean
  variant?: 'tall' | 'half'
  size?: TileSize
  drawerOpen?: boolean
  minimal?: boolean
  editing?: boolean
  outlet?: string
  showRoom?: boolean
  theme?: ResolvedTheme
  onLongPress?: () => void
}) {
  const tileSize: TileSize = size ?? (variant === 'tall' ? '1x2' : '1x1')
  const effectiveVariant: 'tall' | 'half' =
    tileSize === '1x2' || tileSize === '2x2' ? 'tall' : 'half'
  const isLight = d.domain === 'light'
  const isSwitch = d.domain === 'switch'
  const isMedia = d.domain === 'media_player'
  const isOnline = available(d)
  const active = on(d)
  const hasBrightness = isLight && d.controls.includes('brightness')
  const hasVolume = isMedia && d.controls.includes('volume')
  const glyph = deviceGlyphKind(d, outlet)

  const primaryValue = hasBrightness
    ? (d.current.brightness ?? 100)
    : hasVolume
      ? (d.current.volume ?? 0)
      : 100
  const primaryUnknown = hasBrightness
    ? d.current.brightness === undefined
    : hasVolume
      ? d.current.volume === undefined
      : false
  const primaryMin = hasVolume ? 0 : 1

  const memoryLevelRef = useRef<number>(hasBrightness ? (d.current.brightness ?? 70) : 70)
  if (hasBrightness && active && d.current.brightness !== undefined) {
    memoryLevelRef.current = d.current.brightness
  }

  const range = useOptimisticRange(primaryValue, (n) =>
    hasBrightness
      ? apply(active ? { brightness: n } : { power: true, brightness: n })
      : apply({ volume: n }),
  )

  const tileRef = useRef<HTMLElement>(null)
  const wellRef = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)
  const suppressClick = useRef(false)
  const longPressTimer = useRef<number>()
  const dragState = useRef<{
    active: boolean
    axis: 'v' | 'h' | null
    sx: number
    sy: number
    lastVal: number
    fromWell: boolean
  }>({ active: false, axis: null, sx: 0, sy: 0, lastVal: primaryValue, fromWell: false })

  function clearLongPress() {
    clearTimeout(longPressTimer.current)
    longPressTimer.current = undefined
  }

  useEffect(() => clearLongPress, [])

  const isVerticalDimmer = hasBrightness && effectiveVariant === 'tall'
  const canDragSurface =
    !editing && isOnline && ((hasBrightness && (active || minimal)) || (hasVolume && active))
  const visuallyLit = active || (dragging && hasBrightness)
  const level = visuallyLit ? (hasBrightness || hasVolume ? range.shown : 100) : 0
  const levelPct = Math.max(0, Math.min(100, (100 * (level - primaryMin)) / (100 - primaryMin)))
  const missing = primaryUnknown && range.moving === undefined && !dragging

  const hasSecondary = isLight
    ? Boolean(d.bounds || d.controls.includes('rgb') || d.effects?.length || hasBrightness)
    : isMedia
      ? Boolean(
          d.controls.includes('source') ||
          d.controls.includes('key') ||
          d.controls.includes('play') ||
          hasVolume,
        )
      : false

  const palette = isLight ? deviceLightPalette(d, theme) : undefined
  const lightVars = palette ? lightStyleVars(palette, visuallyLit ? Math.max(18, level) : 0) : {}
  const tint = isLight && visuallyLit ? rgbTint(d.current.rgb) : undefined

  const roomTag = showRoom ? d.room : ''
  const lightMeta = d.current.kelvin
    ? minimal
      ? `${d.current.kelvin} K`
      : `${d.current.kelvin} K · ${kelvinMoodLabel(d.current.kelvin)}`
    : d.current.effect
      ? d.current.effect
      : ''

  const subtext = !isOnline
    ? roomTag || 'Unreachable'
    : isSwitch
      ? roomTag || (outlet && outlet !== d.name ? outlet.replace(/^Swayam\s+/i, '') : '')
      : !visuallyLit
        ? roomTag
        : isLight
          ? [lightMeta, roomTag].filter(Boolean).join(' · ')
          : [d.current.source, d.current.mute ? 'Muted' : roomTag].filter(Boolean).join(' · ')

  const readout = !isOnline
    ? 'Offline'
    : !visuallyLit
      ? isMedia
        ? 'Standby'
        : 'Off'
      : hasBrightness
        ? missing
          ? 'On'
          : `${range.shown}%`
        : hasVolume
          ? d.current.mute
            ? 'Muted'
            : missing
              ? 'On'
              : `${range.shown}%`
          : 'On'

  function computeFromPointer(clientX: number, clientY: number, vertical: boolean) {
    const rect = (wellRef.current ?? tileRef.current)?.getBoundingClientRect()
    if (!rect) return range.shown
    const pad = Math.min(10, Math.floor((vertical ? rect.height : rect.width) * 0.08))
    const span = Math.max(1, (vertical ? rect.height : rect.width) - pad * 2)
    const ratio = vertical
      ? (rect.bottom - pad - clientY) / span
      : (clientX - (rect.left + pad)) / span
    const clamped = Math.max(0, Math.min(1, ratio))
    return Math.round(primaryMin + clamped * (100 - primaryMin))
  }

  function onPointerDown(e: PointerEvent) {
    if (editing) return
    const target = e.target as HTMLElement | null
    const inButton = Boolean(target?.closest('button, input'))
    if (onLongPress && !inButton) {
      clearLongPress()
      longPressTimer.current = window.setTimeout(() => {
        suppressClick.current = true
        dragState.current.active = false
        setDragging(false)
        onLongPress()
      }, 550)
    }
    if (!canDragSurface || inButton) return
    const fromWell = Boolean(target?.closest('.dimmer-well'))
    dragState.current = {
      active: true,
      axis: null,
      sx: e.clientX,
      sy: e.clientY,
      lastVal: range.shown,
      fromWell,
    }
  }

  function onPointerMove(e: PointerEvent) {
    const st = dragState.current
    if (longPressTimer.current !== undefined && st.active) {
      if (Math.abs(e.clientX - st.sx) > 8 || Math.abs(e.clientY - st.sy) > 8) clearLongPress()
    }
    if (!st.active) return
    const vertical = isVerticalDimmer
    const dx = Math.abs(e.clientX - st.sx)
    const dy = Math.abs(e.clientY - st.sy)
    if (!st.axis && (dx > 6 || dy > 6)) {
      clearLongPress()
      const wantsThisAxis = vertical ? dy >= dx * 0.65 : dx >= dy * 0.65
      st.axis = wantsThisAxis ? (vertical ? 'v' : 'h') : null
      if (!st.axis) {
        st.active = false
        return
      }
      setDragging(true)
      try {
        tileRef.current?.setPointerCapture(e.pointerId)
      } catch {
        // Ignore if pointer already ended on older WebViews.
      }
    }
    if (st.axis) {
      e.preventDefault()
      const next = computeFromPointer(e.clientX, e.clientY, st.axis === 'v')
      st.lastVal = next
      range.previewValue(next)
    }
  }

  function onPointerUp(e: PointerEvent) {
    clearLongPress()
    const st = dragState.current
    if (!st.active) return
    st.active = false
    if (st.axis) {
      st.axis = null
      setDragging(false)
      suppressClick.current = true
      window.setTimeout(() => {
        suppressClick.current = false
      }, 220)
      void range.commit(st.lastVal)
    } else if (st.fromWell && hasBrightness && isOnline) {
      // Tap-to-jump directly inside the dimmer well
      const jumped = computeFromPointer(e.clientX, e.clientY, isVerticalDimmer)
      suppressClick.current = true
      window.setTimeout(() => {
        suppressClick.current = false
      }, 220)
      void range.commit(jumped)
    }
  }

  function onPointerCancel() {
    clearLongPress()
    const st = dragState.current
    if (!st.active) return
    st.active = false
    if (st.axis) {
      st.axis = null
      setDragging(false)
      suppressClick.current = true
      window.setTimeout(() => {
        suppressClick.current = false
      }, 220)
      range.releaseUncommitted()
    }
  }

  function togglePower() {
    if (editing || powerPending || !d.controls.includes('power') || (!isOnline && !isMedia)) return
    void apply({ power: !active })
  }

  function onTileClick(e: MouseEvent) {
    if (editing) return
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    const target = e.target as HTMLElement | null
    if (target?.closest('button, input')) return
    // Media tile body opens Remote safely — never accidentally shuts off the TV mid-show!
    if (isMedia) {
      if (hasSecondary) openDetails()
      return
    }
    // A lit dimmer bar owns its tap-to-level gesture; an unlit bar wakes the light.
    if (target?.closest('.dimmer-well') && active && canDragSurface) return
    // Whole-tile tap toggles lights and switches in every layout.
    togglePower()
  }

  const litSegments =
    isMedia && active && hasVolume && !d.current.mute
      ? Math.round((range.shown / 100) * VOLUME_SEGMENTS)
      : 0

  const renderPowerButton = () =>
    !editing && d.controls.includes('power') ? (
      <button
        type="button"
        class={'power' + (powerPending ? ' is-pending' : '')}
        aria-label={'Power ' + d.name}
        aria-pressed={active}
        aria-busy={powerPending}
        disabled={powerPending || (!isOnline && !isMedia)}
        onClick={(e) => {
          e.stopPropagation()
          if (suppressClick.current) {
            suppressClick.current = false
            return
          }
          togglePower()
        }}
      >
        <Power />
      </button>
    ) : null

  return (
    <article
      ref={tileRef}
      class={
        'device tile ' +
        effectiveVariant +
        ' tile-' +
        tileSize +
        (minimal ? ' minimal' : '') +
        (editing ? ' is-editing' : '') +
        (isLight ? ' is-light' : isSwitch ? ' is-switch' : ' is-media') +
        (hasBrightness ? ' is-dimmable' : ' is-binary') +
        (isVerticalDimmer ? ' is-vertical-dimmer' : '') +
        (visuallyLit ? ' lit' : ' is-off') +
        (!isOnline ? ' is-offline' : '') +
        (powerPending ? ' is-pending' : '') +
        (levelPct > 0 ? ' has-level' : '') +
        (canDragSurface ? ' draggable' : '') +
        (dragging ? ' dragging' : '')
      }
      style={{
        '--level': levelPct + '%',
        '--memory-level': Math.max(4, Math.min(96, memoryLevelRef.current)) + '%',
        ...(tint ? { '--tile-rgb': tint } : {}),
        ...lightVars,
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onClick={onTileClick}
    >
      {/* Indirect ambient light washes (dimmable bezel glow, ceiling cove wash, OLED TV sheen) */}
      {isLight && hasBrightness && <div class="tile-ambient-bounce" aria-hidden="true" />}
      {isLight && !hasBrightness && <div class="tile-cove-wash" aria-hidden="true" />}
      {isMedia && <div class="tile-tv-sheen" aria-hidden="true" />}

      {/* Tile Header — Clean unboxed icon + controls on top row, full-width title below */}
      <div class="tile-head">
        <div class="tile-top-bar">
          <span
            class={'glyph-mark' + (visuallyLit ? ' is-lit' : '') + (!isOnline ? ' is-offline' : '')}
            aria-hidden="true"
          >
            <DeviceIconGlyph kind={glyph} />
          </span>

          <div class="tile-head-actions">
            {!minimal && !editing && (
              <button
                type="button"
                class="icon-subtle tile-edit-btn"
                aria-label={'Edit ' + d.name}
                title={'Edit ' + d.name}
                onClick={(e) => {
                  e.stopPropagation()
                  edit()
                }}
              >
                <Ellipsis />
              </button>
            )}
            {isVerticalDimmer
              ? !editing &&
                hasSecondary && (
                  <button
                    type="button"
                    class={minimal ? 'tile-cue' : 'tune-pill'}
                    aria-label={`Open ${d.name} controls`}
                    title={`Tune ${d.name}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      openDetails()
                    }}
                  >
                    <SlidersHorizontal />
                    {!minimal && <span>Tune</span>}
                  </button>
                )
              : renderPowerButton()}
          </div>
        </div>

        <div class="tile-title-wrap">
          <h3>{d.name}</h3>
          {(subtext || tint) && (
            <small>
              {tint && <span class="rgb-dot" style={{ background: tint }} />}
              <span class="tile-sub-text">{subtext}</span>
            </small>
          )}
        </div>
      </div>

      {/* Centerpiece: Fluted Reeded Architectural Glass Vertical Dimmer (1x2 / 2x2) */}
      {isVerticalDimmer && (
        <div ref={wellRef} class="dimmer-well vertical">
          {!visuallyLit && isOnline && <div class="dimmer-memory" aria-hidden="true" />}
          <div class="dimmer-bar" aria-hidden="true">
            <span class="dimmer-grip" />
          </div>
          <div class="dimmer-reeds" aria-hidden="true" />
          {!minimal && active && isOnline && !drawerOpen && (
            <input
              class="dimmer-native-input vertical"
              type="range"
              aria-label="Brightness"
              aria-valuetext={missing ? 'Not reported' : `${range.shown}%`}
              data-unreported={missing ? '' : undefined}
              min={primaryMin}
              max={100}
              value={range.shown}
              onInput={(e) => range.previewValue(e.currentTarget.valueAsNumber)}
              onChange={(e) => void range.commit(e.currentTarget.valueAsNumber)}
              onBlur={range.releaseUncommitted}
            />
          )}
        </div>
      )}

      {/* Centerpiece: Fluted Reeded Architectural Glass Horizontal Dimmer (1x1 / 2x1) */}
      {hasBrightness && !isVerticalDimmer && (
        <div ref={wellRef} class="dimmer-well horizontal">
          {!visuallyLit && isOnline && <div class="dimmer-memory" aria-hidden="true" />}
          <div class="dimmer-bar" aria-hidden="true">
            <span class="dimmer-grip" />
          </div>
          <div class="dimmer-reeds" aria-hidden="true" />
          <span class="dimmer-inline-readout tabular">{readout}</span>
          {!minimal && active && isOnline && !drawerOpen && (
            <input
              class="dimmer-native-input horizontal"
              type="range"
              aria-label="Brightness"
              aria-valuetext={missing ? 'Not reported' : `${range.shown}%`}
              data-unreported={missing ? '' : undefined}
              min={primaryMin}
              max={100}
              value={range.shown}
              onInput={(e) => range.previewValue(e.currentTarget.valueAsNumber)}
              onChange={(e) => void range.commit(e.currentTarget.valueAsNumber)}
              onBlur={range.releaseUncommitted}
            />
          )}
        </div>
      )}

      {/* Centerpiece: Binary Light & Smart Switch Tactile Glowing Indicator Bar */}
      {(isSwitch || (isLight && !hasBrightness)) && (
        <div class="switch-led-track" aria-hidden="true">
          <span class="switch-led-slit" />
        </div>
      )}

      {/* Centerpiece: Samsung TV Segmented Volume LED Meter */}
      {isMedia && hasVolume && active && isOnline && (
        <div class="tv-vol-wrap">
          <div class="tv-vol-bars" aria-hidden="true">
            {Array.from({ length: VOLUME_SEGMENTS }, (_, i) => (
              <span key={i} class={'tv-vol-seg' + (i < litSegments ? ' lit' : '')} />
            ))}
          </div>
          {!minimal && !drawerOpen && (
            <input
              class="dimmer-native-input horizontal"
              type="range"
              aria-label="Volume"
              aria-valuetext={missing ? 'Not reported' : `${range.shown}%`}
              data-unreported={missing ? '' : undefined}
              min={0}
              max={100}
              value={range.shown}
              onInput={(e) => range.previewValue(e.currentTarget.valueAsNumber)}
              onChange={(e) => void range.commit(e.currentTarget.valueAsNumber)}
              onBlur={range.releaseUncommitted}
            />
          )}
        </div>
      )}

      {/* Tile Footer: Decoupled Metric + Secondary Action or Bottom-Anchored Power */}
      <div class="tile-foot">
        <div class="tile-metric">
          {!isOnline ? (
            <span class="offline-pill">
              <WifiOff />
              Offline
            </span>
          ) : (
            <span class="tile-readout tabular">{readout}</span>
          )}
        </div>

        {!editing && (
          <div class="tile-quick">
            {isVerticalDimmer ? (
              renderPowerButton()
            ) : (
              <>
                {isMedia && active && d.controls.includes('mute') && !minimal && (
                  <button
                    type="button"
                    class={'icon-subtle tv-mute-btn' + (d.current.mute ? ' active' : '')}
                    aria-label={d.current.mute ? 'Unmute ' + d.name : 'Mute ' + d.name}
                    aria-pressed={!!d.current.mute}
                    onClick={(e) => {
                      e.stopPropagation()
                      void apply({ mute: !d.current.mute })
                    }}
                  >
                    {d.current.mute ? <Volume2 /> : <VolumeX />}
                  </button>
                )}
                {hasSecondary && (
                  <button
                    type="button"
                    class={minimal ? 'tile-cue remote-cue' : 'tune-pill'}
                    aria-label={`Open ${d.name} controls`}
                    onClick={(e) => {
                      e.stopPropagation()
                      openDetails()
                    }}
                  >
                    {isLight ? <SlidersHorizontal /> : <Tv />}
                    {(!minimal || isMedia) && <span>{isLight ? 'Tune' : 'Remote'}</span>}
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </article>
  )
}

function formatScenePreview(
  rule: Rule,
  devices: Record<string, Device>,
  now?: Date,
  timeZone?: string,
): string[] {
  const targets = sceneTargets(rule, now, timeZone)
  const items: string[] = []
  for (const [id, vals] of Object.entries(targets)) {
    const dev = devices[id]
    if (!dev) continue
    if (vals.power === false) items.push(`${dev.name} Off`)
    else if (vals.brightness !== undefined) items.push(`${dev.name} ${vals.brightness}%`)
    else if (vals.source) items.push(`${dev.name} · ${vals.source}`)
    else items.push(`${dev.name} On`)
  }
  return items
}

export function SceneTile({
  rule,
  devices,
  running,
  size,
  now,
  timeZone,
  minimal = false,
  editing = false,
  onRun,
  onEdit,
  onLongPress,
}: {
  rule: Rule
  devices: Record<string, Device>
  running: boolean
  size: TileSize
  now?: Date
  timeZone?: string
  minimal?: boolean
  editing?: boolean
  onRun: () => void
  onEdit: () => void
  onLongPress?: () => void
}) {
  const variant = size === '1x2' || size === '2x2' ? 'tall' : 'half'
  const stats = sceneMatchStats(rule, devices, now, timeZone)
  const matched = stats.allMatched
  const showPreview = size === '2x1' || size === '2x2' || size === '1x2'
  const previewItems = showPreview ? formatScenePreview(rule, devices, now, timeZone) : []
  const activeWin = stats.activeWindow
  const suppressClick = useRef(false)
  const longPressTimer = useRef<number>()
  const origin = useRef<{ x: number; y: number }>()

  function clearLongPress() {
    clearTimeout(longPressTimer.current)
    longPressTimer.current = undefined
  }

  useEffect(() => clearLongPress, [])

  function onPointerDown(e: PointerEvent) {
    if (editing || !onLongPress) return
    const target = e.target as HTMLElement | null
    if (target?.closest('.tile-cue, .scene-edit-btn')) return
    origin.current = { x: e.clientX, y: e.clientY }
    clearLongPress()
    longPressTimer.current = window.setTimeout(() => {
      suppressClick.current = true
      onLongPress()
    }, 550)
  }

  function onPointerMove(e: PointerEvent) {
    if (longPressTimer.current === undefined || !origin.current) return
    if (Math.abs(e.clientX - origin.current.x) > 8 || Math.abs(e.clientY - origin.current.y) > 8) {
      clearLongPress()
    }
  }

  function handleActivate(e: MouseEvent) {
    if (editing) return
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    const target = e.target as HTMLElement | null
    if (target?.closest('.tile-cue, .scene-edit-btn')) return
    if (!running && rule.enabled && !rule.issues) onRun()
  }

  const deviceLabel = `${stats.total} ${stats.total === 1 ? 'device' : 'devices'}`
  const subtitle = rule.issues
    ? rule.issues
    : !rule.enabled
      ? 'Paused'
      : running
        ? activeWin
          ? `Applying ${activeWin.name}…`
          : 'Applying…'
        : activeWin
          ? matched
            ? `Active · ${activeWin.name}`
            : `${activeWin.name} · ${deviceLabel}`
          : matched
            ? `Active · ${deviceLabel}`
            : deviceLabel

  return (
    <article
      class={
        'tile scene-tile ' +
        variant +
        ' tile-' +
        size +
        (minimal ? ' minimal' : '') +
        (editing ? ' is-editing' : '') +
        (matched ? ' matched' : '') +
        (running ? ' running' : '') +
        (!rule.enabled || rule.issues ? ' is-paused' : '')
      }
      role={editing ? undefined : 'button'}
      tabIndex={editing ? undefined : 0}
      aria-label={`Run scene ${rule.name}`}
      aria-pressed={matched}
      aria-busy={running}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={clearLongPress}
      onPointerCancel={clearLongPress}
      onClick={handleActivate}
      onKeyDown={(e) => {
        if (!editing && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          if (!running && rule.enabled && !rule.issues) onRun()
        }
      }}
    >
      <div class="scene-wash" aria-hidden="true" />
      <div class="tile-head">
        <div class="scene-identity">
          <span class={'symbol' + (matched || running ? ' lit-symbol' : '')}>
            <SceneIconGlyph icon={rule.icon} />
          </span>
          <div class="tile-title-wrap">
            <h3>{rule.name}</h3>
            <small>{subtitle}</small>
          </div>
        </div>
        {!editing && (
          <button
            type="button"
            class={minimal ? 'tile-cue scene-edit-btn' : 'icon-subtle scene-edit-btn'}
            aria-label={'Edit scene ' + rule.name}
            onClick={(e) => {
              e.stopPropagation()
              onEdit()
            }}
          >
            <Ellipsis />
          </button>
        )}
      </div>
      {showPreview && previewItems.length > 0 && (
        <div class="scene-preview" aria-hidden="true">
          {previewItems.slice(0, size === '2x2' ? 5 : 3).map((line) => (
            <span class="scene-chip" key={line}>
              {line}
            </span>
          ))}
        </div>
      )}
      <div class="tile-foot">
        <span class={'scene-status' + (matched ? ' matched' : '') + (running ? ' running' : '')}>
          {running ? (
            <>
              <LoaderCircle class="spin" />
              <span>Applying…</span>
            </>
          ) : matched ? (
            <>
              <Check />
              <span>Active</span>
            </>
          ) : (
            <>
              <Play />
              <span>{minimal ? 'Apply' : 'Run scene'}</span>
            </>
          )}
        </span>
      </div>
    </article>
  )
}

export type DockEntry = {
  item: LayoutItem
  rule: Rule
}

function describeRuleSubtitle(
  rule: Rule,
  running: boolean,
  matched: boolean,
  activeWindowName?: string,
  deviceCount?: number,
): string {
  if (rule.issues) return rule.issues
  if (running) return rule.kind === 'scene' ? 'Applying…' : 'Running now'
  if (!rule.enabled) return 'Paused'
  if (rule.kind === 'scene') {
    if (activeWindowName) return matched ? `Active · ${activeWindowName}` : activeWindowName
    if (matched) return 'Active now'
    return deviceCount ? `${deviceCount} ${deviceCount === 1 ? 'device' : 'devices'}` : 'On demand'
  }
  if (rule.trigger.kind === 'time') return 'Daily · ' + rule.trigger.at
  if (rule.trigger.kind === 'state') return 'Auto trigger'
  return 'Routine'
}

export function AutomationPill({
  entry,
  idx,
  total,
  devices,
  running,
  now,
  timeZone,
  editing,
  minimal,
  onTrigger,
  onOpenMenu,
  onMove,
  onUnpin,
}: {
  entry: DockEntry
  idx: number
  total: number
  devices: Record<string, Device>
  running: boolean
  now?: Date
  timeZone?: string
  editing: boolean
  minimal: boolean
  onTrigger: (rule: Rule, running: boolean) => void
  onOpenMenu: (rule: Rule) => void
  onMove: (kind: 'scene' | 'routine', id: string, delta: -1 | 1) => void
  onUnpin: (kind: 'scene' | 'routine', id: string) => void
}) {
  const { rule } = entry
  const isScene = rule.kind === 'scene'
  const stats = isScene ? sceneMatchStats(rule, devices, now, timeZone) : undefined
  const matched = Boolean(stats?.allMatched)
  const paused = !rule.enabled || Boolean(rule.issues)
  const isAutoTrigger = !isScene && rule.trigger.kind !== 'manual'
  const subtitle = !minimal
    ? describeRuleSubtitle(rule, running, matched, stats?.activeWindow?.name, stats?.total)
    : ''

  const suppressClick = useRef(false)
  const longPressTimer = useRef<number>()
  const origin = useRef<{ x: number; y: number }>()

  function clearLongPress() {
    clearTimeout(longPressTimer.current)
    longPressTimer.current = undefined
  }

  useEffect(() => clearLongPress, [])

  function onPointerDown(e: PointerEvent) {
    if (editing) return
    origin.current = { x: e.clientX, y: e.clientY }
    clearLongPress()
    longPressTimer.current = window.setTimeout(() => {
      suppressClick.current = true
      onOpenMenu(rule)
    }, 450)
  }

  function onPointerMove(e: PointerEvent) {
    if (longPressTimer.current === undefined || !origin.current) return
    if (Math.abs(e.clientX - origin.current.x) > 8 || Math.abs(e.clientY - origin.current.y) > 8) {
      clearLongPress()
    }
  }

  function handleClick() {
    if (editing) return
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    if (running) {
      onTrigger(rule, true)
    } else if (paused) {
      onOpenMenu(rule)
    } else {
      onTrigger(rule, false)
    }
  }

  if (editing) {
    return (
      <div
        class={'automation-pill is-editing' + (paused ? ' is-paused' : '')}
        aria-label={'Layout controls for ' + rule.name}
      >
        <button
          type="button"
          class="dock-edit-btn"
          aria-label={'Move ' + rule.name + ' earlier'}
          disabled={idx === 0}
          onClick={() => onMove(rule.kind, rule.id!, -1)}
        >
          <ChevronLeft />
        </button>
        <span class="dock-glyph">
          <SceneIconGlyph icon={rule.icon} fallback={isScene ? 'sparkles' : 'workflow'} />
        </span>
        <span class="dock-label">{rule.name}</span>
        <button
          type="button"
          class="dock-edit-btn"
          aria-label={'Move ' + rule.name + ' later'}
          disabled={idx === total - 1}
          onClick={() => onMove(rule.kind, rule.id!, 1)}
        >
          <ChevronRight />
        </button>
        <button
          type="button"
          class="dock-edit-btn unpin"
          aria-label={'Unpin ' + rule.name + ' from Home'}
          title="Unpin from Home"
          onClick={() => onUnpin(rule.kind, rule.id!)}
        >
          <X />
        </button>
      </div>
    )
  }

  return (
    <button
      type="button"
      class={
        'automation-pill' +
        (minimal ? ' is-dock-pill' : ' is-scene-card') +
        (isScene ? ' is-scene' : ' is-routine') +
        (running ? ' is-running' : '') +
        (!running && matched ? ' is-matched' : '') +
        (paused ? ' is-paused' : '')
      }
      aria-label={
        running
          ? `Stop ${rule.name}`
          : paused
            ? `${rule.name} (paused)`
            : `${isScene ? 'Apply scene' : 'Run automation'} ${rule.name}`
      }
      aria-pressed={running || matched}
      aria-busy={running}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={clearLongPress}
      onPointerCancel={clearLongPress}
      onContextMenu={(e) => {
        e.preventDefault()
        clearLongPress()
        onOpenMenu(rule)
      }}
      onClick={handleClick}
    >
      <span class="dock-glyph" aria-hidden="true">
        {running ? (
          isScene ? (
            <LoaderCircle class="spin" />
          ) : (
            <Square />
          )
        ) : (
          <SceneIconGlyph icon={rule.icon} fallback={isScene ? 'sparkles' : 'workflow'} />
        )}
      </span>
      <span class="dock-copy">
        <span class="dock-label">{rule.name}</span>
        {subtitle && <span class="dock-sub">{subtitle}</span>}
      </span>
      {running || matched ? (
        <span class="dock-live-dot" aria-hidden="true" />
      ) : isAutoTrigger &&
        !paused &&
        !(rule.trigger.kind === 'time' && rule.icon === 'clock') &&
        !(rule.trigger.kind === 'state' && rule.icon === 'zap') ? (
        <span class="dock-trigger-badge" aria-hidden="true">
          {rule.trigger.kind === 'time' ? <Clock /> : <Zap />}
        </span>
      ) : null}
    </button>
  )
}

export function AutomationDock({
  items,
  devices,
  activeIds,
  now,
  timeZone,
  editing,
  minimal,
  hasHiddenDock,
  onTrigger,
  onEdit,
  onToggleEnabled,
  onUnpin,
  onMove,
  onOpenAll,
  onEnterEditLayout,
}: {
  items: DockEntry[]
  devices: Record<string, Device>
  activeIds: string[]
  now?: Date
  timeZone?: string
  editing: boolean
  minimal: boolean
  hasHiddenDock: boolean
  onTrigger: (rule: Rule, running: boolean) => void
  onEdit: (rule: Rule) => void
  onToggleEnabled: (rule: Rule) => void
  onUnpin: (kind: 'scene' | 'routine', id: string) => void
  onMove: (kind: 'scene' | 'routine', id: string, delta: -1 | 1) => void
  onOpenAll: () => void
  onEnterEditLayout: () => void
}) {
  const railRef = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState({ left: false, right: false })
  const [menuRuleId, setMenuRuleId] = useState<string>()

  const menuEntry = menuRuleId ? items.find((x) => x.rule.id === menuRuleId) : undefined
  const menuRule = menuEntry?.rule

  useEffect(() => {
    if (!menuRule) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuRuleId(undefined)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuRule])

  useEffect(() => {
    if (editing && menuRuleId) setMenuRuleId(undefined)
  }, [editing, menuRuleId])

  useEffect(() => {
    const el = railRef.current
    if (!el) {
      setOverflow({ left: false, right: false })
      return
    }
    const measure = () => {
      const left = el.scrollLeft > 4
      const right = el.scrollWidth - el.clientWidth - el.scrollLeft > 4
      setOverflow((prev) => (prev.left === left && prev.right === right ? prev : { left, right }))
    }
    measure()
    el.addEventListener('scroll', measure, { passive: true })
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : undefined
    ro?.observe(el)
    return () => {
      el.removeEventListener('scroll', measure)
      ro?.disconnect()
    }
  }, [items.length, editing])

  if (items.length === 0) {
    if (!editing || !hasHiddenDock) return null
    return (
      <section class={'automation-dock is-empty' + (minimal ? ' is-panel-dock' : '')}>
        <span class="dock-empty-hint">
          Pinned scenes &amp; automations appear here · tap an item below to pin
        </span>
      </section>
    )
  }

  const ordered =
    !editing && items.length >= 7
      ? [
          ...items.filter((x) => x.rule.id && activeIds.includes(x.rule.id)),
          ...items.filter((x) => !x.rule.id || !activeIds.includes(x.rule.id)),
        ]
      : items

  const densityClass =
    ordered.length <= 4 ? 'is-four' : ordered.length <= 6 ? 'is-compact' : 'is-many'
  const showAllTrailing = !editing && ordered.length >= 7

  const menuRunning = Boolean(menuRule?.id && activeIds.includes(menuRule.id))
  const menuStats =
    menuRule && menuRule.kind === 'scene'
      ? sceneMatchStats(menuRule, devices, now, timeZone)
      : undefined

  return (
    <>
      <section
        class={
          'automation-dock ' +
          densityClass +
          (minimal ? ' is-panel-dock' : ' is-web-dock') +
          (editing ? ' is-editing' : '')
        }
        aria-label="Quick automations"
      >
        {!minimal && !editing && (
          <div class="section-kicker spread">
            <span>Scenes &amp; Moods</span>
            <button type="button" class="kicker-link" onClick={onOpenAll}>
              Manage
              <ChevronRight />
            </button>
          </div>
        )}
        <div class="automation-dock-row">
          <div
            ref={railRef}
            class={
              'automation-rail' +
              (overflow.left ? ' fade-left' : '') +
              (overflow.right ? ' fade-right' : '')
            }
          >
            {ordered.map((entry, idx) => (
              <AutomationPill
                key={`${entry.item.kind}:${entry.item.id}`}
                entry={entry}
                idx={idx}
                total={ordered.length}
                devices={devices}
                running={Boolean(entry.rule.id && activeIds.includes(entry.rule.id))}
                now={now}
                timeZone={timeZone}
                editing={editing}
                minimal={minimal}
                onTrigger={onTrigger}
                onOpenMenu={(r) => setMenuRuleId(r.id)}
                onMove={onMove}
                onUnpin={onUnpin}
              />
            ))}
          </div>
          {showAllTrailing && (
            <button
              type="button"
              class="automation-all-btn"
              aria-label="All automations"
              onClick={onOpenAll}
            >
              <Workflow />
              <span>All</span>
            </button>
          )}
        </div>
      </section>

      {menuRule && (
        <div class="dock-menu-layer">
          <div class="drawer-scrim" onClick={() => setMenuRuleId(undefined)} />
          <div class="dock-sheet" role="dialog" aria-modal="true" aria-label={menuRule.name}>
            <div class="spread dock-sheet-head">
              <div class="scene-identity">
                <span
                  class={'symbol' + (menuRunning || menuStats?.allMatched ? ' lit-symbol' : '')}
                >
                  <SceneIconGlyph
                    icon={menuRule.icon}
                    fallback={menuRule.kind === 'scene' ? 'sparkles' : 'workflow'}
                  />
                </span>
                <div class="tile-title-wrap">
                  <h3>{menuRule.name}</h3>
                  <small>
                    {describeRuleSubtitle(
                      menuRule,
                      menuRunning,
                      Boolean(menuStats?.allMatched),
                      menuStats?.activeWindow?.name,
                      menuStats?.total,
                    )}
                  </small>
                </div>
              </div>
              <button
                type="button"
                class="icon-subtle"
                aria-label="Close"
                onClick={() => setMenuRuleId(undefined)}
              >
                <X />
              </button>
            </div>

            <div class="dock-sheet-actions">
              <button
                type="button"
                class={menuRunning ? 'danger' : 'primary'}
                disabled={!menuRunning && (!menuRule.enabled || Boolean(menuRule.issues))}
                onClick={() => {
                  onTrigger(menuRule, menuRunning)
                  setMenuRuleId(undefined)
                }}
              >
                {menuRunning ? (
                  <>
                    <Square />
                    Stop
                  </>
                ) : (
                  <>
                    <Play />
                    {menuRule.kind === 'scene' ? 'Apply now' : 'Run now'}
                  </>
                )}
              </button>
              <button
                type="button"
                class="pill-btn"
                disabled={Boolean(menuRule.issues)}
                onClick={() => {
                  onToggleEnabled(menuRule)
                  setMenuRuleId(undefined)
                }}
              >
                {menuRule.enabled ? <Pause /> : <Play />}
                {menuRule.enabled ? 'Pause' : 'Resume'}
              </button>
              <button
                type="button"
                class="pill-btn"
                onClick={() => {
                  setMenuRuleId(undefined)
                  onEdit(menuRule)
                }}
              >
                <Pencil />
                Edit
              </button>
              <button
                type="button"
                class="pill-btn"
                onClick={() => {
                  setMenuRuleId(undefined)
                  onUnpin(menuRule.kind, menuRule.id!)
                }}
              >
                <PinOff />
                Unpin
              </button>
              <button
                type="button"
                class="pill-btn"
                onClick={() => {
                  setMenuRuleId(undefined)
                  onEnterEditLayout()
                }}
              >
                <LayoutGrid />
                Reorder
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export function DeviceDrawer({
  d,
  apply,
  edit,
  close,
  powerPending,
  theme = 'obsidian',
}: {
  d: Device
  apply: Apply
  edit: () => void
  close: () => void
  powerPending: boolean
  theme?: ResolvedTheme
}) {
  const isLight = d.domain === 'light'
  const active = on(d)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close])

  return (
    <div class="drawer-layer">
      <div class="drawer-scrim" onClick={close} />
      <aside
        class={'drawer' + (!isLight ? ' drawer-wide' : '')}
        role="dialog"
        aria-modal="true"
        aria-label={d.name + ' controls'}
      >
        <div class="drawer-head">
          <div class="grow">
            <h2>{d.name}</h2>
            <small>
              {isLight
                ? 'Light Tuning Studio'
                : d.domain === 'media_player'
                  ? 'TV Remote'
                  : 'Device'}{' '}
              · {d.room} · {available(d) ? d.state : 'offline'}
            </small>
          </div>
          <div class="drawer-head-actions">
            <button
              type="button"
              class="icon-subtle"
              aria-label="Device settings"
              title="Edit device"
              onClick={edit}
            >
              <Ellipsis />
            </button>
            {d.controls.includes('power') && (
              <button
                type="button"
                class={'power' + (powerPending ? ' is-pending' : '')}
                aria-label={'Toggle ' + d.name}
                aria-pressed={active}
                aria-busy={powerPending}
                disabled={powerPending || (!available(d) && d.domain !== 'media_player')}
                onClick={() => void apply({ power: !active })}
              >
                <Power />
              </button>
            )}
            <span class="drawer-head-sep" aria-hidden="true" />
            <button type="button" class="icon-subtle" aria-label="Close panel" onClick={close}>
              <X />
            </button>
          </div>
        </div>

        <div class="drawer-body">
          {!active ? (
            <div class="drawer-off">
              <div class="orb-stage is-sleeping" aria-hidden="true">
                <div class="orb-sphere is-off" />
              </div>
              <p>
                {d.name} is currently {available(d) ? d.state : 'offline'}.
              </p>
              {d.controls.includes('power') && (
                <button
                  type="button"
                  class="primary"
                  disabled={powerPending || (!available(d) && d.domain !== 'media_player')}
                  onClick={() => void apply({ power: true })}
                >
                  <Power />
                  Turn on
                </button>
              )}
            </div>
          ) : d.domain === 'switch' ? (
            <button type="button" onClick={edit}>
              Edit name and room
            </button>
          ) : isLight ? (
            <LightControls items={[d]} apply={apply} theme={theme} />
          ) : (
            <TvDrawerControls d={d} apply={apply} />
          )}
        </div>
      </aside>
    </div>
  )
}

export function RoomView({
  room,
  devices,
  apply,
  openTone,
}: {
  room: string
  devices: Device[]
  apply: Apply
  openTone: () => void
}) {
  const lights = devices.filter((d) => d.domain === 'light')
  const lit = lights.filter(on)
  return (
    <section class="room-strip">
      <div class="room-meta">
        <strong>{room}</strong>
        <small>
          {lit.length} of {lightCount(lights.length)} on
        </small>
      </div>
      <div class="room-actions">
        <button type="button" class="pill-btn" onClick={() => void apply({ power: true })}>
          <Sun />
          Lights on
        </button>
        <button type="button" class="pill-btn" onClick={() => void apply({ power: false })}>
          <SunDim />
          Lights off
        </button>
        {lit.length > 0 && (
          <button type="button" class="pill-btn accent" onClick={openTone}>
            <SlidersHorizontal />
            Room tone
          </button>
        )}
      </div>
    </section>
  )
}

export function RoomDrawer({
  room,
  devices,
  apply,
  close,
  theme = 'obsidian',
}: {
  room: string
  devices: Device[]
  apply: Apply
  close: () => void
  theme?: ResolvedTheme
}) {
  const lights = devices.filter((d) => d.domain === 'light')
  const lit = lights.filter(on)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close])

  return (
    <div class="drawer-layer">
      <div class="drawer-scrim" onClick={close} />
      <aside class="drawer" role="dialog" aria-modal="true" aria-label={room + ' lighting'}>
        <div class="drawer-head">
          <div class="grow">
            <h2>{room}</h2>
            <small>
              {lit.length} of {lightCount(lights.length)} on
            </small>
          </div>
          <div class="drawer-head-actions">
            <button type="button" class="pill-btn" onClick={() => void apply({ power: true })}>
              <Sun />
              On
            </button>
            <button type="button" class="pill-btn" onClick={() => void apply({ power: false })}>
              <SunDim />
              Off
            </button>
            <button type="button" class="icon-subtle" aria-label="Close panel" onClick={close}>
              <X />
            </button>
          </div>
        </div>
        <div class="drawer-body">
          {lit.length > 0 ? (
            <LightControls items={lit} apply={apply} theme={theme} />
          ) : (
            <div class="drawer-off">
              <p>Turn on a light in {room} to adjust brightness, tone, or colour together.</p>
            </div>
          )}
        </div>
      </aside>
    </div>
  )
}
