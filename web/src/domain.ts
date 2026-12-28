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
  domain: 'light' | 'media_player' | 'switch'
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
export type TileSize = '1x1' | '2x1' | '1x2' | '2x2'
export const TILE_SIZES: TileSize[] = ['1x1', '2x1', '1x2', '2x2']
export type LayoutKind = 'device' | 'scene' | 'routine'
export type LayoutItem = {
  kind: LayoutKind
  id: string
  size: TileSize
  hidden?: boolean
}
export type SceneIcon =
  | 'sparkles'
  | 'monitor'
  | 'tv'
  | 'lamp'
  | 'sun'
  | 'moon'
  | 'coffee'
  | 'film'
  | 'gamepad'
  | 'power'
  | 'bed'
  | 'briefcase'
  | 'zap'
  | 'clock'
  | 'workflow'

export const SCENE_ICONS: Array<{ id: SceneIcon; label: string }> = [
  { id: 'sparkles', label: 'Scene' },
  { id: 'monitor', label: 'Desk' },
  { id: 'tv', label: 'TV' },
  { id: 'lamp', label: 'Lamp' },
  { id: 'sun', label: 'Day' },
  { id: 'moon', label: 'Night' },
  { id: 'film', label: 'Cinema' },
  { id: 'coffee', label: 'Focus' },
  { id: 'gamepad', label: 'Play' },
  { id: 'bed', label: 'Sleep' },
  { id: 'briefcase', label: 'Work' },
  { id: 'power', label: 'Power' },
  { id: 'zap', label: 'Quick' },
  { id: 'clock', label: 'Schedule' },
  { id: 'workflow', label: 'Routine' },
]

export type SceneWindow = {
  id: string
  name: string
  start: string
  end: string
  steps: Step[]
}

export type Rule = {
  id?: string
  name: string
  kind: 'routine' | 'scene'
  icon?: SceneIcon
  trigger: Trigger
  steps: Step[]
  windows?: SceneWindow[]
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
  layout?: LayoutItem[]
  timezone?: string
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

export function outletLabel(route?: Route) {
  if (route?.domain !== 'switch') return ''
  const port = route.name.match(/SWYAM (Socket [123]|USB)$/i)?.[1]
  return port ? 'Swayam ' + port : route.name
}

export function defaultDeviceSize(d: Pick<Device, 'domain' | 'controls'>): TileSize {
  return d.domain === 'light' && d.controls.includes('brightness') ? '1x2' : '1x1'
}

export function defaultRuleShown(r: Pick<Rule, 'kind' | 'trigger'>): boolean {
  return r.kind === 'scene' || r.trigger.kind === 'manual'
}

export function defaultLayout(s: Pick<State, 'devices' | 'routines'>): LayoutItem[] {
  const scenes: LayoutItem[] = Object.values(s.routines)
    .filter((r) => r.kind === 'scene' && r.id)
    .map((r) => ({ kind: 'scene', id: r.id!, size: '1x1' }))
  const routines: LayoutItem[] = Object.values(s.routines)
    .filter((r) => r.kind === 'routine' && r.id)
    .map((r) =>
      defaultRuleShown(r)
        ? { kind: 'routine', id: r.id!, size: '1x1' }
        : { kind: 'routine', id: r.id!, size: '1x1', hidden: true },
    )
  const devices: LayoutItem[] = Object.values(s.devices).map((d) => ({
    kind: 'device',
    id: d.id,
    size: defaultDeviceSize(d),
  }))
  return [...scenes, ...routines, ...devices]
}

export function reconcileLayout(s: Pick<State, 'devices' | 'routines' | 'layout'>): LayoutItem[] {
  const saved = s.layout ?? []
  if (saved.length === 0) return defaultLayout(s)
  const valid: LayoutItem[] = []
  const seen = new Set<string>()
  for (const item of saved) {
    if (!TILE_SIZES.includes(item.size)) continue
    const key = `${item.kind}:${item.id}`
    if (seen.has(key)) continue
    if (item.kind === 'device' && s.devices[item.id]) {
      seen.add(key)
      valid.push({ kind: 'device', id: item.id, size: item.size, hidden: Boolean(item.hidden) })
    } else if (
      (item.kind === 'scene' || item.kind === 'routine') &&
      s.routines[item.id]?.kind === item.kind
    ) {
      seen.add(key)
      valid.push({ kind: item.kind, id: item.id, size: item.size, hidden: Boolean(item.hidden) })
    }
  }
  for (const r of Object.values(s.routines)) {
    if (r.kind === 'scene' && r.id && !seen.has(`scene:${r.id}`)) {
      seen.add(`scene:${r.id}`)
      valid.push({ kind: 'scene', id: r.id, size: '1x1', hidden: false })
    }
  }
  for (const r of Object.values(s.routines)) {
    if (r.kind === 'routine' && r.id && !seen.has(`routine:${r.id}`)) {
      seen.add(`routine:${r.id}`)
      valid.push({ kind: 'routine', id: r.id, size: '1x1', hidden: !defaultRuleShown(r) })
    }
  }
  for (const d of Object.values(s.devices)) {
    if (!seen.has(`device:${d.id}`)) {
      seen.add(`device:${d.id}`)
      valid.push({ kind: 'device', id: d.id, size: defaultDeviceSize(d), hidden: false })
    }
  }
  return valid
}

export function splitHomeLayout(items: LayoutItem[]): {
  deviceItems: LayoutItem[]
  dockItems: LayoutItem[]
} {
  const deviceItems: LayoutItem[] = []
  const dockItems: LayoutItem[] = []
  for (const item of items) {
    if (item.kind === 'device') deviceItems.push(item)
    else dockItems.push(item)
  }
  return { deviceItems, dockItems }
}

export function serializeLayout(items: LayoutItem[]): LayoutItem[] {
  return items.map((item) =>
    item.hidden
      ? { kind: item.kind, id: item.id, size: item.size, hidden: true }
      : { kind: item.kind, id: item.id, size: item.size },
  )
}

export function hhmmToMinutes(value: string): number {
  const [h, m] = value.split(':').map(Number)
  return (h % 24) * 60 + m
}

export function clockMinutes(now: Date = new Date(), timeZone?: string): number {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(now)
      const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24
      const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0')
      if (Number.isFinite(h) && Number.isFinite(m)) return h * 60 + m
    } catch {
      // Fall back to local clock when timezone is invalid.
    }
  }
  return now.getHours() * 60 + now.getMinutes()
}

