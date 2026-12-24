import { eclipseShape, tritonShape } from './expeditionGeometry'
import { boatShape, type BoatShape } from './geometry'
import { motorShape } from './motorGeometry'
import { ferryShape } from './ferryGeometry'
import { vesselKind, type VesselKind } from './vessel'

/** Static outline for a hull. Remote boats are tested with this, not resimulated. */
export function hullShape(kind: VesselKind | string | undefined): BoatShape {
  if (kind === 'eclipse') return eclipseShape
  if (kind === 'triton') return tritonShape
  if (kind === 'motor') return motorShape()
  return vesselKind(kind) === 'ferry' ? ferryShape() : boatShape()
}
