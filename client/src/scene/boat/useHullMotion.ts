import { useRef } from 'react'
import type { Group } from 'three'
import type { MapData } from '../../map/mapData'
import type { DockBox } from '../harborLayout'
import { useHullWake } from '../hullWake'
import { useMooringLines } from './mooringLines'
import { diveHeight } from './physics'
import { sinkPitch } from './ram'
import type { VesselKind } from './vessel'
import { waveMotion, type WavePose } from './waves'
import { getWind } from './wind'

/** Shared by local and remote hulls. Keep the wake and camera level while
 * the deck, gear, cargo and cleats move together inside the yaw group. */
export function useHullMotion(map: MapData, kind: VesselKind) {
  const group = useRef<Group>(null)
  const attitude = useRef<Group>(null)
  const wake = useHullWake(kind)
  const lines = useMooringLines(map, kind)

  function rideWaves(pose: WavePose, time: number, sink: number, dock: DockBox | null, heel = 0, sailDamping = 0,
    dive?: { depth: number; pitch: number; roll: number; carrier?: string }) {
    const y = diveHeight(pose.x, pose.z, time, dive?.depth) - sink + (dive?.carrier ? 7.8 : 0)
    const root = group.current, deck = attitude.current
    if (!root || !deck) return y
    root.position.set(pose.x, y, pose.z)
    root.rotation.set(sinkPitch(sink), pose.yaw, 0)
    wake.update(pose, time, sink > 0 || !!dock || !!dive?.carrier || (dive?.depth ?? 0) > 0.45)
    if (dive) {
      deck.rotation.set(dive.pitch, 0, dive.roll)
      deck.updateWorldMatrix(true, false)
      lines.update(dock, pose, y, deck.matrix)
      return y
    }
    const wave = waveMotion(kind, pose, time, getWind(), -map.heightAt(pose.x, pose.z), sailDamping)
    const afloat = Math.max(0, 1 - sink / 3)
    deck.position.y = wave.heave * afloat
    deck.rotation.set(wave.pitch * afloat, 0, heel + wave.roll * afloat)
    deck.updateWorldMatrix(true, false)
    lines.update(dock, pose, y, deck.matrix)
    return y
  }

  function setVisible(visible: boolean) {
    if (!visible) wake.hide()
    if (group.current) group.current.visible = visible
  }

  return { group, attitude, lines, rideWaves, setVisible, wash: wake.wash }
}