export function timeInWindow(start: string, end: string, nowMinutes: number): boolean {
  const s = hhmmToMinutes(start)
  const e = hhmmToMinutes(end)
  if (s === e) return false
  if (s < e) return nowMinutes >= s && nowMinutes < e
  return nowMinutes >= s || nowMinutes < e
}

export function resolveScene(
  rule: Pick<Rule, 'steps' | 'windows'>,
  now: Date = new Date(),
  timeZone?: string,
): { steps: Step[]; window?: SceneWindow } {
  const windows = rule.windows ?? []
  if (windows.length > 0) {
    const cur = clockMinutes(now, timeZone)
    for (const w of windows) {
      if (timeInWindow(w.start, w.end, cur)) return { steps: w.steps, window: w }
    }
  }
  return { steps: rule.steps }
}

export function msUntilNextMinute(now: Date = new Date()): number {
  return Math.max(1000, (60 - now.getSeconds()) * 1000 - now.getMilliseconds() + 50)
}

export function mergeStepsTargets(steps: Step[]): Record<string, Settings> {
  const targets: Record<string, Settings> = {}
  for (const step of steps) {
    if (step.op !== 'set') continue
    for (const id of step.targets) {
      if (step.values.power === false) {
        targets[id] = { power: false }
      } else {
        const prev = targets[id]
        const base = prev?.power === false ? {} : (prev ?? {})
        const next: Settings = { ...base, ...step.values }
        if (step.values.kelvin !== undefined) {
          delete next.rgb
          delete next.effect
        } else if (step.values.rgb !== undefined) {
          delete next.kelvin
          delete next.effect
        } else if (step.values.effect !== undefined) {
          delete next.kelvin
          delete next.rgb
        }
        targets[id] = next
      }
    }
  }
  return targets
}

export function sceneTargets(
  rule: Pick<Rule, 'steps' | 'windows'>,
  now?: Date,
  timeZone?: string,
): Record<string, Settings> {
  return mergeStepsTargets(resolveScene(rule, now, timeZone).steps)
}

function valueMatches(
  field: keyof Settings,
  actual: unknown,
  want: unknown,
  bounds?: [number, number],
): boolean {
  if (actual === undefined || actual === null) return false
  if (field === 'kelvin') {
    if (typeof actual !== 'number' || typeof want !== 'number') return false
    const clamped = bounds ? Math.max(bounds[0], Math.min(want, bounds[1])) : want
    return Math.abs(clamped - actual) <= 30
  }
  if (field === 'brightness' || field === 'volume') {
    return typeof actual === 'number' && typeof want === 'number' && Math.abs(want - actual) <= 1
  }
  if (field === 'rgb') {
    return (
      Array.isArray(actual) &&
      Array.isArray(want) &&
      actual.length === 3 &&
      want.length === 3 &&
      actual.every((n, i) => Math.abs(n - want[i]) <= 4)
    )
  }
  return actual === want
}

