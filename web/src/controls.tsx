import { useEffect, useRef, useState } from 'preact/hooks'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Ellipsis,
  Lightbulb,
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
  X,
} from 'lucide-preact'
import {
  activePreset,
  available,
  fromHex,
  lightCount,
  on,
  rgbHex,
  type Device,
  type Endpoint,
  type Settings,
} from './domain'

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
  drawerOpen = false,
}: {
  d: Device
  apply: Apply
  edit: () => void
  openDetails: () => void
  powerPending: boolean
  variant?: 'tall' | 'half'
  drawerOpen?: boolean
}) {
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
    hasBrightness ? apply({ brightness: n }) : apply({ volume: n }),
  )

  const tileRef = useRef<HTMLElement>(null)
  const dragState = useRef<{
    active: boolean
    axis: 'v' | 'h' | null
    sx: number
    sy: number
    lastVal: number
  }>({ active: false, axis: null, sx: 0, sy: 0, lastVal: primaryValue })

  const canDragSurface = active && (hasBrightness || hasVolume)
  const level = active ? (hasBrightness || hasVolume ? range.shown : 100) : 0
  const levelPct = Math.max(0, Math.min(100, (100 * (level - primaryMin)) / (100 - primaryMin)))
  const missing = primaryUnknown && range.moving === undefined

  const hasSecondary = isLight
    ? Boolean(d.bounds || d.controls.includes('rgb') || d.effects?.length || hasBrightness)
    : Boolean(
        d.controls.includes('source') ||
        d.controls.includes('key') ||
        d.controls.includes('play') ||
        hasVolume,
      )

  const subtext = !available(d)
    ? `${d.room} · offline`
    : !active
      ? `${d.room} · ${d.state}`
      : isLight
        ? [
            d.current.kelvin ? `${d.current.kelvin} K` : d.current.effect,
            d.current.kelvin && d.current.effect ? d.current.effect : d.room,
          ]
            .filter(Boolean)
            .join(' · ')
        : [d.current.source, d.current.mute ? 'Muted' : d.room].filter(Boolean).join(' · ')

  const readout = !available(d)
    ? 'Offline'
    : !active
      ? isLight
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

  const tint = isLight && active ? rgbTint(d.current.rgb) : undefined

  function computeFromPointer(clientX: number, clientY: number, vertical: boolean) {
    const rect = tileRef.current?.getBoundingClientRect()
    if (!rect) return range.shown
    const ratio = vertical
      ? (rect.bottom - clientY) / rect.height
      : (clientX - rect.left) / rect.width
    const clamped = Math.max(0, Math.min(1, ratio))
    return Math.round(primaryMin + clamped * (100 - primaryMin))
  }

  function onPointerDown(e: PointerEvent) {
    if (!canDragSurface) return
    const target = e.target as HTMLElement | null
    if (target?.closest('button, input')) return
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
    if (!st.active) return
    const vertical =
      variant === 'tall' && matchMedia('(orientation: landscape) and (max-height: 540px)').matches
    const dx = Math.abs(e.clientX - st.sx)
    const dy = Math.abs(e.clientY - st.sy)
    if (!st.axis && (dx > 7 || dy > 7)) {
      const wantsThisAxis = vertical ? dy >= dx : dx >= dy
      st.axis = wantsThisAxis ? (vertical ? 'v' : 'h') : null
      if (!st.axis) {
        st.active = false
        return
      }
      tileRef.current?.setPointerCapture(e.pointerId)
    }
    if (st.axis) {
      e.preventDefault()
      const next = computeFromPointer(e.clientX, e.clientY, st.axis === 'v')
      st.lastVal = next
      range.previewValue(next)
    }
  }

  function onPointerUp() {
    const st = dragState.current
    if (!st.active) return
    st.active = false
    if (st.axis) {
      st.axis = null
      void range.commit(st.lastVal)
    }
  }

  return (
    <article
      ref={tileRef}
      class={
        'device tile ' +
        variant +
        (isLight ? ' is-light' : ' is-media') +
        (active ? ' lit' : '') +
        (canDragSurface ? ' draggable' : '')
      }
      style={{
        '--level': levelPct + '%',
        ...(tint ? { '--tile-rgb': tint } : {}),
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <div class="tile-fill" aria-hidden="true" />

      <div class="tile-head">
        <button
          type="button"
          class="tile-identity"
          onClick={openDetails}
          aria-label={`Open ${d.name} controls`}
        >
          <span class="symbol">{isLight ? <Lightbulb /> : <Tv />}</span>
          <span class="tile-title-wrap">
            <h3>{d.name}</h3>
            <small>
              {tint && <span class="rgb-dot" style={{ background: tint }} />}
              {subtext}
            </small>
          </span>
        </button>

        <div class="tile-head-actions">
          <button type="button" class="icon-subtle" aria-label={'Edit ' + d.name} onClick={edit}>
            <Ellipsis />
          </button>
          {d.controls.includes('power') && (
            <button
              type="button"
              class="power"
              aria-label={'Power ' + d.name}
              aria-pressed={active}
              aria-busy={powerPending}
              disabled={powerPending || (!available(d) && isLight)}
              onClick={() => void apply({ power: !active })}
            >
              <Power />
            </button>
          )}
        </div>
      </div>

      <div class="tile-foot">
        <div class="tile-metric">
          <span class="tile-readout tabular">{readout}</span>
          {canDragSurface && (
            <span class="tile-hint">{isLight ? 'Slide to dim' : 'Slide for volume'}</span>
          )}
        </div>

        <div class="tile-quick">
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
            <button type="button" class="tune-pill" onClick={openDetails}>
              <SlidersHorizontal />
              <span>{isLight ? 'Tune' : 'Remote'}</span>
            </button>
          )}
        </div>
      </div>

      {canDragSurface && !drawerOpen && (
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
                disabled={powerPending || (!available(d) && isLight)}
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
                  disabled={powerPending || (!available(d) && isLight)}
                  onClick={() => void apply({ power: true })}
                >
                  <Power />
                  Turn on
                </button>
              )}
            </div>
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
