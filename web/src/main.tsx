import { render, type ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import {
  Activity,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  House,
  Layers,
  LayoutGrid,
  LogOut,
  Moon,
  Play,
  Plus,
  Settings2,
  Sparkles,
  Square,
  Sun,
  SunDim,
  Wifi,
  Workflow,
  X,
} from 'lucide-preact'
import {
  connect,
  defaultServer,
  host,
  logout,
  mobile,
  resetServer,
  saveServer,
  send,
} from './client'
import {
  available,
  describeResult,
  freeRoutes,
  lightCount,
  on,
  type Device,
  type Rule,
  type Settings,
  type State,
} from './domain'
import { preview, usePreviews } from './optimistic'
import { Setup } from './setup'
import { Editor } from './editor'
import { DeviceDrawer, DeviceView, RoomDrawer, RoomView } from './controls'
import './style.css'

type Modal =
  { kind: 'setup'; device?: Device } | { kind: 'editor'; rule: Rule } | { kind: 'settings' }
type Theme = 'obsidian' | 'limestone' | 'teal'
type Density = 'bento' | 'grid'

const THEMES: Theme[] = ['obsidian', 'limestone', 'teal']
const THEME_META: Record<Theme, { label: string; color: string }> = {
  obsidian: { label: 'Obsidian', color: '#07080b' },
  limestone: { label: 'Limestone', color: '#f4f0e8' },
  teal: { label: 'Deep Teal', color: '#051616' },
}

function readTheme(): Theme {
  const saved = localStorage.getItem('nur.theme')
  return saved === 'obsidian' || saved === 'limestone' || saved === 'teal' ? saved : 'obsidian'
}

function readDensity(): Density {
  return localStorage.getItem('nur.density') === 'grid' ? 'grid' : 'bento'
}

function applyDocumentTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', THEME_META[theme].color)
}

applyDocumentTheme(readTheme())

type BentoColumn = { kind: 'tall'; items: [Device] } | { kind: 'pair'; items: Device[] }

function packBentoColumns(items: Device[]): BentoColumn[] {
  if (items.length <= 3) return items.map((d) => ({ kind: 'tall', items: [d] }))
  const cols: BentoColumn[] = []
  const queue: Device[] = []
  for (const d of items) {
    if (d.domain === 'light' && d.controls.includes('brightness')) {
      cols.push({ kind: 'tall', items: [d] })
    } else {
      queue.push(d)
      if (queue.length === 2) {
        cols.push({ kind: 'pair', items: [queue[0], queue[1]] })
        queue.length = 0
      }
    }
  }
  if (queue.length > 0) cols.push({ kind: 'pair', items: [...queue] })
  return cols
}

const message = (e: unknown) =>
  e && typeof e === 'object' && 'message' in e
    ? String(e.message)
    : 'Unable to reach Home Assistant. Check your connection and sign in again.'

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span class={'brand' + (compact ? ' compact' : '')}>
      <img src="./nur.svg" alt="" />
      {!compact && <span class="wordmark">Nur</span>}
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
        <button type="button" class="plain" onClick={close} aria-label="Close">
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
    <article class={'spread rule' + (running ? ' running' : '')}>
      <button type="button" class="plain grow" onClick={edit}>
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
      <button
        type="button"
        class={running ? 'primary' : 'pill-btn'}
        disabled={!running && (!r.enabled || !!r.issues)}
        onClick={act}
      >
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

