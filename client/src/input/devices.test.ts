import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCollisionRumble, vibrateControllers } from './devices'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('collision rumble', () => {
  it('bursts once on each capable pad, including pulse-only devices', () => {
    const playEffect = vi.fn().mockResolvedValue('complete')
    const pulse = vi.fn().mockResolvedValue(true)
    const pad = { connected: true, vibrationActuator: { playEffect } }
    vi.stubGlobal('navigator', {
      getGamepads: () => [
        null,
        { ...pad, connected: false },
        { connected: true },
        pad,
        { connected: true, hapticActuators: [{ pulse }] },
      ],
    })

    const hit = createCollisionRumble()
    hit(0)
    expect(playEffect).toHaveBeenCalledExactlyOnceWith('dual-rumble', {
      duration: 150, strongMagnitude: 0.8, weakMagnitude: 0.5,
    })
    expect(pulse).toHaveBeenCalledExactlyOnceWith(0.8, 150)
  })

  it('stays quiet during a scrape and looks up the current pads on the next hit', () => {
    const first = vi.fn()
    const next = vi.fn()
    const getGamepads = vi.fn()
      .mockReturnValueOnce([{ vibrationActuator: { playEffect: first } }])
      .mockReturnValue([{ vibrationActuator: { playEffect: next } }])
    vi.stubGlobal('navigator', { getGamepads })

    const hit = createCollisionRumble()
    for (const time of [1, 1.1, 1.3, 1.5, 1.7]) hit(time)
    expect(first).toHaveBeenCalledOnce()
    expect(next).not.toHaveBeenCalled()
    hit(2.2)
    expect(next).toHaveBeenCalledOnce()
  })

  it('tolerates unavailable gamepads, disconnects and rejected effects', () => {
    const hit = createCollisionRumble()
    vi.stubGlobal('navigator', {})
    hit(0)
    const fail = () => { throw new Error('unavailable') }
    vi.stubGlobal('navigator', { getGamepads: fail })
    hit(1)
    const playEffect = vi.fn().mockResolvedValue('complete')
    vi.stubGlobal('navigator', {
      getGamepads: () => [
        { vibrationActuator: { playEffect: fail } },
        { vibrationActuator: { playEffect: vi.fn().mockRejectedValue(new Error('lost focus')) } },
        { vibrationActuator: { playEffect } },
      ],
    })
    hit(2)
    expect(playEffect).toHaveBeenCalledOnce()
  })
})

describe('vibration test', () => {
  it('distinguishes blocked gamepad access, no controller and no motors', async () => {
    vi.stubGlobal('navigator', {})
    expect(await vibrateControllers()).toBeNull()
    vi.stubGlobal('navigator', { getGamepads: () => [null, { connected: false }] })
    expect(await vibrateControllers()).toEqual([])
    const playEffect = vi.fn()
    vi.stubGlobal('navigator', {
      getGamepads: () => [{ id: 'Pad', vibrationActuator: { effects: [], playEffect } }],
    })
    expect(await vibrateControllers()).toEqual([{ id: 'Pad', result: 'unsupported' }])
    expect(playEffect).not.toHaveBeenCalled()
  })

  it('falls back to pulse when playEffect rejects but never repeats an interrupted burst', async () => {
    const pulse = vi.fn().mockResolvedValue(true)
    const playEffect = vi.fn().mockRejectedValueOnce(new Error('unsupported')).mockResolvedValueOnce('preempted')
    vi.stubGlobal('navigator', {
      getGamepads: () => [{ id: 'Pad', vibrationActuator: { playEffect }, hapticActuators: [{ pulse }] }],
    })
    expect(await vibrateControllers()).toEqual([{ id: 'Pad', result: 'complete' }])
    expect(await vibrateControllers()).toEqual([{ id: 'Pad', result: 'preempted' }])
    expect(pulse).toHaveBeenCalledExactlyOnceWith(0.8, 150)
  })

  it('tries the advertised trigger motors if dual rumble throws', async () => {
    const playEffect = vi.fn().mockImplementationOnce(() => { throw new Error('unsupported') }).mockResolvedValue('complete')
    vi.stubGlobal('navigator', {
      getGamepads: () => [{ id: 'Pad', vibrationActuator: { effects: ['trigger-rumble', 'dual-rumble'], playEffect } }],
    })
    expect(await vibrateControllers()).toEqual([{ id: 'Pad', result: 'complete' }])
    expect(playEffect.mock.calls.map(([effect]) => effect)).toEqual(['dual-rumble', 'trigger-rumble'])
  })

  it('uses trigger motors when advertised alone and reports failures per controller', async () => {
    const playEffect = vi.fn().mockResolvedValue('complete')
    vi.stubGlobal('navigator', {
      getGamepads: () => [
        { id: 'A', vibrationActuator: { effects: ['trigger-rumble'], playEffect } },
        { id: 'B', vibrationActuator: { pulse: vi.fn().mockRejectedValue(new Error('lost focus')) } },
      ],
    })
    expect(await vibrateControllers()).toEqual([{ id: 'A', result: 'complete' }, { id: 'B', result: 'failed' }])
    expect(playEffect).toHaveBeenCalledExactlyOnceWith('trigger-rumble', {
      duration: 150, leftTrigger: 0.8, rightTrigger: 0.8,
    })
  })
})
