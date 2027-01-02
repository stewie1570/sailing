import type { Pose } from '../scene/boat/physics'
import type { VesselKind } from '../scene/boat/vessel'
import { bowSlap, impactGate, profiles, type Wave } from './hull'

const defaults = { muted: false, engines: 70, sails: 70, water: 70, impacts: 75 }
type Mix = typeof defaults
const key = 'sailing.sound'

function loadMix(): Mix {
  try {
    const saved = { sails: defaults.sails, ...JSON.parse(localStorage.getItem(key) ?? 'null') }
    if (typeof saved?.muted === 'boolean' && [saved.engines, saved.sails, saved.water, saved.impacts]
      .every(v => Number.isFinite(v) && v >= 0 && v <= 100)) return saved
  } catch { /* Storage may be disabled. */ }
  return defaults
}

export let mix = loadMix()
let player: ReturnType<typeof createPlayer> | undefined

export function setMix(next: Mix) {
  mix = next
  try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* Session only. */ }
  if (next.muted) stopSound()
  else if (!player || player.context.state !== 'running') startSound()
}

function visibility() {
  if (!player) return
  const { context } = player
  void (document.hidden ? context.suspend() : context.resume()).catch(() => {})
}

/** Called directly from the start/join gesture, before any network waits. */
export function startSound() {
  if (mix.muted || typeof AudioContext === 'undefined') return
  try {
    player ??= createPlayer(new AudioContext())
    document.addEventListener('visibilitychange', visibility)
    visibility()
  } catch { /* Audio is optional on devices without an available output. */ }
}

export function stopSound() {
  if (!player) return
  document.removeEventListener('visibilitychange', visibility)
  void player.context.close().catch(() => {})
  player = undefined
}

type Clip = typeof profiles[VesselKind]['engine'] | 'luff' | 'wash' | 'wake' | 'slap' | 'bump'

function createPlayer(context: AudioContext) {
  const buffers = new Map<Clip, AudioBuffer>()
  const requested = new Set<Clip>()
  async function load(clip: Clip) {
    if (requested.has(clip)) return
    requested.add(clip)
    try {
      const response = await fetch('/sounds/' + clip + '.wav')
      if (response.ok) buffers.set(clip, await context.decodeAudioData(await response.arrayBuffer()))
    } catch { /* A missing sample should leave the other channels playing. */ }
  }
  for (const clip of ['wash', 'wake', 'slap', 'bump'] as const) void load(clip)

  function voice(buffer: AudioBuffer, volume: number, rate: number, loop: boolean, offset = 0) {
    const source = context.createBufferSource()
    const gain = context.createGain()
    source.buffer = buffer
    source.loop = loop
    source.playbackRate.value = rate
    gain.gain.value = volume
    source.connect(gain).connect(context.destination)
    source.start(0, offset * buffer.duration)
    return { source, gain: gain.gain }
  }

  // Each loop owns one source. Smooth changes on the audio clock between frames.
  function loop(clip: Clip, offset = 0) {
    let active: ReturnType<typeof voice> | undefined
    let lastVolume = 0, lastRate = 0
    return {
      update(volume: number, rate: number) {
        const buffer = buffers.get(clip)
        if (!buffer || (!active && !volume)) return
        active ??= voice(buffer, 0, rate, true, offset)
        if (lastVolume !== volume) {
          active.gain.setTargetAtTime(volume, context.currentTime, 0.06)
          lastVolume = volume
        }
        if (volume && lastRate !== rate) {
          active.source.playbackRate.setTargetAtTime(rate, context.currentTime, 0.08)
          lastRate = rate
        }
      },
      stop() { active?.source.stop() },
    }
  }

  const wash = loop('wash'), wake = loop('wake')
  const sails = loop('luff')
  const impact = impactGate()
  let lastSlap = -Infinity
  let shots = 0
  function play(clip: 'slap' | 'bump', volume: number, rate: number) {
    const buffer = buffers.get(clip)
    if (!buffer || !volume || shots >= 4) return
    const { source } = voice(buffer, volume, rate, false)
    shots++
    source.onended = () => { shots-- }
  }

  function bump(closing: number) {
    if (context.state !== 'running') return
    const strength = impact(context.currentTime, closing)
    if (strength) play('bump', mix.impacts * 0.008 * strength, 1.22 - 0.44 * strength + Math.random() * 0.1)
  }

  function engines(kind: VesselKind) {
    const { engine, low, rise } = profiles[kind]
    void load(engine)
    const first = loop(engine), second = loop(engine, 0.43)
    function drive(channel: typeof first, rpm: number) {
      const power = Math.min(1, Math.abs(rpm))
      const level = power < 0.01 ? 0 : 0.1 + 0.18 * Math.sqrt(power)
      channel.update(mix.engines * 0.01 * level, low + rise * power * (rpm < 0 ? 0.85 : 1))
    }
    return {
      kind, slap: bowSlap(kind),
      update(a: number, b: number) { drive(first, a); drive(second, b) },
      stop() { first.stop(); second.stop() },
    }
  }

  let vessel: ReturnType<typeof engines> | undefined
  let lastTime = -Infinity
  function update({ kind, time, pose, wave, first, second = 0, flutter = 0, depth = 0, wreck }: SoundFrame) {
    if (context.state !== 'running') return
    if (vessel?.kind !== kind) {
      vessel?.stop()
      vessel = engines(kind)
      if (kind === 'sail') void load('luff')
    } else if (time >= lastTime && time - lastTime < 0.05) return
    lastTime = time
    vessel.update(wreck ? 0 : first, wreck ? 0 : second)
    sails.update(wreck ? 0 : mix.sails * 0.0034 * flutter, 0.8 + 0.4 * flutter)
    const surface = wreck ? 0 : Math.max(0, 1 - depth / 2)
    const water = surface * mix.water * 0.01
    const speed = Math.min(1, Math.hypot(pose.speed, pose.sway) / 7)
    const level = water * profiles[kind].water
    wash.update(level * (0.18 - speed * 0.12), 0.86 + 0.38 * speed)
    wake.update(level * speed * 0.32, 0.82 + 0.55 * speed)
    const slap = vessel.slap(time, surface ? wave : undefined)
    if (slap && context.currentTime - lastSlap > 0.42) {
      lastSlap = context.currentTime
      play('slap', water * (0.06 * profiles[kind].water + 0.4 * slap), 0.82 + Math.random() * 0.36)
    }
  }
  return { context, update, bump }
}

interface SoundFrame {
  kind: VesselKind
  time: number
  pose: Pose
  wave?: Wave
  first: number
  second?: number
  flutter?: number
  depth?: number
  wreck: boolean
}

export function soundFrame(frame: SoundFrame) { player?.update(frame) }
export function hullImpact(closing: number) { player?.bump(closing) }
