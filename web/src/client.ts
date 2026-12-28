import {
  createConnection,
  createLongLivedTokenAuth,
  ERR_CANNOT_CONNECT,
  ERR_CONNECTION_LOST,
  ERR_INVALID_AUTH,
  getAuth,
  type Connection,
  type Auth,
} from 'home-assistant-js-websocket'
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { State } from './domain'
import type { ResolvedTheme } from './theme'

const DeviceSettings = registerPlugin<{
  openAndroidSettings(): Promise<void>
  openDisplaySettings(): Promise<void>
}>('DeviceSettings')

export async function openDeviceSettings() {
  if (!mobile) return
  await DeviceSettings.openAndroidSettings()
}

export async function openDisplaySettings() {
  if (!mobile) return
  await DeviceSettings.openDisplaySettings()
}

export type StandbyMode = 'power_saver' | 'tap_to_wake' | 'system'
export type MotionSensitivity = 'low' | 'medium' | 'high'
export type BrightnessLevel = 'dim' | 'balanced' | 'bright'
export type BrightnessMode = 'adaptive' | 'manual' | 'system'
export type MotionWakeSchedule = 'daytime' | 'always' | 'off'
export type WakeTriggerType = 'pickup' | 'significant_motion' | 'none'

export interface MotionWakeConfig {
  standbyMode: StandbyMode
  enabled: boolean
  timeoutSeconds: number
  keepTapWhileCharging: boolean
  motionWakeEnabled: boolean
  motionWakeSchedule: MotionWakeSchedule
  quietStartMinutes: number
  quietEndMinutes: number
  quietHoursWhileCharging: boolean
  inQuietHours: boolean
  wakeTriggerType: WakeTriggerType
  sensitivity: MotionSensitivity
  adaptiveBrightness: boolean
  brightnessMode: BrightnessMode
  brightnessLevel: BrightnessLevel
  brightnessOffset: number
  manualBrightness: number
  screenBrightness: number
  autoThemeEnabled: boolean
  instantSleepEnabled: boolean
  deviceAdminActive: boolean
  lightSensorAvailable: boolean
  motionSensorAvailable: boolean
  sensorAvailable: boolean
  hardwareWakeTriggerAvailable: boolean
  isCharging: boolean
  batteryLevel: number
  systemScreenTimeoutMs: number
  ambientLux: number
  ambientCondition: string
  ambientTheme?: ResolvedTheme
}

export type MotionWakePatch = Partial<
  Pick<
    MotionWakeConfig,
    | 'standbyMode'
    | 'enabled'
    | 'timeoutSeconds'
    | 'keepTapWhileCharging'
    | 'motionWakeEnabled'
    | 'motionWakeSchedule'
    | 'quietStartMinutes'
    | 'quietEndMinutes'
    | 'quietHoursWhileCharging'
    | 'sensitivity'
    | 'adaptiveBrightness'
    | 'brightnessMode'
    | 'brightnessLevel'
    | 'brightnessOffset'
    | 'manualBrightness'
    | 'autoThemeEnabled'
    | 'instantSleepEnabled'
  >
>

export interface AmbientThemeEvent {
  theme: ResolvedTheme
  lux: number
  condition: string
}

export interface StandbyStateEvent {
  standby: boolean
  charging: boolean
}

export const DEFAULT_MOTION_WAKE: MotionWakeConfig = {
  standbyMode: 'power_saver',
  enabled: true,
  timeoutSeconds: 20,
  keepTapWhileCharging: true,
  motionWakeEnabled: true,
  motionWakeSchedule: 'daytime',
  quietStartMinutes: 1320,
  quietEndMinutes: 420,
  quietHoursWhileCharging: true,
  inQuietHours: false,
  wakeTriggerType: 'none',
  sensitivity: 'medium',
  adaptiveBrightness: true,
  brightnessMode: 'adaptive',
  brightnessLevel: 'balanced',
  brightnessOffset: 0,
  manualBrightness: 60,
  screenBrightness: -1,
  autoThemeEnabled: true,
  instantSleepEnabled: false,
  deviceAdminActive: false,
  lightSensorAvailable: false,
  motionSensorAvailable: false,
  sensorAvailable: false,
  hardwareWakeTriggerAvailable: false,
  isCharging: false,
  batteryLevel: -1,
  systemScreenTimeoutMs: 30_000,
  ambientLux: -1,
  ambientCondition: '',
}

