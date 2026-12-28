import { useEffect, useRef, useState } from 'preact/hooks'
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Ellipsis,
  LayoutGrid,
  Lightbulb,
  LoaderCircle,
  Pencil,
  PinOff,
  Plug,
  Pause,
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
import { SceneIconGlyph } from './icons'

export type Apply = (values: Settings) => Promise<boolean>

const SWATCHES: Array<{ name: string; hex: string }> = [
  { name: 'Candle', hex: '#f4a95a' },
  { name: 'Champagne', hex: '#f5d28c' },
  { name: 'Terracotta', hex: '#e57c63' },
  { name: 'Twilight', hex: '#b68ef2' },
  { name: 'Mist', hex: '#77b8d8' },
  { name: 'Sage', hex: '#7ac49d' },
]

const TV_UTILITY_KEYS: Array<[string, string]> = [
  ['RETURN', 'Back'],
  ['HOME', 'Home'],
  ['MENU', 'Menu'],
  ['EXIT', 'Exit'],
  ['VOLUP', 'Vol +'],
  ['VOLDOWN', 'Vol −'],
  ['CHUP', 'CH +'],
  ['CHDOWN', 'CH −'],
]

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
  unknown = false,
  preset,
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
}) {
  const { moving, shown, previewValue, commit, releaseUncommitted } = useOptimisticRange(
    value,
    apply,
  )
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
        class={temperature ? 'temperature' : ''}
        style={{ '--position': pct + '%' }}
        type="range"
        min={min}
        max={max}
        value={shown}
        onInput={(e) => previewValue(e.currentTarget.valueAsNumber)}
        onChange={(e) => void commit(e.currentTarget.valueAsNumber)}
        onBlur={releaseUncommitted}
      />
    </label>
  )
}

