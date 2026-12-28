import { useState } from 'preact/hooks'
import { ArrowUp, ArrowDown, Trash2 } from 'lucide-preact'
import type { EditProps } from './setup'
import {
  rgbHex,
  fromHex,
  remoteKeys,
  type Step,
  type Rule,
  type Condition,
  type State,
  type Settings,
  type Test,
} from './domain'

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
export function Editor({ s, send, close, fail, rule }: { rule: Rule } & EditProps) {
  const [r, set] = useState<Rule>(rule)
  const [revision] = useState(s.revision)
  const [busy, lock] = useState(false)
  const scene = r.kind === 'scene'
  async function save(action: 'save' | 'delete') {
    if (action === 'delete' && !confirm('Delete ' + r.name + '?')) return
    lock(true)
    try {
      await send('routine', { ...r, action, revision })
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
          placeholder={scene ? 'Reading' : 'Good night'}
          maxLength={60}
          value={r.name}
          onInput={(e) => set({ ...r, name: e.currentTarget.value })}
        />
      </label>
      {!scene && (
        <>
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
              change={(x) =>
                set({
                  ...r,
                  trigger:
                    x === 'manual'
                      ? { kind: 'manual' }
                      : x === 'time'
                        ? { kind: 'time', at: '20:00' }
                        : { ...defaultTest(s), kind: 'state' },
                })
              }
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
        </>
      )}
      <h3>{scene ? 'Devices and settings' : 'Steps'}</h3>
      <Steps value={r.steps} change={(steps) => set({ ...r, steps })} s={s} scene={scene} />
      <label class="check">
        <input
          type="checkbox"
          checked={r.enabled}
          onChange={(e) => set({ ...r, enabled: e.currentTarget.checked })}
        />
        Enabled
      </label>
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
          Save {scene ? 'scene' : 'automation'}
        </button>
      </div>
    </div>
  )
}
