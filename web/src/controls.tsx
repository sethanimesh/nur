import { useEffect, useRef, useState } from 'preact/hooks'
import { Ellipsis, Lightbulb, Power, Sun, SunDim, Tv, Volume2, VolumeX } from 'lucide-preact'
import {
  activePreset,
  available,
  lightCount,
  on,
  fromHex,
  rgbHex,
  remoteKeys,
  type Device,
  type Settings,
  type Endpoint,
} from './domain'

type Apply = (values: Settings) => Promise<boolean>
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
  const shown = moving ?? value
  const missing = unknown && moving === undefined
  const label = missing ? (preset ?? 'Not reported') : String(shown) + unit
  return (
    <label class="slider">
      <span>
        {name}
        <b>{label}</b>
      </span>
      <input
        aria-label={name}
        aria-valuetext={label}
        data-unreported={missing ? '' : undefined}
        class={temperature ? 'temperature' : ''}
        style={{ '--position': (100 * (shown - min)) / (max - min) + '%' }}
        type="range"
        min={min}
        max={max}
        value={shown}
        onInput={(e) => {
          cancel()
          dragging.current = true
          set(e.currentTarget.valueAsNumber)
        }}
        onChange={(e) => void commit(e.currentTarget.valueAsNumber)}
        onBlur={() => {
          if (dragging.current) set(undefined)
        }}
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
  return (
    <div class="light-controls">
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
        <label class="spread">
          Colour
          <input
            type="color"
            aria-label="Colour"
            value={rgbHex(colors[0].current.rgb ?? [254, 188, 78])}
            onChange={(e) => apply({ rgb: fromHex(e.currentTarget.value) })}
          />
        </label>
      )}
      {items.length === 1 && !!items[0].effects?.length && (
        <label>
          Effect
          <select
            value={items[0].current.effect ?? ''}
            onChange={(e) => apply({ effect: e.currentTarget.value })}
          >
            <option value="" disabled>
              Choose effect
            </option>
            {items[0].effects.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
      )}
    </div>
  )
}
function TvControls({ d, apply }: { d: Device; apply: Apply }) {
  const can = (key: string) => d.controls.includes(key)
  return (
    <div class="light-controls">
      {can('volume') && (
        <Slider
          name="Volume"
          unknown={d.current.volume === undefined}
          value={d.current.volume ?? 0}
          min={0}
          apply={(volume) => apply({ volume })}
        />
      )}
      {can('source') && !!d.sources?.length && (
        <label>
          Input
          <select
            value={d.current.source ?? ''}
            onChange={(e) => apply({ source: e.currentTarget.value })}
          >
            <option disabled value="">
              Choose input
            </option>
            {d.sources.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
      )}
      <div class="flow">
        {can('mute') && (
          <button aria-pressed={!!d.current.mute} onClick={() => apply({ mute: !d.current.mute })}>
            {d.current.mute ? <Volume2 /> : <VolumeX />}
            {d.current.mute ? 'Unmute' : 'Mute'}
          </button>
        )}
        {['play', 'pause', 'stop', 'next', 'previous'].filter(can).map((k) => (
          <button key={k} onClick={() => apply({ playback: k })}>
            {k}
          </button>
        ))}
      </div>
      {can('key') && (
        <details>
          <summary>Remote keys</summary>
          <div class="flow">
            {remoteKeys.map((k) => (
              <button key={k} onClick={() => apply({ key: 'KEY_' + k })}>
                {k}
              </button>
            ))}
          </div>
        </details>
      )}
    </div>
  )
}

export function DeviceView({
  d,
  apply,
  edit,
  powerPending,
}: {
  d: Device
  apply: Apply
  edit: () => void
  powerPending: boolean
}) {
  const isLight = d.domain === 'light'
  const active = on(d)
  return (
    <article class={'device' + (active ? ' lit' : '')}>
      <div class="spread">
        <span class="symbol">{isLight ? <Lightbulb /> : <Tv />}</span>
        <div class="grow">
          <h3>{d.name}</h3>
          <small>
            {d.room} · {available(d) ? d.state : 'offline'}
          </small>
        </div>
        <button class="plain" aria-label={'Edit ' + d.name} onClick={edit}>
          <Ellipsis />
        </button>
        {d.controls.includes('power') && (
          <button
            class="power"
            aria-label={'Power ' + d.name}
            aria-pressed={active}
            aria-busy={powerPending}
            disabled={powerPending || (!available(d) && isLight)}
            onClick={() => apply({ power: !active })}
          >
            <Power />
          </button>
        )}
      </div>
      {active &&
        (isLight ? (
          <LightControls items={[d]} apply={apply} />
        ) : (
          <TvControls d={d} apply={apply} />
        ))}
    </article>
  )
}

export function RoomView({
  room,
  devices,
  apply,
}: {
  room: string
  devices: Device[]
  apply: Apply
}) {
  const lights = devices.filter((d) => d.domain == 'light')
  const lit = lights.filter(on)
  return (
    <section class="room">
      <div class="spread">
        <div class="grow">
          <h2>{room}</h2>
          <small>
            {lit.length} of {lightCount(lights.length)} on
          </small>
        </div>
        <button class="subtle" onClick={() => apply({ power: true })}>
          <Sun />
          All on
        </button>
        <button class="subtle" onClick={() => apply({ power: false })}>
          <SunDim />
          All off
        </button>
      </div>
      {lit.length > 0 && <LightControls items={lit} apply={apply} />}
    </section>
  )
}
