import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PadSample } from './gamepad'

const XBOX_ID = 'Xbox 360 Controller (XInput STANDARD GAMEPAD)'
const memory = new Map<string, string>()

function storage() {
  return {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => {
      memory.set(key, value)
    },
    removeItem: (key: string) => {
      memory.delete(key)
    },
    clear: () => memory.clear(),
    key: (index: number) => [...memory.keys()][index] ?? null,
    get length() {
      return memory.size
    },
  }
}

function pad(id: string, index = 0, mapping = 'standard'): PadSample {
  return { id, index, mapping, buttons: [], axes: [] }
}

async function load() {
  vi.resetModules()
  return import('./controller')
}

beforeEach(() => {
  memory.clear()
  vi.stubGlobal('localStorage', storage())
})

describe('controller defaults', () => {
  it('applies the connected pad when nothing has been assigned', async () => {
    const api = await load()
    const fresh = api.getController()
    expect(fresh.layout).toBe('default')
    expect(fresh.helmMode).toBe('engine')
    expect(fresh.activeThrottles).toBe(true)
    expect(fresh.bindings.shared.zoomIn).toEqual({ padId: 'preset:default', source: 'button', index: 2, sign: 1 })

    api.setConnectedPads([
      pad('Generic USB Joystick', 0, ''),
      pad('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', 2),
      pad(XBOX_ID, 1),
    ])
    const state = api.getController()
    expect(state.layout).toBe('default')
    expect(state.helmMode).toBe('engine')
    expect(state.activeThrottles).toBe(true)
    expect(state.bindings.shared.toggleHelm).toEqual({ padId: XBOX_ID, source: 'button', index: 9, sign: 1 })
    expect(state.bindings.sailing.sheetIn).toEqual({ padId: XBOX_ID, source: 'button', index: 0, sign: 1 })
    const stored = JSON.parse(memory.get('sailing.controller') ?? '{}') as {
      layout?: string
      throttlesSet?: boolean
      helmMode?: string
      activeThrottles?: boolean
    }
    expect(stored.layout).toBe('default')
    expect(stored.helmMode).toBe('engine')
    expect(stored.activeThrottles).toBe(true)
    expect(stored.throttlesSet).toBe(true)
  })

  it('leaves a pad alone when the browser has not remapped it', async () => {
    const api = await load()
    api.setConnectedPads([pad('Xbox 360 Controller', 0, '')])
    expect(api.getController().bindings.shared.toggleHelm?.padId).toBe('preset:default')
    expect(api.getController().activeThrottles).toBe(true)
    expect(api.getController().layout).toBe('default')
    const held = new Map()
    api.driveController([{
      id: 'Xbox 360 Controller',
      index: 0,
      mapping: '',
      buttons: Array(17).fill(1),
      axes: [-1, -1, 1, -1],
    }], 1, held)
    const { getHelm } = await import('../scene/boat/helm')
    expect(getHelm().rudder).toBe(0)
    expect(getHelm().port).toBe(0)
    expect(getHelm().sheet).toBe(0.5)
  })

  it('keeps a map that was saved before layouts existed', async () => {
    memory.set('sailing.controller', JSON.stringify({
      activeThrottles: true,
      helmMode: 'sailing',
      bindings: {
        shared: { toggleHelm: { padId: XBOX_ID, source: 'button', index: 9, sign: 1 } },
        engine: {},
        sailing: {},
      },
    }))
    const api = await load()
    api.setConnectedPads([pad(XBOX_ID)])
    const state = api.getController()
    expect(state.layout).toBe('custom')
    expect(state.helmMode).toBe('sailing')
    expect(state.activeThrottles).toBe(true)
    expect(state.bindings.shared.toggleHelm?.index).toBe(9)
    expect(state.bindings.shared.rudderPort).toBeUndefined()
  })

  it('does not turn active throttles back on after they were switched off', async () => {
    const api = await load()
    api.setConnectedPads([pad(XBOX_ID)])
    api.setActiveThrottles(false)
    const dualsense = 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)'
    api.setConnectedPads([pad(dualsense)])
    expect(api.getController().activeThrottles).toBe(false)
    expect(api.getController().layout).toBe('default')
    expect(api.getController().helmMode).toBe('engine')
    expect(api.getController().bindings.shared.toggleHelm?.padId).toBe(dualsense)
    expect(JSON.parse(memory.get('sailing.controller') ?? '{}').throttlesSet).toBe(true)

    const again = await load()
    again.setConnectedPads([pad(XBOX_ID)])
    expect(again.getController().activeThrottles).toBe(false)
    expect(again.getController().bindings.shared.rudderStbd?.padId).toBe(XBOX_ID)
  })

  it('lets a sailor pick a layout, edit one row, and come back to the connected pad', async () => {
    const api = await load()
    api.setHelmMode('sailing')
    api.applyLayout('nintendo')
    expect(api.getController().layout).toBe('nintendo')
    expect(api.getController().helmMode).toBe('sailing')
    expect(api.getController().activeThrottles).toBe(true)
    expect(api.getController().bindings.engine.toggleActive).toEqual({
      padId: 'preset:nintendo',
      source: 'button',
      index: 0,
      sign: 1,
    })

    const pro = 'Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)'
    api.setConnectedPads([pad(pro)])
    expect(api.getController().layout).toBe('nintendo')
    expect(api.getController().bindings.engine.toggleActive?.padId).toBe(pro)

    api.bindAction('zoomIn', { padId: pro, source: 'button', index: 8, sign: 1 })
    expect(api.getController().layout).toBe('custom')
    api.setConnectedPads([pad(XBOX_ID)])
    expect(api.getController().bindings.shared.zoomIn?.index).toBe(8)
    expect(api.getController().layout).toBe('custom')

    api.followConnectedController()
    expect(api.getController().layout).toBe('auto')
    expect(api.getController().bindings.shared.zoomIn).toEqual({ padId: XBOX_ID, source: 'button', index: 2, sign: 1 })
    expect(api.getController().helmMode).toBe('sailing')
  })

  it('clearing one row keeps the rest and stops following the pad', async () => {
    const api = await load()
    api.setConnectedPads([pad('Logitech Gamepad F310 (STANDARD GAMEPAD Vendor: 046d Product: c21d)')])
    expect(api.getController().bindings.sailing.jibIn?.index).toBe(4)
    api.clearBinding('zoomIn')
    expect(api.getController().layout).toBe('custom')
    expect(api.getController().bindings.shared.zoomIn).toBeUndefined()
    expect(api.getController().bindings.shared.zoomOut?.index).toBe(1)
    api.setConnectedPads([pad(XBOX_ID)])
    expect(api.getController().bindings.shared.zoomOut?.padId).toContain('Logitech')
  })
})

