import { render, type ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import {
  House,
  Activity,
  Workflow,
  Plus,
  X,
  LogOut,
  Play,
  Square,
  ChevronRight,
  ArrowRight,
  Sun,
  Layers,
  Wifi,
  Settings2,
} from 'lucide-preact'
import { connect, send, logout, host, mobile, validateOrigin } from './client'
import {
  freeRoutes,
  lightCount,
  describeResult,
  on,
  available,
  type Device,
  type State,
  type Settings,
  type Rule,
} from './domain'
import { preview, usePreviews } from './optimistic'
import { Setup } from './setup'
import { Editor } from './editor'
import { DeviceView, RoomView } from './controls'
import './style.css'

type Modal = { kind: 'setup'; device?: Device } | { kind: 'editor'; rule: Rule }
const message = (e: unknown) =>
  e && typeof e === 'object' && 'message' in e
    ? String(e.message)
    : 'Unable to reach Home Assistant. Check your connection and sign in again.'
function Brand() {
  return (
    <span class="brand">
      <img src="./nur.svg" alt="" />
      Nur
    </span>
  )
}
function Dialog({
  children,
  title,
  close,
}: {
  children: ComponentChildren
  title: string
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog ref={ref} onCancel={close} aria-labelledby="dialog-title">
      <div class="spread dialog-head">
        <h2 id="dialog-title">{title}</h2>
        <button class="plain" onClick={close} aria-label="Close">
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}
function RuleCard({
  r,
  running,
  edit,
  act,
}: {
  r: Rule
  running: boolean
  edit: () => void
  act: () => void
}) {
  return (
    <article class="spread rule">
      <button class="plain grow" onClick={edit}>
        <span class="symbol">{r.kind === 'scene' ? <Layers /> : <Workflow />}</span>
        <span class="grow">
          <strong>{r.name}</strong>
          <small>
            {r.issues ??
              (running
                ? 'Running'
                : !r.enabled
                  ? 'Paused'
                  : r.trigger.kind === 'manual'
                    ? 'On demand'
                    : r.trigger.kind === 'time'
                      ? 'Daily at ' + r.trigger.at
                      : 'When a device changes')}
          </small>
        </span>
        <Settings2 />
      </button>
      <button disabled={!running && (!r.enabled || !!r.issues)} onClick={act}>
        {running ? (
          <>
            <Square />
            Stop
          </>
        ) : (
          <>
            <Play />
            Run
          </>
        )}
      </button>
    </article>
  )
}

function App() {
  const [state, sync] = useState<State>()
  const [status, report] = useState('Signed out')
  const [server, serverInput] = useState(host())
  const [tab, go] = useState('Home')
  const [focus, choose] = useState('')
  const [modal, open] = useState<Modal>()
  const [notice, toast] = useState('')
  const [error, warn] = useState('')
  const fail = (e: unknown) => warn(message(e))
  const close = () => {
    warn('')
    open(undefined)
  }
  async function login() {
    try {
      warn('')
      if (mobile) localStorage.setItem('nur.server', validateOrigin(server))
      await connect(sync, report)
    } catch (e) {
      report('Signed out')
      fail(e)
    }
  }
  useEffect(() => {
    if (new URL(location.href).searchParams.has('auth_callback')) void login()
  }, [])
  useEffect(() => {
    if (!notice) return
    const tick = setTimeout(() => toast(''), 3300)
    return () => clearTimeout(tick)
  }, [notice])
  const { changes, start, finish } = usePreviews(state?.devices, status === 'Connected')
  if (!state)
    return (
      <main class="welcome">
        <section>
          <Brand />
          <div class="intro">
            <div class="eyebrow">
              <Wifi />
              Home network
            </div>
            <h1>
              Your home,
              <br />
              in one place.
            </h1>
            <p>Control your lights, TV and daily routines with your Home Assistant account.</p>
            {mobile && (
              <label>
                Home server
                <input
                  type="url"
                  placeholder="https://…"
                  value={server}
                  onInput={(e) => serverInput(e.currentTarget.value)}
                />
              </label>
            )}
            <button class="primary" disabled={status === 'Connecting'} onClick={login}>
              {status === 'Connecting' ? 'Connecting…' : 'Sign in to Nur'}
              <ArrowRight />
            </button>
            {error && <p role="alert">{error}</p>}
          </div>
        </section>
        <div class="art">
          <img alt="" src="./evening.svg" />
        </div>
      </main>
    )
  const s = state
  const connected = status === 'Connected'
  const devices = Object.values(s.devices).map((d) => preview(d, changes))
  const rooms = [...new Set(devices.map((d) => d.room))].sort()
  const room = rooms.includes(focus) ? focus : ''
  const shown = devices.filter((d) => !room || d.room === room)
  const routes = freeRoutes(s)
  const lights = shown.filter((d) => d.domain === 'light')
  function apply(target: { room: string } | { device: string }, values: Settings) {
    warn('')
    const requestId = crypto.randomUUID()
    start(requestId, 'device' in target ? [s.devices[target.device]] : lights, values)
    return send<Record<string, string>>('command', {
      ...target,
      values,
      requestId,
    })
      .then((res) => {
        finish(requestId, res)
        const ok = Object.values(res).every((status) => status === 'confirmed')
        if (!ok || values.key || values.playback) toast(describeResult(res))
        return ok
      })
      .catch((e) => {
        finish(requestId, {})
        fail(e)
        return false
      })
  }
  const setup = (device?: Device) => {
    warn('')
    open({ kind: 'setup', device })
  }
  const edit = (rule: Rule) => {
    warn('')
    open({ kind: 'editor', rule })
  }
  const add = (kind: Rule['kind']) =>
    edit({ kind, name: '', steps: [], enabled: true, trigger: { kind: 'manual' } })
  const props = { s, send, close, fail }
  const errors = error ? (
    <div class="spread" role="alert">
      {error}
      <button class="plain" aria-label="Dismiss" onClick={() => warn('')}>
        <X />
      </button>
    </div>
  ) : null
  return (
    <>
      <header>
        <div class="shell spread">
          <Brand />
          <nav>
            {(
              [
                ['Home', House],
                ['Automations', Workflow],
                ['Activity', Activity],
              ] as const
            ).map(([key, Icon]) => (
              <button
                key={key}
                aria-current={tab === key ? 'page' : undefined}
                onClick={() => {
                  go(key)
                  warn('')
                }}
              >
                <Icon />
                {key}
              </button>
            ))}
          </nav>
          <div class="spread">
            <small class={'connection ' + (connected ? 'good' : '')}>{status}</small>
            <button title="Sign out" aria-label="Sign out" class="plain" onClick={logout}>
              <LogOut />
            </button>
          </div>
        </div>
      </header>
      <main class="shell content">
        {!connected && (
          <p role="alert">
            Your home is disconnected. Showing the last known state. Commands will not be queued.{' '}
            <button onClick={login}>Sign in</button>
          </p>
        )}
        {!modal && errors}
        <fieldset disabled={!connected}>
          {tab === 'Home' ? (
            <>
              <div class="spread title">
                <div>
                  <h1>My home</h1>
                  <p>
                    {lightCount(lights.filter(on).length)} on ·{' '}
                    {shown.filter((d) => !available(d)).length} offline
                  </p>
                </div>
                <button class="primary" onClick={() => setup()}>
                  <Plus />
                  Add device
                </button>
              </div>
              {rooms.length > 0 && (
                <div class="tabs">
                  {['', ...rooms].map((k) => (
                    <button key={k} aria-pressed={room === k} onClick={() => choose(k)}>
                      {k || 'All rooms'}
                    </button>
                  ))}
                </div>
              )}
              {room && lights.length > 0 && (
                <RoomView
                  key={room}
                  room={room}
                  devices={shown}
                  apply={(values) => apply({ room }, values)}
                />
              )}
              {devices.length === 0 ? (
                <section class="start">
                  <div>
                    <h2>Connect your first device</h2>
                    <p>Give it a name and choose its room. You decide which routines it joins.</p>
                    <button onClick={() => setup()}>
                      {routes.length ? 'Review devices' : 'Set up a device'}
                      <ChevronRight />
                    </button>
                  </div>
                  <img src="./evening.svg" alt="" />
                </section>
              ) : (
                <>
                  <section class="grid">
                    {shown.map((d) => (
                      <DeviceView
                        key={d.id}
                        d={d}
                        powerPending={changes.some((c) => c.id === d.id && c.field === 'power')}
                        apply={(v) => apply({ device: d.id }, v)}
                        edit={() => setup(d)}
                      />
                    ))}
                  </section>
                  {routes.length > 0 && (
                    <button class="discovery" onClick={() => setup()}>
                      <Sun />
                      {routes.length} {routes.length === 1 ? 'connection' : 'connections'} available
                      to review
                      <ChevronRight />
                    </button>
                  )}
                </>
              )}
            </>
          ) : tab === 'Automations' ? (
            <>
              <div class="spread title">
                <h1>Automations</h1>
                <button class="primary" onClick={() => add('routine')}>
                  <Plus />
                  Automation
                </button>
              </div>
              {(['routine', 'scene'] as const).map((kind) => {
                const rules = Object.values(s.routines).filter((r) => r.kind === kind)
                return (
                  <section class="stack group" key={kind}>
                    <div class="spread">
                      <h2>{kind === 'scene' ? 'Scenes' : 'Routines'}</h2>
                      {kind === 'scene' && (
                        <button onClick={() => add('scene')}>
                          <Plus />
                          Scene
                        </button>
                      )}
                    </div>
                    {rules.length ? (
                      rules.map((r) => {
                        const running = s.active.includes(r.id!)
                        return (
                          <RuleCard
                            key={r.id}
                            r={r}
                            running={running}
                            edit={() => edit(r)}
                            act={() =>
                              send('routine', {
                                action: running ? 'cancel' : 'run',
                                id: r.id,
                              }).catch(fail)
                            }
                          />
                        )
                      })
                    ) : (
                      <p>
                        {kind === 'routine'
                          ? 'Set a daily time, respond to a device change or run a sequence on demand.'
                          : 'Save a set of device settings to use together.'}
                      </p>
                    )}
                  </section>
                )
              })}
            </>
          ) : (
            <>
              <div class="title">
                <h1>Activity</h1>
              </div>
              {!s.history.length ? (
                <p>Commands and automation results will appear here.</p>
              ) : (
                <section class="events">
                  {s.history.map((e, i) => (
                    <div class="spread" key={e.at + i}>
                      <span class="grow">
                        <strong>
                          {e.label}
                          {e.target && ' · ' + e.target}
                        </strong>
                        <small>
                          {new Date(e.at).toLocaleString()}
                          {e.detail && ' · ' + e.detail}
                        </small>
                      </span>
                      <span class={'badge ' + e.status}>{e.status}</span>
                    </div>
                  ))}
                </section>
              )}
            </>
          )}
        </fieldset>
      </main>
      {notice && (
        <div class="toast" role="status">
          {notice}
        </div>
      )}
      {modal && (
        <Dialog
          close={close}
          title={
            modal.kind === 'setup'
              ? modal.device
                ? 'Edit device'
                : 'Add device'
              : (modal.rule.id ? 'Edit ' : 'New ') +
                (modal.rule.kind === 'scene' ? 'scene' : 'automation')
          }
        >
          {errors}
          {!connected && <p role="alert">Connection lost. Reconnect to make changes.</p>}
          <fieldset disabled={!connected}>
            {modal.kind === 'setup' ? (
              <Setup {...props} device={modal.device} />
            ) : (
              <Editor {...props} rule={modal.rule} />
            )}
          </fieldset>
        </Dialog>
      )}
    </>
  )
}
render(<App />, document.querySelector('#app')!)
