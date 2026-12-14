import { swell, type Pose } from './physics'
import { apparentWind, type Air } from './sail'

export interface DriftConditions {
  wind: Air
  /** Water shader clock in seconds. Omit for flat water. */
  time?: number
}

interface DriftHull {
  mass: number
  endArea: number
  sideArea: number
  windArm: number
  waterlineLength: number
  waterlineBeam: number
}

/** Apparent wind on the exposed hull and gravity down the local water slope. */
export function driftForces(pose: Pose, { wind, time }: DriftConditions, hull: DriftHull, exposure: number) {
  const { airBow, airPort } = apparentWind(pose, wind)
  const airFactor = 0.5 * 1.225 * exposure
  let surge = airFactor * hull.endArea * airBow * Math.abs(airBow)
  let sway = airFactor * hull.sideArea * airPort * Math.abs(airPort)
  const moment = hull.windArm * sway

  // Average the slope over the waterline so the push reverses with the waves.
  if (time != null) {
    const { x, z, yaw } = pose
    const s = Math.sin(yaw)
    const c = Math.cos(yaw)
    const weight = hull.mass * 9.81 * exposure
    const halfLength = hull.waterlineLength / 2
    const halfBeam = hull.waterlineBeam / 2
    const bow = swell(x + halfLength * s, z + halfLength * c, time)
    const stern = swell(x - halfLength * s, z - halfLength * c, time)
    const port = swell(x + halfBeam * c, z - halfBeam * s, time)
    const starboard = swell(x - halfBeam * c, z + halfBeam * s, time)
    surge += weight * (stern - bow) / hull.waterlineLength
    sway += weight * (starboard - port) / hull.waterlineBeam
  }
  return { surge, sway, yaw: moment }
}
