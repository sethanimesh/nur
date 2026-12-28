import { useState } from 'preact/hooks'
import {
  ArrowDown,
  ArrowUp,
  Camera,
  ChevronLeft,
  ChevronRight,
  Clock,
  Plus,
  Trash2,
} from 'lucide-preact'
import type { EditProps } from './setup'
import {
  SCENE_ICONS,
  available,
  buildSceneExamples,
  captureDeviceEntry,
  clockMinutes,
  fromHex,
  on,
  outletLabel,
  reconcileLayout,
  remoteKeys,
  rgbHex,
  sceneEntriesToSteps,
  stepsToSceneEntries,
  timeInWindow,
  type Condition,
  type Device,
  type Rule,
  type SceneEntry,
  type SceneExample,
  type SceneIcon,
  type Settings,
  type State,
  type Step,
  type Test,
} from './domain'
import { DeviceIconGlyph, SceneIconGlyph } from './icons'
import { CURATED_SWATCHES, deviceGlyphKind } from './light'

const SCENE_SWATCHES = CURATED_SWATCHES.map((s) => s.hex)

type Update<T> = { value: T; change: (v: T) => void; s: State }
const states = ['on', 'off', 'playing', 'paused', 'idle']
const labels: Record<string, string> = {
  power: 'Power',
  brightness: 'Brightness',
  kelvin: 'White temperature',
  rgb: 'Colour',
  effect: 'Effect',
  volume: 'Volume',
  mute: 'Mute',
  playback: 'Playback',
  key: 'Remote key',
  source: 'Source',
}

