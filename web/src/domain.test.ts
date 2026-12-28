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

import {
  buildSceneExamples,
  captureDeviceEntry,
  defaultLayout,
  defaultRuleShown,
  formatMinutesHHMM,
  landscapeColumnCount,
  outletLabel,
  parseHHMMToMinutes,
  reconcileLayout,
  resolveScene,
  ruleRooms,
  sceneEntriesToSteps,
  sceneMatches,
  sceneMatchStats,
  sceneRooms,
  serializeLayout,
  splitHomeLayout,
  stepsToSceneEntries,
  timeInWindow,
  type Route as OutletRoute,
  type Rule,
} from './domain'

it('keeps each physical port identifiable after naming an appliance', () => {
  for (const port of ['Socket 1', 'Socket 2', 'Socket 3', 'USB']) {
    const route = {
      domain: 'switch',
      name: 'SWYAM 4-Socket Power Strip SWYAM ' + port,
    } as OutletRoute
    expect(outletLabel(route)).toBe('Swayam ' + port)
  }
})

describe('scenes and configurable layout', () => {
  const devices: Record<string, Device> = {
    mon: {
      id: 'mon',
      name: 'Monitor',
      room: 'Main Room',
      domain: 'switch',
      controls: ['power'],
      state: 'on',
      current: { power: true },
      routes: ['r1'],
    },
    usb: {
      id: 'usb',
      name: 'Monitor Light',
      room: 'Main Room',
      domain: 'switch',
      controls: ['power'],
      state: 'on',
      current: { power: true },
      routes: ['r2'],
    },
    lamp: {
      id: 'lamp',
      name: 'Table Lamp',
      room: 'Main Room',
      domain: 'light',
      controls: ['power', 'brightness', 'kelvin'],
      bounds: [1700, 6500],
      state: 'on',
      current: { power: true, brightness: 1, kelvin: 2700 },
      routes: ['r3'],
    },
    tube: {
      id: 'tube',
      name: 'Tube Light',
      room: 'Main Room',
      domain: 'light',
      controls: ['power', 'brightness'],
      state: 'off',
      current: { power: false },
      routes: ['r4'],
    },
    tv: {
      id: 'tv',
      name: 'Samsung TV',
      room: 'Main Room',
      domain: 'media_player',
      controls: ['power', 'source', 'volume', 'mute'],
      sources: ['TV', 'HDMI'],
      state: 'on',
      current: { power: true, source: 'HDMI', volume: 20, mute: false },
      routes: ['r5'],
    },
  }

  it('matches scenes idempotently and non-exclusively against live device states', () => {
    const desk: Rule = {
      id: 'desk',
      name: 'Desk',
      kind: 'scene',
      icon: 'monitor',
      enabled: true,
      trigger: { kind: 'manual' },
      steps: [
        { op: 'set', targets: ['mon'], values: { power: true } },
        { op: 'set', targets: ['usb'], values: { power: true } },
        { op: 'set', targets: ['lamp'], values: { power: true } },
      ],
    }
    const watchTv: Rule = {
      id: 'watch',
      name: 'Watch TV',
      kind: 'scene',
      icon: 'tv',
      enabled: true,
      trigger: { kind: 'manual' },
      steps: [
        { op: 'set', targets: ['tube'], values: { power: false } },
        { op: 'set', targets: ['tv'], values: { power: true } },
        { op: 'set', targets: ['lamp'], values: { power: true, brightness: 1 } },
      ],
    }

    expect(sceneMatches(desk, devices)).toBe(true)
    expect(sceneMatches(watchTv, devices)).toBe(true)
    expect(sceneRooms(watchTv, devices)).toEqual(['Main Room'])

    const brighter = {
      ...devices,
      lamp: { ...devices.lamp, current: { power: true, brightness: 45, kelvin: 2700 } },
    }
    expect(sceneMatches(desk, brighter)).toBe(true)
    expect(sceneMatches(watchTv, brighter)).toBe(false)
    expect(sceneMatchStats(watchTv, brighter)).toEqual({
      matched: 2,
      total: 3,
      allMatched: false,
      anyUnavailable: false,
    })
  })

  it('round-trips per-device scene editor entries and captures live states', () => {
    const steps = sceneEntriesToSteps(
      {
        tube: { mode: 'off', values: { power: false } },
        tv: { mode: 'on', values: {} },
        lamp: { mode: 'on', values: { brightness: 1 } },
        mon: { mode: 'unchanged', values: {} },
      },
      ['tube', 'tv', 'lamp', 'mon'],
    )
    expect(steps).toEqual([
      { op: 'set', targets: ['tube'], values: { power: false } },
      { op: 'set', targets: ['tv'], values: { power: true } },
      { op: 'set', targets: ['lamp'], values: { power: true, brightness: 1 } },
    ])
    expect(stepsToSceneEntries(steps)).toEqual({
      tube: { mode: 'off', values: { power: false } },
      tv: { mode: 'on', values: {} },
      lamp: { mode: 'on', values: { brightness: 1 } },
    })
    expect(captureDeviceEntry(devices.lamp)).toEqual({
      mode: 'on',
      values: { brightness: 1, kelvin: 2700 },
    })
    expect(captureDeviceEntry(devices.tube)).toEqual({
      mode: 'off',
      values: { power: false },
    })
  })

  it('reconciles saved layout with new and removed items and computes landscape columns', () => {
    const routines: Record<string, Rule> = {
      desk: {
        id: 'desk',
        name: 'Desk',
        kind: 'scene',
        enabled: true,
        trigger: { kind: 'manual' },
        steps: [{ op: 'set', targets: ['mon'], values: { power: true } }],
      },
    }
    expect(defaultLayout({ devices, routines }).map((x) => `${x.kind}:${x.id}:${x.size}`)).toEqual([
      'scene:desk:1x1',
      'device:mon:1x1',
      'device:usb:1x1',
      'device:lamp:1x2',
      'device:tube:1x2',
      'device:tv:1x1',
    ])

    const reconciled = reconcileLayout({
      devices,
      routines,
      layout: [
        { kind: 'scene', id: 'desk', size: '2x1' },
        { kind: 'device', id: 'deleted', size: '1x1' },
        { kind: 'device', id: 'mon', size: '1x1', hidden: true },
      ],
    })
    expect(reconciled.map((x) => `${x.kind}:${x.id}:${x.size}:${Boolean(x.hidden)}`)).toEqual([
      'scene:desk:2x1:false',
      'device:mon:1x1:true',
      'device:usb:1x1:false',
      'device:lamp:1x2:false',
      'device:tube:1x2:false',
      'device:tv:1x1:false',
    ])
    expect(serializeLayout(reconciled).find((x) => x.id === 'desk')).toEqual({
      kind: 'scene',
      id: 'desk',
      size: '2x1',
    })
    expect(landscapeColumnCount(['1x1', '1x1', '1x2', '2x1', '2x2'])).toBe(6)
  })

  it('resolves time-windowed scenes in server timezone including overnight windows', () => {
    expect(timeInWindow('06:00', '12:00', 8 * 60 + 30)).toBe(true)
    expect(timeInWindow('06:00', '12:00', 12 * 60)).toBe(false)
    expect(timeInWindow('23:00', '06:00', 1 * 60 + 30)).toBe(true)
    expect(timeInWindow('23:00', '06:00', 14 * 60)).toBe(false)

    const desk: Rule = {
      id: 'desk',
      name: 'Desk',
      kind: 'scene',
      icon: 'monitor',
      enabled: true,
      trigger: { kind: 'manual' },
      steps: [
        { op: 'set', targets: ['mon'], values: { power: true } },
        { op: 'set', targets: ['usb'], values: { power: true } },
        { op: 'set', targets: ['lamp'], values: { power: true } },
      ],
      windows: [
        {
          id: 'morning',
          name: 'Morning',
          start: '06:00',
          end: '12:00',
          steps: [{ op: 'set', targets: ['mon'], values: { power: true } }],
        },
        {
          id: 'afternoon',
          name: 'Afternoon',
          start: '12:00',
          end: '23:00',
          steps: [
            { op: 'set', targets: ['mon'], values: { power: true } },
            { op: 'set', targets: ['usb'], values: { power: true } },
            { op: 'set', targets: ['lamp'], values: { power: true } },
          ],
        },
      ],
    }

    // 08:30 IST = 03:00 UTC
    const morning = new Date('2026-12-27T03:00:00Z')
    // 14:30 IST = 09:00 UTC
    const afternoon = new Date('2026-12-27T09:00:00Z')
    // 23:30 IST = 18:00 UTC (falls back to Default)
    const late = new Date('2026-12-27T18:00:00Z')

    expect(resolveScene(desk, morning, 'Asia/Kolkata').window?.name).toBe('Morning')
    expect(resolveScene(desk, afternoon, 'Asia/Kolkata').window?.name).toBe('Afternoon')
    expect(resolveScene(desk, late, 'Asia/Kolkata').window).toBeUndefined()

    const monOnlyOn: Record<string, Device> = {
      ...devices,
      usb: { ...devices.usb, state: 'off', current: { power: false } },
      lamp: { ...devices.lamp, state: 'off', current: { power: false } },
    }
    expect(sceneMatches(desk, monOnlyOn, morning, 'Asia/Kolkata')).toBe(true)
    expect(sceneMatches(desk, monOnlyOn, afternoon, 'Asia/Kolkata')).toBe(false)
    expect(sceneMatchStats(desk, monOnlyOn, morning, 'Asia/Kolkata').activeWindow?.name).toBe(
      'Morning',
    )
  })

  it('builds editable time-aware Desk and Watch TV starter examples from available devices', () => {
    const routes = {
      r1: {
        id: 'r1',
        name: 'SWYAM 4-Socket Power Strip SWYAM Socket 1',
        entity: 'switch.swyam_4_socket_power_strip_swyam_socket_1',
        domain: 'switch',
        platform: 'mqtt',
        controls: ['power'],
        state: 'on',
        current: { power: true },
      },
      r2: {
        id: 'r2',
        name: 'SWYAM 4-Socket Power Strip SWYAM USB',
        entity: 'switch.swyam_4_socket_power_strip_swyam_usb',
        domain: 'switch',
        platform: 'mqtt',
        controls: ['power'],
        state: 'on',
        current: { power: true },
      },
    } as unknown as State['routes']

    const examples = buildSceneExamples({ devices, routes })
    const deskEx = examples.find((x) => x.id === 'desk')
    const tvEx = examples.find((x) => x.id === 'watch-tv')
    expect(deskEx?.rule.windows?.map((w) => [w.name, w.start, w.end, w.steps.length])).toEqual([
      ['Morning', '06:00', '12:00', 1],
      ['Afternoon', '12:00', '23:59', 3],
    ])
    expect(deskEx?.rule.windows?.[0].steps).toEqual([
      { op: 'set', targets: ['mon'], values: { power: true } },
    ])
    expect(tvEx?.rule.steps).toEqual([
      { op: 'set', targets: ['tube'], values: { power: false } },
      { op: 'set', targets: ['tv'], values: { power: true } },
      { op: 'set', targets: ['lamp'], values: { power: true, brightness: 1 } },
    ])
  })

  it('includes routines in layout with manual-on / scheduled-hidden defaults and splits dock items', () => {
    const routines: Record<string, Rule> = {
      desk: {
        id: 'desk',
        name: 'Desk',
        kind: 'scene',
        icon: 'monitor',
        enabled: true,
        trigger: { kind: 'manual' },
        steps: [{ op: 'set', targets: ['mon'], values: { power: true } }],
      },
      goodnight: {
        id: 'goodnight',
        name: 'Good night',
        kind: 'routine',
        icon: 'moon',
        enabled: true,
        trigger: { kind: 'manual' },
        steps: [{ op: 'set', targets: ['lamp', 'tube'], values: { power: false } }],
      },
      winddown: {
        id: 'winddown',
        name: 'Wind down',
        kind: 'routine',
        icon: 'clock',
        enabled: true,
        trigger: { kind: 'time', at: '23:00' },
        steps: [
          {
            op: 'if',
            condition: { device: 'tv', state: 'on' },
            then: [{ op: 'scene', id: 'desk' }],
            else: [{ op: 'set', targets: ['lamp'], values: { brightness: 10 } }],
          },
        ],
      },
    }

    expect(defaultRuleShown(routines.desk)).toBe(true)
    expect(defaultRuleShown(routines.goodnight)).toBe(true)
    expect(defaultRuleShown(routines.winddown)).toBe(false)

    const def = defaultLayout({ devices, routines })
    const { deviceItems, dockItems } = splitHomeLayout(def)
    expect(deviceItems.map((x) => x.id)).toEqual(['mon', 'usb', 'lamp', 'tube', 'tv'])
    expect(dockItems.map((x) => `${x.kind}:${x.id}:${Boolean(x.hidden)}`)).toEqual([
      'scene:desk:false',
      'routine:goodnight:false',
      'routine:winddown:true',
    ])

    const reconciled = reconcileLayout({
      devices,
      routines,
      layout: [
        { kind: 'routine', id: 'winddown', size: '1x1' },
        { kind: 'scene', id: 'goodnight', size: '1x1' }, // wrong kind ignored
      ],
    })
    expect(
      splitHomeLayout(reconciled).dockItems.map((x) => `${x.kind}:${x.id}:${Boolean(x.hidden)}`),
    ).toEqual(['routine:winddown:false', 'scene:desk:false', 'routine:goodnight:false'])

    const multiRoomDevices: Record<string, Device> = {
      ...devices,
      mon: { ...devices.mon, room: 'Study' },
    }
    expect(ruleRooms(routines.winddown, multiRoomDevices, routines).sort()).toEqual([
      'Main Room',
      'Study',
    ])
  })

  it('formats and parses quiet-hours minutes cleanly', () => {
    expect(formatMinutesHHMM(1320)).toBe('22:00')
    expect(formatMinutesHHMM(420)).toBe('07:00')
    expect(formatMinutesHHMM(0)).toBe('00:00')
    expect(formatMinutesHHMM(-60)).toBe('23:00')
    expect(parseHHMMToMinutes('22:00')).toBe(1320)
    expect(parseHHMMToMinutes('07:30')).toBe(450)
    expect(parseHHMMToMinutes('25:00')).toBeNull()
    expect(parseHHMMToMinutes('bad')).toBeNull()
  })
})
