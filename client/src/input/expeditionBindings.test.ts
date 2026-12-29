import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bridge, bridgeCamera, cradle, dive, driveExpedition, resetExpedition, stick, sub } from '../scene/boat/expeditionControls'
import { assignInput, profileActions, loadProfile, profileFor, restoreInputs } from './vesselProfiles'
import { heldInputFilter, type PadSample } from './gamepad'

const pad: PadSample = { id: 'Test pad', index: 0, mapping: 'standard', axes: [0, 0, 0, 0], buttons: [] }
const frame = 1 / 60

describe('expedition helm assignments', () => {
  beforeEach(() => {
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    })
  })
  afterEach(() => {
    for (const kind of ['eclipse', 'triton'] as const) {
      restoreInputs(kind, 'key')
      restoreInputs(kind, 'pad')
    }
    vi.unstubAllGlobals()
    resetExpedition()
  })

  it.each(['eclipse', 'triton'] as const)('has unique default keys and actions on %s', kind => {
    const rows = profileActions[kind]
    expect(new Set(rows.map(row => row.key)).size).toBe(rows.length)
    expect(new Set(rows.map(row => row.id)).size).toBe(rows.length)
  })

  it('saves and clears assignments per boat and device, preserving the original boats', () => {
    localStorage.setItem('sailing.controller', 'existing settings')
    assignInput('eclipse', 'portAhead', 'key', 'KeyE')
    assignInput('triton', 'descend', 'key', 'KeyE')
    assignInput('eclipse', 'portAhead', 'pad')
    expect(loadProfile('eclipse').key.portAhead).toBe('KeyE')
    expect(loadProfile('eclipse').key.stbdAhead).toBeUndefined()
    expect(loadProfile('eclipse').pad.portAhead).toBeUndefined()
    restoreInputs('eclipse', 'key')
    expect(loadProfile('eclipse').key.portAhead).toBe('KeyQ')
    expect(loadProfile('eclipse').pad.portAhead).toBeUndefined()
    expect(loadProfile('triton').key.descend).toBe('KeyE')
    expect(localStorage.getItem('sailing.controller')).toBe('existing settings')
  })

  it('swallows the assignment press until neutral without blocking other inputs', () => {
    const filter = heldInputFilter([{ ...pad, axes: [1, 0], buttons: [1, 0] }])
    const current = { ...pad, axes: [0.8, 1], buttons: [1, 1] }
    filter([current])
    expect(current).toMatchObject({ axes: [0, 1], buttons: [0, 1] })
    const released = { ...pad, axes: [-1, 0], buttons: [0, 1] }
    filter([released])
    expect(released.axes[0]).toBe(-1)
    const pressed = { ...pad, axes: [1, 0], buttons: [1, 0] }
    filter([pressed])
    expect(pressed).toMatchObject({ axes: [1, 0], buttons: [1, 0] })
  })

  it('moves just one direction of a default axis and drives it alongside a key', () => {
    assignInput('eclipse', 'podAhead', 'pad', { source: 'axis', padId: pad.id, index: 1, sign: -1 })
    expect(profileFor('eclipse').pad.portAhead).toBeUndefined()
    expect(profileFor('eclipse').pad.portAstern).toBeDefined()
    expect(profileFor('triton').pad.ahead).toBeDefined()
    driveExpedition('eclipse', [{ ...pad, axes: [0, -0.59] }], frame, new Set(['KeyE']))
    expect(bridge.pod).toBeCloseTo(bridge.starboard / 2, 6)
    expect(bridge.starboard).toBeGreaterThan(0)
    expect(bridge.port).toBe(0)
    const setting = { ...bridge }
    driveExpedition('eclipse', [], frame)
    expect(bridge).toEqual(setting)
  })

  it('walks all yacht levers, keeps them on release and stops from the gamepad', () => {
    const active = { ...pad, axes: [1, -1, -1, 1], buttons: [0, 0, 0, 0, 0, 0, 0, 1] }
    driveExpedition('eclipse', [active], frame)
    const step = bridge.port
    expect(step).toBeGreaterThan(0)
    expect(step).toBeLessThan(0.1)
    expect(bridge).toMatchObject({ starboard: -step, rudder: step, bow: -step, pod: step })
    for (let i = 0; i < 29; i++) driveExpedition('eclipse', [active], frame)
    expect(bridge.port).toBeCloseTo(30 * step)
    const setting = { ...bridge }
    driveExpedition('eclipse', [pad], frame)
    driveExpedition('eclipse', [], frame)
    expect(bridge).toEqual(setting)
    driveExpedition('eclipse', [active], 2)
    expect(bridge).toMatchObject({ port: 1, starboard: -1, rudder: 1, bow: -1, pod: 1 })
    driveExpedition('eclipse', [{ ...pad, axes: [0, 1] }], frame)
    expect(bridge.port).toBeCloseTo(1 - step)
    driveExpedition('eclipse', [{ ...pad, buttons: [1] }], frame)
    expect(bridge).toMatchObject({ port: 0, starboard: 0, rudder: 0, bow: 0, pod: 0 })
  })

  it('adds slide to old Triton profiles without taking over a remapped key or axis', () => {
    const used = { padId: pad.id, source: 'axis', index: 2, sign: 1 }
    localStorage.setItem('sailing.controller.triton', JSON.stringify({ key: { depth: 'KeyQ' }, pad: { turnStbd: used } }))
    const saved = loadProfile('triton')
    expect(saved.key).toEqual({ depth: 'KeyQ', slideStbd: 'KeyE' })
    expect(saved.pad.slidePort).toMatchObject({ index: 2, sign: -1 })
    expect(saved.pad.slideStbd).toBeUndefined()
    assignInput('triton', 'slidePort', 'key')
    expect(loadProfile('triton').key.slidePort).toBeUndefined()
  })

  it('tracks partial Triton inputs directly and centers them on release', () => {
    const active = { ...pad, axes: [0.59, -0.59, -0.59, 0.59] }
    for (let i = 0; i < 60; i++) driveExpedition('triton', [active], frame)
    expect(dive.ahead).toBeCloseTo(0.5)
    expect(dive.turn).toBeCloseTo(0.5)
    expect(dive.up).toBeCloseTo(-0.5)
    expect(dive.slide).toBeCloseTo(-0.5)
    driveExpedition('triton', [pad], frame)
    expect(dive).toMatchObject({ ahead: 0, turn: 0, up: 0, slide: 0 })
  })

  it('toggles holds once per press and keeps other touch axes when the key is released', () => {
    sub.depth = 8
    stick(0.5, 0)
    assignInput('triton', 'depth', 'key', 'KeyU')
    const keys = new Set(['KeyU', 'ArrowLeft', 'KeyF'])
    driveExpedition('triton', [], frame, keys)
    driveExpedition('triton', [], frame, keys)
    expect(dive).toMatchObject({ depthTarget: 8, turn: -1, ahead: 0.5, ballast: 1 })
    driveExpedition('triton', [], frame)
    expect(dive).toMatchObject({ depthTarget: 8, turn: 0, ahead: 0.5, ballast: 0 })
    driveExpedition('triton', [], frame, new Set(['KeyU', 'Space']))
    expect(dive).toMatchObject({ depthTarget: null, ahead: 0 })
  })

  it('respects the crane interlock and runs a remapped bridge station once per press', () => {
    assignInput('eclipse', 'starboard', 'pad', { padId: pad.id, source: 'button', index: 1, sign: 1 })
    const pressed = [{ ...pad, buttons: [0, 1] }]
    const launch = new Set(['KeyG'])
    cradle.reason = 'Stop engines'
    driveExpedition('eclipse', pressed, frame, launch)
    expect(cradle.requested).toBe(false)
    expect(bridgeCamera.request).toBe('starboard')
    bridgeCamera.request = undefined
    cradle.reason = ''
    driveExpedition('eclipse', pressed, frame, launch)
    expect(bridgeCamera.request).toBeUndefined()
    expect(cradle.requested).toBe(false)
    driveExpedition('eclipse', [], frame)
    driveExpedition('eclipse', [], frame, launch)
    expect(cradle.requested).toBe(true)
    cradle.phase = 'launching'
    driveExpedition('eclipse', pressed, frame, new Set(['KeyQ']))
    expect(bridgeCamera.request).toBeUndefined()
    expect(bridge.port).toBe(0)
  })
})