function Pick({
  value,
  options,
  change,
  title,
}: {
  title: string
  value: string
  options: Record<string, string>
  change: (x: string) => void
}) {
  return (
    <select aria-label={title} value={value} onChange={(e) => change(e.currentTarget.value)}>
      {!(value in options) && (
        <option value={value} disabled>
          Choose {title}
        </option>
      )}
      {Object.entries(options).map(([id, name]) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  )
}
const choices = (list: string[]) => Object.fromEntries(list.map((k) => [k, k]))
function defaultTest(s: State): Test {
  return { device: Object.keys(s.devices)[0] ?? '', state: 'on' }
}
function Check({
  value,
  change,
  s,
  simple = false,
  depth = 0,
}: Update<Condition> & { simple?: boolean; depth?: number }) {
  const group = 'op' in value
  return (
    <div class="stack tight">
      {!simple && (
        <Pick
          title="Condition type"
          value={group ? value.op : 'test'}
          options={
            depth < 5
              ? { test: 'Device state', all: 'All of', any: 'Any of', not: 'Not' }
              : { test: 'Device state' }
          }
          change={(op) =>
            change(
              op === 'test'
                ? defaultTest(s)
                : { op: op as 'all' | 'any' | 'not', parts: [defaultTest(s)] },
            )
          }
        />
      )}
      {group ? (
        <div class="branch">
          {value.parts.map((part, i) => (
            <div class="step" key={i}>
              <Check
                depth={depth + 1}
                value={part}
                s={s}
                change={(p) =>
                  change({ ...value, parts: value.parts.map((t, j) => (j === i ? p : t)) })
                }
              />
              {value.parts.length > 1 && (
                <button
                  type="button"
                  onClick={() => change({ ...value, parts: value.parts.filter((_, j) => i !== j) })}
                >
                  Remove condition
                </button>
              )}
            </div>
          ))}
          {value.op !== 'not' && (
            <button onClick={() => change({ ...value, parts: [...value.parts, defaultTest(s)] })}>
              Add condition
            </button>
          )}
        </div>
      ) : (
        <div class="flow">
          <Pick
            title="device"
            value={value.device}
            options={Object.fromEntries(
              Object.values(s.devices).map((d) => [d.id, d.name + ' · ' + d.room]),
            )}
            change={(device) => change({ ...value, device })}
          />
          <Pick
            title="state"
            value={value.state}
            options={choices(states)}
            change={(state) => change({ ...value, state })}
          />
        </div>
      )}
    </div>
  )
}
function Action({ s, value, change }: Update<Extract<Step, { op: 'set' }>>) {
  const selected = Object.values(s.devices).filter((d) => value.targets.includes(d.id))
  const controls = new Set(selected.flatMap((d) => d.controls))
  const [field] = Object.keys(value.values) as (keyof Settings)[]
  const val = value.values[field]
  const effects = selected.flatMap((d) => d.effects ?? [])
  const sources = selected.flatMap((d) => d.sources ?? [])
  const supported = Object.fromEntries(Object.entries(labels).filter(([k]) => controls.has(k)))
  const set = (k: string, v: unknown) => change({ ...value, values: { [k]: v } })
  const opts: Record<string, string[]> = {
    effect: effects,
    source: sources,
    playback: ['play', 'pause', 'stop', 'next', 'previous'].filter((k) => controls.has(k)),
    key: remoteKeys.map((k) => 'KEY_' + k),
  }
  const defaults: Record<string, unknown> = {
    power: true,
    mute: true,
    brightness: 30,
    kelvin: 4000,
    volume: 15,
    rgb: [255, 128, 32],
  }
  return (
    <>
      <div class="checks">
        {Object.values(s.devices).map((d) => (
          <label class="check" key={d.id}>
            <input
              type="checkbox"
              checked={value.targets.includes(d.id)}
              onChange={() =>
                change({
                  ...value,
                  targets: value.targets.includes(d.id)
                    ? value.targets.filter((id) => id !== d.id)
                    : [...value.targets, d.id],
                })
              }
            />
            {d.name} · {d.room}
          </label>
        ))}
      </div>
      <div class="flow">
        <Pick
          title="action"
          options={supported}
          value={field}
          change={(k) => set(k, defaults[k] ?? opts[k]?.[0] ?? '')}
        />
        {field === 'rgb' ? (
          <input
            aria-label="Colour"
            type="color"
            value={rgbHex(val as number[])}
            onChange={(e) => set('rgb', fromHex(e.currentTarget.value))}
          />
        ) : typeof val === 'boolean' ? (
          <Pick
            title="value"
            options={{ true: 'On', false: 'Off' }}
            value={String(val)}
            change={(x) => set(field, x === 'true')}
          />
        ) : typeof val === 'number' ? (
          <input
            aria-label={labels[field]}
            type="number"
            min={field === 'kelvin' ? 1000 : field === 'volume' ? 0 : 1}
            max={field === 'kelvin' ? 15000 : 100}
            value={val}
            onInput={(e) => set(field, e.currentTarget.valueAsNumber)}
          />
        ) : (
          <Pick
            title="value"
            options={choices(opts[field] ?? [])}
            value={val as string}
            change={(v) => set(field, v)}
          />
        )}
      </div>
      {field === 'rgb' && controls.has('brightness') && (
        <label>
          Brightness (%)
          <input
            type="number"
            placeholder="Optional"
            min={1}
            max={100}
            value={value.values.brightness ?? ''}
            onInput={(e) =>
              change({
                ...value,
                values: {
                  rgb: val as number[],
                  brightness: e.currentTarget.valueAsNumber || undefined,
                },
              })
            }
          />
        </label>
      )}
      {selected.some((d) => !d.controls.includes(field)) && (
        <small>Unsupported settings are skipped.</small>
      )}
    </>
  )
}

function Steps({
  value,
  change,
  s,
  scene = false,
  depth = 0,
}: Update<Step[]> & { scene?: boolean; depth?: number }) {
  const scenes = Object.values(s.routines).filter((r) => r.kind === 'scene' && !r.issues)
  function move(i: number, j: number) {
    const next = value.slice()
    next.splice(j, 0, ...next.splice(i, 1))
    change(next)
  }
  const add = (step: Step) => change([...value, step])
  return (
    <div class="stack tight">
      {value.map((step, i) => {
        const edit = (n: Step) => change(value.map((s, j) => (i === j ? n : s)))
        return (
          <div key={i} class="step stack tight">
            <div class="spread">
              <strong class="grow">
                {i + 1}.{' '}
                {
                  { delay: 'Wait', set: 'Control devices', if: 'If', scene: 'Activate scene' }[
                    step.op
                  ]
                }
              </strong>
              <button
                class="plain"
                aria-label="Move up"
                disabled={!i}
                onClick={() => move(i, i - 1)}
              >
                <ArrowUp />
              </button>
              <button
                class="plain"
                aria-label="Move down"
                disabled={i === value.length - 1}
                onClick={() => move(i, i + 1)}
              >
                <ArrowDown />
              </button>
              <button
                class="plain"
                aria-label="Remove step"
                onClick={() => change(value.filter((_, j) => i !== j))}
              >
                <Trash2 />
              </button>
            </div>
            {step.op === 'set' && <Action s={s} value={step} change={edit} />}
            {step.op === 'delay' && (
              <label>
                Seconds
                <input
                  type="number"
                  min={1}
                  max={86400}
                  value={step.seconds}
                  onInput={(e) => edit({ ...step, seconds: e.currentTarget.valueAsNumber })}
                />
              </label>
            )}
            {step.op === 'scene' && (
              <Pick
                title="scene"
                options={Object.fromEntries(scenes.map((r) => [r.id, r.name]))}
                value={step.id}
                change={(id) => edit({ ...step, id })}
              />
            )}
            {step.op === 'if' && (
              <>
                <Check
                  s={s}
                  value={step.condition}
                  change={(condition) => edit({ ...step, condition })}
                />
                <strong>Then</strong>
                <Steps
                  depth={depth + 1}
                  s={s}
                  value={step.then}
                  change={(then) => edit({ ...step, then })}
                />
                <strong>Otherwise</strong>
                <Steps
                  depth={depth + 1}
                  s={s}
                  value={step.else ?? []}
                  change={(other) => edit({ ...step, else: other })}
                />
              </>
            )}
          </div>
        )
      })}
      <div class="flow add">
        <button onClick={() => add({ op: 'set', targets: [], values: { power: true } })}>
          + Action
        </button>
        {!scene && (
          <>
            <button onClick={() => add({ op: 'delay', seconds: 60 })}>+ Delay</button>
            {depth < 5 && (
              <button onClick={() => add({ op: 'if', condition: defaultTest(s), then: [] })}>
                + Condition
              </button>
            )}
            {scenes.length > 0 && (
              <button onClick={() => add({ op: 'scene', id: scenes[0].id! })}>+ Scene</button>
            )}
          </>
        )}
      </div>
    </div>
  )
}
function liveDeviceStatus(d: Device, outlet: string) {
  const parts = []
  if (outlet) parts.push(outlet)
  if (!available(d)) parts.push('Offline')
  else if (!on(d)) parts.push(d.domain === 'media_player' ? 'Standby' : 'Off')
  else if (d.domain === 'light' && d.current.brightness !== undefined)
    parts.push(`On · ${d.current.brightness}%`)
  else if (d.domain === 'media_player' && d.current.source) parts.push(`On · ${d.current.source}`)
  else parts.push('On')
  return parts.join(' · ')
}

function SceneDeviceRow({
  d,
  outlet,
  entry,
  onChange,
}: {
  d: Device
  outlet: string
  entry: SceneEntry
  onChange: (next: SceneEntry) => void
}) {
  const isLight = d.domain === 'light'
  const isTv = d.domain === 'media_player'
  const vals = entry.values
  const canBright = isLight && d.controls.includes('brightness')
  const canKelvin = isLight && Boolean(d.bounds)
  const canRgb = isLight && d.controls.includes('rgb')
  const canEffect = isLight && Boolean(d.effects?.length)
  const canSource = isTv && d.controls.includes('source') && Boolean(d.sources?.length)
  const canVolume = isTv && d.controls.includes('volume')
  const canMute = isTv && d.controls.includes('mute')

  const colorMode =
    vals.kelvin !== undefined
      ? 'kelvin'
      : vals.rgb !== undefined
        ? 'rgb'
        : vals.effect !== undefined
          ? 'effect'
          : 'keep'

  function setMode(mode: SceneEntry['mode']) {
    if (mode === 'unchanged') onChange({ mode: 'unchanged', values: {} })
    else if (mode === 'off') onChange({ mode: 'off', values: { power: false } })
    else {
      const preserved = entry.mode === 'on' ? { ...entry.values } : {}
      delete preserved.power
      onChange({ mode: 'on', values: preserved })
    }
  }

  function patchValues(patch: Partial<Settings>) {
    const next: Settings = { ...vals, ...patch }
    for (const key of Object.keys(next) as Array<keyof Settings>) {
      if (next[key] === undefined) delete next[key]
    }
    onChange({ mode: 'on', values: next })
  }

  function setColorMode(nextMode: 'keep' | 'kelvin' | 'rgb' | 'effect') {
    const next: Settings = { ...vals }
    delete next.kelvin
    delete next.rgb
    delete next.effect
    if (nextMode === 'kelvin' && d.bounds) {
      const mid = Math.round((d.bounds[0] + d.bounds[1]) / 2)
      next.kelvin = d.current.kelvin ?? mid
    } else if (nextMode === 'rgb') {
      next.rgb = d.current.rgb ? [...d.current.rgb] : [244, 169, 90]
    } else if (nextMode === 'effect' && d.effects?.length) {
      next.effect =
        d.current.effect && d.effects.includes(d.current.effect) ? d.current.effect : d.effects[0]
    }
    onChange({ mode: 'on', values: next })
  }

  const hasOnExtras =
    canBright || canKelvin || canRgb || canEffect || canSource || canVolume || canMute

  return (
    <div class={'scene-dev-card' + (entry.mode !== 'unchanged' ? ' active' : '')}>
      <div class="scene-dev-head">
        <span class={'symbol' + (entry.mode === 'on' ? ' active' : '')}>
          <DeviceIconGlyph kind={deviceGlyphKind(d, outlet)} />
        </span>
        <div class="scene-dev-meta grow">
          <strong>{d.name}</strong>
          <small>{liveDeviceStatus(d, outlet)}</small>
        </div>
        <div class="seg-group" role="group" aria-label={d.name + ' target state'}>
          {(
            [
              ['unchanged', 'Keep'],
              ['on', 'On'],
              ['off', 'Off'],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              class={'seg-btn' + (entry.mode === m ? ' active' : '')}
              aria-pressed={entry.mode === m}
              onClick={() => setMode(m)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {entry.mode === 'on' && hasOnExtras && (
        <div class="scene-dev-extras">
          {canBright && (
            <div class="scene-extra-row">
              <label class="check">
                <input
                  type="checkbox"
                  checked={vals.brightness !== undefined}
                  onChange={(e) =>
                    patchValues({
                      brightness: e.currentTarget.checked
                        ? (d.current.brightness ?? 100)
                        : undefined,
                    })
                  }
                />
                Brightness
              </label>
              {vals.brightness !== undefined ? (
                <div class="scene-range-inline">
                  <input
                    aria-label={d.name + ' brightness slider'}
                    type="range"
                    min={1}
                    max={100}
                    value={vals.brightness}
                    onInput={(e) => patchValues({ brightness: e.currentTarget.valueAsNumber })}
                  />
                  <input
                    aria-label={d.name + ' brightness %'}
                    class="num-compact tabular"
                    type="number"
                    min={1}
                    max={100}
                    value={vals.brightness}
                    onInput={(e) => {
                      const n = e.currentTarget.valueAsNumber
                      if (Number.isFinite(n))
                        patchValues({ brightness: Math.max(1, Math.min(100, Math.round(n))) })
                    }}
                  />
                  <span class="unit">%</span>
                </div>
              ) : (
                <small class="keep-note">Keep existing</small>
              )}
            </div>
          )}

          {(canKelvin || canRgb || canEffect) && (
            <div class="scene-extra-stack">
              <div class="scene-extra-row">
                <span class="field-label">Tone</span>
                <div class="seg-group" role="group" aria-label={d.name + ' tone mode'}>
                  <button
                    type="button"
                    class={'seg-btn' + (colorMode === 'keep' ? ' active' : '')}
                    aria-pressed={colorMode === 'keep'}
                    onClick={() => setColorMode('keep')}
                  >
                    Keep
                  </button>
                  {canKelvin && (
                    <button
                      type="button"
                      class={'seg-btn' + (colorMode === 'kelvin' ? ' active' : '')}
                      aria-pressed={colorMode === 'kelvin'}
                      onClick={() => setColorMode('kelvin')}
                    >
                      White
                    </button>
                  )}
                  {canRgb && (
                    <button
                      type="button"
                      class={'seg-btn' + (colorMode === 'rgb' ? ' active' : '')}
                      aria-pressed={colorMode === 'rgb'}
                      onClick={() => setColorMode('rgb')}
                    >
                      Colour
                    </button>
                  )}
                  {canEffect && (
                    <button
                      type="button"
                      class={'seg-btn' + (colorMode === 'effect' ? ' active' : '')}
                      aria-pressed={colorMode === 'effect'}
                      onClick={() => setColorMode('effect')}
                    >
                      Effect
                    </button>
                  )}
                </div>
              </div>

              {colorMode === 'kelvin' && d.bounds && vals.kelvin !== undefined && (
                <div class="scene-range-inline">
                  <input
                    aria-label={d.name + ' white temperature'}
                    type="range"
                    min={d.bounds[0]}
                    max={d.bounds[1]}
                    step={50}
                    value={vals.kelvin}
                    onInput={(e) => patchValues({ kelvin: e.currentTarget.valueAsNumber })}
                  />
                  <span class="tabular unit-wide">{vals.kelvin} K</span>
                </div>
              )}

              {colorMode === 'rgb' && vals.rgb && (
                <div class="swatches">
                  {SCENE_SWATCHES.map((hex) => {
                    const active = rgbHex(vals.rgb!).toLowerCase() === hex
                    return (
                      <button
                        key={hex}
                        type="button"
                        class={'swatch' + (active ? ' selected' : '')}
                        style={{ '--swatch': hex }}
                        aria-label={hex}
                        aria-pressed={active}
                        onClick={() => patchValues({ rgb: fromHex(hex) })}
                      />
                    )
                  })}
                  <label class="swatch-wheel" title="Custom colour">
                    <input
                      type="color"
                      aria-label={d.name + ' custom colour'}
                      value={rgbHex(vals.rgb)}
                      onChange={(e) => patchValues({ rgb: fromHex(e.currentTarget.value) })}
                    />
                  </label>
                </div>
              )}

              {colorMode === 'effect' && d.effects && (
                <select
                  aria-label={d.name + ' effect'}
                  value={vals.effect ?? d.effects[0]}
                  onChange={(e) => patchValues({ effect: e.currentTarget.value })}
                >
                  {d.effects.map((ef) => (
                    <option key={ef} value={ef}>
                      {ef}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {canSource && d.sources && (
            <div class="scene-extra-row">
              <span class="field-label">Input</span>
              <select
                aria-label={d.name + ' input'}
                value={vals.source ?? ''}
                onChange={(e) => patchValues({ source: e.currentTarget.value || undefined })}
              >
                <option value="">Keep existing</option>
                {d.sources.map((src) => (
                  <option key={src} value={src}>
                    {src}
                  </option>
                ))}
              </select>
            </div>
          )}

          {canVolume && (
            <div class="scene-extra-row">
              <label class="check">
                <input
                  type="checkbox"
                  checked={vals.volume !== undefined}
                  onChange={(e) =>
                    patchValues({
                      volume: e.currentTarget.checked ? (d.current.volume ?? 15) : undefined,
                    })
                  }
                />
                Volume
              </label>
              {vals.volume !== undefined ? (
                <div class="scene-range-inline">
                  <input
                    aria-label={d.name + ' volume slider'}
                    type="range"
                    min={0}
                    max={100}
                    value={vals.volume}
                    onInput={(e) => patchValues({ volume: e.currentTarget.valueAsNumber })}
                  />
                  <input
                    aria-label={d.name + ' volume %'}
                    class="num-compact tabular"
                    type="number"
                    min={0}
                    max={100}
                    value={vals.volume}
                    onInput={(e) => {
                      const n = e.currentTarget.valueAsNumber
                      if (Number.isFinite(n))
                        patchValues({ volume: Math.max(0, Math.min(100, Math.round(n))) })
                    }}
                  />
                  <span class="unit">%</span>
                </div>
              ) : (
                <small class="keep-note">Keep existing</small>
              )}
            </div>
          )}

          {canMute && (
            <div class="scene-extra-row">
              <span class="field-label">Mute</span>
              <div class="seg-group" role="group" aria-label={d.name + ' mute state'}>
                {(
                  [
                    [undefined, 'Keep'],
                    [false, 'Sound on'],
                    [true, 'Muted'],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={label}
                    type="button"
                    class={'seg-btn' + (vals.mute === v ? ' active' : '')}
                    aria-pressed={vals.mute === v}
                    onClick={() => patchValues({ mute: v })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

type WindowDraft = {
  id: string
  name: string
  start: string
  end: string
  entries: Record<string, SceneEntry>
}

const WINDOW_DEFAULTS: Array<[string, string, string]> = [
  ['Morning', '06:00', '12:00'],
  ['Afternoon', '12:00', '18:00'],
  ['Evening', '18:00', '23:00'],
  ['Night', '23:00', '06:00'],
]

function countConfigured(devices: Device[], entries: Record<string, SceneEntry>): number {
  return devices.filter((d) => {
    const mode = entries[d.id]?.mode
    return mode === 'on' || mode === 'off'
  }).length
}

function SceneEditor({ s, send, close, fail, rule }: { rule: Rule } & EditProps) {
  const devices = Object.values(s.devices)
  const rooms = [...new Set(devices.map((d) => d.room))].sort()
  const [name, setName] = useState(rule.name)
  const [icon, setIcon] = useState<SceneIcon>(rule.icon ?? 'sparkles')
  const [enabled, setEnabled] = useState(rule.enabled)
  const [defaultEntries, setDefaultEntries] = useState<Record<string, SceneEntry>>(() =>
    stepsToSceneEntries(rule.steps),
  )
  const [windows, setWindows] = useState<WindowDraft[]>(() =>
    (rule.windows ?? []).map((w) => ({
      id: w.id,
      name: w.name,
      start: w.start,
      end: w.end,
      entries: stepsToSceneEntries(w.steps),
    })),
  )
  const [activeTab, setActiveTab] = useState<'default' | string>('default')
  const [showOnHome, setShowOnHome] = useState(() => {
    if (!rule.id) return true
    const slot = reconcileLayout(s).find((x) => x.kind === 'scene' && x.id === rule.id)
    return slot ? !slot.hidden : true
  })
  const [revision] = useState(s.revision)
  const [busy, lock] = useState(false)

  const examples = !rule.id ? buildSceneExamples(s) : []

  function applyExample(ex: SceneExample) {
    setName(ex.rule.name)
    setIcon(ex.rule.icon ?? 'sparkles')
    setDefaultEntries(stepsToSceneEntries(ex.rule.steps))
    const nextWindows = (ex.rule.windows ?? []).map((w) => ({
      id: w.id,
      name: w.name,
      start: w.start,
      end: w.end,
      entries: stepsToSceneEntries(w.steps),
    }))
    setWindows(nextWindows)
    setActiveTab(nextWindows[0]?.id ?? 'default')
  }

  const currentWindowIdx = windows.findIndex((w) => w.id === activeTab)
  const currentWindow = currentWindowIdx >= 0 ? windows[currentWindowIdx] : undefined
  const activeEntries = currentWindow ? currentWindow.entries : defaultEntries

  const configuredDevices = devices.filter((d) => {
    const mode = activeEntries[d.id]?.mode
    return mode === 'on' || mode === 'off'
  })
  const untouchedCount = devices.length - configuredDevices.length
  const nowMinutes = clockMinutes(new Date(), s.timezone)
  const liveWindowId = windows.find((w) => timeInWindow(w.start, w.end, nowMinutes))?.id

  function setActiveEntries(
    updater: (prev: Record<string, SceneEntry>) => Record<string, SceneEntry>,
  ) {
    if (currentWindow) {
      const targetId = currentWindow.id
      setWindows((prev) =>
        prev.map((w) => (w.id === targetId ? { ...w, entries: updater(w.entries) } : w)),
      )
    } else {
      setDefaultEntries(updater)
    }
  }

  function updateEntry(id: string, next: SceneEntry) {
    setActiveEntries((prev) => {
      if (next.mode === 'unchanged') {
        const copy = { ...prev }
        delete copy[id]
        return copy
      }
      return { ...prev, [id]: next }
    })
  }

  function addTimeWindow() {
    const [wName, start, end] = WINDOW_DEFAULTS[windows.length % WINDOW_DEFAULTS.length]
    const id = crypto.randomUUID()
    setWindows((prev) => [...prev, { id, name: wName, start, end, entries: {} }])
    setActiveTab(id)
  }

  function updateWindow(id: string, patch: Partial<Pick<WindowDraft, 'name' | 'start' | 'end'>>) {
    setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, ...patch } : w)))
  }

  function moveWindow(idx: number, delta: -1 | 1) {
    const nextIdx = idx + delta
    if (nextIdx < 0 || nextIdx >= windows.length) return
    setWindows((prev) => {
      const copy = prev.slice()
      ;[copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]]
      return copy
    })
  }

  function removeWindow(id: string) {
    setWindows((prev) => prev.filter((w) => w.id !== id))
    if (activeTab === id) setActiveTab('default')
  }

  function captureCurrent() {
    const targets = configuredDevices.length > 0 ? configuredDevices : devices.filter(available)
    if (!targets.length) return
    setActiveEntries((prev) => {
      const next = { ...prev }
      for (const d of targets) {
        if (available(d)) next[d.id] = captureDeviceEntry(d)
      }
      return next
    })
  }

  const defaultCount = countConfigured(devices, defaultEntries)
  const invalidWindow = windows.find(
    (w) =>
      !w.name.trim() ||
      !w.start ||
      !w.end ||
      w.start === w.end ||
      countConfigured(devices, w.entries) === 0,
  )
  const validationMessage =
    defaultCount === 0
      ? windows.length > 0
        ? 'Configure at least one device in the Default tab.'
        : ''
      : invalidWindow
        ? !invalidWindow.name.trim()
          ? 'Give every time rule a name.'
          : invalidWindow.start === invalidWindow.end
            ? `Time rule "${invalidWindow.name}": start and end must differ.`
            : `Choose at least one device in "${invalidWindow.name}".`
        : ''

  async function save(action: 'save' | 'delete') {
    if (action === 'delete' && !confirm('Delete ' + rule.name + '?')) return
    lock(true)
    try {
      if (action === 'delete') {
        await send('routine', { id: rule.id, action: 'delete', revision })
      } else {
        const orderedIds = devices.map((d) => d.id)
        const steps = sceneEntriesToSteps(defaultEntries, orderedIds)
        const savedWindows = windows.map((w) => ({
          id: w.id,
          name: w.name.trim(),
          start: w.start,
          end: w.end,
          steps: sceneEntriesToSteps(w.entries, orderedIds),
        }))
        await send('routine', {
          action: 'save',
          revision,
          id: rule.id,
          kind: 'scene',
          name,
          icon,
          enabled,
          trigger: { kind: 'manual' },
          steps,
          windows: savedWindows,
          showOnHome,
        })
      }
      close()
    } catch (e) {
      fail(e)
    } finally {
      lock(false)
    }
  }

  return (
    <div class="stack scene-editor">
      {examples.length > 0 && (
        <div class="stack tight">
          <span class="field-label">Start from an example</span>
          <div class="example-strip">
            {examples.map((ex) => (
              <button
                key={ex.id}
                type="button"
                class="pill-btn"
                title={ex.summary}
                onClick={() => applyExample(ex)}
              >
                <SceneIconGlyph icon={ex.rule.icon} />
                {ex.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <label>
        Scene name
        <input
          placeholder="Desk, Watch TV…"
          maxLength={60}
          value={name}
          onInput={(e) => setName(e.currentTarget.value)}
        />
      </label>

      <div class="stack tight">
        <span class="field-label">Icon</span>
        <div class="icon-picker" role="group" aria-label="Scene icon">
          {SCENE_ICONS.map((item) => (
            <button
              key={item.id}
              type="button"
              class={'icon-pick' + (icon === item.id ? ' active' : '')}
              aria-label={item.label}
              title={item.label}
              aria-pressed={icon === item.id}
              onClick={() => setIcon(item.id)}
            >
              <SceneIconGlyph icon={item.id} />
            </button>
          ))}
        </div>
      </div>

      <div class="stack tight">
        <div class="spread">
          <span class="field-label">
            <Clock class="inline-icon" /> Time rules
          </span>
          {windows.length < 12 && (
            <button type="button" class="pill-btn" onClick={addTimeWindow}>
              <Plus />
              Time rule
            </button>
          )}
        </div>
        <div class="window-tabs" role="tablist" aria-label="Scene time rules">
          <button
            type="button"
            role="tab"
            class={'window-tab' + (activeTab === 'default' ? ' active' : '')}
            aria-selected={activeTab === 'default'}
            onClick={() => setActiveTab('default')}
          >
            {windows.length > 0 && !liveWindowId && (
              <span class="window-live-dot" title="Active now" />
            )}
            <span>{windows.length > 0 ? 'Default' : 'All day'}</span>
            <small>{defaultCount}</small>
          </button>
          {windows.map((w) => {
            const count = countConfigured(devices, w.entries)
            return (
              <button
                key={w.id}
                type="button"
                role="tab"
                class={'window-tab' + (activeTab === w.id ? ' active' : '')}
                aria-selected={activeTab === w.id}
                onClick={() => setActiveTab(w.id)}
              >
                {liveWindowId === w.id && <span class="window-live-dot" title="Active now" />}
                <span>{w.name || 'Untitled'}</span>
                <small class="tabular">
                  {w.start}–{w.end} · {count}
                </small>
              </button>
            )
          })}
        </div>
        {windows.length === 0 && (
          <small class="keep-note">
            Optional: add time rules so this button activates different devices by time of day.
          </small>
        )}
      </div>

      {currentWindow && (
        <div class="window-bar">
          <div class="window-bar-top">
            <input
              aria-label="Time rule name"
              placeholder="Morning, Afternoon…"
              maxLength={60}
              value={currentWindow.name}
              onInput={(e) => updateWindow(currentWindow.id, { name: e.currentTarget.value })}
            />
            <div class="window-bar-actions">
              <button
                type="button"
                class="icon-subtle"
                aria-label="Move rule earlier"
                disabled={currentWindowIdx === 0}
                onClick={() => moveWindow(currentWindowIdx, -1)}
              >
                <ChevronLeft />
              </button>
              <button
                type="button"
                class="icon-subtle"
                aria-label="Move rule later"
                disabled={currentWindowIdx === windows.length - 1}
                onClick={() => moveWindow(currentWindowIdx, 1)}
              >
                <ChevronRight />
              </button>
              <button
                type="button"
                class="icon-subtle"
                aria-label="Remove time rule"
                onClick={() => removeWindow(currentWindow.id)}
              >
                <Trash2 />
              </button>
            </div>
          </div>
          <div class="window-times">
            <label>
              From
              <input
                aria-label="Start time"
                type="time"
                value={currentWindow.start}
                onChange={(e) => updateWindow(currentWindow.id, { start: e.currentTarget.value })}
              />
            </label>
            <label>
              To
              <input
                aria-label="End time"
                type="time"
                value={currentWindow.end}
                onChange={(e) => updateWindow(currentWindow.id, { end: e.currentTarget.value })}
              />
            </label>
          </div>
          {currentWindow.start === currentWindow.end ? (
            <small class="window-warn">Start and end time must be different.</small>
          ) : currentWindow.start > currentWindow.end ? (
            <small class="keep-note">
              Crosses midnight ({currentWindow.start} until {currentWindow.end} next morning).
            </small>
          ) : (
            <small class="keep-note">
              Active from {currentWindow.start} up to {currentWindow.end} (server time). First
              matching rule wins.
            </small>
          )}
        </div>
      )}

      <div class="spread">
        <div>
          <h3>{currentWindow ? `Devices · ${currentWindow.name || 'Time rule'}` : 'Devices'}</h3>
          <small>
            {configuredDevices.length
              ? `Changes ${configuredDevices.length} · leaves ${untouchedCount} untouched`
              : currentWindow
                ? 'Choose which devices this time rule changes; all others stay as they are.'
                : 'Unchanged devices stay as they are — already on stays on, off stays off.'}
          </small>
        </div>
        {devices.some(available) && (
          <button type="button" class="pill-btn" onClick={captureCurrent}>
            <Camera />
            {configuredDevices.length > 0 ? 'Capture selected' : 'Capture live'}
          </button>
        )}
      </div>

      {devices.length === 0 ? (
        <p>Add a device first before creating a scene.</p>
      ) : (
        <div class="stack tight">
          {rooms.map((rm) => {
            const roomDevices = devices.filter((d) => d.room === rm)
            return (
              <div class="stack tight" key={rm}>
                {rooms.length > 1 && <span class="field-label">{rm}</span>}
                {roomDevices.map((d) => (
                  <SceneDeviceRow
                    key={d.id}
                    d={d}
                    outlet={outletLabel(s.routes[d.routes[0]])}
                    entry={activeEntries[d.id] ?? { mode: 'unchanged', values: {} }}
                    onChange={(next) => updateEntry(d.id, next)}
                  />
                ))}
              </div>
            )
          })}
        </div>
      )}

      <div class="scene-flags">
        <label class="check">
          <input
            type="checkbox"
            checked={showOnHome}
            onChange={(e) => setShowOnHome(e.currentTarget.checked)}
          />
          Show on Home
        </label>
        <label class="check">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.currentTarget.checked)}
          />
          Enabled
        </label>
      </div>

      {validationMessage && <small class="window-warn">{validationMessage}</small>}

      <div class="spread">
        {rule.id && (
          <button type="button" class="danger" disabled={busy} onClick={() => save('delete')}>
            Delete
          </button>
        )}
        <button
          type="button"
          class="primary"
          disabled={busy || !name.trim() || defaultCount === 0 || Boolean(invalidWindow)}
          onClick={() => save('save')}
        >
          Save scene
        </button>
      </div>
    </div>
  )
}

export function Editor(props: { rule: Rule } & EditProps) {
  if (props.rule.kind === 'scene') return <SceneEditor {...props} />
  const { s, send, close, fail, rule } = props
  const [r, set] = useState<Rule>(rule)
  const [icon, setIcon] = useState<SceneIcon>(rule.icon ?? 'workflow')
  const [showOnHome, setShowOnHome] = useState(() => {
    if (!rule.id) return rule.trigger.kind === 'manual'
    const slot = reconcileLayout(s).find((x) => x.kind === 'routine' && x.id === rule.id)
    return slot ? !slot.hidden : rule.trigger.kind === 'manual'
  })
  const [showTouched, setShowTouched] = useState(Boolean(rule.id))
  const [revision] = useState(s.revision)
  const [busy, lock] = useState(false)
  async function save(action: 'save' | 'delete') {
    if (action === 'delete' && !confirm('Delete ' + r.name + '?')) return
    lock(true)
    try {
      await send('routine', { ...r, icon, showOnHome, action, revision })
      close()
    } catch (e) {
      fail(e)
    } finally {
      lock(false)
    }
  }
  return (
    <div class="stack">
      <label>
        Name
        <input
          placeholder="Good night"
          maxLength={60}
          value={r.name}
          onInput={(e) => set({ ...r, name: e.currentTarget.value })}
        />
      </label>
      <div class="stack tight">
        <span class="field-label">Icon</span>
        <div class="icon-picker" role="group" aria-label="Automation icon">
          {SCENE_ICONS.map((item) => (
            <button
              key={item.id}
              type="button"
              class={'icon-pick' + (icon === item.id ? ' active' : '')}
              aria-label={item.label}
              title={item.label}
              aria-pressed={icon === item.id}
              onClick={() => setIcon(item.id)}
            >
              <SceneIconGlyph icon={item.id} />
            </button>
          ))}
        </div>
      </div>
      <label>
        When
        <Pick
          title="trigger"
          value={r.trigger.kind}
          options={{
            manual: 'Run on demand',
            time: 'Every day at a time',
            state: 'A device changes state',
          }}
          change={(x) => {
            if (!showTouched) setShowOnHome(x === 'manual')
            set({
              ...r,
              trigger:
                x === 'manual'
                  ? { kind: 'manual' }
                  : x === 'time'
                    ? { kind: 'time', at: '20:00' }
                    : { ...defaultTest(s), kind: 'state' },
            })
          }}
        />
      </label>
      {r.trigger.kind === 'time' && (
        <input
          aria-label="Time on home server"
          type="time"
          value={r.trigger.at}
          onChange={(e) => set({ ...r, trigger: { kind: 'time', at: e.currentTarget.value } })}
        />
      )}
      {r.trigger.kind === 'state' && (
        <Check
          value={r.trigger}
          s={s}
          simple
          change={(c) => set({ ...r, trigger: { ...(c as Test), kind: 'state' } })}
        />
      )}
      <h3>Steps</h3>
      <Steps value={r.steps} change={(steps) => set({ ...r, steps })} s={s} />
      <div class="scene-flags">
        <label class="check">
          <input
            type="checkbox"
            checked={showOnHome}
            onChange={(e) => {
              setShowTouched(true)
              setShowOnHome(e.currentTarget.checked)
            }}
          />
          Show on Home
        </label>
        <label class="check">
          <input
            type="checkbox"
            checked={r.enabled}
            onChange={(e) => set({ ...r, enabled: e.currentTarget.checked })}
          />
          Enabled
        </label>
      </div>
      <div class="spread">
        {r.id && (
          <button class="danger" disabled={busy} onClick={() => save('delete')}>
            Delete
          </button>
        )}
        <button
          class="primary"
          disabled={busy || !r.name.trim() || !r.steps.length}
          onClick={() => save('save')}
        >
          Save automation
        </button>
      </div>
    </div>
  )
}