function normalizeMotionWakeConfig(raw: Partial<MotionWakeConfig>): MotionWakeConfig {
  const merged: MotionWakeConfig = { ...DEFAULT_MOTION_WAKE, ...raw }
  if (!raw.brightnessMode) {
    merged.brightnessMode = merged.adaptiveBrightness ? 'adaptive' : 'system'
  }
  if (!raw.motionWakeSchedule) {
    merged.motionWakeSchedule = merged.motionWakeEnabled ? 'daytime' : 'off'
  }
  return merged
}

const MotionWake = registerPlugin<{
  getConfig(): Promise<Partial<MotionWakeConfig>>
  setConfig(patch: MotionWakePatch): Promise<Partial<MotionWakeConfig>>
  enterStandby(options?: { delayMs?: number }): Promise<void>
  setChromeTheme(options: { theme: ResolvedTheme }): Promise<void>
  requestDeviceAdmin(): Promise<{ active: boolean }>
  disableDeviceAdmin(): Promise<{ active: boolean }>
  addListener(
    eventName: 'ambientTheme',
    listenerFunc: (event: AmbientThemeEvent) => void,
  ): Promise<PluginListenerHandle>
  addListener(
    eventName: 'standbyState',
    listenerFunc: (event: StandbyStateEvent) => void,
  ): Promise<PluginListenerHandle>
}>('MotionWake')

export async function getMotionWakeConfig(): Promise<MotionWakeConfig> {
  if (!mobile) return DEFAULT_MOTION_WAKE
  return normalizeMotionWakeConfig(await MotionWake.getConfig())
}

export async function setMotionWakeConfig(patch: MotionWakePatch): Promise<MotionWakeConfig> {
  if (!mobile) return normalizeMotionWakeConfig(patch)
  return normalizeMotionWakeConfig(await MotionWake.setConfig(patch))
}

export async function requestDeviceAdmin(): Promise<{ active: boolean }> {
  if (!mobile) return { active: false }
  return MotionWake.requestDeviceAdmin()
}

export async function disableDeviceAdmin(): Promise<{ active: boolean }> {
  if (!mobile) return { active: false }
  return MotionWake.disableDeviceAdmin()
}

export async function enterStandby(delayMs = 300): Promise<void> {
  if (!mobile) return
  await MotionWake.enterStandby({ delayMs })
}

export async function setNativeChromeTheme(theme: ResolvedTheme): Promise<void> {
  if (!mobile) return
  await MotionWake.setChromeTheme({ theme }).catch(() => {})
}

export async function addAmbientThemeListener(
  listener: (event: AmbientThemeEvent) => void,
): Promise<PluginListenerHandle | undefined> {
  if (!mobile) return undefined
  return MotionWake.addListener('ambientTheme', listener)
}

export async function addStandbyStateListener(
  listener: (event: StandbyStateEvent) => void,
): Promise<PluginListenerHandle | undefined> {
  if (!mobile) return undefined
  return MotionWake.addListener('standbyState', listener)
}

let connection: Connection | undefined
let auth: Auth | undefined
let lastUpdate: ((state: State) => void) | undefined
let lastStatus: ((value: string) => void) | undefined
let suspended = false
let resuming: Promise<void> | undefined

export const mobile = Capacitor.isNativePlatform()
export const defaultServer = (import.meta.env.VITE_NUR_SERVER ?? '').trim()
export const defaultToken = mobile ? (import.meta.env.VITE_NUR_TOKEN ?? '').trim() : ''
export const host = () =>
  mobile ? localStorage.getItem('nur.server') || defaultServer : location.origin