function SettingsModal({
  theme,
  setTheme,
  density,
  setDensity,
  server,
  onSaveServer,
  signedIn,
  close,
}: {
  theme: Theme
  setTheme: (t: Theme) => void
  density: Density
  setDensity: (d: Density) => void
  server: string
  onSaveServer: (next: string, changed: boolean) => void
  signedIn: boolean
  close: () => void
}) {
  const [draft, setDraft] = useState(server)
  const [err, setErr] = useState('')
  const customized = Boolean(defaultServer && draft.trim() && draft.trim() !== defaultServer)

  function submit(e: Event) {
    e.preventDefault()
    setErr('')
    try {
      const valid = saveServer(draft)
      onSaveServer(valid, valid !== server)
      close()
    } catch (ex) {
      setErr(message(ex))
    }
  }

  function restoreDefault() {
    const next = resetServer()
    setDraft(next)
    setErr('')
    onSaveServer(next, next !== server)
  }

  return (
    <div class="stack settings-panel">
      <div class="effect-row">
        <span class="field-label">Theme</span>
        <div class="pill-group">
          {THEMES.map((t) => (
            <button
              key={t}
              type="button"
              class={'pill-option' + (theme === t ? ' active' : '')}
              aria-pressed={theme === t}
              onClick={() => setTheme(t)}
            >
              {THEME_META[t].label}
            </button>
          ))}
        </div>
      </div>

      {signedIn && (
        <div class="effect-row">
          <span class="field-label">Horizontal layout</span>
          <div class="pill-group">
            <button
              type="button"
              class={'pill-option' + (density === 'bento' ? ' active' : '')}
              aria-pressed={density === 'bento'}
              onClick={() => setDensity('bento')}
            >
              Smart Bento
            </button>
            <button
              type="button"
              class={'pill-option' + (density === 'grid' ? ' active' : '')}
              aria-pressed={density === 'grid'}
              onClick={() => setDensity('grid')}
            >
              Compact 3×2
            </button>
          </div>
        </div>
      )}

      {mobile && (
        <form class="stack tight" onSubmit={submit}>
          <label>
            Home server
            <input
              type="url"
              placeholder="https://…"
              value={draft}
              onInput={(e) => setDraft(e.currentTarget.value)}
            />
          </label>
          <small>Enter the HTTPS origin without a trailing path.</small>
          {err && <p role="alert">{err}</p>}
          <div class="spread">
            {customized ? (
              <button type="button" class="pill-btn" onClick={restoreDefault}>
                Reset default
              </button>
            ) : (
              <span />
            )}
            <button type="submit" class="primary">
              {signedIn ? 'Save & sign out' : 'Save server'}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}

function App() {
  const [state, sync] = useState<State>()
  const [status, report] = useState('Signed out')
  const [server, serverInput] = useState(host())
  const [tab, go] = useState<'Home' | 'Automations' | 'Activity'>('Home')
  const [focus, choose] = useState('')
  const [modal, open] = useState<Modal>()
  const [drawerId, setDrawerId] = useState<string>()
  const [roomDrawer, setRoomDrawer] = useState(false)
  const [theme, setTheme] = useState<Theme>(readTheme)
  const [density, setDensity] = useState<Density>(readDensity)
  const [gridPage, setGridPage] = useState(0)
  const [notice, toast] = useState('')
  const [error, warn] = useState('')
  const trackRef = useRef<HTMLDivElement>(null)

  const fail = (e: unknown) => warn(message(e))
  const close = () => {
    warn('')
    open(undefined)
  }

  useEffect(() => {
    applyDocumentTheme(theme)
    localStorage.setItem('nur.theme', theme)
  }, [theme])

  useEffect(() => {
    localStorage.setItem('nur.density', density)
  }, [density])

  function cycleTheme() {
    const next = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]
    setTheme(next)
    toast(`Theme: ${THEME_META[next].label}`)
  }

  function toggleDensity() {
    const next: Density = density === 'bento' ? 'grid' : 'bento'
    setDensity(next)
    setGridPage(0)
    toast(next === 'bento' ? 'Smart Bento layout' : 'Compact 3×2 grid')
  }

  async function login() {
    try {
      warn('')
      if (mobile && !host()) {
        open({ kind: 'settings' })
        return
      }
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
  const ThemeIcon = theme === 'obsidian' ? Moon : theme === 'limestone' ? Sun : Sparkles

  const handleSaveServer = (next: string, changed: boolean) => {
    serverInput(next)
    if (changed && state) void logout()
    else if (changed) toast('Home server updated')
  }

  if (!state)
    return (
      <main class="welcome-stage">
        <div class="welcome">
          <section class="welcome-panel">
            <div class="spread">
              <Brand />
              <div class="welcome-tools">
                <button
                  type="button"
                  class="icon-subtle"
                  aria-label="Switch theme"
                  title={`Theme: ${THEME_META[theme].label}`}
                  onClick={cycleTheme}
                >
                  <ThemeIcon />
                </button>
                <button
                  type="button"
                  class="icon-subtle"
                  aria-label="Settings"
                  title="Settings"
                  onClick={() => open({ kind: 'settings' })}
                >
                  <Settings2 />
                </button>
              </div>
            </div>
            <div class="intro">
              <div class="eyebrow">
                <Wifi />
                Home network
              </div>
              <h1>
                Your home,
                <br />
                quietly lit.
              </h1>
              <p>Control your lights, TV and daily routines with your Home Assistant account.</p>
              <button
                type="button"
                class="primary cta"
                disabled={status === 'Connecting'}
                onClick={login}
              >
                {status === 'Connecting' ? 'Connecting…' : 'Sign in to Nur'}
                <ArrowRight />
              </button>
              {error && <p role="alert">{error}</p>}
            </div>
          </section>
          <div class="art">
            <img alt="" src="./evening.svg" />
            <div class="art-mark">
              <span class="wordmark">Nur</span>
              <small>HOME LIGHTING &amp; SPACE</small>
            </div>
          </div>
        </div>
        {notice && (
          <div class="toast" role="status">
            {notice}
          </div>
        )}
        {modal?.kind === 'settings' && (
          <Dialog close={close} title="Settings">
            <SettingsModal
              theme={theme}
              setTheme={setTheme}
              density={density}
              setDensity={setDensity}
              server={server}
              onSaveServer={handleSaveServer}
              signedIn={false}
              close={close}
            />
          </Dialog>
        )}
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
  const scenes = Object.values(s.routines).filter(
    (r) => r.kind === 'scene' && r.enabled && !r.issues && r.id,
  )
  const drawerDevice = drawerId ? devices.find((d) => d.id === drawerId) : undefined

  const bentoColumns = packBentoColumns(shown)
  const pageSize = 6
  const pageCount = Math.max(1, Math.ceil(shown.length / pageSize))
  const safePage = Math.min(gridPage, pageCount - 1)
  const pagedDevices = shown.slice(safePage * pageSize, (safePage + 1) * pageSize)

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
        const ok = Object.values(res).every((st) => st === 'confirmed')
        if (!ok || values.key || values.playback) toast(describeResult(res))
        return ok
      })
      .catch((e) => {
        finish(requestId, {})
        fail(e)
        return false
      })
  }

  function applyAllShownLights(power: boolean) {
    if (room) {
      void apply({ room }, { power })
      return
    }
    const targetRooms = [...new Set(lights.map((d) => d.room))]
    targetRooms.forEach((rm) => void apply({ room: rm }, { power }))
  }

  const setup = (device?: Device) => {
    warn('')
    setDrawerId(undefined)
    setRoomDrawer(false)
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
      <span>{error}</span>
      <button type="button" class="plain" aria-label="Dismiss" onClick={() => warn('')}>
        <X />
      </button>
    </div>
  ) : null

  return (
    <div class="app-frame">
      <header class="app-chrome">
        <div class="chrome-inner">
          <div class="chrome-brand">
            <Brand />
          </div>
          <nav aria-label="Primary">
            {(
              [
                ['Home', House],
                ['Automations', Workflow],
                ['Activity', Activity],
              ] as const
            ).map(([key, Icon]) => (
              <button
                key={key}
                type="button"
                aria-label={key}
                aria-current={tab === key ? 'page' : undefined}
                onClick={() => {
                  go(key)
                  setDrawerId(undefined)
                  setRoomDrawer(false)
                  warn('')
                }}
              >
                <Icon />
                <span>{key}</span>
              </button>
            ))}
          </nav>
          <div class="chrome-utils">
            <small class={'connection ' + (connected ? 'good' : '')}>{status}</small>
            <button
              type="button"
              class="icon-subtle rail-hide-compact"
              aria-label="Switch theme"
              title={`Theme: ${THEME_META[theme].label}`}
              onClick={cycleTheme}
            >
              <ThemeIcon />
            </button>
            {tab === 'Home' && shown.length > 3 && (
              <button
                type="button"
                class={'icon-subtle' + (density === 'grid' ? ' active' : '')}
                aria-label="Switch layout density"
                title={density === 'bento' ? 'Switch to compact 3×2 grid' : 'Switch to Smart Bento'}
                onClick={toggleDensity}
              >
                <LayoutGrid />
              </button>
            )}
            <button
              type="button"
              class="icon-subtle"
              aria-label="Settings"
              title="Settings"
              onClick={() => open({ kind: 'settings' })}
            >
              <Settings2 />
            </button>
            <button
              type="button"
              title="Sign out"
              aria-label="Sign out"
              class="icon-subtle"
              onClick={logout}
            >
              <LogOut />
            </button>
          </div>
        </div>
      </header>

      <main class={'stage' + (tab === 'Home' ? ' is-home' : '')}>
        {!connected && (
          <p class="banner-alert" role="alert">
            Your home is disconnected. Showing the last known state. Commands will not be queued.{' '}
            <button type="button" onClick={login}>
              Sign in
            </button>
          </p>
        )}
        {!modal && errors}

        <fieldset class="stage-field" disabled={!connected}>
          {tab === 'Home' ? (
            <div class="home-shell">
              <div class="home-topbar">
                <div class="home-title-group">
                  <span class="landscape-wordmark wordmark">Nur</span>
                  <h1>{room || 'My home'}</h1>
                  <p class="home-summary">
                    <span class={'status-dot ' + (connected ? 'good' : '')} />
                    {lightCount(lights.filter(on).length)} on ·{' '}
                    {shown.filter((d) => !available(d)).length} offline
                  </p>
                </div>

                {rooms.length > 0 && (
                  <div class="tabs" role="group" aria-label="Rooms">
                    {['', ...rooms].map((k) => (
                      <button
                        key={k}
                        type="button"
                        aria-pressed={room === k}
                        onClick={() => {
                          choose(k)
                          setGridPage(0)
                        }}
                      >
                        {k || 'All rooms'}
                      </button>
                    ))}
                  </div>
                )}

                <div class="home-actions">
                  {lights.length > 0 && !room && (
                    <>
                      <button
                        type="button"
                        class="pill-btn compact-hide"
                        onClick={() => applyAllShownLights(true)}
                      >
                        <Sun />
                        All on
                      </button>
                      <button
                        type="button"
                        class="pill-btn compact-hide"
                        onClick={() => applyAllShownLights(false)}
                      >
                        <SunDim />
                        All off
                      </button>
                    </>
                  )}
                  {scenes.slice(0, 3).map((sc) => (
                    <button
                      key={sc.id}
                      type="button"
                      class="pill-btn scene-pill"
                      onClick={() =>
                        void send('routine', { action: 'run', id: sc.id })
                          .then(() => toast(`Scene "${sc.name}" started`))
                          .catch(fail)
                      }
                    >
                      {sc.name}
                    </button>
                  ))}
                  <button
                    type="button"
                    class="primary add-device-btn"
                    aria-label="Add device"
                    onClick={() => setup()}
                  >
                    <Plus />
                    <span>Add device</span>
                  </button>
                </div>
              </div>

              {room && lights.length > 0 && (
                <RoomView
                  key={room}
                  room={room}
                  devices={shown}
                  apply={(values) => apply({ room }, values)}
                  openTone={() => setRoomDrawer(true)}
                />
              )}

              {devices.length === 0 ? (
                <section class="start">
                  <div>
                    <h2>Connect your first device</h2>
                    <p>Give it a name and choose its room. You decide which routines it joins.</p>
                    <button type="button" class="primary" onClick={() => setup()}>
                      {routes.length ? 'Review devices' : 'Set up a device'}
                      <ChevronRight />
                    </button>
                  </div>
                  <img src="./evening.svg" alt="" />
                </section>
              ) : density === 'grid' && shown.length > 3 ? (
                <div class="deck-wrap">
                  <section class="grid-compact">
                    {pagedDevices.map((d) => (
                      <DeviceView
                        key={d.id}
                        d={d}
                        variant="half"
                        drawerOpen={drawerId === d.id}
                        powerPending={changes.some((c) => c.id === d.id && c.field === 'power')}
                        apply={(v) => apply({ device: d.id }, v)}
                        edit={() => setup(d)}
                        openDetails={() => setDrawerId(d.id)}
                      />
                    ))}
                  </section>
                  {pageCount > 1 && (
                    <div class="pager">
                      <button
                        type="button"
                        class="icon-subtle"
                        aria-label="Previous page"
                        disabled={safePage === 0}
                        onClick={() => setGridPage((p) => Math.max(0, p - 1))}
                      >
                        <ChevronLeft />
                      </button>
                      <div class="dots">
                        {Array.from({ length: pageCount }).map((_, idx) => (
                          <button
                            key={idx}
                            type="button"
                            class={'dot' + (idx === safePage ? ' active' : '')}
                            aria-label={`Page ${idx + 1}`}
                            onClick={() => setGridPage(idx)}
                          />
                        ))}
                      </div>
                      <button
                        type="button"
                        class="icon-subtle"
                        aria-label="Next page"
                        disabled={safePage === pageCount - 1}
                        onClick={() => setGridPage((p) => Math.min(pageCount - 1, p + 1))}
                      >
                        <ChevronRight />
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div class="deck-wrap">
                  <section
                    ref={trackRef}
                    class={'bento-deck' + (bentoColumns.length > 3 ? ' scrollable' : '')}
                  >
                    {bentoColumns.map((col, idx) => (
                      <div
                        class={'bento-col ' + col.kind}
                        key={col.items.map((i) => i.id).join('-') + idx}
                      >
                        {col.items.map((d) => (
                          <DeviceView
                            key={d.id}
                            d={d}
                            variant={col.kind === 'tall' ? 'tall' : 'half'}
                            drawerOpen={drawerId === d.id}
                            powerPending={changes.some((c) => c.id === d.id && c.field === 'power')}
                            apply={(v) => apply({ device: d.id }, v)}
                            edit={() => setup(d)}
                            openDetails={() => setDrawerId(d.id)}
                          />
                        ))}
                      </div>
                    ))}
                  </section>
                  {bentoColumns.length > 3 && (
                    <div class="carousel-cue">
                      <span>Swipe horizontally for {shown.length} devices</span>
                      <div class="carousel-arrows">
                        <button
                          type="button"
                          class="icon-subtle"
                          aria-label="Scroll left"
                          onClick={() =>
                            trackRef.current?.scrollBy({ left: -200, behavior: 'smooth' })
                          }
                        >
                          <ChevronLeft />
                        </button>
                        <button
                          type="button"
                          class="icon-subtle"
                          aria-label="Scroll right"
                          onClick={() =>
                            trackRef.current?.scrollBy({ left: 200, behavior: 'smooth' })
                          }
                        >
                          <ChevronRight />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {routes.length > 0 && devices.length > 0 && (
                <button type="button" class="discovery" onClick={() => setup()}>
                  <Sun />
                  {routes.length} {routes.length === 1 ? 'connection' : 'connections'} available to
                  review
                  <ChevronRight />
                </button>
              )}
            </div>
          ) : tab === 'Automations' ? (
            <div class="page-scroll">
              <div class="spread title">
                <h1>Automations</h1>
                <button type="button" class="primary" onClick={() => add('routine')}>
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
                        <button type="button" class="pill-btn" onClick={() => add('scene')}>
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
                              void send('routine', {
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
            </div>
          ) : (
            <div class="page-scroll">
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
            </div>
          )}
        </fieldset>
      </main>

      {drawerDevice && (
        <DeviceDrawer
          d={drawerDevice}
          powerPending={changes.some((c) => c.id === drawerDevice.id && c.field === 'power')}
          apply={(v) => apply({ device: drawerDevice.id }, v)}
          edit={() => setup(drawerDevice)}
          close={() => setDrawerId(undefined)}
        />
      )}

      {roomDrawer && room && (
        <RoomDrawer
          room={room}
          devices={shown}
          apply={(v) => apply({ room }, v)}
          close={() => setRoomDrawer(false)}
        />
      )}

      {notice && (
        <div class="toast" role="status">
          {notice}
        </div>
      )}

      {modal && (
        <Dialog
          close={close}
          title={
            modal.kind === 'settings'
              ? 'Settings'
              : modal.kind === 'setup'
                ? modal.device
                  ? 'Edit device'
                  : 'Add device'
                : (modal.rule.id ? 'Edit ' : 'New ') +
                  (modal.rule.kind === 'scene' ? 'scene' : 'automation')
          }
        >
          {modal.kind === 'settings' ? (
            <SettingsModal
              theme={theme}
              setTheme={setTheme}
              density={density}
              setDensity={setDensity}
              server={server}
              onSaveServer={handleSaveServer}
              signedIn={true}
              close={close}
            />
          ) : (
            <>
              {errors}
              {!connected && <p role="alert">Connection lost. Reconnect to make changes.</p>}
              <fieldset disabled={!connected}>
                {modal.kind === 'setup' ? (
                  <Setup {...props} device={modal.device} />
                ) : (
                  <Editor {...props} rule={modal.rule} />
                )}
              </fieldset>
            </>
          )}
        </Dialog>
      )}
    </div>
  )
}

render(<App />, document.querySelector('#app')!)