export function deviceMatchesTarget(device: Device | undefined, desired: Settings): boolean {
  if (!device || !available(device)) return false
  if (desired.power === false) return !on(device)
  if (!on(device)) return false
  const controls = new Set(device.controls)
  for (const [key, want] of Object.entries(desired) as Array<[keyof Settings, unknown]>) {
    if (key === 'power' || key === 'playback' || key === 'key' || want === undefined) continue
    if (!controls.has(key)) continue
    if (key === 'source' && !device.sources?.includes(String(want))) continue
    if (key === 'effect' && !device.effects?.includes(String(want))) continue
    if (!valueMatches(key, device.current[key], want, device.bounds)) return false
  }
  return true
}

export function sceneMatchStats(
  rule: Pick<Rule, 'steps' | 'windows'>,
  devices: Record<string, Device>,
  now?: Date,
  timeZone?: string,
) {
  const resolved = resolveScene(rule, now, timeZone)
  const entries = Object.entries(mergeStepsTargets(resolved.steps))
  let matched = 0
  let anyUnavailable = false
  for (const [id, desired] of entries) {
    const dev = devices[id]
    if (!dev || !available(dev)) {
      anyUnavailable = true
      continue
    }
    if (deviceMatchesTarget(dev, desired)) matched++
  }
  return {
    matched,
    total: entries.length,
    allMatched: entries.length > 0 && matched === entries.length,
    anyUnavailable,
    activeWindow: resolved.window,
  }
}

export function sceneMatches(
  rule: Pick<Rule, 'steps' | 'windows'>,
  devices: Record<string, Device>,
  now?: Date,
  timeZone?: string,
): boolean {
  return sceneMatchStats(rule, devices, now, timeZone).allMatched
}

export function formatMinutesHHMM(minutes: number): string {
  const clamped = ((Math.round(minutes) % 1440) + 1440) % 1440
  const h = Math.floor(clamped / 60)
  const m = clamped % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export function parseHHMMToMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim())
  if (!match) return null
  return Number(match[1]) * 60 + Number(match[2])
}

export function ruleRooms(
  rule: Pick<Rule, 'steps' | 'windows'>,
  devices: Record<string, Device>,
  routines?: Record<string, Rule>,
): string[] {
  const rooms = new Set<string>()
  const visitedScenes = new Set<string>()
  const walk = (steps: Step[]) => {
    for (const step of steps) {
      if (step.op === 'set') {
        for (const id of step.targets) {
          const room = devices[id]?.room
          if (room) rooms.add(room)
        }
      } else if (step.op === 'if') {
        walk(step.then)
        if (step.else) walk(step.else)
      } else if (step.op === 'scene' && routines && !visitedScenes.has(step.id)) {
        visitedScenes.add(step.id)
        const ref = routines[step.id]
        if (ref) {
          walk(ref.steps)
          for (const w of ref.windows ?? []) walk(w.steps)
        }
      }
    }
  }
  walk(rule.steps)
  for (const w of rule.windows ?? []) walk(w.steps)
  return [...rooms]
}

export function sceneRooms(
  rule: Pick<Rule, 'steps' | 'windows'>,
  devices: Record<string, Device>,
): string[] {
  return ruleRooms(rule, devices)
}

export type SceneEntry = {
  mode: 'unchanged' | 'on' | 'off'
  values: Settings
}

export function stepsToSceneEntries(steps: Step[]): Record<string, SceneEntry> {
  const raw = mergeStepsTargets(steps)
  const out: Record<string, SceneEntry> = {}
  for (const [id, vals] of Object.entries(raw)) {
    if (vals.power === false) {
      out[id] = { mode: 'off', values: { power: false } }
    } else {
      const rest: Settings = { ...vals }
      delete rest.power
      out[id] = { mode: 'on', values: rest }
    }
  }
  return out
}

