import { render, type ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import {
  Activity,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  GripVertical,
  House,
  LogOut,
  Minus,
  Moon,
  Pause,
  Pencil,
  Pin,
  PinOff,
  Play,
  Plus,
  RotateCcw,
  Settings,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Square,
  Sun,
  SunDim,
  SunMoon,
  Wifi,
  Workflow,
  X,
  WifiOff,
} from 'lucide-preact'
import {
  addAmbientThemeListener,
  addStandbyStateListener,
  connect,
  DEFAULT_MOTION_WAKE,
  defaultServer,
  disableDeviceAdmin,
  enterStandby,
  getMotionWakeConfig,
  hasEmbeddedAuth,
  host,
  logout,
  mobile,
  openDeviceSettings,
  openDisplaySettings,
  requestDeviceAdmin,
  resetServer,
  resumeConnection,
  saveServer,
  send,
  setMotionWakeConfig,
  setNativeChromeTheme,
  suspendConnection,
  type BrightnessLevel,
  type BrightnessMode,
  type MotionSensitivity,
  type MotionWakeConfig,
  type MotionWakePatch,
  type MotionWakeSchedule,
  type StandbyMode,
} from './client'
import {
  TILE_SIZES,
  available,
  buildSceneExamples,
  defaultLayout,
  describeResult,
  formatMinutesHHMM,
  freeRoutes,
  landscapeColumnCount,
  lightCount,
  msUntilNextMinute,
  on,
  outletLabel,
  parseHHMMToMinutes,
  reconcileLayout,
  ruleRooms,
  sceneMatches,
  serializeLayout,
  splitHomeLayout,
  type Device,
  type LayoutItem,
  type LayoutKind,
  type Rule,
  type Settings as DeviceSettingsValues,
  type State,
  type TileSize,
} from './domain'
import { preview, usePreviews } from './optimistic'
import { Setup } from './setup'
import { Editor } from './editor'
import { AutomationDock, DeviceDrawer, DeviceView, RoomDrawer, type DockEntry } from './controls'
import { DeviceIconGlyph, SceneIconGlyph } from './icons'
import { deviceGlyphKind, roomAtmosphere } from './light'
import { NurWordmark } from './brand'
import {
  formatAmbientThemeCaption,
  formatTimeoutDuration,
  msUntilNextThemeChange,
  readThemeMode,
  resolveTheme,
  saveThemeMode,
  THEME_META,
  THEMES,
  themeLabel,
  type ResolvedTheme,
  type ThemeMode,
} from './theme'
import './style.css'

type Modal =
  { kind: 'setup'; device?: Device } | { kind: 'editor'; rule: Rule } | { kind: 'settings' }
type HubTab = 'Automations' | 'Devices' | 'Activity' | 'General'

const STANDBY_MODES: Array<[StandbyMode, string]> = [
  ['power_saver', 'Power saver'],
  ['tap_to_wake', 'Tap to wake'],
  ['system', 'System'],
]
const STANDBY_TIMEOUTS: Array<[number, string]> = [
  [10, '10s'],
  [20, '20s'],
  [30, '30s'],
  [60, '1m'],
  [120, '2m'],
]
const BRIGHTNESS_MODES: Array<[BrightnessMode, string]> = [
  ['adaptive', 'Adaptive'],
  ['manual', 'Manual'],
  ['system', 'System'],
]
const BRIGHTNESS_LEVELS: Array<[BrightnessLevel, string]> = [
  ['dim', 'Dim'],
  ['balanced', 'Balanced'],
  ['bright', 'Bright'],
]
const MOTION_WAKE_SCHEDULES: Array<[MotionWakeSchedule, string]> = [
  ['daytime', 'Daytime'],
  ['always', 'Always'],
  ['off', 'Off'],
]
const MOTION_SENSITIVITIES: Array<[MotionSensitivity, string]> = [
  ['low', 'Low'],
  ['medium', 'Medium'],
  ['high', 'High'],
]
const SIZE_LABELS: Record<TileSize, string> = {
  '1x1': '1×1',
  '2x1': '2×1',
  '1x2': '1×2',
  '2x2': '2×2',
}

function readPanelMode(): boolean {
  if (mobile) return true
  const param = new URLSearchParams(location.search).get('panel')
  if (param === '1' || param === 'true') return true
  if (param === '0' || param === 'false') return false
  return localStorage.getItem('nur.panel') === '1'
}

let themeSwitchTimer: number | undefined

function applyDocumentTheme(theme: ResolvedTheme, animate = false) {
  const root = document.documentElement
  const changing = root.dataset.theme !== theme
  if (animate && changing && root.dataset.standby !== '1') {
    root.classList.add('theme-switching')
    clearTimeout(themeSwitchTimer)
    themeSwitchTimer = window.setTimeout(() => root.classList.remove('theme-switching'), 400)
  }
  root.dataset.theme = theme
  const themeColor =
    theme === 'obsidian' && root.classList.contains('is-panel-root')
      ? '#000000'
      : THEME_META[theme].color
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColor)
  void setNativeChromeTheme(theme)
}

document.documentElement.classList.toggle('is-panel-root', readPanelMode())
applyDocumentTheme(resolveTheme(readThemeMode()))

const message = (e: unknown) =>
  e && typeof e === 'object' && 'message' in e
    ? String(e.message)
    : 'Unable to reach Home Assistant. Check your connection and sign in again.'

function SanctuaryPortal({
  theme,
  showMark = false,
}: {
  theme: ResolvedTheme
  showMark?: boolean
}) {
  return (
    <div
      class={
        'art sanctuary-portal' +
        (theme === 'limestone' ? ' is-day' : '') +
        (theme === 'teal' ? ' is-teal' : '')
      }
    >
      <img class="sanctuary-img sanctuary-night" alt="" src="./sanctuary-night.jpg" />
      <img class="sanctuary-img sanctuary-day" alt="" src="./sanctuary-day.jpg" />
      <div class="sanctuary-teal-grade" aria-hidden="true" />
      <div class="sanctuary-lamp-glow" aria-hidden="true" />
      <div class="sanctuary-scrim" aria-hidden="true" />
      {showMark && (
        <div class="art-mark">
          <small>ARCHITECTURAL LIGHTING &amp; SPACE</small>
        </div>
      )}
    </div>
  )
}

function formatClockHHMM(now: Date): string {
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
}

function Brand({ icon = false }: { icon?: boolean }) {
  return (
    <span class="brand">
      {icon && <img src="./nur.svg" alt="" />}
      <NurWordmark />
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
  pinned,
  edit,
  act,
  togglePin,
  toggleEnabled,
}: {
  r: Rule
  running: boolean
  pinned: boolean
  edit: () => void
  act: () => void
  togglePin: () => void
  toggleEnabled: () => void
}) {
  return (
    <article class={'spread rule' + (running ? ' running' : '') + (!r.enabled ? ' is-paused' : '')}>
      <button type="button" class="plain grow" onClick={edit}>
        <span class="symbol">
          <SceneIconGlyph icon={r.icon} fallback={r.kind === 'scene' ? 'sparkles' : 'workflow'} />
        </span>
        <span class="grow">
          <strong>{r.name}</strong>
          <small>
            {r.issues ??
              (running
                ? 'Running'
                : !r.enabled
                  ? 'Paused'
                  : r.trigger.kind === 'manual'
                    ? r.kind === 'scene' && r.windows?.length
                      ? `Time-aware · ${r.windows.length} ${r.windows.length === 1 ? 'rule' : 'rules'}`
                      : 'On demand'
                    : r.trigger.kind === 'time'
                      ? 'Daily at ' + r.trigger.at
                      : 'When a device changes')}
          </small>
        </span>
        <Settings2 />
      </button>
      <div class="rule-actions">
        <button
          type="button"
          class={'icon-subtle rule-mini-btn' + (pinned ? ' active' : '')}
          aria-label={(pinned ? 'Unpin ' : 'Pin ') + r.name + ' on Home'}
          aria-pressed={pinned}
          title={pinned ? 'Pinned on Home' : 'Pin to Home'}
          onClick={togglePin}
        >
          {pinned ? <Pin /> : <PinOff />}
        </button>
        <button
          type="button"
          class={'icon-subtle rule-mini-btn' + (!r.enabled ? ' paused' : '')}
          aria-label={(r.enabled ? 'Pause ' : 'Resume ') + r.name}
          aria-pressed={!r.enabled}
          title={r.enabled ? 'Pause' : 'Resume'}
          disabled={Boolean(r.issues)}
          onClick={toggleEnabled}
        >
          {r.enabled ? <Pause /> : <Play />}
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
      </div>
    </article>
  )
}

