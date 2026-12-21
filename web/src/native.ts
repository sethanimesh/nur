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
  const response = new Promise<string>((ok, fail) => {
    receive = ok
    reject = fail
  })
  let listener: PluginListenerHandle | undefined
  let timer: number | undefined
  try {
    listener = await App.addListener('appUrlOpen', ({ url }) => {
      const callback = new URL(url)
      if (
        callback.protocol !== 'app.nur.home:' ||
        callback.host !== 'auth' ||
        callback.searchParams.get('state') !== state
      )
        return
      const code = callback.searchParams.get('code')
      if (code) receive(code)
      else reject(Error('Sign-in was cancelled.'))
    })
    await Browser.open({ url: server + '/auth/authorize?' + query })
    timer = window.setTimeout(() => reject(Error('Sign-in expired. Please try again.')), 120000)
    const code = await response
    const token = await fetch(server + '/auth/token', {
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
    if (!token.ok) throw Error('Home Assistant declined the sign-in.')
    const data = await token.json()
    return new Auth({ ...data, hassUrl: server, clientId, expires: genExpires(data.expires_in) })
  } finally {
    clearTimeout(timer)
    await listener?.remove()
    await Browser.close().catch(() => {})
  }
}

export async function clear() {
  localStorage.removeItem('nur.server')
}