const GENERIC_ID = 'Generic HID (Vendor: 1234 Product: abcd)'

async function rig() {
  const api = await load()
  const helmApi = await import('../scene/boat/helm')
  const vessel = await import('../scene/boat/vessel')
  const camera = await import('../scene/cameraDrive')
  vessel.setVessel('sail')
  helmApi.resetHelm()
  camera.consumeCameraNudge()
  api.setConnectedPads([pad(GENERIC_ID)])
  const held = new Map()
  const play = (axes: number[] = [], down: Record<number, number> = {}, dt = 1) => {
    const buttons = Array(17).fill(0)
    for (const [index, value] of Object.entries(down)) buttons[Number(index)] = value
    const axis = [0, 0, 0, 0]
    axes.forEach((value, index) => {
      axis[index] = value
    })
    api.driveController([{ id: GENERIC_ID, index: 0, mapping: 'standard', buttons, axes: axis }], dt, held)
  }
  return { api, helmApi, camera, play }
}

describe('default layout on the water', () => {
  it('keeps heading hold through idle samples and releases it on stick input', async () => {
    const { helmApi, play } = await rig()
    helmApi.setHeadingHold(1)
    play()
    expect(helmApi.getHelm().heldYaw).toBe(1)
    play([1])
    expect(helmApi.getHelm()).toMatchObject({ heldYaw: null, rudder: 0.88 })
    helmApi.setHeadingHold(2)
    play([0, 0, 0, -1])
    expect(helmApi.getHelm()).toMatchObject({ heldYaw: null, starboard: 1 })
  })

  it('steers the single outboard with the left stick and throttles with the right, even after sailing', async () => {
    const { api, helmApi, play } = await rig()
    const vessel = await import('../scene/boat/vessel')
    api.setHelmMode('sailing')
    vessel.setVessel('motor')
    play([1, -1, 0, -1], { 9: 1 })
    expect(helmApi.getHelm()).toMatchObject({ port: 0, starboard: 1, rudder: 1, halyard: 0 })
    expect(api.getController().helmMode).toBe('sailing')
    play([0, 0, 0, 1])
    expect(helmApi.getHelm()).toMatchObject({ rudder: 0, starboard: -1 })

    play([-1, 0, 0, -1], { 0: 1 }, 0.5)
    play()
    expect(helmApi.getHelm()).toMatchObject({ rudder: -0.44, starboard: -0.55 })
    play([1, 0, 0, -1], { 0: 1 })
    expect(helmApi.getHelm()).toMatchObject({ rudder: 1, starboard: 1 })
    play()
    expect(helmApi.getHelm()).toMatchObject({ rudder: 0, starboard: 0 })
    vessel.setVessel('sail')
  })

  it('points the engine sticks and the shared rudder the standard way, and leaves the sails alone', async () => {
    const { api, helmApi, play } = await rig()
    const { getHelm, resetHelm } = helmApi
    expect(api.getController().helmMode).toBe('engine')
    expect(api.getController().activeThrottles).toBe(true)
    expect(api.getController().bindings.shared.zoomIn?.padId).toBe(GENERIC_ID)

    play([0, -1, 0, 0])
    expect(getHelm().port).toBeCloseTo(1)
    expect(getHelm().starboard).toBeCloseTo(0)
    play([0, 1, 0, 0])
    expect(getHelm().port).toBeCloseTo(-1)
    play([0, 0, 0, -1])
    expect(getHelm().starboard).toBeCloseTo(1)
    play([0, 0, 0, 1])
    expect(getHelm().starboard).toBeCloseTo(-1)

    resetHelm()
    play([1, 0, 0, 0])
    expect(getHelm().rudder).toBeCloseTo(0.88)
    resetHelm()
    play([-1, 0, 0, 0])
    expect(getHelm().rudder).toBeCloseTo(-0.88)

    resetHelm()
    play([0, 0, 1, 0], { 3: 1, 4: 1, 5: 1, 6: 1, 7: 1 })
    expect(getHelm().sheet).toBe(0.5)
    expect(getHelm().halyard).toBe(0)
    expect(getHelm().jib).toBe(0)
    expect(getHelm().spin).toBe(0)
    expect(getHelm().port).toBe(0)

    play([0, -1, 0, 0])
    expect(getHelm().port).toBeCloseTo(1)
    api.setActiveThrottles(false)
    play([0, 0, 0, 0])
    expect(getHelm().port).toBeCloseTo(1)
    play([0, 1, 0, 0], {}, 0.2)
    expect(getHelm().port).toBeGreaterThan(0.7)
    expect(getHelm().port).toBeLessThan(1)
  })

  it('sheets, furls, and hoists in sailing, while the shared rudder still steers', async () => {
    const { api, helmApi, play } = await rig()
    const { getHelm, resetHelm, updateHelm } = helmApi
    api.setHelmMode('sailing')
    updateHelm({ port: 0.4, starboard: -0.3 })

    play([0, 1, 0, 0])
    expect(getHelm().jibPort).toBeCloseTo(0.45)
    expect(getHelm().port).toBeCloseTo(0.4)
    play([0, -1, 0, 0])
    expect(getHelm().jibPort).toBeCloseTo(0)
    expect(getHelm().port).toBeCloseTo(0.4)

    resetHelm()
    updateHelm({ starboard: 0.2 })
    play([0, 0, 0, 1])
    expect(getHelm().jibStarboard).toBeCloseTo(0.45)
    expect(getHelm().starboard).toBeCloseTo(0.2)
    play([0, 0, 0, -1])
    expect(getHelm().jibStarboard).toBeCloseTo(0)
    expect(getHelm().starboard).toBeCloseTo(0.2)

    resetHelm()
    play([], { 0: 1 })
    expect(getHelm().sheet).toBeCloseTo(0.05)
    expect(api.getController().activeThrottles).toBe(true)
    expect(api.getController().helmMode).toBe('sailing')
    play([], { 3: 1 })
    expect(getHelm().sheet).toBeCloseTo(0.5)

    resetHelm()
    play([], { 7: 1 })
    expect(getHelm().halyard).toBeCloseTo(0.45)
    play([], { 6: 1 })
    expect(getHelm().halyard).toBeCloseTo(0)

    resetHelm()
    play([], { 7: 1 })
    const fullHalyard = getHelm().halyard
    resetHelm()
    play([], { 7: 0.5 })
    expect(getHelm().halyard).toBeGreaterThan(0)
    expect(getHelm().halyard).toBeLessThan(fullHalyard)

    resetHelm()
    play([], { 5: 1 })
    expect(getHelm().jib).toBeCloseTo(0.45)
    expect(getHelm().spin).toBe(0)
    play([], { 4: 1 })
    expect(getHelm().jib).toBeCloseTo(0)

    resetHelm()
    play([0, 0, 1, 0])
    expect(getHelm().spin).toBeCloseTo(0.45)
    expect(getHelm().jib).toBe(0)
    play([0, 0, -1, 0])
    expect(getHelm().spin).toBeCloseTo(0)

    resetHelm()
    play([-1, 0, 0, 0])
    expect(getHelm().rudder).toBeCloseTo(-0.88)
    expect(getHelm().port).toBe(0)
    play([1, 0, 0, 0])
    expect(getHelm().rudder).toBeCloseTo(0)
  })

  it('looks and zooms from the d-pad and face buttons in both helm modes', async () => {
    const { api, camera, play } = await rig()
    const check = () => {
      camera.consumeCameraNudge()
      play([], { 14: 1 })
      expect(camera.consumeCameraNudge().yaw).toBeLessThan(0)
      play([], { 15: 1 })
      expect(camera.consumeCameraNudge().yaw).toBeGreaterThan(0)
      play([], { 12: 1 })
      expect(camera.consumeCameraNudge().height).toBeGreaterThan(0)
      play([], { 13: 1 })
      expect(camera.consumeCameraNudge().height).toBeLessThan(0)
      play([], { 2: 1 })
      expect(camera.consumeCameraNudge().distance).toBeLessThan(1)
      play([], { 1: 1 })
      expect(camera.consumeCameraNudge().distance).toBeGreaterThan(1)
    }
    expect(api.getController().helmMode).toBe('engine')
    check()
    api.setHelmMode('sailing')
    check()
  })

  it('switches helm with Start, and the south button toggles active throttles only in engine', async () => {
    const { api, play } = await rig()
    play([], { 9: 1 })
    expect(api.getController().helmMode).toBe('sailing')
    expect(api.getController().activeThrottles).toBe(true)
    play([])
    play([], { 9: 1 })
    expect(api.getController().helmMode).toBe('engine')

    play([], { 0: 1 })
    expect(api.getController().activeThrottles).toBe(false)
    play([])
    play([], { 0: 1 })
    expect(api.getController().activeThrottles).toBe(true)

    api.setHelmMode('sailing')
    play([])
    play([], { 0: 1 })
    expect(api.getController().helmMode).toBe('sailing')
    expect(api.getController().activeThrottles).toBe(true)
    play([], { 8: 1, 10: 1, 11: 1, 16: 1 })
    expect(api.getController().helmMode).toBe('sailing')
    expect(api.getController().activeThrottles).toBe(true)
  })

  it('keeps helm mode and the throttle switch when a different standard pad is plugged in', async () => {
    const { api } = await rig()
    api.setHelmMode('sailing')
    api.setActiveThrottles(false)
    const other = 'Other Standard (Vendor: 1111 Product: 2222)'
    api.setConnectedPads([])
    api.setConnectedPads([pad(other)])
    const state = api.getController()
    expect(state.helmMode).toBe('sailing')
    expect(state.activeThrottles).toBe(false)
    expect(state.layout).toBe('default')
    expect(state.bindings.shared.zoomIn).toEqual({ padId: other, source: 'button', index: 2, sign: 1 })
    expect(state.bindings.sailing.halyardUp).toEqual({ padId: other, source: 'button', index: 7, sign: 1 })
    expect(state.bindings.engine.portAstern).toEqual({ padId: other, source: 'axis', index: 1, sign: 1 })
  })

  it('restores the default map without changing helm mode', async () => {
    const { api } = await rig()
    api.setHelmMode('sailing')
    api.clearBinding('zoomIn')
    api.setActiveThrottles(false)
    expect(api.getController().layout).toBe('custom')
    api.restoreDefaultLayout()
    const state = api.getController()
    expect(state.layout).toBe('default')
    expect(state.helmMode).toBe('sailing')
    expect(state.activeThrottles).toBe(true)
    expect(state.bindings.shared.zoomIn).toEqual({ padId: GENERIC_ID, source: 'button', index: 2, sign: 1 })
    expect(state.bindings.engine.portAhead).toEqual({ padId: GENERIC_ID, source: 'axis', index: 1, sign: -1 })
    expect(state.bindings.sailing.spinIn).toEqual({ padId: GENERIC_ID, source: 'axis', index: 2, sign: -1 })
  })

  it('holds the levers when the pad disappears, and still steers if buttons are missing', async () => {
    const { api, helmApi, play } = await rig()
    const { getHelm, resetHelm } = helmApi
    play([0, -1, 0, 0])
    expect(getHelm().port).toBeCloseTo(1)
    api.driveController([], 1, new Map())
    expect(getHelm().port).toBeCloseTo(1)

    resetHelm()
    api.driveController([{
      id: GENERIC_ID,
      index: 0,
      mapping: 'standard',
      buttons: [],
      axes: [1, 0, 0, 0],
    }], 1, new Map())
    expect(getHelm().rudder).toBeCloseTo(0.88)
    expect(getHelm().port).toBe(0)
  })
})