function AutomationsContent({
  s,
  add,
  edit,
  toggleRule,
  togglePin,
  toggleEnabled,
  compact = false,
}: {
  s: State
  add: (kind: Rule['kind']) => void
  edit: (rule: Rule) => void
  toggleRule: (r: Rule, running: boolean) => void
  togglePin: (r: Rule) => void
  toggleEnabled: (r: Rule) => void
  compact?: boolean
}) {
  const pinnedKeys = new Set(
    reconcileLayout(s)
      .filter((x) => !x.hidden && (x.kind === 'scene' || x.kind === 'routine'))
      .map((x) => `${x.kind}:${x.id}`),
  )

  return (
    <div class={'page-scroll' + (compact ? ' compact' : '')}>
      <div class="spread title">
        {compact ? <h2>Automations</h2> : <h1>Automations</h1>}
        <button type="button" class="primary" onClick={() => add('routine')}>
          <Plus />
          Automation
        </button>
      </div>
      {(['routine', 'scene'] as const).map((kind) => {
        const rules = Object.values(s.routines).filter((r) => r.kind === kind)
        const existingNames = new Set(rules.map((r) => r.name.trim().toLowerCase()))
        const examples =
          kind === 'scene'
            ? buildSceneExamples(s).filter((ex) => !existingNames.has(ex.label.toLowerCase()))
            : []
        return (
          <section class="stack group" key={kind}>
            <div class="spread">
              {compact ? (
                <span class="field-label">{kind === 'scene' ? 'Scenes' : 'Routines'}</span>
              ) : (
                <h2>{kind === 'scene' ? 'Scenes' : 'Routines'}</h2>
              )}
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
                const pinned = Boolean(r.id && pinnedKeys.has(`${r.kind}:${r.id}`))
                return (
                  <RuleCard
                    key={r.id}
                    r={r}
                    running={running}
                    pinned={pinned}
                    edit={() => edit(r)}
                    act={() => toggleRule(r, running)}
                    togglePin={() => togglePin(r)}
                    toggleEnabled={() => toggleEnabled(r)}
                  />
                )
              })
            ) : (
              <p>
                {kind === 'routine'
                  ? 'Set a daily time, respond to a device change or run a sequence on demand.'
                  : 'Save a set of device settings — optionally tailored by time of day.'}
              </p>
            )}
            {examples.length > 0 && (
              <div class="stack tight">
                <span class="field-label">Starter examples</span>
                <div class="example-grid">
                  {examples.map((ex) => (
                    <button
                      key={ex.id}
                      type="button"
                      class="example-card"
                      onClick={() => edit(ex.rule)}
                    >
                      <span class="symbol">
                        <SceneIconGlyph icon={ex.rule.icon} />
                      </span>
                      <span class="grow">
                        <strong>{ex.label}</strong>
                        <small>{ex.summary}</small>
                      </span>
                      <Plus />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}

function ActivityContent({ s, compact = false }: { s: State; compact?: boolean }) {
  return (
    <div class={'page-scroll' + (compact ? ' compact' : '')}>
      {!compact && (
        <div class="title">
          <h1>Activity</h1>
        </div>
      )}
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
  )
}

function DevicesManageContent({
  s,
  devices,
  rooms,
  routesCount,
  setup,
  openRoomTone,
}: {
  s: State
  devices: Device[]
  rooms: string[]
  routesCount: number
  setup: (device?: Device) => void
  openRoomTone: (room: string) => void
}) {
  return (
    <div class="page-scroll compact">
      <div class="spread title">
        <h2>Devices</h2>
        <button type="button" class="primary" onClick={() => setup()}>
          <Plus />
          Add device
        </button>
      </div>
      {routesCount > 0 && (
        <button type="button" class="discovery-card" onClick={() => setup()}>
          <Sun />
          <span class="grow">
            {routesCount} {routesCount === 1 ? 'new connection' : 'new connections'} ready to add
          </span>
          <ChevronRight />
        </button>
      )}
      {rooms.map((rm) => {
        const roomDevices = devices.filter((d) => d.room === rm)
        const roomLights = roomDevices.filter((d) => d.domain === 'light')
        const litLights = roomLights.filter(on)
        return (
          <section class="stack group" key={rm}>
            <div class="spread">
              <span class="field-label">
                {rm} · {roomDevices.length} {roomDevices.length === 1 ? 'device' : 'devices'}
              </span>
              {litLights.length > 1 && (
                <button type="button" class="pill-btn" onClick={() => openRoomTone(rm)}>
                  <SlidersHorizontal />
                  Room tone
                </button>
              )}
            </div>
            <div class="manage-list">
              {roomDevices.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  class="manage-row"
                  onClick={() => setup(d)}
                  aria-label={'Edit ' + d.name}
                >
                  <span class={'symbol' + (on(d) ? ' active' : '')}>
                    <DeviceIconGlyph
                      kind={deviceGlyphKind(d, outletLabel(s.routes[d.routes[0]]))}
                    />
                  </span>
                  <span class="grow">
                    <strong>{d.name}</strong>
                    <small>
                      {d.domain === 'switch' && outletLabel(s.routes[d.routes[0]]) + ' · '}
                      {!available(d)
                        ? 'Offline'
                        : on(d)
                          ? d.domain === 'light' && d.current.brightness !== undefined
                            ? `On · ${d.current.brightness}%`
                            : d.current.source || 'On'
                          : d.domain !== 'media_player'
                            ? 'Off'
                            : 'Standby'}
                    </small>
                  </span>
                  <ChevronRight />
                </button>
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function SettingsModal({
  theme,
  resolvedTheme,
  setTheme,
  onEditLayout,
  server,
  onSaveServer,
  motionWake,
  onChangeMotionWake,
  onRequestDeviceAdmin,
  onDisableDeviceAdmin,
  onEnterStandby,
  signedIn,
  close,
  showSignOut = false,
  status,
  connected,
}: {
  theme: ThemeMode
  resolvedTheme: ResolvedTheme
  setTheme: (t: ThemeMode) => void
  onEditLayout?: () => void
  server: string
  onSaveServer: (next: string, changed: boolean) => void
  motionWake: MotionWakeConfig
  onChangeMotionWake: (patch: MotionWakePatch) => void
  onRequestDeviceAdmin: () => void
  onDisableDeviceAdmin: () => void
  onEnterStandby: () => void
  signedIn: boolean
  close: () => void
  showSignOut?: boolean
  status?: string
  connected?: boolean
}) {
  const [draft, setDraft] = useState(server)
  const [manualDraft, setManualDraft] = useState(motionWake.manualBrightness)
  const [err, setErr] = useState('')
  useEffect(() => {
    setManualDraft(motionWake.manualBrightness)
  }, [motionWake.manualBrightness])

  const customized = Boolean(defaultServer && draft.trim() && draft.trim() !== defaultServer)
  const canPickupWake = motionWake.hardwareWakeTriggerAvailable || motionWake.motionSensorAvailable
  const schedule = motionWake.motionWakeSchedule
  const quietStart = formatMinutesHHMM(motionWake.quietStartMinutes)
  const quietEnd = formatMinutesHHMM(motionWake.quietEndMinutes)
  const usesStandbyAccel =
    schedule !== 'off' && motionWake.motionSensorAvailable && motionWake.standbyMode !== 'system'
  const lowBattery =
    !motionWake.isCharging && motionWake.batteryLevel >= 0 && motionWake.batteryLevel <= 20
  const brightnessModes = motionWake.lightSensorAvailable
    ? BRIGHTNESS_MODES
    : BRIGHTNESS_MODES.filter(([mode]) => mode !== 'adaptive' || motionWake.brightnessMode === mode)

  const brightnessParts: string[] = []
  if (motionWake.brightnessMode === 'system') {
    brightnessParts.push('System')
  } else if (motionWake.screenBrightness >= 0) {
    brightnessParts.push(`${motionWake.screenBrightness}%`)
  } else if (motionWake.brightnessMode === 'manual') {
    brightnessParts.push(`${manualDraft}%`)
  }
  if (motionWake.lightSensorAvailable && motionWake.ambientLux >= 0) {
    brightnessParts.push(`${Math.round(motionWake.ambientLux)} lx`)
  }
  const brightnessBadge = brightnessParts.join(' · ')

  const powerBadge =
    motionWake.standbyMode === 'system'
      ? 'Android system timeout'
      : motionWake.standbyMode === 'tap_to_wake'
        ? motionWake.isCharging
          ? 'Plugged in · Tap-to-wake'
          : 'On battery · Tap-to-wake (higher drain)'
        : lowBattery
          ? `Low battery (${motionWake.batteryLevel}%) · Deep sleep`
          : schedule === 'off'
            ? motionWake.isCharging && motionWake.keepTapWhileCharging
              ? 'Plugged in · Tap-to-wake'
              : 'Button-only deep sleep'
            : schedule === 'daytime' && motionWake.inQuietHours
              ? `Night (${quietStart}–${quietEnd}) · Button-only`
              : schedule === 'daytime'
                ? `Daytime wake · Night button-only ${quietStart}`
                : motionWake.isCharging && motionWake.keepTapWhileCharging
                  ? 'Plugged in · Tap & motion ready'
                  : 'Always motion wake · Deep sleep'

  const offsetText =
    motionWake.brightnessOffset > 0
      ? `+${motionWake.brightnessOffset}%`
      : `${motionWake.brightnessOffset}%`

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
      <div class="stack tight">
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
                {t === 'auto' ? 'Auto' : THEME_META[t].label}
              </button>
            ))}
          </div>
        </div>
        {theme === 'auto' && (
          <small>
            {formatAmbientThemeCaption(
              resolvedTheme,
              motionWake.lightSensorAvailable,
              motionWake.ambientLux,
              motionWake.ambientCondition,
            )}
          </small>
        )}
      </div>

      {signedIn && onEditLayout && (
        <div class="effect-row">
          <span class="field-label">Home layout</span>
          <div class="spread">
            <small class="grow">
              Resize, reorder, or hide devices and pin automations on Home.
            </small>
            <button
              type="button"
              class="pill-btn accent"
              disabled={connected === false}
              onClick={onEditLayout}
            >
              <Pencil />
              Edit layout
            </button>
          </div>
        </div>
      )}

      {mobile && (
        <div class="stack tight standby-settings">
          <div class="spread">
            <span class="field-label">Display &amp; power</span>
            <span class="power-status">{powerBadge}</span>
          </div>

          <div class="stack tight settings-subblock">
            <div class="spread">
              <span class="field-label">Brightness</span>
              {brightnessBadge && <span class="power-status tabular">{brightnessBadge}</span>}
            </div>

            <div class="effect-row">
              <span class="field-label">Mode</span>
              <div class="pill-group">
                {brightnessModes.map(([modeKey, label]) => (
                  <button
                    key={modeKey}
                    type="button"
                    class={'pill-option' + (motionWake.brightnessMode === modeKey ? ' active' : '')}
                    aria-pressed={motionWake.brightnessMode === modeKey}
                    onClick={() =>
                      onChangeMotionWake({
                        brightnessMode: modeKey,
                        adaptiveBrightness: modeKey === 'adaptive',
                      })
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {motionWake.brightnessMode === 'adaptive' && (
              <>
                <div class="effect-row">
                  <span class="field-label">Preset</span>
                  <div class="pill-group">
                    {BRIGHTNESS_LEVELS.map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        class={
                          'pill-option' + (motionWake.brightnessLevel === key ? ' active' : '')
                        }
                        aria-pressed={motionWake.brightnessLevel === key}
                        onClick={() => onChangeMotionWake({ brightnessLevel: key })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div class="effect-row">
                  <span class="field-label">Brightness trim</span>
                  <div class="trim-stepper" role="group" aria-label="Brightness trim">
                    <button
                      type="button"
                      class="icon-subtle trim-btn"
                      aria-label="Decrease brightness trim"
                      disabled={motionWake.brightnessOffset <= -20}
                      onClick={() =>
                        onChangeMotionWake({
                          brightnessOffset: Math.max(-20, motionWake.brightnessOffset - 5),
                        })
                      }
                    >
                      <Minus />
                    </button>
                    <button
                      type="button"
                      class={
                        'trim-value tabular' + (motionWake.brightnessOffset !== 0 ? ' active' : '')
                      }
                      title="Reset trim to 0%"
                      disabled={motionWake.brightnessOffset === 0}
                      onClick={() => onChangeMotionWake({ brightnessOffset: 0 })}
                    >
                      {offsetText}
                    </button>
                    <button
                      type="button"
                      class="icon-subtle trim-btn"
                      aria-label="Increase brightness trim"
                      disabled={motionWake.brightnessOffset >= 20}
                      onClick={() =>
                        onChangeMotionWake({
                          brightnessOffset: Math.min(20, motionWake.brightnessOffset + 5),
                        })
                      }
                    >
                      <Plus />
                    </button>
                  </div>
                </div>
              </>
            )}

            {motionWake.brightnessMode === 'manual' && (
              <label class="slider compact-slider">
                <span>
                  Screen brightness
                  <b class="tabular">{manualDraft}%</b>
                </span>
                <input
                  aria-label="Manual screen brightness"
                  type="range"
                  min={10}
                  max={100}
                  step={1}
                  style={{ '--position': `${((manualDraft - 10) / 90) * 100}%` }}
                  value={manualDraft}
                  onInput={(e) => setManualDraft(e.currentTarget.valueAsNumber)}
                  onChange={(e) =>
                    onChangeMotionWake({ manualBrightness: e.currentTarget.valueAsNumber })
                  }
                />
              </label>
            )}

            {motionWake.brightnessMode === 'system' && (
              <small>Android’s system brightness slider controls the screen.</small>
            )}
          </div>

          <div class="effect-row">
            <span class="field-label">Standby</span>
            <div class="pill-group">
              {STANDBY_MODES.map(([modeKey, label]) => (
                <button
                  key={modeKey}
                  type="button"
                  class={'pill-option' + (motionWake.standbyMode === modeKey ? ' active' : '')}
                  aria-pressed={motionWake.standbyMode === modeKey}
                  onClick={() => onChangeMotionWake({ standbyMode: modeKey })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {motionWake.standbyMode !== 'system' && (
            <>
              <div class="effect-row">
                <span class="field-label">Screen idle</span>
                <div class="pill-group">
                  {STANDBY_TIMEOUTS.map(([seconds, label]) => (
                    <button
                      key={seconds}
                      type="button"
                      class={
                        'pill-option' + (motionWake.timeoutSeconds === seconds ? ' active' : '')
                      }
                      aria-pressed={motionWake.timeoutSeconds === seconds}
                      onClick={() => onChangeMotionWake({ timeoutSeconds: seconds })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {motionWake.standbyMode === 'power_saver' && (
                <div class="effect-row">
                  <span class="field-label">Tap on charger</span>
                  <div class="pill-group">
                    <button
                      type="button"
                      class={'pill-option' + (motionWake.keepTapWhileCharging ? ' active' : '')}
                      aria-pressed={motionWake.keepTapWhileCharging}
                      onClick={() => onChangeMotionWake({ keepTapWhileCharging: true })}
                    >
                      On
                    </button>
                    <button
                      type="button"
                      class={'pill-option' + (!motionWake.keepTapWhileCharging ? ' active' : '')}
                      aria-pressed={!motionWake.keepTapWhileCharging}
                      onClick={() => onChangeMotionWake({ keepTapWhileCharging: false })}
                    >
                      Off
                    </button>
                  </div>
                </div>
              )}

              <div class="effect-row">
                <span class="field-label">Instant screen-off</span>
                <div class="pill-group">
                  <button
                    type="button"
                    class={
                      'pill-option' +
                      (motionWake.instantSleepEnabled && motionWake.deviceAdminActive
                        ? ' active'
                        : '')
                    }
                    aria-pressed={motionWake.instantSleepEnabled && motionWake.deviceAdminActive}
                    onClick={() => {
                      if (motionWake.deviceAdminActive) {
                        onChangeMotionWake({ instantSleepEnabled: true })
                      } else {
                        onRequestDeviceAdmin()
                      }
                    }}
                  >
                    On
                  </button>
                  <button
                    type="button"
                    class={
                      'pill-option' +
                      (!(motionWake.instantSleepEnabled && motionWake.deviceAdminActive)
                        ? ' active'
                        : '')
                    }
                    aria-pressed={!(motionWake.instantSleepEnabled && motionWake.deviceAdminActive)}
                    onClick={() => onChangeMotionWake({ instantSleepEnabled: false })}
                  >
                    Off
                  </button>
                  {motionWake.deviceAdminActive && !motionWake.instantSleepEnabled && (
                    <button type="button" class="pill-btn" onClick={onDisableDeviceAdmin}>
                      Revoke admin
                    </button>
                  )}
                </div>
              </div>

              {canPickupWake && (
                <>
                  <div class="effect-row">
                    <span class="field-label">Motion wake</span>
                    <div class="pill-group">
                      {MOTION_WAKE_SCHEDULES.map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          class={'pill-option' + (schedule === key ? ' active' : '')}
                          aria-pressed={schedule === key}
                          onClick={() =>
                            onChangeMotionWake({
                              motionWakeSchedule: key,
                              motionWakeEnabled: key !== 'off',
                            })
                          }
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {schedule === 'daytime' && (
                    <>
                      <div class="quiet-hours-row">
                        <label>
                          Button-only from
                          <input
                            aria-label="Quiet hours start"
                            type="time"
                            value={quietStart}
                            onChange={(e) => {
                              const mins = parseHHMMToMinutes(e.currentTarget.value)
                              if (mins !== null) onChangeMotionWake({ quietStartMinutes: mins })
                            }}
                          />
                        </label>
                        <label>
                          Until
                          <input
                            aria-label="Quiet hours end"
                            type="time"
                            value={quietEnd}
                            onChange={(e) => {
                              const mins = parseHHMMToMinutes(e.currentTarget.value)
                              if (mins !== null) onChangeMotionWake({ quietEndMinutes: mins })
                            }}
                          />
                        </label>
                      </div>

                      <div class="effect-row">
                        <span class="field-label">Button-only while charging at night</span>
                        <div class="pill-group">
                          <button
                            type="button"
                            class={
                              'pill-option' + (motionWake.quietHoursWhileCharging ? ' active' : '')
                            }
                            aria-pressed={motionWake.quietHoursWhileCharging}
                            onClick={() => onChangeMotionWake({ quietHoursWhileCharging: true })}
                          >
                            On
                          </button>
                          <button
                            type="button"
                            class={
                              'pill-option' + (!motionWake.quietHoursWhileCharging ? ' active' : '')
                            }
                            aria-pressed={!motionWake.quietHoursWhileCharging}
                            onClick={() => onChangeMotionWake({ quietHoursWhileCharging: false })}
                          >
                            Off
                          </button>
                        </div>
                      </div>
                    </>
                  )}

                  {usesStandbyAccel && (
                    <div class="effect-row">
                      <span class="field-label">Nudge sensitivity (on charger)</span>
                      <div class="pill-group">
                        {MOTION_SENSITIVITIES.map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            class={
                              'pill-option' + (motionWake.sensitivity === key ? ' active' : '')
                            }
                            aria-pressed={motionWake.sensitivity === key}
                            onClick={() => onChangeMotionWake({ sensitivity: key })}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}

              <div class="spread quick-sleep-row">
                <small class="grow">Turn off panel right now</small>
                <button
                  type="button"
                  class="pill-btn"
                  onClick={() => {
                    close()
                    onEnterStandby()
                  }}
                >
                  <Moon />
                  Sleep now
                </button>
              </div>
            </>
          )}

          <small>
            {motionWake.standbyMode === 'power_saver'
              ? schedule === 'daytime'
                ? `Enters deep sleep immediately after idle. Motion wake runs ${quietEnd}–${quietStart}; press power button at night.`
                : schedule === 'always'
                  ? 'Enters deep sleep after idle with low-power hardware wake active 24/7.'
                  : 'Enters deep sleep after idle. Press the power button to wake.'
              : motionWake.standbyMode === 'tap_to_wake'
                ? 'Keeps screen in pure-black tap-to-wake standby even on battery (higher battery drain when unplugged).'
                : 'Uses Android’s system display timeout.'}
            {schedule !== 'off' &&
              motionWake.standbyMode !== 'system' &&
              motionWake.wakeTriggerType === 'significant_motion' &&
              ' Deep-sleep wake uses coarse motion sensor (firm lift needed).'}
          </small>

          {motionWake.standbyMode === 'power_saver' &&
            !(motionWake.instantSleepEnabled && motionWake.deviceAdminActive) &&
            motionWake.systemScreenTimeoutMs > 15_000 && (
              <div class="power-tip spread">
                <small>
                  Android screen timeout is{' '}
                  {formatTimeoutDuration(motionWake.systemScreenTimeoutMs)}. Set 15s in Display
                  settings (or enable Instant screen-off) for fastest deep sleep.
                </small>
                <button type="button" class="pill-btn" onClick={() => void openDisplaySettings()}>
                  Display
                </button>
              </div>
            )}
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

      {((showSignOut && signedIn) || mobile) && (
        <div class="account-row">
          {showSignOut && signedIn ? (
            <span class={'connection ' + (connected ? 'good' : '')}>{status}</span>
          ) : (
            <span />
          )}
          <div class="flow">
            {mobile && (
              <button type="button" class="pill-btn" onClick={() => void openDeviceSettings()}>
                Android settings
              </button>
            )}
            {showSignOut && signedIn && (
              <button
                type="button"
                class="pill-btn"
                onClick={() => {
                  sessionStorage.setItem('nur.signedOut', '1')
                  void logout()
                }}
              >
                <LogOut />
                Sign out
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function SettingsHub({
  hubTab,
  setHubTab,
  s,
  devices,
  rooms,
  routesCount,
  status,
  connected,
  theme,
  resolvedTheme,
  setTheme,
  onEditLayout,
  server,
  onSaveServer,
  motionWake,
  onChangeMotionWake,
  onRequestDeviceAdmin,
  onDisableDeviceAdmin,
  onEnterStandby,
  add,
  edit,
  toggleRule,
  togglePin,
  toggleEnabled,
  setup,
  openRoomTone,
  close,
  hasModal,
}: {
  hubTab: HubTab
  setHubTab: (t: HubTab) => void
  s: State
  devices: Device[]
  rooms: string[]
  routesCount: number
  status: string
  connected: boolean
  theme: ThemeMode
  resolvedTheme: ResolvedTheme
  setTheme: (t: ThemeMode) => void
  onEditLayout: () => void
  server: string
  onSaveServer: (next: string, changed: boolean) => void
  motionWake: MotionWakeConfig
  onChangeMotionWake: (patch: MotionWakePatch) => void
  onRequestDeviceAdmin: () => void
  onDisableDeviceAdmin: () => void
  onEnterStandby: () => void
  add: (kind: Rule['kind']) => void
  edit: (rule: Rule) => void
  toggleRule: (r: Rule, running: boolean) => void
  togglePin: (r: Rule) => void
  toggleEnabled: (r: Rule) => void
  setup: (device?: Device) => void
  openRoomTone: (room: string) => void
  close: () => void
  hasModal: boolean
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !hasModal) close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close, hasModal])

  const tabs: HubTab[] = ['Automations', 'Devices', 'Activity', 'General']

  return (
    <div class="hub-layer">
      <div class="drawer-scrim" onClick={close} />
      <aside class="hub-sheet" role="dialog" aria-modal="true" aria-label="Settings">
        <div class="hub-head">
          <div class="hub-head-left">
            <h2>Settings</h2>
            <span class={'status-dot ' + (connected ? 'good' : '')} title={status} />
          </div>
          <div class="hub-tabs" role="tablist" aria-label="Settings sections">
            {tabs.map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={hubTab === t}
                class={hubTab === t ? 'active' : ''}
                onClick={() => setHubTab(t)}
              >
                {t}
              </button>
            ))}
          </div>
          <button type="button" class="icon-subtle" aria-label="Close settings" onClick={close}>
            <X />
          </button>
        </div>

        <div class="hub-body">
          {hubTab === 'General' ? (
            <SettingsModal
              theme={theme}
              resolvedTheme={resolvedTheme}
              setTheme={setTheme}
              onEditLayout={onEditLayout}
              server={server}
              onSaveServer={onSaveServer}
              motionWake={motionWake}
              onChangeMotionWake={onChangeMotionWake}
              onRequestDeviceAdmin={onRequestDeviceAdmin}
              onDisableDeviceAdmin={onDisableDeviceAdmin}
              onEnterStandby={onEnterStandby}
              signedIn={true}
              close={close}
              showSignOut={true}
              status={status}
              connected={connected}
            />
          ) : (
            <fieldset disabled={!connected}>
              {hubTab === 'Automations' ? (
                <AutomationsContent
                  s={s}
                  add={add}
                  edit={edit}
                  toggleRule={toggleRule}
                  togglePin={togglePin}
                  toggleEnabled={toggleEnabled}
                  compact={true}
                />
              ) : hubTab === 'Devices' ? (
                <DevicesManageContent
                  s={s}
                  devices={devices}
                  rooms={rooms}
                  routesCount={routesCount}
                  setup={setup}
                  openRoomTone={openRoomTone}
                />
              ) : (
                <ActivityContent s={s} compact={true} />
              )}
            </fieldset>
          )}
        </div>
      </aside>
    </div>
  )
}

function App() {
  const [panelMode] = useState(readPanelMode)
  const [state, sync] = useState<State>()
  const [status, report] = useState(() =>
    hasEmbeddedAuth() && !sessionStorage.getItem('nur.signedOut') ? 'Connecting' : 'Signed out',
  )
  const [server, serverInput] = useState(host())
  const [tab, go] = useState<'Home' | 'Automations' | 'Activity'>('Home')
  const [focus, choose] = useState('')
  const [modal, open] = useState<Modal>()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [hubTab, setHubTab] = useState<HubTab>('Automations')
  const [drawerId, setDrawerId] = useState<string>()
  const [roomDrawerRoom, setRoomDrawerRoom] = useState<string>()
  const [theme, setThemeState] = useState<ThemeMode>(readThemeMode)
  const themeRef = useRef<ThemeMode>(theme)
  themeRef.current = theme
  const [ambientTheme, setAmbientTheme] = useState<ResolvedTheme | null>(null)
  const [motionWake, setMotionWake] = useState<MotionWakeConfig>(DEFAULT_MOTION_WAKE)
  const [inStandby, setInStandby] = useState(false)
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveTheme(readThemeMode()),
  )
  const resolvedRef = useRef<ResolvedTheme>(resolvedTheme)
  resolvedRef.current = resolvedTheme
  const [editingLayout, setEditingLayout] = useState(false)
  const [layoutDraft, setLayoutDraft] = useState<LayoutItem[]>([])
  const [layoutBusy, setLayoutBusy] = useState(false)
  const [dragKey, setDragKey] = useState<string | null>(null)
  const [dragOverKey, setDragOverKey] = useState<string | null>(null)
  const [gridOverflow, setGridOverflow] = useState({ left: false, right: false })
  const [clock, setClock] = useState(() => new Date())
  const [notice, toast] = useState('')
  const [error, warn] = useState('')
  const trackRef = useRef<HTMLDivElement>(null)
  const prevActiveRef = useRef<string[]>([])
  const ruleStartAtRef = useRef<Record<string, number>>({})

  const fail = (e: unknown) => warn(message(e))
  const close = () => {
    warn('')
    open(undefined)
  }

  const effectiveAmbient = motionWake.lightSensorAvailable ? ambientTheme : null

  function setTheme(next: ThemeMode) {
    saveThemeMode(next)
    const nextResolved = resolveTheme(next, new Date(), effectiveAmbient)
    setThemeState(next)
    themeRef.current = next
    resolvedRef.current = nextResolved
    setResolvedTheme(nextResolved)
    applyDocumentTheme(nextResolved, true)
    if (mobile) {
      setMotionWake((prev) => ({ ...prev, autoThemeEnabled: next === 'auto' }))
      void setMotionWakeConfig({ autoThemeEnabled: next === 'auto' })
        .then((cfg) => {
          setMotionWake(cfg)
          if (cfg.ambientTheme === 'obsidian' || cfg.ambientTheme === 'limestone') {
            setAmbientTheme(cfg.ambientTheme)
          }
        })
        .catch(() => {})
    }
  }

  useEffect(() => {
    const syncTheme = (animate: boolean) => {
      const next = resolveTheme(theme, new Date(), effectiveAmbient)
      if (next !== resolvedRef.current) {
        resolvedRef.current = next
        setResolvedTheme(next)
        applyDocumentTheme(next, animate)
      } else {
        applyDocumentTheme(next, false)
      }
    }
    syncTheme(true)
    // When ambient light drives Auto theme, discrete native events update it with zero JS timers.
    if (theme !== 'auto' || motionWake.lightSensorAvailable) return

    let timer: number | undefined
    const schedule = () => {
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        syncTheme(true)
        schedule()
      }, msUntilNextThemeChange(new Date()))
    }
    schedule()

    const onActivity = () => {
      if (document.visibilityState === 'hidden') return
      syncTheme(true)
      schedule()
    }
    const onTouchCheck = () => {
      const next = resolveTheme('auto', new Date(), null)
      if (next !== resolvedRef.current) {
        syncTheme(true)
        schedule()
      }
    }
    window.addEventListener('focus', onActivity)
    document.addEventListener('visibilitychange', onActivity)
    window.addEventListener('pointerdown', onTouchCheck, { passive: true })

    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', onActivity)
      document.removeEventListener('visibilitychange', onActivity)
      window.removeEventListener('pointerdown', onTouchCheck)
    }
  }, [theme, effectiveAmbient, motionWake.lightSensorAvailable])

  const hasTimeScenes = Boolean(
    state &&
    Object.values(state.routines).some((r) => r.kind === 'scene' && (r.windows?.length ?? 0) > 0),
  )

  const needsLiveClock = panelMode || hasTimeScenes

  useEffect(() => {
    if (!needsLiveClock || inStandby) return
    let timer: number | undefined
    const schedule = () => {
      clearTimeout(timer)
      if (document.visibilityState === 'hidden') return
      timer = window.setTimeout(() => {
        if (document.visibilityState === 'hidden') return
        setClock(new Date())
        schedule()
      }, msUntilNextMinute(new Date()))
    }
    if (document.visibilityState !== 'hidden') {
      setClock(new Date())
      schedule()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        clearTimeout(timer)
        return
      }
      setClock(new Date())
      schedule()
    }
    window.addEventListener('focus', onVisibility)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', onVisibility)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [needsLiveClock, inStandby])

  useEffect(() => {
    if (!editingLayout) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !modal) setEditingLayout(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editingLayout, modal])

  useEffect(() => {
    if (!state) {
      prevActiveRef.current = []
      return
    }
    const prev = prevActiveRef.current
    const curr = state.active
    prevActiveRef.current = curr
    for (const id of prev) {
      if (curr.includes(id)) continue
      const rule = state.routines[id]
      if (!rule) continue
      const startedAt = ruleStartAtRef.current[id]
      delete ruleStartAtRef.current[id]
      if (startedAt === undefined && rule.kind !== 'scene') continue
      const recent = state.history.filter(
        (h) =>
          (h.label === rule.name || h.label.startsWith(rule.name + ' (')) &&
          (!startedAt || Date.parse(h.at) >= startedAt - 2000),
      )
      if (recent.some((h) => h.status === 'failed')) {
        toast(`${rule.name}: a device rejected the command`)
      } else if (recent.some((h) => h.status === 'unconfirmed')) {
        toast(`${rule.name}: no response from one or more devices`)
      } else if (recent.some((h) => h.status === 'skipped' && h.target)) {
        toast(`${rule.name}: applied to available devices`)
      } else if (rule.kind === 'routine' && startedAt !== undefined) {
        toast(`${rule.name} finished`)
      }
    }
  }, [state])

  useEffect(() => {
    if (!mobile) return
    let active = true
    let ambientHandle: { remove: () => Promise<void> } | undefined
    let standbyHandle: { remove: () => Promise<void> } | undefined
    let appHandle: { remove: () => Promise<void> } | undefined

    const refreshNativeConfig = (syncAutoTheme = false) => {
      void getMotionWakeConfig()
        .then((cfg) => {
          if (!active) return
          setMotionWake(cfg)
          if (cfg.ambientTheme === 'obsidian' || cfg.ambientTheme === 'limestone') {
            setAmbientTheme(cfg.ambientTheme)
          }
          const wantsAutoTheme = themeRef.current === 'auto'
          if (syncAutoTheme && cfg.autoThemeEnabled !== wantsAutoTheme) {
            void setMotionWakeConfig({ autoThemeEnabled: wantsAutoTheme })
              .then((updated) => {
                if (active) setMotionWake(updated)
              })
              .catch(() => {})
          }
        })
        .catch(() => {})
    }

    refreshNativeConfig(true)

    void addAmbientThemeListener((ev) => {
      if (!active) return
      if (ev.theme === 'obsidian' || ev.theme === 'limestone') {
        setAmbientTheme(ev.theme)
      }
      setMotionWake((prev) => ({
        ...prev,
        lightSensorAvailable: true,
        ambientLux: ev.lux,
        ambientCondition: ev.condition,
        ambientTheme: ev.theme,
      }))
    })
      .then((handle) => {
        ambientHandle = handle
      })
      .catch(() => {})

    void addStandbyStateListener(({ standby, charging }) => {
      if (!active) return
      setMotionWake((prev) =>
        prev.isCharging === charging ? prev : { ...prev, isCharging: charging },
      )
      setInStandby(standby)
      if (standby) {
        document.documentElement.dataset.standby = '1'
        suspendConnection()
      } else {
        delete document.documentElement.dataset.standby
        void resumeConnection()
      }
    })
      .then((handle) => {
        standbyHandle = handle
      })
      .catch(() => {})

    void import('@capacitor/app')
      .then(({ App }) =>
        App.addListener('appStateChange', ({ isActive }) => {
          if (!active) return
          if (isActive) {
            setInStandby(false)
            delete document.documentElement.dataset.standby
            void resumeConnection()
            refreshNativeConfig()
          } else {
            setInStandby(true)
            document.documentElement.dataset.standby = '1'
            suspendConnection()
          }
        }),
      )
      .then((handle) => {
        appHandle = handle
      })
      .catch(() => {})

    return () => {
      active = false
      delete document.documentElement.dataset.standby
      void ambientHandle?.remove()
      void standbyHandle?.remove()
      void appHandle?.remove()
    }
  }, [])

  useEffect(() => {
    if (!mobile) return
    const viewingGeneralSettings =
      modal?.kind === 'settings' || (settingsOpen && hubTab === 'General')
    if (!viewingGeneralSettings) return
    void getMotionWakeConfig()
      .then((cfg) => {
        setMotionWake(cfg)
        if (cfg.ambientTheme === 'obsidian' || cfg.ambientTheme === 'limestone') {
          setAmbientTheme(cfg.ambientTheme)
        }
      })
      .catch(() => {})
  }, [modal?.kind, settingsOpen, hubTab])

  function updateMotionWake(patch: MotionWakePatch) {
    setMotionWake((prev) => ({ ...prev, ...patch }))
    void setMotionWakeConfig(patch)
      .then((cfg) => {
        setMotionWake(cfg)
        if (cfg.ambientTheme === 'obsidian' || cfg.ambientTheme === 'limestone') {
          setAmbientTheme(cfg.ambientTheme)
        }
      })
      .catch(fail)
  }

  function triggerStandby() {
    void enterStandby(300).catch(fail)
  }

  function handleRequestDeviceAdmin() {
    void requestDeviceAdmin()
      .then(({ active }) => {
        if (active) {
          updateMotionWake({ instantSleepEnabled: true })
          toast('Instant screen-off enabled')
        } else {
          void getMotionWakeConfig()
            .then(setMotionWake)
            .catch(() => {})
        }
      })
      .catch(fail)
  }

  function handleDisableDeviceAdmin() {
    void disableDeviceAdmin()
      .then(() => getMotionWakeConfig())
      .then((cfg) => {
        setMotionWake(cfg)
        toast('Device admin revoked')
      })
      .catch(fail)
  }

  function cycleTheme() {
    const next = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]
    const nextResolved = resolveTheme(next, new Date(), effectiveAmbient)
    setTheme(next)
    toast(`Theme: ${themeLabel(next, nextResolved)}`)
  }

  async function login() {
    try {
      warn('')
      sessionStorage.removeItem('nur.signedOut')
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
    if (
      new URL(location.href).searchParams.has('auth_callback') ||
      (hasEmbeddedAuth() && !sessionStorage.getItem('nur.signedOut'))
    ) {
      void login()
    }
  }, [])

  useEffect(() => {
    if (!notice) return
    const tick = setTimeout(() => toast(''), 3300)
    return () => clearTimeout(tick)
  }, [notice])

  useEffect(() => {
    const el = trackRef.current
    if (!el) {
      setGridOverflow({ left: false, right: false })
      return
    }
    const measure = () => {
      const left = el.scrollLeft > 4
      const right = el.scrollWidth - el.clientWidth - el.scrollLeft > 4
      setGridOverflow((prev) =>
        prev.left === left && prev.right === right ? prev : { left, right },
      )
    }
    measure()
    el.addEventListener('scroll', measure, { passive: true })
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : undefined
    ro?.observe(el)
    return () => {
      el.removeEventListener('scroll', measure)
      ro?.disconnect()
    }
  }, [state, focus, editingLayout, layoutDraft])

  const { changes, start, finish } = usePreviews(state?.devices, status === 'Connected')
  const ThemeIcon =
    theme === 'auto'
      ? SunMoon
      : theme === 'obsidian'
        ? Moon
        : theme === 'limestone'
          ? Sun
          : Sparkles
  const currentThemeTitle = `Theme: ${themeLabel(theme, resolvedTheme)}`

  const handleSaveServer = (next: string, changed: boolean) => {
    serverInput(next)
    if (changed && state) void logout()
    else if (changed) toast('Home server updated')
  }

  if (!state) {
    if (hasEmbeddedAuth() && status === 'Connecting' && !error)
      return (
        <main class="boot-splash">
          <NurWordmark className="boot-mark" />
          <small>Connecting to home…</small>
        </main>
      )

    return (
      <main class={'welcome-stage' + (panelMode ? ' is-panel' : '')}>
        <div class="welcome">
          <section class="welcome-panel">
            <div class="spread">
              <Brand />
              <div class="welcome-tools">
                {!panelMode && (
                  <button
                    type="button"
                    class="icon-subtle"
                    aria-label="Switch theme"
                    title={currentThemeTitle}
                    onClick={cycleTheme}
                  >
                    <ThemeIcon />
                  </button>
                )}
                <button
                  type="button"
                  class="icon-subtle"
                  aria-label="Settings"
                  title="Settings"
                  onClick={() => open({ kind: 'settings' })}
                >
                  <Settings />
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
          <SanctuaryPortal theme={resolvedTheme} showMark={true} />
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
              resolvedTheme={resolvedTheme}
              setTheme={setTheme}
              server={server}
              onSaveServer={handleSaveServer}
              motionWake={motionWake}
              onChangeMotionWake={updateMotionWake}
              onRequestDeviceAdmin={handleRequestDeviceAdmin}
              onDisableDeviceAdmin={handleDisableDeviceAdmin}
              onEnterStandby={triggerStandby}
              signedIn={false}
              close={close}
            />
          </Dialog>
        )}
      </main>
    )
  }

  const s = state
  const connected = status === 'Connected'
  const devices = Object.values(s.devices).map((d) => preview(d, changes))
  const deviceMap = Object.fromEntries(devices.map((d) => [d.id, d]))
  const rooms = [...new Set(devices.map((d) => d.room))].sort()
  const room = rooms.includes(focus) ? focus : ''
  const shown = devices.filter((d) => !room || d.room === room)
  const routes = freeRoutes(s)
  const lights = shown.filter((d) => d.domain === 'light')
  const anyLightOn = lights.some(on)
  const atmosphere = roomAtmosphere(shown, resolvedTheme)
  const toneRoom = room || (rooms.length === 1 ? rooms[0] : '')
  const showRoomOnTile = rooms.length > 1 && !room
  const drawerDevice = drawerId ? deviceMap[drawerId] : undefined

  const activeLayout = editingLayout ? layoutDraft : reconcileLayout(s)
  const isItemInRoom = (item: LayoutItem) => {
    if (!room) return true
    if (item.kind === 'device') return deviceMap[item.id]?.room === room
    const rule = s.routines[item.id]
    if (!rule || rule.kind !== item.kind) return false
    const touched = ruleRooms(rule, deviceMap, s.routines)
    return touched.length === 0 || touched.includes(room)
  }
  const { deviceItems, dockItems } = splitHomeLayout(activeLayout)
  const visibleDevices = deviceItems.filter(
    (item) => !item.hidden && isItemInRoom(item) && Boolean(deviceMap[item.id]),
  )
  const visibleDockEntries: DockEntry[] = dockItems
    .filter((item) => !item.hidden && isItemInRoom(item))
    .map((item) => {
      const rule = s.routines[item.id]
      return rule && rule.kind === item.kind ? { item, rule } : undefined
    })
    .filter((x): x is DockEntry => Boolean(x))
  const hiddenLayout = activeLayout.filter((item) => {
    if (!item.hidden) return false
    if (item.kind === 'device') return Boolean(deviceMap[item.id])
    return s.routines[item.id]?.kind === item.kind
  })
  const hasHiddenDock = hiddenLayout.some((x) => x.kind === 'scene' || x.kind === 'routine')
  const panelCols = landscapeColumnCount(visibleDevices.map((x) => x.size))
  const itemKey = (kind: LayoutKind, id: string) => `${kind}:${id}`

  function enterEditLayout() {
    if (!connected) return
    warn('')
    setSettingsOpen(false)
    setDrawerId(undefined)
    setRoomDrawerRoom(undefined)
    open(undefined)
    if (!panelMode) go('Home')
    setLayoutDraft(reconcileLayout(s))
    setEditingLayout(true)
  }

  function cancelEditLayout() {
    setEditingLayout(false)
    setDragKey(null)
    setDragOverKey(null)
  }

  function resizeTile(kind: LayoutKind, id: string, size: TileSize) {
    setLayoutDraft((prev) =>
      prev.map((item) => (item.kind === kind && item.id === id ? { ...item, size } : item)),
    )
  }

  function setTileHidden(kind: LayoutKind, id: string, hidden: boolean) {
    setLayoutDraft((prev) =>
      prev.map((item) => (item.kind === kind && item.id === id ? { ...item, hidden } : item)),
    )
  }

  function moveVisibleDevice(id: string, delta: -1 | 1) {
    const visibleKeys = visibleDevices.map((x) => itemKey(x.kind, x.id))
    const key = itemKey('device', id)
    const pos = visibleKeys.indexOf(key)
    const swapPos = pos + delta
    if (pos < 0 || swapPos < 0 || swapPos >= visibleKeys.length) return
    const targetKey = visibleKeys[swapPos]
    setLayoutDraft((prev) => {
      const next = prev.slice()
      const i = next.findIndex((x) => itemKey(x.kind, x.id) === key)
      const j = next.findIndex((x) => itemKey(x.kind, x.id) === targetKey)
      if (i < 0 || j < 0) return prev
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })
  }

  function moveVisibleDock(kind: 'scene' | 'routine', id: string, delta: -1 | 1) {
    const visibleKeys = visibleDockEntries.map((x) => itemKey(x.item.kind, x.item.id))
    const key = itemKey(kind, id)
    const pos = visibleKeys.indexOf(key)
    const swapPos = pos + delta
    if (pos < 0 || swapPos < 0 || swapPos >= visibleKeys.length) return
    const targetKey = visibleKeys[swapPos]
    setLayoutDraft((prev) => {
      const next = prev.slice()
      const i = next.findIndex((x) => itemKey(x.kind, x.id) === key)
      const j = next.findIndex((x) => itemKey(x.kind, x.id) === targetKey)
      if (i < 0 || j < 0) return prev
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })
  }

  function reorderTiles(fromKey: string, toKey: string) {
    if (fromKey === toKey) return
    setLayoutDraft((prev) => {
      const next = prev.slice()
      const fromIdx = next.findIndex((x) => itemKey(x.kind, x.id) === fromKey)
      const toIdx = next.findIndex((x) => itemKey(x.kind, x.id) === toKey)
      if (fromIdx < 0 || toIdx < 0) return prev
      const [moved] = next.splice(fromIdx, 1)
      next.splice(toIdx, 0, moved)
      return next
    })
  }

  async function saveLayout() {
    setLayoutBusy(true)
    warn('')
    try {
      await send('layout', {
        revision: s.revision,
        layout: serializeLayout(layoutDraft),
      })
      setEditingLayout(false)
      setDragKey(null)
      setDragOverKey(null)
      toast('Home layout saved')
    } catch (e) {
      fail(e)
    } finally {
      setLayoutBusy(false)
    }
  }

  function persistRulePin(kind: 'scene' | 'routine', id: string, hidden: boolean) {
    if (editingLayout) {
      setTileHidden(kind, id, hidden)
      return
    }
    const base = reconcileLayout(s)
    const exists = base.some((x) => x.kind === kind && x.id === id)
    const next = exists
      ? base.map((x) => (x.kind === kind && x.id === id ? { ...x, hidden } : x))
      : [...base, { kind, id, size: '1x1' as const, hidden }]
    const label = s.routines[id]?.name ?? 'Automation'
    void send('layout', { revision: s.revision, layout: serializeLayout(next) })
      .then(() => toast(hidden ? `Unpinned ${label} from Home` : `Pinned ${label} to Home`))
      .catch(fail)
  }

  function toggleRulePin(rule: Rule) {
    if (!rule.id) return
    const current = reconcileLayout(s).find((x) => x.kind === rule.kind && x.id === rule.id)
    const currentlyPinned = current ? !current.hidden : false
    persistRulePin(rule.kind, rule.id, currentlyPinned)
  }

  function toggleRuleEnabled(rule: Rule) {
    if (!rule.id) return
    const nextEnabled = !rule.enabled
    void send('routine', {
      ...rule,
      action: 'save',
      revision: s.revision,
      enabled: nextEnabled,
    })
      .then(() => toast(nextEnabled ? `Resumed ${rule.name}` : `Paused ${rule.name}`))
      .catch(fail)
  }

  function runScene(rule: Rule) {
    if (!rule.id) return
    warn('')
    const already = sceneMatches(rule, deviceMap, clock, s.timezone)
    ruleStartAtRef.current[rule.id] = Date.now()
    void send('routine', { action: 'run', id: rule.id })
      .then(() => {
        if (already) toast(`${rule.name} is already active`)
      })
      .catch(fail)
  }

  function apply(target: { room: string } | { device: string }, values: DeviceSettingsValues) {
    warn('')
    const requestId = crypto.randomUUID()
    const targets =
      'device' in target
        ? [s.devices[target.device]]
        : Object.values(s.devices).filter((d) => d.domain === 'light' && d.room === target.room)
    start(requestId, targets, values)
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
    setRoomDrawerRoom(undefined)
    open({ kind: 'setup', device })
  }
  const edit = (rule: Rule) => {
    warn('')
    open({ kind: 'editor', rule })
  }
  const add = (kind: Rule['kind']) =>
    edit({
      kind,
      icon: kind === 'scene' ? 'sparkles' : 'workflow',
      name: '',
      steps: [],
      enabled: true,
      trigger: { kind: 'manual' },
    })
  const toggleRule = (r: Rule, running: boolean) => {
    if (!r.id) return
    if (!running && r.kind === 'scene') {
      runScene(r)
      return
    }
    if (running) {
      delete ruleStartAtRef.current[r.id]
      void send('routine', { action: 'cancel', id: r.id })
        .then(() => toast(`Stopped ${r.name}`))
        .catch(fail)
      return
    }
    ruleStartAtRef.current[r.id] = Date.now()
    void send('routine', { action: 'run', id: r.id }).catch(fail)
  }
  const props = { s, send, close, fail }
  const errors = error ? (
    <div class="spread" role="alert">
      <span>{error}</span>
      <button type="button" class="plain" aria-label="Dismiss" onClick={() => warn('')}>
        <X />
      </button>
    </div>
  ) : null

  const renderEditControls = () => (
    <div class="edit-actions">
      <button
        type="button"
        class="pill-btn"
        disabled={layoutBusy}
        onClick={() => setLayoutDraft(defaultLayout(s))}
      >
        <RotateCcw />
        Reset
      </button>
      <button type="button" class="pill-btn" disabled={layoutBusy} onClick={cancelEditLayout}>
        Cancel
      </button>
      <button
        type="button"
        class="primary edit-save-btn"
        disabled={layoutBusy}
        onClick={() => void saveLayout()}
      >
        <Check />
        Save
      </button>
    </div>
  )

  const openAutomationsHub = () => {
    setDrawerId(undefined)
    setRoomDrawerRoom(undefined)
    if (panelMode) {
      setHubTab('Automations')
      setSettingsOpen(true)
    } else {
      go('Automations')
    }
  }

  const renderAutomationDock = (minimal: boolean) => (
    <AutomationDock
      items={visibleDockEntries}
      devices={deviceMap}
      activeIds={s.active}
      now={clock}
      timeZone={s.timezone}
      editing={editingLayout}
      minimal={minimal}
      hasHiddenDock={hasHiddenDock}
      onTrigger={toggleRule}
      onEdit={edit}
      onToggleEnabled={toggleRuleEnabled}
      onUnpin={(kind, id) => persistRulePin(kind, id, true)}
      onMove={moveVisibleDock}
      onOpenAll={openAutomationsHub}
      onEnterEditLayout={enterEditLayout}
    />
  )

  const renderDeviceDeck = (minimal: boolean) => {
    const shelved =
      !minimal && !editingLayout
        ? visibleDevices.filter((item) => {
            const d = deviceMap[item.id]
            return Boolean(d) && d.domain !== 'media_player' && !available(d)
          })
        : []
    const gridItems = shelved.length
      ? visibleDevices.filter((item) => !shelved.includes(item))
      : visibleDevices
    return devices.length === 0 ? (
      <section class={'start' + (minimal ? ' minimal' : '')}>
        <div>
          <h2>Connect your first device</h2>
          <p>Give it a name and choose its room. You decide which routines it joins.</p>
          <button type="button" class="primary" onClick={() => setup()}>
            {routes.length ? 'Review devices' : 'Set up a device'}
            <ChevronRight />
          </button>
        </div>
        {!minimal && <SanctuaryPortal theme={resolvedTheme} />}
      </section>
    ) : (
      <div class={'deck-wrap' + (editingLayout ? ' is-editing-layout' : '')}>
        {!minimal && renderAutomationDock(false)}

        {!minimal && visibleDevices.length > 0 && !editingLayout && (
          <div class="section-kicker spread">
            <span>Lights &amp; Devices</span>
            <div class="kicker-actions">
              <button
                type="button"
                class="kicker-link"
                aria-label="Add device"
                disabled={!connected}
                onClick={() => setup()}
              >
                <Plus />
                Add
              </button>
              <button
                type="button"
                class="kicker-link"
                disabled={!connected}
                onClick={enterEditLayout}
              >
                <Pencil />
                Layout
              </button>
            </div>
          </div>
        )}

        {visibleDevices.length === 0 ? (
          <section class="empty-grid">
            <p>
              {editingLayout
                ? 'All device tiles are hidden. Show an item below or reset the layout.'
                : 'No visible devices in this room.'}
            </p>
            {!editingLayout && (
              <div class="empty-grid-actions">
                <button type="button" class="pill-btn accent" onClick={enterEditLayout}>
                  <Pencil />
                  Edit layout
                </button>
                {!minimal && (
                  <button
                    type="button"
                    class="pill-btn"
                    aria-label="Add device"
                    disabled={!connected}
                    onClick={() => setup()}
                  >
                    <Plus />
                    Add device
                  </button>
                )}
              </div>
            )}
          </section>
        ) : (
          <section
            ref={trackRef}
            class={
              'tile-grid' +
              (panelCols > 4 ? ' scrollable' : '') +
              (panelCols > 4 && gridOverflow.left ? ' fade-left' : '') +
              (panelCols > 4 && gridOverflow.right ? ' fade-right' : '') +
              (editingLayout ? ' editing' : '')
            }
            style={{ '--panel-cols': String(Math.max(1, panelCols)) }}
          >
            {gridItems.map((item, idx) => {
              const key = itemKey(item.kind, item.id)
              const isDragging = dragKey === key
              const isOver = dragOverKey === key && dragKey !== null && dragKey !== key
              const d = deviceMap[item.id]
              if (!d) return null
              const title = d.name

              return (
                <div
                  key={key}
                  class={
                    'tile-slot size-' +
                    item.size +
                    (editingLayout ? ' editing' : '') +
                    (isDragging ? ' is-dragging' : '') +
                    (isOver ? ' is-drag-over' : '')
                  }
                  draggable={editingLayout}
                  onDragStart={(e) => {
                    if (!editingLayout) return
                    setDragKey(key)
                    e.dataTransfer?.setData('text/plain', key)
                    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
                  }}
                  onDragOver={(e) => {
                    if (!editingLayout || !dragKey) return
                    e.preventDefault()
                    if (dragOverKey !== key) setDragOverKey(key)
                  }}
                  onDragLeave={() => {
                    if (dragOverKey === key) setDragOverKey(null)
                  }}
                  onDrop={(e) => {
                    if (!editingLayout) return
                    e.preventDefault()
                    const source = dragKey || e.dataTransfer?.getData('text/plain')
                    if (source && source !== key) reorderTiles(source, key)
                    setDragKey(null)
                    setDragOverKey(null)
                  }}
                  onDragEnd={() => {
                    setDragKey(null)
                    setDragOverKey(null)
                  }}
                >
                  <DeviceView
                    d={d}
                    size={item.size}
                    minimal={minimal}
                    editing={editingLayout}
                    outlet={outletLabel(s.routes[d.routes[0]])}
                    showRoom={showRoomOnTile}
                    theme={resolvedTheme}
                    drawerOpen={drawerId === d.id}
                    powerPending={changes.some((c) => c.id === d.id && c.field === 'power')}
                    apply={(v) => apply({ device: d.id }, v)}
                    edit={() => setup(d)}
                    openDetails={() => setDrawerId(d.id)}
                    onLongPress={connected ? enterEditLayout : undefined}
                  />
                  {editingLayout && (
                    <div class="tile-edit-overlay" aria-label={'Layout controls for ' + title}>
                      <div class="tile-edit-top">
                        <div class="tile-edit-move">
                          <button
                            type="button"
                            class="edit-chip"
                            aria-label={'Move ' + title + ' earlier'}
                            disabled={idx === 0}
                            onClick={() => moveVisibleDevice(item.id, -1)}
                          >
                            <ChevronLeft />
                          </button>
                          <span class="edit-grip" aria-hidden="true">
                            <GripVertical />
                          </span>
                          <button
                            type="button"
                            class="edit-chip"
                            aria-label={'Move ' + title + ' later'}
                            disabled={idx === visibleDevices.length - 1}
                            onClick={() => moveVisibleDevice(item.id, 1)}
                          >
                            <ChevronRight />
                          </button>
                        </div>
                        <button
                          type="button"
                          class="edit-chip hide-btn"
                          aria-label={'Hide ' + title + ' from Home'}
                          title="Hide from Home"
                          onClick={() => setTileHidden(item.kind, item.id, true)}
                        >
                          <EyeOff />
                        </button>
                      </div>
                      <div class="tile-edit-sizes" role="group" aria-label={'Size for ' + title}>
                        {TILE_SIZES.map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            class={'size-pill' + (item.size === sz ? ' active' : '')}
                            aria-pressed={item.size === sz}
                            onClick={() => resizeTile(item.kind, item.id, sz)}
                          >
                            {SIZE_LABELS[sz]}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </section>
        )}

        {shelved.length > 0 && (
          <div class="offline-shelf" role="group" aria-label="Unreachable devices">
            {shelved.map((item) => {
              const d = deviceMap[item.id]
              if (!d) return null
              return (
                <button
                  key={item.id}
                  type="button"
                  class="offline-chip"
                  aria-label={d.name + ' is offline. Open device settings'}
                  onClick={() => setup(d)}
                >
                  <WifiOff />
                  <span class="offline-chip-name">{d.name}</span>
                  <span class="offline-chip-state">Offline</span>
                </button>
              )
            })}
          </div>
        )}

        {minimal && renderAutomationDock(true)}

        {editingLayout && hiddenLayout.length > 0 && (
          <div class="hidden-tray" aria-label="Hidden tiles and automations">
            <span class="field-label">Hidden</span>
            <div class="hidden-tray-list">
              {hiddenLayout.map((item) => {
                const label =
                  item.kind === 'device' ? deviceMap[item.id]?.name : s.routines[item.id]?.name
                if (!label) return null
                const isRule = item.kind !== 'device'
                return (
                  <button
                    key={itemKey(item.kind, item.id)}
                    type="button"
                    class={'pill-btn' + (isRule ? ' hidden-rule-pill' : '')}
                    onClick={() => setTileHidden(item.kind, item.id, false)}
                  >
                    {isRule ? <Pin /> : <Eye />}
                    {label}
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>
    )
  }

  const sharedOverlays = (
    <>
      {drawerDevice && (
        <DeviceDrawer
          d={drawerDevice}
          theme={resolvedTheme}
          powerPending={changes.some((c) => c.id === drawerDevice.id && c.field === 'power')}
          apply={(v) => apply({ device: drawerDevice.id }, v)}
          edit={() => setup(drawerDevice)}
          close={() => setDrawerId(undefined)}
        />
      )}

      {roomDrawerRoom && (
        <RoomDrawer
          room={roomDrawerRoom}
          theme={resolvedTheme}
          devices={devices.filter((d) => d.room === roomDrawerRoom)}
          apply={(v) => apply({ room: roomDrawerRoom }, v)}
          close={() => setRoomDrawerRoom(undefined)}
        />
      )}

      {panelMode && settingsOpen && (
        <SettingsHub
          hubTab={hubTab}
          setHubTab={setHubTab}
          s={s}
          devices={devices}
          rooms={rooms}
          routesCount={routes.length}
          status={status}
          connected={connected}
          theme={theme}
          resolvedTheme={resolvedTheme}
          setTheme={setTheme}
          onEditLayout={enterEditLayout}
          server={server}
          onSaveServer={handleSaveServer}
          motionWake={motionWake}
          onChangeMotionWake={updateMotionWake}
          onRequestDeviceAdmin={handleRequestDeviceAdmin}
          onDisableDeviceAdmin={handleDisableDeviceAdmin}
          onEnterStandby={triggerStandby}
          add={add}
          edit={edit}
          toggleRule={toggleRule}
          togglePin={toggleRulePin}
          toggleEnabled={toggleRuleEnabled}
          setup={setup}
          openRoomTone={(rm) => {
            setSettingsOpen(false)
            setRoomDrawerRoom(rm)
          }}
          close={() => setSettingsOpen(false)}
          hasModal={Boolean(modal)}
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
              resolvedTheme={resolvedTheme}
              setTheme={setTheme}
              onEditLayout={enterEditLayout}
              server={server}
              onSaveServer={handleSaveServer}
              motionWake={motionWake}
              onChangeMotionWake={updateMotionWake}
              onRequestDeviceAdmin={handleRequestDeviceAdmin}
              onDisableDeviceAdmin={handleDisableDeviceAdmin}
              onEnterStandby={triggerStandby}
              signedIn={true}
              connected={connected}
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
    </>
  )

  if (panelMode) {
    return (
      <div class="app-frame is-panel">
        <header
          class={
            'panel-bar' +
            (rooms.length > 1 && !editingLayout ? ' multi-room' : '') +
            (editingLayout ? ' is-editing' : '')
          }
        >
          {editingLayout ? (
            <>
              <div class="panel-left">
                <span class="panel-edit-title">Edit layout</span>
              </div>
              <div class="panel-center" />
              <div class="panel-right">{renderEditControls()}</div>
            </>
          ) : (
            <>
              <div class="panel-left">
                {rooms.length === 1 && <span class="panel-room">{rooms[0]}</span>}
                {rooms.length === 1 && (
                  <span class="panel-sep" aria-hidden="true">
                    ·
                  </span>
                )}
                <time class="panel-clock tabular">{formatClockHHMM(clock)}</time>
              </div>

              <div class="panel-center">
                <Brand />
              </div>

              <div class="panel-right">
                {!connected && (
                  <button type="button" class="panel-reconnect" onClick={login}>
                    <span class="status-dot" />
                    Reconnect
                  </button>
                )}
                {connected && lights.length > 0 && (
                  <button
                    type="button"
                    class={'panel-master' + (anyLightOn ? ' is-lit' : '')}
                    onClick={() => applyAllShownLights(!anyLightOn)}
                  >
                    {anyLightOn ? <SunDim /> : <Sun />}
                    <span>{anyLightOn ? 'Lights off' : 'Lights on'}</span>
                  </button>
                )}
                {mobile && (
                  <button
                    type="button"
                    class="panel-settings-btn"
                    aria-label="Sleep display"
                    title="Sleep display"
                    onClick={triggerStandby}
                  >
                    <Moon />
                  </button>
                )}
                <span class="panel-right-gap" aria-hidden="true" />
                <button
                  type="button"
                  class="panel-settings-btn"
                  aria-label="Settings"
                  title="Settings"
                  onClick={() => {
                    setDrawerId(undefined)
                    setRoomDrawerRoom(undefined)
                    setSettingsOpen(true)
                  }}
                >
                  <Settings />
                </button>
              </div>

              {rooms.length > 1 && (
                <div class="panel-rooms" role="group" aria-label="Rooms">
                  {['', ...rooms].map((k) => (
                    <button
                      key={k}
                      type="button"
                      class="panel-room-tab"
                      aria-pressed={room === k}
                      onClick={() => choose(k)}
                    >
                      {k || 'All'}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </header>

        <main class="panel-stage">
          {!modal && !settingsOpen && errors}
          <div class={'stage-field' + (!connected ? ' is-disabled' : '')}>
            {renderDeviceDeck(true)}
          </div>
        </main>

        {sharedOverlays}
      </div>
    )
  }

  return (
    <div class="app-frame">
      <header class="app-chrome">
        <div class="chrome-inner">
          <div class="chrome-brand">
            <Brand icon={true} />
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
                  setRoomDrawerRoom(undefined)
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
              title={currentThemeTitle}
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
              <Settings />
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
              <section
                class={
                  'room-hero' +
                  (atmosphere.litCount > 0 ? ' is-lit' : '') +
                  (editingLayout ? ' is-editing' : '')
                }
                style={{
                  '--room-glow-rgb': atmosphere.glowRgb,
                  '--room-glow-strength': atmosphere.strength.toFixed(2),
                }}
              >
                <div class="room-hero-wash" aria-hidden="true" />
                <div class="room-hero-top">
                  <div class="home-title-group">
                    <span class="landscape-wordmark wordmark">Nur</span>
                    <h1>{editingLayout ? 'Edit layout' : room || 'My home'}</h1>
                    <p class="home-summary">
                      {editingLayout ? (
                        'Drag or use arrows to reorder · tap a size to resize'
                      ) : (
                        <>
                          <span class={'status-dot ' + (connected ? 'good' : '')} />
                          <span>
                            {lightCount(lights.filter(on).length)} on ·{' '}
                            {shown.filter((d) => !available(d)).length} offline
                          </span>
                          {lights.length > 0 && (
                            <span class="hero-mood-caption">· {atmosphere.caption}</span>
                          )}
                        </>
                      )}
                    </p>
                  </div>

                  <div class="home-actions">
                    {editingLayout ? (
                      renderEditControls()
                    ) : (
                      <>
                        {lights.length > 0 && (
                          <button
                            type="button"
                            class="pill-btn"
                            onClick={() => applyAllShownLights(!anyLightOn)}
                          >
                            {anyLightOn ? <SunDim /> : <Sun />}
                            {anyLightOn ? 'Lights off' : 'Lights on'}
                          </button>
                        )}
                        {anyLightOn && toneRoom && (
                          <button
                            type="button"
                            class="pill-btn accent compact-hide"
                            onClick={() => setRoomDrawerRoom(toneRoom)}
                          >
                            <SlidersHorizontal />
                            Room tone
                          </button>
                        )}
                        {devices.length === 0 && (
                          <button
                            type="button"
                            class="pill-btn add-device-btn"
                            aria-label="Add device"
                            onClick={() => setup()}
                          >
                            <Plus />
                            <span>Add device</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {!editingLayout && (rooms.length > 1 || (lights.length > 0 && anyLightOn)) && (
                  <div class="room-hero-foot">
                    {rooms.length > 1 ? (
                      <div class="tabs" role="group" aria-label="Rooms">
                        {['', ...rooms].map((k) => (
                          <button
                            key={k}
                            type="button"
                            aria-pressed={room === k}
                            onClick={() => choose(k)}
                          >
                            {k || 'All rooms'}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <span class="hero-room-tag">{rooms[0] || 'Home'}</span>
                    )}
                    {anyLightOn && (
                      <button
                        type="button"
                        class="hero-meter tabular"
                        disabled={!toneRoom}
                        onClick={() => toneRoom && setRoomDrawerRoom(toneRoom)}
                      >
                        <span class="hero-meter-label">Room glow</span>
                        <span class="hero-vernier" aria-hidden="true">
                          {Array.from({ length: 20 }, (_, i) => {
                            const lit = (i + 1) * 5 <= atmosphere.avgBrightness
                            return (
                              <span
                                key={i}
                                class={
                                  'vernier-tick' +
                                  (i % 5 === 0 ? ' is-major' : '') +
                                  (lit ? ' is-lit' : '')
                                }
                              />
                            )
                          })}
                        </span>
                        <b>{atmosphere.avgBrightness}%</b>
                      </button>
                    )}
                  </div>
                )}
              </section>

              {renderDeviceDeck(false)}

              {!editingLayout && routes.length > 0 && devices.length > 0 && (
                <button type="button" class="discovery" onClick={() => setup()}>
                  <Sun />
                  {routes.length} {routes.length === 1 ? 'connection' : 'connections'} available to
                  review
                  <ChevronRight />
                </button>
              )}
            </div>
          ) : tab === 'Automations' ? (
            <AutomationsContent
              s={s}
              add={add}
              edit={edit}
              toggleRule={toggleRule}
              togglePin={toggleRulePin}
              toggleEnabled={toggleRuleEnabled}
            />
          ) : (
            <ActivityContent s={s} />
          )}
        </fieldset>
      </main>

      {sharedOverlays}
    </div>
  )
}

render(<App />, document.querySelector('#app')!)
