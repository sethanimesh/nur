import { createConnection, getAuth, type Connection, type Auth } from 'home-assistant-js-websocket'
import { Capacitor } from '@capacitor/core'
import type { State } from './domain'

let connection: Connection | undefined
let auth: Auth | undefined
export const mobile = Capacitor.isNativePlatform()
export const defaultServer = (import.meta.env.VITE_NUR_SERVER ?? '').trim()
export const host = () =>
  mobile ? localStorage.getItem('nur.server') || defaultServer : location.origin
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
export async function connect(update: (state: State) => void, status: (value: string) => void) {
  connection?.close()
  const url = validateOrigin(host())
  status('Connecting')
  if (mobile) auth = await (await import('./native')).signIn(url)
  else {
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
  const con = await createConnection({ auth, setupRetry: 0 })
  connection = con
  con.addEventListener('disconnected', () => status('Reconnecting'))
  con.addEventListener('reconnect-error', () => status('Session ended'))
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
export async function send<T>(path: string, body?: object): Promise<T> {
  if (!connection?.connected) throw Error('Your home is disconnected.')
  return connection.sendMessagePromise<T>({ type: 'nur/' + path, ...(body ? { body } : {}) })
}
export async function logout() {
  connection?.close()
  connection = undefined
  try {
    await auth?.revoke()
  } finally {
    if (mobile) await (await import('./native')).clear()
    location.replace(location.pathname)
  }
}