describe('gamepad heading hold', () => {
  it('captures the live heading once per press across tabs and yields to the stick', async () => {
    const { api, helmApi, play } = await rig()
    const { telemetry } = await import('../scene/boat/telemetry')
    const press = () => play([], { 8: 1 })
    press()
    expect(helmApi.getHelm().heldYaw).toBeNull()
    play()
    telemetry.ready = true
    telemetry.yaw = 0
    press()
    telemetry.yaw = 1.3
    api.setHelmMode('sailing')
    press()
    expect(helmApi.getHelm().heldYaw).toBe(0)
    play()
    press()
    expect(helmApi.getHelm().heldYaw).toBeNull()
    play()
    press()
    expect(helmApi.getHelm().heldYaw).toBe(1.3)
    play([1], { 8: 1 })
    expect(helmApi.getHelm().heldYaw).toBeNull()
  })

  it.each(['motor', 'ferry'] as const)('ignores the toggle on the %s', async (kind) => {
    const { helmApi, play } = await rig()
    const { setVessel } = await import('../scene/boat/vessel')
    const { telemetry } = await import('../scene/boat/telemetry')
    setVessel(kind)
    telemetry.ready = true
    play([], { 8: 1 })
    expect(helmApi.getHelm().heldYaw).toBeNull()
  })

  it('uses a remapped button from either tab', async () => {
    const { api, helmApi, play } = await rig()
    const { telemetry } = await import('../scene/boat/telemetry')
    telemetry.ready = true
    api.bindAction('toggleHeadingHold', { padId: GENERIC_ID, source: 'button', index: 11, sign: 1 })
    play([], { 8: 1 })
    expect(helmApi.getHelm().heldYaw).toBeNull()
    play([], { 11: 1 })
    expect(helmApi.getHelm().heldYaw).toBe(telemetry.yaw)
    play()
    api.setHelmMode('sailing')
    play([], { 11: 1 })
    expect(helmApi.getHelm().heldYaw).toBeNull()
  })

  it('updates older presets but respects a cleared custom binding', async () => {
    const { bindingsFor } = await import('./layouts')
    const bindings = bindingsFor('xbox', XBOX_ID)
    delete bindings.shared.toggleHeadingHold
    memory.set('sailing.controller', JSON.stringify({ layout: 'xbox', bindings }))
    const api = await load()
    expect(api.getController().bindings.shared.toggleHeadingHold?.index).toBe(8)
    api.clearBinding('toggleHeadingHold')
    const again = await load()
    again.setConnectedPads([pad(XBOX_ID)])
    expect(again.getController().bindings.shared.toggleHeadingHold).toBeUndefined()
  })
})

