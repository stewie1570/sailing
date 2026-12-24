import { swell, type Pose } from './physics'
import { apparentWind, type Air } from './sail'

export interface DriftConditions {
  wind: Air
  /** Water shader clock in seconds. Omit for flat water. */
  time?: number
}

/** Same effective span for the slope that pushes the hull and the waves it rides. */
export const WATERLINE = {
  eclipse: { waterlineLength: 143, waterlineBeam: 22.4 },
  triton: { waterlineLength: 4.55, waterlineBeam: 3.6 },
  sail: { waterlineLength: 12, waterlineBeam: 4 },
  motor: { waterlineLength: 6.8, waterlineBeam: 2.3 },
  ferry: { waterlineLength: 40, waterlineBeam: 11 },
}

interface Waterline {
  waterlineLength: number
  waterlineBeam: number
}

interface DriftHull extends Waterline {
  mass: number
  endArea: number
  sideArea: number
  windArm: number
}

/** Rise per metre toward the bow and port, averaged over the waterline. */
export function swellSlope(pose: Pick<Pose, 'x' | 'z' | 'yaw'>, time: number, hull: Waterline) {
  const { x, z, yaw } = pose
  const s = Math.sin(yaw), c = Math.cos(yaw)
  const halfLength = hull.waterlineLength / 2
  const halfBeam = hull.waterlineBeam / 2
  const bow = swell(x + halfLength * s, z + halfLength * c, time)
  const stern = swell(x - halfLength * s, z - halfLength * c, time)
  const port = swell(x + halfBeam * c, z - halfBeam * s, time)
  const starboard = swell(x - halfBeam * c, z + halfBeam * s, time)
  return { forward: (bow - stern) / hull.waterlineLength, across: (port - starboard) / hull.waterlineBeam }
}

/** Apparent wind on the exposed hull and gravity down the local water slope. */
export function driftForces(pose: Pose, { wind, time }: DriftConditions, hull: DriftHull, exposure: number) {
  const { airBow, airPort } = apparentWind(pose, wind)
  const airFactor = 0.5 * 1.225 * exposure
  let surge = airFactor * hull.endArea * airBow * Math.abs(airBow)
  let sway = airFactor * hull.sideArea * airPort * Math.abs(airPort)
  const moment = hull.windArm * sway

  if (time != null) {
    const slope = swellSlope(pose, time, hull)
    const weight = hull.mass * 9.81 * exposure
    surge -= weight * slope.forward
    sway -= weight * slope.across
  }
  return { surge, sway, yaw: moment }
}
