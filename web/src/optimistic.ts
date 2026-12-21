import { useEffect, useState } from 'preact/hooks'
import { available, on, type Device, type Settings } from './domain'

type Change = {
  request: string
  id: string
  field: 'power' | 'mute' | 'effect' | 'source' | 'rgb'
  values: Settings
  expires: number
  confirmed?: boolean
}

export function preview(device: Device, changes: Change[]) {
  const current = { ...device.current }
  let state = device.state
  for (const change of changes) {
    if (change.id !== device.id) continue
    Object.assign(current, change.values)
    if (change.field === 'power') state = change.values.power ? 'on' : 'off'
  }
  return { ...device, state, current }
}

export function usePreviews(devices: Record<string, Device> | undefined, connected: boolean) {
  const [changes, update] = useState<Change[]>([])
  useEffect(() => {
    if (!changes.length) return
    const remaining = changes.filter((change) => {
      const d = devices?.[change.id]
      if (!connected || !d || change.expires <= Date.now()) return false
      if (!change.confirmed) return true
      const actual = change.field === 'power' ? on(d) : d.current[change.field]
      return JSON.stringify(actual) !== JSON.stringify(change.values[change.field])
    })
    if (remaining.length !== changes.length) {
      update(remaining)
      return
    }
    const timer = window.setTimeout(
      () => update((list) => list.filter((c) => c.expires > Date.now())),
      Math.max(1, Math.min(...changes.map((c) => c.expires)) - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [changes, devices, connected])

  function start(request: string, targets: Device[], values: Settings) {
    const field = (['power', 'mute', 'effect', 'source', 'rgb'] as const).find(
      (k) => values[k] !== undefined,
    )
    if (!field) return
    const next = targets
      .filter(
        (d) =>
          d.controls.includes(field) &&
          (available(d) || (field === 'power' && d.domain === 'media_player')) &&
          (targets.length === 1 || field === 'power' || on(d)),
      )
      .map((d) => ({
        request,
        id: d.id,
        field,
        values,
        expires: Date.now() + (field === 'power' && d.domain === 'media_player' ? 40000 : 12000),
      }))
    update((old) => [
      ...old.filter((c) => !next.some((n) => n.id === c.id && n.field === c.field)),
      ...next,
    ])
  }
  function finish(request: string, results: Record<string, string>) {
    // Each light in a room may have a different result. Keep successful previews
    // briefly if the command reply beats the subscription update.
    update((old) =>
      old.flatMap((c) =>
        c.request !== request
          ? [c]
          : results[c.id] === 'confirmed'
            ? [{ ...c, confirmed: true, expires: Date.now() + 900 }]
            : [],
      ),
    )
  }
  return { changes, start, finish }
}