export function sceneEntriesToSteps(
  entries: Record<string, SceneEntry>,
  orderedIds: string[],
): Step[] {
  const steps: Step[] = []
  const seen = new Set<string>()
  const ids = [...orderedIds, ...Object.keys(entries)]
  for (const id of ids) {
    if (seen.has(id)) continue
    seen.add(id)
    const entry = entries[id]
    if (!entry || entry.mode === 'unchanged') continue
    if (entry.mode === 'off') {
      steps.push({ op: 'set', targets: [id], values: { power: false } })
      continue
    }
    const cleaned: Settings = { power: true }
    for (const [k, v] of Object.entries(entry.values) as Array<[keyof Settings, unknown]>) {
      if (k !== 'power' && v !== undefined && v !== '') {
        ;(cleaned as Record<string, unknown>)[k] = v
      }
    }
    steps.push({ op: 'set', targets: [id], values: cleaned })
  }
  return steps
}

export function captureDeviceEntry(d: Device): SceneEntry {
  if (!on(d)) return { mode: 'off', values: { power: false } }
  const values: Settings = {}
  if (d.domain === 'light') {
    if (d.controls.includes('brightness') && d.current.brightness !== undefined) {
      values.brightness = d.current.brightness
    }
    if (d.controls.includes('kelvin') && d.current.kelvin !== undefined) {
      values.kelvin = d.current.kelvin
    } else if (d.controls.includes('rgb') && d.current.rgb !== undefined) {
      values.rgb = [...d.current.rgb]
    } else if (d.controls.includes('effect') && d.current.effect !== undefined) {
      values.effect = d.current.effect
    }
  } else if (d.domain === 'media_player') {
    if (d.controls.includes('source') && d.current.source) values.source = d.current.source
    if (d.controls.includes('volume') && d.current.volume !== undefined)
      values.volume = d.current.volume
    if (d.controls.includes('mute') && d.current.mute !== undefined) values.mute = d.current.mute
  }
  return { mode: 'on', values }
}

export type SceneExample = {
  id: string
  label: string
  summary: string
  rule: Rule
}

