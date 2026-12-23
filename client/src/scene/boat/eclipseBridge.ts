import { Vector3 } from 'three'
import { cockpitOffset } from '../cameraDrive'
import { vesselView } from './vessel'

// Ship-local +X is port. Stand just forward of the top deckhouse windows
// at center, or at the outboard rail with a view along the hull for docking.
export const bridgeStations = {
  port: { eye: new Vector3(10.95, 19, 25.25), yaw: 0.035, pitch: -0.27 },
  center: { eye: new Vector3(0, 19.2, 31.5), yaw: 0, pitch: -0.13 },
  starboard: { eye: new Vector3(-10.95, 19, 25.25), yaw: -0.035, pitch: -0.27 },
}

export type EclipseView = 'outside' | keyof typeof bridgeStations
const up = new Vector3(0, 1, 0)
const view = vesselView('eclipse')

/** Retain the outside orbit in ship coordinates as the yacht moves and
 * turns. At the bridge the same orbit controls supply the look angles. */
export function createBridgeCamera() {
  const outside = new Vector3()
  return {
    active: 'outside' as EclipseView,
    request: undefined as EclipseView | undefined,

    reset() {
      this.active = 'outside'
      this.request = undefined
    },

    step(position: Vector3, target: Vector3, orbitYaw: number, underway: boolean) {
      const distance = position.distanceTo(target)
      let next = this.request
      this.request = undefined
      if (!underway) next = 'outside'
      else if (!next && this.active === 'outside' && distance <= view.minDistance + 0.05) next = 'center'
      else if (!next && this.active !== 'outside' && distance > view.minDistance + 0.35) next = 'outside'

      if (next === 'outside' && this.active !== 'outside') {
        position.copy(outside).applyAxisAngle(up, orbitYaw).add(target)
      } else if (next && next !== 'outside') {
        if (this.active === 'outside') {
          outside.subVectors(position, target).applyAxisAngle(up, -orbitYaw)
          // A zoom all the way to midships would restore the lens inside the hull.
          if (distance <= view.minDistance + 0.05) outside.set(0, view.height - view.look, -view.back)
        }
        const station = bridgeStations[next]
        cockpitOffset(position, view.minDistance, orbitYaw + station.yaw, station.pitch).add(target)
      }
      if (next) this.active = next
      return this.active === 'outside' ? undefined : bridgeStations[this.active].eye
    },
  }
}
