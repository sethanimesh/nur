import { App } from '@capacitor/app'
import { Browser } from '@capacitor/browser'
import { Auth, genExpires } from 'home-assistant-js-websocket'
import type { PluginListenerHandle } from '@capacitor/core'

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}
const random = () => encode(crypto.getRandomValues(new Uint8Array(48)))

// Chromium WebViews prior to v130 (including Android 7/8) parse custom schemes
// with an empty `host` and `pathname === '//auth'`. Parse the deep link directly
// so callbacks work consistently across all Android WebView versions.
export function parseCallback(url: string, expectedState: string): string | undefined {
  const match = /^app\.nur\.home:\/\/auth\/?(?:\?([^#]*))?(?:#.*)?$/i.exec(url)
  if (!match) return undefined
  const params = new URLSearchParams(match[1] ?? '')
  if (params.get('state') !== expectedState) return undefined
  return params.get('code') ?? ''
}

// The system browser handles passwords. A stolen deep link cannot be redeemed without
// the verifier, which lives only in this instance of the application.
export async function signIn(server: string): Promise<Auth> {
  if (new URL(server).protocol !== 'https:')
    throw Error('Use the HTTPS address of your home server.')
  const verifier = random()
  const state = random()
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const clientId = server + '/'
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: server + '/local/nur/return.html',
    state,
    code_challenge: encode(new Uint8Array(digest)),
    code_challenge_method: 'S256',
  })
  let receive!: (code: string) => void
  let reject!: (err: Error) => void
  let settled = false
  const response = new Promise<string>((ok, fail) => {
    receive = (code) => {
      if (settled) return
      settled = true
      ok(code)
    }
    reject = (err) => {
      if (settled) return
      settled = true
      fail(err)
    }
  })
  let urlListener: PluginListenerHandle | undefined
  let browserListener: PluginListenerHandle | undefined
  let timer: number | undefined
  let finishTimer: number | undefined
  try {
    urlListener = await App.addListener('appUrlOpen', ({ url }) => {
      const code = parseCallback(url, state)
      if (code === undefined) return
      if (code) receive(code)
      else reject(Error('Sign-in was cancelled.'))
    })
    browserListener = await Browser.addListener('browserFinished', () => {
      clearTimeout(finishTimer)
      finishTimer = window.setTimeout(
        () => reject(Error('Sign-in did not complete. Tap "Return to Nur" in the browser.')),
        2500,
      )
    })
    await Browser.open({ url: server + '/auth/authorize?' + query })
    timer = window.setTimeout(() => reject(Error('Sign-in expired. Please try again.')), 120000)
    const code = await response
    let token: Response
    try {
      token = await fetch(server + '/auth/token', {
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          client_id: clientId,
          code_verifier: verifier,
        }),
      })
    } catch {
      throw Error(
        `Unable to reach ${server}. Check your home Wi-Fi and that the Nur CA certificate is installed.`,
      )
    }
    if (!token.ok) throw Error('Home Assistant declined the sign-in.')
    const data = await token.json()
    return new Auth({ ...data, hassUrl: server, clientId, expires: genExpires(data.expires_in) })
  } finally {
    clearTimeout(timer)
    clearTimeout(finishTimer)
    await urlListener?.remove()
    await browserListener?.remove()
    await Browser.close().catch(() => {})
  }
}

export async function clear() {
  // Keep any custom server override intact across sign-outs; manage it in Settings.
}
