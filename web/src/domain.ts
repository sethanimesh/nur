export type Settings = {
  power?: boolean
  brightness?: number
  kelvin?: number
  rgb?: number[]
  effect?: string
  volume?: number
  mute?: boolean
  source?: string
  playback?: string
  key?: string
}
export type Endpoint = {
  id: string
  name: string
  domain: 'light' | 'media_player'
  controls: string[]
  state: string
  bounds?: [number, number]
  effects?: string[]
  sources?: string[]
  current: Settings
}
export type Device = Endpoint & { room: string; routes: string[] }
export type Route = Endpoint & { platform: string; entity: string; wake?: boolean }
export type Test = { device: string; state: string }
export type Condition = Test | { op: 'all' | 'any' | 'not'; parts: Condition[] }
export type Step =
  | { op: 'set'; targets: string[]; values: Settings }
  | { op: 'delay'; seconds: number }
  | { op: 'scene'; id: string }
  | { op: 'if'; condition: Condition; then: Step[]; else?: Step[] }
export type Trigger = { kind: 'manual' } | { kind: 'time'; at: string } | ({ kind: 'state' } & Test)
export type Rule = {
  id?: string
  name: string
  kind: 'routine' | 'scene'
  trigger: Trigger
  steps: Step[]
  enabled: boolean
  issues?: string
}
export type State = {
  api: number
  sequence: number
  revision: number
  devices: Record<string, Device>
  routes: Record<string, Route>
  routines: Record<string, Rule>
  active: string[]
  history: { at: string; label: string; status: string; target: string; detail: string }[]
}
export type Send = <T = unknown>(path: string, body?: object) => Promise<T>
export const available = (item: Endpoint) => !['unknown', 'unavailable'].includes(item.state)
export const on = (item: Endpoint) => available(item) && !['off', 'standby'].includes(item.state)
export const lightCount = (count: number) => `${count} ${count === 1 ? 'light' : 'lights'}`
export function activePreset(lights: Pick<Endpoint, 'current'>[]) {
  const preset = lights[0]?.current.effect
  return preset &&
    lights.every((d) => d.current.effect === preset && d.current.kelvin === undefined)
    ? preset
    : undefined
}
export const percent = (d: Endpoint) =>
  d.domain === 'light' ? d.current.brightness : d.current.volume
export const rgbHex = (rgb: number[]) =>
  '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('')
export const fromHex = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
export function freeRoutes(s: State) {
  const used = new Set(Object.values(s.devices).flatMap((d) => d.routes))
  return Object.values(s.routes).filter((d) => !used.has(d.id))
}
export function compatible(steps: Step[], domain: string, s: State): boolean {
  return steps.some((st) =>
    st.op === 'set'
      ? st.targets.some((key) => s.devices[key]?.domain === domain)
      : st.op === 'if' && (compatible(st.then, domain, s) || compatible(st.else ?? [], domain, s)),
  )
}
export const remoteKeys = [
  'UP',
  'LEFT',
  'ENTER',
  'RIGHT',
  'DOWN',
  'RETURN',
  'HOME',
  'MENU',
  'EXIT',
  'VOLUP',
  'VOLDOWN',
  'CHUP',
  'CHDOWN',
]
export function describeResult(results: Record<string, string>) {
  const states = Object.values(results)
  if (states.includes('failed')) return 'Command rejected. Check the activity log.'
  if (states.includes('unconfirmed')) return 'No response. The command was not repeated.'
  if (states.includes('skipped'))
    return states.every((x) => x === 'skipped')
      ? 'No available target for that action.'
      : 'Applied to available devices. Some were skipped.'
  return states.includes('sent') ? 'Command sent.' : 'Change confirmed.'
}