export const token = () => (mobile ? localStorage.getItem('nur.token') || defaultToken : '')
export const hasEmbeddedAuth = () => Boolean(mobile && token() && host())
export function saveServer(input: string) {
  const valid = validateOrigin(input)
  if (valid === defaultServer) localStorage.removeItem('nur.server')
  else localStorage.setItem('nur.server', valid)
  return valid
}
export function resetServer() {
  localStorage.removeItem('nur.server')
  return defaultServer
}
export function validateOrigin(input: string) {
  const origin = new URL(input)
  if (
    origin.protocol !== 'https:' &&
    !(origin.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(origin.hostname))
  )
    throw Error('Use a trusted local HTTPS address.')
  if (origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/')
    throw Error('Enter the server origin without a path.')
  return origin.origin
}

async function attachConnection(
  con: Connection,
  update: (state: State) => void,
  status: (value: string) => void,
) {
  connection = con
  con.addEventListener('disconnected', () => {
    if (connection !== con || suspended) return
    status('Reconnecting')
  })
  con.addEventListener('reconnect-error', () => {
    if (connection !== con || suspended) return
    status('Session ended')
  })
  await con.subscribeMessage<State>(
    (s) => {
      if (connection !== con) return
      if (s.api !== 1) {
        status('Update required')
        return
      }
      update(s)
      status('Connected')
    },
    { type: 'nur/subscribe' },
  )
}

export async function connect(update: (state: State) => void, status: (value: string) => void) {
  suspended = false
  resuming = undefined
  const previous = connection
  connection = undefined
  previous?.close()
  lastUpdate = update
  lastStatus = status

  const url = validateOrigin(host())
  status('Connecting')
  if (mobile) {
    const savedToken = token()
    auth = savedToken
      ? createLongLivedTokenAuth(url, savedToken)
      : await (await import('./native')).signIn(url)
  } else {
    const callback = new URL(location.href).searchParams.has('auth_callback')
    try {
      auth = await getAuth({
        hassUrl: url,
        clientId: url + '/',
        limitHassInstance: true,
        redirectUrl: location.origin + location.pathname,
      })
    } finally {
      if (callback) history.replaceState({}, '', location.pathname)
    }
  }
  let con: Connection
  try {
    con = await createConnection({ auth, setupRetry: 0 })
  } catch (err) {
    if (err === ERR_INVALID_AUTH) {
      throw Error(
        'Access token was rejected by Home Assistant. Check your credentials in Settings.',
      )
    }
    if (err === ERR_CANNOT_CONNECT || err === ERR_CONNECTION_LOST) {
      throw Error(`Unable to reach ${url}. Check your home Wi-Fi connection.`)
    }
    throw err
  }
  await attachConnection(con, update, status)
}

/**
 * Cleanly closes the Home Assistant WebSocket while the panel is asleep or backgrounded so Wi-Fi
 * and Home Assistant polling stay completely idle, while preserving auth and cached UI state.
 */
export function suspendConnection() {
  if (!mobile || suspended) return
  suspended = true
  resuming = undefined
  const active = connection
  connection = undefined
  active?.close()
}

/**
 * Re-establishes the Home Assistant WebSocket when the panel wakes, with short backoff retries to
 * absorb Wi-Fi association delay after Android Deep Sleep.
 */
export function resumeConnection(): Promise<void> {
  if (!mobile || !suspended || !auth || !lastUpdate || !lastStatus) return Promise.resolve()
  if (resuming) return resuming

  suspended = false
  const currentAuth = auth
  const update = lastUpdate
  const status = lastStatus

  const attempt = (async () => {
    const retryDelaysMs = [0, 400, 1000, 2000]
    let lastErr: unknown
    for (const delay of retryDelaysMs) {
      if (suspended) return
      if (delay > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, delay))
      }
      if (suspended) return
      try {
        const con = await createConnection({ auth: currentAuth, setupRetry: 0 })
        if (suspended) {
          con.close()
          return
        }
        await attachConnection(con, update, status)
        return
      } catch (err) {
        lastErr = err
        if (err === ERR_INVALID_AUTH) break
      }
    }
    if (!suspended) {
      status(lastErr === ERR_INVALID_AUTH ? 'Session ended' : 'Reconnecting')
    }
  })().finally(() => {
    if (resuming === attempt) resuming = undefined
  })

  resuming = attempt
  return attempt
}

export async function send<T>(path: string, body?: object): Promise<T> {
  if (resuming) {
    await resuming.catch(() => {})
  }
  if (!connection?.connected) throw Error('Your home is disconnected.')
  return connection.sendMessagePromise<T>({ type: 'nur/' + path, ...(body ? { body } : {}) })
}
export async function logout() {
  suspended = false
  resuming = undefined
  lastUpdate = undefined
  lastStatus = undefined
  const active = connection
  connection = undefined
  active?.close()
  try {
    if (auth?.data.refresh_token) await auth.revoke()
  } finally {
    auth = undefined
    if (mobile) await (await import('./native')).clear()
    location.replace(location.pathname)
  }
}
