import { describe, it, expect } from 'vitest'
import {
  activePreset,
  lightCount,
  fromHex,
  rgbHex,
  describeResult,
  available,
  on,
  freeRoutes,
  compatible,
  type State,
  type Device,
} from './domain'
import { validateOrigin } from './client'

describe('home controls', () => {
  it('labels a single light in the singular', () => {
    expect([0, 1, 2].map(lightCount)).toEqual(['0 lights', '1 light', '2 lights'])
  })
  it('shows a shared preset only when there is no measured white temperature', () => {
    const cool = { current: { effect: 'Cool white' } }
    const daylight = { current: { effect: 'Daylight' } }
    const measured = { current: { effect: 'Cool white', kelvin: 6500 } }
    expect(activePreset([cool])).toBe('Cool white')
    expect(activePreset([cool, cool])).toBe('Cool white')
    expect(activePreset([cool, daylight])).toBeUndefined()
    expect(activePreset([measured])).toBeUndefined()
    expect(activePreset([])).toBeUndefined()
  })
  it('only offers unused connections and compatible routines', () => {
    const s = {
      routes: { x: { id: 'x' }, y: { id: 'y' }, z: { id: 'z' } },
      devices: { d: { routes: ['x', 'y'], domain: 'light' } },
    } as unknown as State
    expect(freeRoutes(s)).toEqual([{ id: 'z' }])
    expect(
      compatible([{ op: 'set', targets: ['d'], values: { brightness: 60 } }], 'light', s),
    ).toBe(true)
    expect(
      compatible([{ op: 'set', targets: ['d'], values: { brightness: 60 } }], 'media_player', s),
    ).toBe(false)
  })
  it('round trips colours including low intensities', () => {
    expect(fromHex(rgbHex([0, 12, 255]))).toEqual([0, 12, 255])
  })
  it('distinguishes standby, missing state and active TVs', () => {
    expect(on({ state: 'playing' } as Device)).toBe(true)
    expect(on({ state: 'standby' } as Device)).toBe(false)
    expect(available({ state: 'unavailable' } as Device)).toBe(false)
  })
  it('does not report unconfirmed commands as successful', () => {
    expect(describeResult({ a: 'confirmed', b: 'unconfirmed' })).toMatch(/No response/)
    expect(describeResult({ a: 'sent' })).toMatch(/sent/)
  })
  it('refuses cleartext addresses beyond localhost and embedded credentials', () => {
    expect(validateOrigin('https://192.168.50.20/')).toEqual('https://192.168.50.20')
    expect(() => validateOrigin('http://192.168.50.20')).toThrow()
    expect(() => validateOrigin('https://abc@home.local')).toThrow()
    expect(() => validateOrigin('https://home.local/path')).toThrow()
  })
})
