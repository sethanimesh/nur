import { expect, it } from 'vitest'
import { preview } from './optimistic'
import type { Device } from './domain'

it('previews independent TV controls without altering confirmed state', () => {
  const tv = { id: 'tv', state: 'on', current: { mute: false, source: 'TV' } } as Device
  const base = { request: '1', expires: 10, id: 'tv' }
  const shown = preview(tv, [
    { ...base, field: 'mute', values: { mute: true } },
    { ...base, field: 'source', values: { source: 'HDMI' } },
    { ...base, id: 'lamp', field: 'power', values: { power: false } },
  ])
  expect(shown.current).toEqual({ mute: true, source: 'HDMI' })
  expect(shown.state).toBe('on')
  expect(preview(tv, []).current).toEqual({ mute: false, source: 'TV' })
})