export function buildSceneExamples(s: Pick<State, 'devices' | 'routes'>): SceneExample[] {
  const all = Object.values(s.devices)
  if (all.length === 0) return []
  const switches = all.filter((d) => d.domain === 'switch')
  const lights = all.filter((d) => d.domain === 'light')
  const tvs = all.filter((d) => d.domain === 'media_player')

  const routeInfo = (d: Device) => {
    const r = s.routes[d.routes[0]]
    return `${d.name} ${r?.name ?? ''} ${r?.entity ?? ''}`
  }

  const usbSwitch = switches.find((d) => /\busb\b|monitor\s*light|light\s*bar/i.test(routeInfo(d)))
  const nonUsbSwitches = switches.filter((d) => d.id !== usbSwitch?.id)
  const monitorSwitch =
    nonUsbSwitches.find((d) => /monitor|desk|screen|display/i.test(d.name)) ??
    nonUsbSwitches.find((d) => /socket[_ ]?1\b/i.test(routeInfo(d))) ??
    nonUsbSwitches[0]

  const tableLamp =
    lights.find((d) => /lamp|bedside|table|desk/i.test(d.name)) ??
    lights.find((d) => d.controls.includes('rgb')) ??
    lights.find((d) => d.controls.includes('brightness'))
  const overheadLight =
    lights.find((d) => d.id !== tableLamp?.id && /tube|ceiling|overhead|main/i.test(d.name)) ??
    lights.find((d) => d.id !== tableLamp?.id)
  const tv = tvs[0]

  const examples: SceneExample[] = []

  // 1. Time-aware Desk example: morning -> monitor only; afternoon -> monitor + USB + table lamp
  const deskFull = [monitorSwitch, usbSwitch, tableLamp].filter((d): d is Device => Boolean(d))
  if (deskFull.length > 0) {
    const fullSteps: Step[] = deskFull.map((d) => ({
      op: 'set',
      targets: [d.id],
      values: { power: true },
    }))
    const hasSplit = Boolean(monitorSwitch && deskFull.length > 1)
    const windows: SceneWindow[] | undefined =
      hasSplit && monitorSwitch
        ? [
            {
              id: 'morning',
              name: 'Morning',
              start: '06:00',
              end: '12:00',
              steps: [{ op: 'set', targets: [monitorSwitch.id], values: { power: true } }],
            },
            {
              id: 'afternoon',
              name: 'Afternoon',
              start: '12:00',
              end: '23:59',
              steps: fullSteps,
            },
          ]
        : undefined
    examples.push({
      id: 'desk',
      label: 'Desk',
      summary:
        hasSplit && monitorSwitch
          ? `Morning: ${monitorSwitch.name} · Afternoon: ${deskFull.map((d) => d.name).join(' + ')}`
          : `${deskFull.map((d) => d.name).join(' + ')} On`,
      rule: {
        kind: 'scene',
        name: 'Desk',
        icon: 'monitor',
        enabled: true,
        trigger: { kind: 'manual' },
        steps: fullSteps,
        ...(windows ? { windows } : {}),
      },
    })
  }

  // 2. Watch TV example: tube light off, TV on, table lamp at 1% brightness
  const watchSteps: Step[] = []
  const watchParts: string[] = []
  if (overheadLight) {
    watchSteps.push({ op: 'set', targets: [overheadLight.id], values: { power: false } })
    watchParts.push(`${overheadLight.name} Off`)
  }
  if (tv) {
    watchSteps.push({ op: 'set', targets: [tv.id], values: { power: true } })
    watchParts.push(`${tv.name} On`)
  }
  if (tableLamp) {
    const dim = tableLamp.controls.includes('brightness')
    watchSteps.push({
      op: 'set',
      targets: [tableLamp.id],
      values: dim ? { power: true, brightness: 1 } : { power: true },
    })
    watchParts.push(dim ? `${tableLamp.name} 1%` : `${tableLamp.name} On`)
  }
  if (watchSteps.length > 0 && (tv || (overheadLight && tableLamp))) {
    examples.push({
      id: 'watch-tv',
      label: 'Watch TV',
      summary: watchParts.join(' · '),
      rule: {
        kind: 'scene',
        name: 'Watch TV',
        icon: 'tv',
        enabled: true,
        trigger: { kind: 'manual' },
        steps: watchSteps,
      },
    })
  }

  // 3. Desk Off example: power down monitor & USB light without touching other room devices
  const deskSwitches = [monitorSwitch, usbSwitch].filter((d): d is Device => Boolean(d))
  if (deskSwitches.length > 0) {
    examples.push({
      id: 'desk-off',
      label: 'Desk off',
      summary: deskSwitches.map((d) => `${d.name} Off`).join(' · '),
      rule: {
        kind: 'scene',
        name: 'Desk off',
        icon: 'power',
        enabled: true,
        trigger: { kind: 'manual' },
        steps: deskSwitches.map((d) => ({
          op: 'set',
          targets: [d.id],
          values: { power: false },
        })),
      },
    })
  }

  // 4. Evening Calm example: overhead off, table lamp warm & dim
  if (overheadLight && tableLamp) {
    const lampVals: Settings = { power: true }
    if (tableLamp.controls.includes('brightness')) lampVals.brightness = 15
    if (tableLamp.bounds) {
      lampVals.kelvin = Math.max(tableLamp.bounds[0], Math.min(2400, tableLamp.bounds[1]))
    }
    examples.push({
      id: 'evening',
      label: 'Evening calm',
      summary: `${overheadLight.name} Off · ${tableLamp.name} ${lampVals.brightness ?? 100}%`,
      rule: {
        kind: 'scene',
        name: 'Evening calm',
        icon: 'moon',
        enabled: true,
        trigger: { kind: 'manual' },
        steps: [
          { op: 'set', targets: [overheadLight.id], values: { power: false } },
          { op: 'set', targets: [tableLamp.id], values: lampVals },
        ],
      },
    })
  }

  return examples
}

/** Estimate columns occupied by a 2-row dense column-flow grid on the landscape panel. */
export function landscapeColumnCount(sizes: TileSize[]): number {
  const occupied: Array<[boolean, boolean]> = []
  const ensure = (col: number) => {
    while (occupied.length <= col) occupied.push([false, false])
  }
  for (const size of sizes) {
    const cSpan = size === '2x1' || size === '2x2' ? 2 : 1
    const rSpan = size === '1x2' || size === '2x2' ? 2 : 1
    let placed = false
    for (let col = 0; !placed; col++) {
      ensure(col + cSpan - 1)
      for (let row = 0; row <= 2 - rSpan; row++) {
        let free = true
        for (let dc = 0; dc < cSpan && free; dc++) {
          for (let dr = 0; dr < rSpan; dr++) {
            if (occupied[col + dc][row + dr]) {
              free = false
              break
            }
          }
        }
        if (free) {
          for (let dc = 0; dc < cSpan; dc++) {
            for (let dr = 0; dr < rSpan; dr++) {
              occupied[col + dc][row + dr] = true
            }
          }
          placed = true
          break
        }
      }
    }
  }
  return occupied.length
}
