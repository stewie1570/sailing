import { addCylinderBetween as tube, type Geo, type RGB, toMesh } from './meshParts'

const rubber: RGB = [0.04, 0.065, 0.095]
const steel: RGB = [0.64, 0.75, 0.86]
const amber: RGB = [1, 0.43, 0.04]
const blue: RGB = [0.18, 0.72, 1]

/** Millimetres from each pivot along the panel normal. Keep the boots,
 * shafts and grips together so each articulated part takes one draw. */
export function buildTritonHardware() {
  const stick: Geo = { pos: [], col: [], idx: [] }
  const lever: Geo = { pos: [], col: [], idx: [] }
  const ends = { sides: 12, capped: true }
  function shaft(g: Geo, start: number, end: number, r: number, color: RGB) {
    tube(g, 0, 0, start, 0, 0, end, r, color, ends)
  }
  // Ribbed gaiter, exposed shaft, palm grip and thumb switch.
  for (let i = 0; i < 3; i++) shaft(stick, i * 7, i * 7 + 7, 32 - 6 * i, rubber)
  shaft(stick, 21, 82, 10, steel)
  shaft(stick, 76, 84, 24, amber)
  shaft(stick, 84, 125, 23, rubber)
  shaft(stick, 124, 134, 28, steel)
  shaft(stick, 134, 138, 24, rubber)
  shaft(stick, 138, 142, 13, amber)

  // A single-axis lever with a crosswise grip and bright end caps.
  tube(lever, -26, 0, 0, 26, 0, 0, 17, rubber, ends)
  shaft(lever, 0, 105, 11, steel)
  tube(lever, -42, 0, 106, 42, 0, 106, 18, rubber, ends)
  for (const side of [-1, 1]) {
    tube(lever, side * 37, 0, 106, side * 44, 0, 106, 19, blue, ends)
  }
  const joystick = toMesh(stick, 'Triton joystick')
  const thrust = toMesh(lever, 'Triton vertical thrust')
  for (const mesh of [joystick, thrust]) mesh.material.emissive.setHex(0x192532)
  joystick.position.set(-426, -14, 2)
  thrust.position.set(-186, -12, 2)

  function update(turn: number, ahead: number, up: number) {
    // Rake both handles slightly forward so their stems show at neutral.
    const travel = 0.47 / Math.max(1, Math.hypot(turn, ahead))
    joystick.rotation.set(-0.26 - ahead * travel, turn * travel, 0, 'YXZ')
    thrust.rotation.x = -0.28 - up * 0.68
  }
  function dispose() {
    for (const mesh of [joystick, thrust]) {
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  }
  return { joystick, thrust, update, dispose }
}
