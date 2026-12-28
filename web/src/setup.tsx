import { useEffect, useState } from 'preact/hooks'
import { outletLabel, compatible, freeRoutes, type Device, type State, type Send } from './domain'
import { host } from './client'

export type EditProps = { s: State; send: Send; close: () => void; fail: (e: unknown) => void }
export function Setup({ s, send, close, fail, device }: { device?: Device } & EditProps) {
  const free = freeRoutes(s)
  const [main, setMain] = useState(device?.routes[0] ?? free[0]?.id)
  const [name, rename] = useState(device?.name ?? '')
  const [room, place] = useState(device?.room ?? '')
  const [join, change] = useState<string[]>([])
  const [links, link] = useState(device?.routes.slice(1) ?? [])
  const [impact, show] = useState<{ name: string; change: string }[]>()
  const [busy, lock] = useState(false)
  const [revision] = useState(s.revision)
  const [platform, pick] = useState('wiz')
  const [address, addressInput] = useState('')
  const [info, guide] = useState('')
  useEffect(() => {
    if (!device && !main && free[0]) setMain(free[0].id)
  }, [device, main, free[0]?.id])
  async function pair() {
    lock(true)
    guide(platform === 'samsungtv' ? 'Choose Allow on the TV now.' : 'Waiting for the device…')
    try {
      const result = await send<{ message: string }>('pair', { platform, host: address.trim() })
      guide(result.message)
    } catch (e) {
      guide(
        e && typeof e === 'object' && 'message' in e
          ? String(e.message)
          : 'Unable to pair. Check the network.',
      )
    } finally {
      lock(false)
    }
  }
  const d = s.routes[main]
  const type = device?.domain ?? d?.domain
  const choices = Object.values(s.routines).filter(
    (r) => !r.issues && type && compatible(r.steps, type, s),
  )
  const ids = new Set([...free.map((f) => f.id), ...(device?.routes ?? [])])
  const options = Array.from(ids).filter(
    (k) => k !== main && (!s.routes[k] || s.routes[k].domain === type),
  )
  const toggle = (items: string[], id: string) =>
    items.includes(id) ? items.filter((i) => i !== id) : [...items, id]
  const canSubmit = (d || device) && room.trim() && (name.trim() || d?.name)
  async function save() {
    if (!canSubmit) return
    if (
      links.some((k) => !device?.routes.includes(k)) &&
      !confirm('Link these connections as a single physical device?')
    )
      return
    lock(true)
    try {
      await send('device', {
        revision,
        action: 'device',
        id: device?.id,
        name: name.trim() || d.name,
        room: room.trim(),
        routes: [main, ...links],
        join,
        confirmLink: true,
      })
      close()
    } catch (e) {
      fail(e)
    } finally {
      lock(false)
    }
  }
  async function remove() {
    lock(true)
    try {
      const result = await send<{ impact: { name: string; change: string }[] }>('device', {
        action: 'remove',
        revision,
        id: device?.id,
        confirm: !!impact,
      })
      if (impact) close()
      else show(result.impact)
    } catch (e) {
      fail(e)
    } finally {
      lock(false)
    }
  }
  if (impact)
    return (
      <div class="stack">
        <h3>Remove {device?.name} from Nur?</h3>
        <p>The device stays paired with Home Assistant. A replacement will start fresh.</p>
        {impact.length === 0 ? (
          <p>No routines depend on this device.</p>
        ) : (
          impact.map((i) => (
            <div class="spread">
              <strong>{i.name}</strong>
              {i.change}
            </div>
          ))
        )}
        <div class="flow">
          <button disabled={busy} onClick={() => show(undefined)}>
            Keep device
          </button>
          <button class="danger" disabled={busy} onClick={remove}>
            Remove from Nur
          </button>
        </div>
      </div>
    )
  return (
    <form
      class="stack"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      {!device && (
        <>
          <p>
            Connect to Wi-Fi in the manufacturer’s app, then choose a Home Assistant connection.
          </p>
          {free.length > 0 ? (
            <label>
              Discovered device
              <select
                value={main}
                onChange={(e) => {
                  setMain(e.currentTarget.value)
                  link([])
                  change([])
                  rename('')
                }}
              >
                {free.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {item.platform}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <strong>No new devices available.</strong>
          )}
          <details class="pair">
            <summary>Connect by Wi-Fi address</summary>
            <div class="stack tight">
              <label>
                Manufacturer
                <select
                  value={platform}
                  onChange={(e) => {
                    pick(e.currentTarget.value)
                    guide('')
                  }}
                >
                  <option value="wiz">WiZ</option>
                  <option value="yeelight">Yeelight / compatible Mi lights</option>
                  <option value="samsungtv">Samsung TV</option>
                </select>
              </label>
              <label>
                Device IPv4 address
                <input
                  value={address}
                  inputMode="decimal"
                  placeholder="192.168.1.…"
                  onInput={(e) => addressInput(e.currentTarget.value)}
                />
              </label>
              <small>
                {platform === 'samsungtv'
                  ? 'Turn on the TV and have the remote ready.'
                  : 'Enable local control in the manufacturer’s app first.'}
              </small>
              <button type="button" disabled={busy || !address.trim()} onClick={pair}>
                Pair device
              </button>
              {info && <p role="status">{info}</p>}
            </div>
          </details>
          <a href={host() + '/config/integrations/dashboard'} target="_blank" rel="noreferrer">
            Pair hardware in Home Assistant
          </a>
        </>
      )}
      {(device || d) && (
        <>
          <small>
            {d ? (outletLabel(d) || d.entity) + ' · ' + d.state : 'Offline'}
            {d?.bounds ? ' · ' + d.bounds.join('–') + ' K' : ''}
          </small>
          <label>
            {type === 'switch' ? 'Plugged-in device name' : 'Device name'}
            <input
              maxLength={60}
              value={name}
              placeholder={d?.name}
              onInput={(e) => rename(e.currentTarget.value)}
            />
          </label>
          <label>
            Room
            <input
              list="rooms"
              placeholder="Choose or enter a room"
              maxLength={60}
              value={room}
              required
              onInput={(e) => place(e.currentTarget.value)}
            />
          </label>
          <datalist id="rooms">
            {[...new Set(Object.values(s.devices).map((item) => item.room))].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </datalist>
          {type !== 'switch' && options.length > 0 && (
            <details open={!!links.length}>
              <summary>Link another connection</summary>
              <p>
                Only select another connection to this same device. The first connection is
                preferred.
              </p>
              {options.map((id) => (
                <label class="check" key={id}>
                  <input
                    type="checkbox"
                    checked={links.includes(id)}
                    onChange={() => link(toggle(links, id))}
                  />
                  {s.routes[id]?.name ?? 'Unavailable'} · {s.routes[id]?.platform}
                </label>
              ))}
            </details>
          )}
          {!device && (
            <div>
              <h3>Join automations and scenes</h3>
              <p>
                {choices.length
                  ? 'Only selected routines will include this device. It will join matching steps for its device type.'
                  : 'No matching routines yet. Add them later in Automations.'}
              </p>
              {choices.map((r) => (
                <label class="check" key={r.id}>
                  <input
                    type="checkbox"
                    checked={join.includes(r.id!)}
                    onChange={() => change(toggle(join, r.id!))}
                  />
                  {r.name}
                </label>
              ))}
            </div>
          )}
          {device && (
            <p>Changing rooms preserves existing routine selections. Edit those in Automations.</p>
          )}
          <div class="spread">
            {device && (
              <button class="danger" type="button" disabled={busy} onClick={remove}>
                Remove…
              </button>
            )}
            <button type="submit" class="primary" disabled={busy || !canSubmit}>
              {device ? 'Save changes' : 'Add to home'}
            </button>
          </div>
        </>
      )}
    </form>
  )
}