export function LightControls({ items, apply }: { items: Endpoint[]; apply: Apply }) {
  const dim = items.filter((i) => i.controls.includes('brightness'))
  const white = items.filter((i) => i.bounds)
  const colors = items.filter((i) => i.controls.includes('rgb'))
  const lo = Math.min(...white.map((d) => d.bounds![0]))
  const hi = Math.max(...white.map((d) => d.bounds![1]))
  const avg = (values: number[]) =>
    Math.round(values.reduce((sum, n) => sum + n, 0) / values.length)
  const activeHex = colors.length > 0 ? rgbHex(colors[0].current.rgb ?? [244, 169, 90]) : ''
  const effects = items.length === 1 ? (items[0].effects ?? []) : []

  return (
    <div class="drawer-controls">
      {dim.length > 0 && (
        <Slider
          name="Brightness"
          unknown={dim.some((i) => i.current.brightness === undefined)}
          value={avg(dim.map((i) => i.current.brightness ?? 100))}
          apply={(brightness) => apply({ brightness })}
        />
      )}
      {white.length > 0 && lo < hi && (
        <Slider
          name="White temperature"
          min={lo}
          max={hi}
          temperature
          preset={activePreset(white)}
          unit=" K"
          unknown={white.some((i) => i.current.kelvin === undefined)}
          value={avg(white.map((i) => i.current.kelvin ?? Math.round((lo + hi) / 2)))}
          apply={(kelvin) => apply({ kelvin })}
        />
      )}
      {colors.length > 0 && (
        <div class="colour-row">
          <span class="field-label">Colour</span>
          <div class="swatches">
            {SWATCHES.map((s) => (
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

  return (
    <div class={'tv-drawer-grid' + (hasPad ? ' has-pad' : '')}>
      <div class="tv-col">
        {can('volume') && (
          <div class="volume-row">
            <Slider
              name="Volume"
              unknown={d.current.volume === undefined}
              value={d.current.volume ?? 0}
              min={0}
              apply={(volume) => apply({ volume })}
            />
            {can('mute') && (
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
          </div>
        )}
        {!can('volume') && can('mute') && (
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

      {hasPad && (
        <div class="remote-pad">
          <div class="dpad" role="group" aria-label="Directional pad">
            <span />
            <button
              type="button"
              class="dpad-btn"
              aria-label="Up"
              onClick={() => void apply({ key: 'KEY_UP' })}
            >
              <ChevronUp />
            </button>
            <span />
            <button
              type="button"
              class="dpad-btn"
              aria-label="Left"
              onClick={() => void apply({ key: 'KEY_LEFT' })}
            >
              <ChevronLeft />
            </button>
            <button
              type="button"
              class="dpad-ok"
              aria-label="Enter"
              onClick={() => void apply({ key: 'KEY_ENTER' })}
            >
              OK
            </button>
            <button
              type="button"
              class="dpad-btn"
              aria-label="Right"
              onClick={() => void apply({ key: 'KEY_RIGHT' })}
            >
              <ChevronRight />
            </button>
            <span />
            <button
              type="button"
              class="dpad-btn"
              aria-label="Down"
              onClick={() => void apply({ key: 'KEY_DOWN' })}
            >
              <ChevronDown />
            </button>
            <span />
          </div>
          <div class="remote-keys">
            {TV_UTILITY_KEYS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                class="rkey-btn"
                onClick={() => void apply({ key: 'KEY_' + key })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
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
  onLongPress?: () => void
}) {
  const tileSize: TileSize = size ?? (variant === 'tall' ? '1x2' : '1x1')
  const effectiveVariant: 'tall' | 'half' =
    tileSize === '1x2' || tileSize === '2x2' ? 'tall' : 'half'
  const isLight = d.domain === 'light'
  const active = on(d)
  const hasBrightness = isLight && d.controls.includes('brightness')
  const hasVolume = !isLight && d.controls.includes('volume')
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

  const range = useOptimisticRange(primaryValue, (n) =>
    hasBrightness
      ? apply(active ? { brightness: n } : { power: true, brightness: n })
      : apply({ volume: n }),
  )

  const tileRef = useRef<HTMLElement>(null)
  const [dragging, setDragging] = useState(false)
  const suppressClick = useRef(false)
  const longPressTimer = useRef<number>()
  const dragState = useRef<{
    active: boolean
    axis: 'v' | 'h' | null
    sx: number
    sy: number
    lastVal: number
  }>({ active: false, axis: null, sx: 0, sy: 0, lastVal: primaryValue })

  function clearLongPress() {
    clearTimeout(longPressTimer.current)
    longPressTimer.current = undefined
  }

  useEffect(() => clearLongPress, [])

  const canDragSurface =
    !editing && ((hasBrightness && (minimal ? available(d) : active)) || (hasVolume && active))
  const visuallyLit = active || (dragging && hasBrightness)
  const level = visuallyLit ? (hasBrightness || hasVolume ? range.shown : 100) : 0
  const levelPct = Math.max(0, Math.min(100, (100 * (level - primaryMin)) / (100 - primaryMin)))
  const missing = primaryUnknown && range.moving === undefined && !dragging

  const hasSecondary = isLight
    ? Boolean(d.bounds || d.controls.includes('rgb') || d.effects?.length || hasBrightness)
    : Boolean(
        d.controls.includes('source') ||
        d.controls.includes('key') ||
        d.controls.includes('play') ||
        hasVolume,
      )

  const roomTag = showRoom ? d.room : ''
  const subtext =
    d.domain === 'switch'
      ? [outlet, roomTag].filter(Boolean).join(' · ')
      : !available(d)
        ? [roomTag, 'offline'].filter(Boolean).join(' · ')
        : !visuallyLit
          ? minimal
            ? roomTag
            : `${d.room} · ${d.state}`
          : isLight
            ? [
                d.current.kelvin ? `${d.current.kelvin} K` : d.current.effect,
                d.current.kelvin && d.current.effect ? d.current.effect : roomTag,
              ]
                .filter(Boolean)
                .join(' · ')
            : [d.current.source, d.current.mute ? 'Muted' : roomTag].filter(Boolean).join(' · ')

  const readout = !available(d)
    ? 'Offline'
    : !visuallyLit
      ? d.domain !== 'media_player'
        ? 'Off'
        : 'Standby'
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

  const tint = isLight && visuallyLit ? rgbTint(d.current.rgb) : undefined

  function computeFromPointer(clientX: number, clientY: number, vertical: boolean) {
    const rect = tileRef.current?.getBoundingClientRect()
    if (!rect) return range.shown
    const pad = Math.min(12, Math.floor((vertical ? rect.height : rect.width) * 0.12))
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
    const inButton = Boolean(
      minimal
        ? target?.closest('.tile-cue, button.power, input')
        : target?.closest('button, input'),
    )
    if (onLongPress && !inButton) {
      clearLongPress()
      longPressTimer.current = window.setTimeout(() => {
        suppressClick.current = true
        dragState.current.active = false
        setDragging(false)
        onLongPress()
      }, 550)
    }
    if (!canDragSurface) return
    if (minimal ? target?.closest('.tile-cue, input') : target?.closest('button, input')) return
    dragState.current = {
      active: true,
      axis: null,
      sx: e.clientX,
      sy: e.clientY,
      lastVal: range.shown,
    }
  }

  function onPointerMove(e: PointerEvent) {
    const st = dragState.current
    if (longPressTimer.current !== undefined && st.active) {
      if (Math.abs(e.clientX - st.sx) > 8 || Math.abs(e.clientY - st.sy) > 8) clearLongPress()
    }
    if (!st.active) return
    const vertical =
      effectiveVariant === 'tall' &&
      matchMedia('(orientation: landscape) and (max-height: 560px)').matches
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

  function onPointerUp() {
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
    if (
      editing ||
      powerPending ||
      !d.controls.includes('power') ||
      (!available(d) && d.domain !== 'media_player')
    )
      return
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
    togglePower()
  }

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
        (isLight ? ' is-light' : d.domain === 'switch' ? ' is-switch' : ' is-media') +
        (visuallyLit ? ' lit' : '') +
        (levelPct > 0 ? ' has-level' : '') +
        (canDragSurface ? ' draggable' : '') +
        (dragging ? ' dragging' : '')
      }
      style={{
        '--level': levelPct + '%',
        ...(tint ? { '--tile-rgb': tint } : {}),
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onClick={minimal ? onTileClick : undefined}
    >
      <div class="tile-fill" aria-hidden="true" />

      <div class="tile-head">
        {minimal ? (
          <div class="tile-title-wrap">
            <h3>{d.name}</h3>
            {(subtext || tint) && (
              <small>
                {tint && <span class="rgb-dot" style={{ background: tint }} />}
                {subtext}
              </small>
            )}
          </div>
        ) : (
          <button
            type="button"
            class="tile-identity"
            disabled={editing}
            onClick={d.domain === 'switch' ? edit : openDetails}
            aria-label={d.domain === 'switch' ? 'Configure ' + d.name : `Open ${d.name} controls`}
          >
            <span class="symbol">
              {isLight ? <Lightbulb /> : d.domain === 'switch' ? <Plug /> : <Tv />}
            </span>
            <span class="tile-title-wrap">
              <h3>{d.name}</h3>
              <small>
                {tint && <span class="rgb-dot" style={{ background: tint }} />}
                {subtext}
              </small>
            </span>
          </button>
        )}

        <div class="tile-head-actions">
          {!minimal && !editing && (
            <button type="button" class="icon-subtle" aria-label={'Edit ' + d.name} onClick={edit}>
              <Ellipsis />
            </button>
          )}
          {!editing && d.controls.includes('power') && (
            <button
              type="button"
              class="power"
              aria-label={'Power ' + d.name}
              aria-pressed={active}
              aria-busy={powerPending}
              disabled={powerPending || (!available(d) && d.domain !== 'media_player')}
              onClick={() => {
                if (suppressClick.current) {
                  suppressClick.current = false
                  return
                }
                togglePower()
              }}
            >
              <Power />
            </button>
          )}
        </div>
      </div>

      <div class="tile-foot">
        <div class="tile-metric">
          <span class="tile-readout tabular">{readout}</span>
          {!minimal && canDragSurface && (
            <span class="tile-hint">{isLight ? 'Slide to dim' : 'Slide for volume'}</span>
          )}
        </div>

        {!editing && (
          <div class="tile-quick">
            {minimal ? (
              d.domain === 'switch' ? (
                <button type="button" class="tile-cue" aria-label={'Edit ' + d.name} onClick={edit}>
                  <Ellipsis />
                </button>
              ) : (
                hasSecondary && (
                  <button
                    type="button"
                    class="tile-cue"
                    aria-label={`Open ${d.name} controls`}
                    onClick={(e) => {
                      e.stopPropagation()
                      openDetails()
                    }}
                  >
                    {isLight ? <SlidersHorizontal /> : <ChevronRight />}
                  </button>
                )
              )
            ) : (
              <>
                {!isLight && active && d.controls.includes('mute') && (
                  <button
                    type="button"
                    class={'icon-subtle' + (d.current.mute ? ' active' : '')}
                    aria-label={d.current.mute ? 'Unmute ' + d.name : 'Mute ' + d.name}
                    aria-pressed={!!d.current.mute}
                    onClick={() => void apply({ mute: !d.current.mute })}
                  >
                    {d.current.mute ? <Volume2 /> : <VolumeX />}
                  </button>
                )}
                {hasSecondary && (
                  <button
                    type="button"
                    class="tune-pill"
                    onClick={d.domain === 'switch' ? edit : openDetails}
                  >
                    <SlidersHorizontal />
                    <span>{isLight ? 'Tune' : 'Remote'}</span>
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {!minimal && canDragSurface && !drawerOpen && (
        <div class="tile-range-wrap">
          <input
            class="tile-range"
            type="range"
            aria-label={hasBrightness ? 'Brightness' : 'Volume'}
            aria-valuetext={missing ? 'Not reported' : `${range.shown}%`}
            data-unreported={missing ? '' : undefined}
            style={{ '--position': levelPct + '%' }}
            min={primaryMin}
            max={100}
            value={range.shown}
            onInput={(e) => range.previewValue(e.currentTarget.valueAsNumber)}
            onChange={(e) => void range.commit(e.currentTarget.valueAsNumber)}
            onBlur={range.releaseUncommitted}
          />
        </div>
      )}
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
          <span class={'symbol' + (matched || running ? ' active' : '')}>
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
          {previewItems.length > (size === '2x2' ? 5 : 3) && (
            <span class="scene-chip">+{previewItems.length - (size === '2x2' ? 5 : 3)}</span>
          )}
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
): string {
  if (rule.issues) return rule.issues
  if (running) return rule.kind === 'scene' ? 'Applying…' : 'Running now'
  if (!rule.enabled) return 'Paused'
  if (rule.kind === 'scene') {
    if (activeWindowName) return matched ? `Active · ${activeWindowName}` : activeWindowName
    return matched ? 'Active scene' : 'Scene · On demand'
  }
  if (rule.trigger.kind === 'time') return 'Daily at ' + rule.trigger.at
  if (rule.trigger.kind === 'state') return 'When a device changes'
  return 'Automation · On demand'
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
      <span class="dock-label">{rule.name}</span>
      {running && !isScene ? (
        <span class="dock-live-dot" aria-hidden="true" />
      ) : !running &&
        isAutoTrigger &&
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
          Pinned automations appear here · tap an item below to pin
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
    ordered.length <= 3 ? 'is-balanced' : ordered.length <= 6 ? 'is-compact' : 'is-many'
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
      </section>

      {menuRule && (
        <div class="dock-menu-layer">
          <div class="drawer-scrim" onClick={() => setMenuRuleId(undefined)} />
          <div class="dock-sheet" role="dialog" aria-modal="true" aria-label={menuRule.name}>
            <div class="spread dock-sheet-head">
              <div class="scene-identity">
                <span class={'symbol' + (menuRunning || menuStats?.allMatched ? ' active' : '')}>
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
}: {
  d: Device
  apply: Apply
  edit: () => void
  close: () => void
  powerPending: boolean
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
              {d.room} · {available(d) ? d.state : 'offline'}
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
                class="power"
                aria-label={'Toggle ' + d.name}
                aria-pressed={active}
                aria-busy={powerPending}
                disabled={powerPending || (!available(d) && d.domain !== 'media_player')}
                onClick={() => void apply({ power: !active })}
              >
                <Power />
              </button>
            )}
            <button type="button" class="icon-subtle" aria-label="Close panel" onClick={close}>
              <X />
            </button>
          </div>
        </div>

        <div class="drawer-body">
          {!active ? (
            <div class="drawer-off">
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
            <LightControls items={[d]} apply={apply} />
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
          All on
        </button>
        <button type="button" class="pill-btn" onClick={() => void apply({ power: false })}>
          <SunDim />
          All off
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
}: {
  room: string
  devices: Device[]
  apply: Apply
  close: () => void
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
            <LightControls items={lit} apply={apply} />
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
