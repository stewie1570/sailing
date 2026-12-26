import { type ColliderWorld, dockObstacle } from './collision'
import { SAIL_INERTIA_PER_MASS } from './dynamics'
import { eclipse, triton } from './expeditionDynamics'
import { FERRY_INERTIA_PER_MASS } from './ferryDynamics'
import { MOTOR_INERTIA_PER_MASS } from './motorDynamics'
import type { DockContact } from './physics'
import type { VesselKind } from './vessel'

const inertiaPerMass = {
  sail: SAIL_INERTIA_PER_MASS,
  motor: MOTOR_INERTIA_PER_MASS,
  ferry: FERRY_INERTIA_PER_MASS,
  eclipse: eclipse.inertia / eclipse.mass,
  triton: triton.inertia / triton.mass,
}

/** A hull can brush a dock before it is eligible to tie up. Triton can
 * also come alongside its own anchored yacht, independently of pickup. */
export function dockContact(
  kind: VesselKind, world: ColliderWorld, height: (x: number, z: number) => number,
  anchoredYacht?: (x: number, z: number, yaw: number, heave: number) => boolean,
): DockContact {
  return {
    radius: world.shape.radius,
    inertiaPerMass: inertiaPerMass[kind],
    elastic: kind === 'eclipse',
    obstacle(x, z, yaw) {
      const heave = height(x, z)
      const dock = dockObstacle(world, x, z, yaw, heave)
      if (dock) return dock
      if (kind === 'triton' && anchoredYacht?.(x, z, yaw, heave)) {
        return (px, pz, angle) => anchoredYacht(px, pz, angle, heave)
      }
    },
  }
}
