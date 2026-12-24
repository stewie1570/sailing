import { useRef } from 'react'
import type { ShipVisual, TenderVisual } from '../../net/protocol'

/** Ease between network packets but snap to the berth on a respawn. */
export function useRemotePose(snapDistance = 12) {
  const view = useRef({ x: 0, z: 0, yaw: 0, speed: 0, sway: 0, sink: 0, depth: 0, pitch: 0, roll: 0, ready: false })
  return (ship: ShipVisual | TenderVisual, step: number) => {
    const pose = view.current
    pose.speed = ship.speed || 0
    pose.sway = ship.sway || 0
    const sink = ship.sink || 0
    const jump = Math.hypot(ship.x - pose.x, ship.z - pose.z)
    if (!pose.ready || jump > snapDistance) {
      pose.x = ship.x
      pose.z = ship.z
      pose.yaw = ship.yaw
      pose.sink = sink
      pose.depth = ship.depth ?? 0
      pose.pitch = ship.pitch ?? 0
      pose.roll = ship.roll ?? 0
      pose.ready = true
    } else {
      const k = 1 - Math.exp(-step / 0.09)
      pose.x += (ship.x - pose.x) * k
      pose.z += (ship.z - pose.z) * k
      const turn = Math.atan2(Math.sin(ship.yaw - pose.yaw), Math.cos(ship.yaw - pose.yaw))
      pose.yaw += turn * k
      pose.depth += ((ship.depth ?? 0) - pose.depth) * k
      pose.pitch += ((ship.pitch ?? 0) - pose.pitch) * k
      pose.roll += ((ship.roll ?? 0) - pose.roll) * k
      pose.sink += (sink - pose.sink) * k
    }
    return pose
  }
}
