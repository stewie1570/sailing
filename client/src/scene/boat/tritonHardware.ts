import { addCylinderBetween as tube, type Geo, type RGB, toMesh } from './meshParts'

const rubber: RGB = [0.04, 0.065, 0.095]
const steel: RGB = [0.64, 0.75, 0.86]
const amber: RGB = [1, 0.43, 0.04]
const blue: RGB = [0.18, 0.72, 1]

/** Millimetres from each pivot along the panel normal. Keep the boots,
 * shafts and grips together so each articulated part takes one draw. */
export function buildTritonHardware() {
  const ends = { sides: 12, capped: true }
  function shaft(g: Geo, start: number, end: number, r: number, color: RGB) {
    tube(g, 0, 0, start, 0, 0, end, r, color, ends)
  }
  function makeStick(name: string, accent: RGB) {
    const stick: Geo = { pos: [], col: [], idx: [] }
    // Ribbed gaiter, exposed shaft, palm grip and thumb switch.
    for (let i = 0; i < 3; i++) shaft(stick, i * 7, i * 7 + 7, 32 - 6 * i, rubber)
    shaft(stick, 21, 82, 10, steel)
    shaft(stick, 76, 84, 24, accent)
    shaft(stick, 84, 125, 23, rubber)
    shaft(stick, 124, 134, 28, steel)
    shaft(stick, 134, 138, 24, rubber)
    shaft(stick, 138, 142, 13, accent)
    return toMesh(stick, name)
  }
  const joystick = makeStick('Triton joystick', amber)
  const thrust = makeStick('Triton lift and slide joystick', blue)
  for (const mesh of [joystick, thrust]) mesh.material.emissive.setHex(0x192532)
  joystick.position.set(-426, -14, 2)
  thrust.position.set(-186, -14, 2)

  function update(turn: number, ahead: number, up: number, slide = 0) {
    // Rake both handles slightly forward so their stems show at neutral.
    const travel = 0.47 / Math.max(1, Math.hypot(turn, ahead))
    joystick.rotation.set(-0.26 - ahead * travel, turn * travel, 0, 'YXZ')
    const tilt = 0.47 / Math.max(1, Math.hypot(slide, up))
    thrust.rotation.set(-0.26 - up * tilt, slide * tilt, 0, 'YXZ')
  }
  function dispose() {
    for (const mesh of [joystick, thrust]) {
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  }
  return { joystick, thrust, update, dispose }
}
