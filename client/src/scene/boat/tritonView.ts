import { MathUtils, Vector3, Matrix4 } from 'three'

export const bubbleRadii = new Vector3(1.2, 1.15, 1.59)
export const bubbleCenter = new Vector3(0, -0.25, 0.68)
export const bubble = new Matrix4().makeScale(...bubbleRadii.toArray()).setPosition(bubbleCenter)

// Eye inside the single-sided dome. Its exterior is culled from within,
// leaving the metal seal, console and skid rails in view.
export const TRITON_EYE = new Vector3(0, 0.12, 0.42)

export function tritonCockpit(distance: number, minimum: number, seated: boolean) {
  return distance <= minimum + (seated ? 0.28 : 0.04)
}

export function diveLightPower(depth: number) {
  return MathUtils.smoothstep(depth, 0.1, 1)
}