describe('keyboard and controller assignments', () => {
  it('uses the active tab for keys, keeps independent throttle shortcuts and restores saved edits', async () => {
    const api = await load()
    const { bindWheelKey, wheelKeys } = await import('./wheelKeys')
    const { getHelm, resetHelm } = await import('../scene/boat/helm')
    const held = new Map()
    const press = (code: string) => api.driveController([], 0.1, held, new Set([code]))
    bindWheelKey('sail', 'bothAhead', 'KeyU')
    bindWheelKey('sail', 'sheetOut', 'KeyU')
    press('KeyU')
    expect(getHelm().port).toBeCloseTo(0.085)
    expect(getHelm().starboard).toBeCloseTo(0.085)
    expect(getHelm().sheet).toBe(0.5)
    api.setHelmMode('sailing')
    press('KeyU')
    expect(getHelm().sheet).toBeCloseTo(0.55)
    press('KeyQ')
    expect(getHelm().port).toBeCloseTo(0.17)
    bindWheelKey('sail', 'portAhead', 'KeyP')
    press('KeyP')
    expect(getHelm().port).toBeCloseTo(0.17)
    bindWheelKey('sail', 'rudderPort', 'KeyU')
    expect(wheelKeys('sail').sheetOut).toBeUndefined()
    expect(wheelKeys('sail').bothAhead).toBeUndefined()
    expect(wheelKeys('motor').stbdAhead).toBe('ArrowUp')
    resetHelm()
    press('KeyU')
    expect(getHelm().rudder).toBeCloseTo(-0.105)
    await load()
    expect((await import('./wheelKeys')).wheelKeys('sail').rudderPort).toBe('KeyU')
  })

  it('drives the motorboat from a remapped key even with a centered controller', async () => {
    const { api, helmApi } = await rig()
    const { setVessel } = await import('../scene/boat/vessel')
    const { bindWheelKey } = await import('./wheelKeys')
    setVessel('motor')
    bindWheelKey('motor', 'stbdAhead', 'KeyW')
    api.driveController([pad(GENERIC_ID)], 0.2, new Map(), new Set(['KeyW']))
    expect(helmApi.getHelm()).toMatchObject({ port: 0, starboard: 0.17 })
  })

  it('routes remapped ferry pod directions through the dome and stops them on release', async () => {
    const api = await load()
    const { setVessel } = await import('../scene/boat/vessel')
    const { getPods } = await import('../scene/boat/pods')
    const { assignInput } = await import('./vesselProfiles')
    setVessel('ferry')
    assignInput('ferry', 'bowAhead', 'key', 'KeyU')
    assignInput('ferry', 'sternStbd', 'pad', { padId: XBOX_ID, source: 'axis', index: 4, sign: 1 })
    api.driveController([{ ...pad(XBOX_ID), axes: [0, 0, 0, 0, 0.7] }], 0.05, new Map(), new Set(['KeyU']))
    expect(getPods().bowThrust).toBe(1)
    expect(getPods().sternThrust).toBeGreaterThan(0)
    expect(getPods().sternAz).toBeCloseTo(-Math.PI / 2)
    api.driveController([], 0.05, new Map())
    expect(getPods()).toMatchObject({ bowThrust: 0, sternThrust: 0 })
  })
})
