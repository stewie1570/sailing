import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { CanvasTexture, Group, SRGBColorSpace } from 'three'
import { chaseBody } from '../cameraClip'
import { dive, sub } from './expeditionControls'
import { triton } from './expeditionDynamics'
import { formatHeading } from './telemetry'
import { buildTritonHardware } from './tritonHardware'
import { consoleFace } from './tritonView'

const cyan = '#92d9ff'
const white = '#e5edf4'

// One lit face for the scales, switches and readouts. Keep texture uploads
// independent of the moving hardware, which follows the input every frame.
function makeDisplay() {
  const canvas = document.createElement('canvas')
  canvas.width = 1152
  canvas.height = 256
  const ctx = canvas.getContext('2d')!
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = 'bold 24px system-ui'
  function rect(x: number, y: number, w: number, h: number, color: string) {
    ctx.fillStyle = color
    ctx.fillRect(x, y, w, h)
  }
  function label(text: string, x: number, y: number, color = white) {
    ctx.fillStyle = color
    ctx.fillText(text, x, y)
  }
  function button(x: number, y: number, width: number, text: string, on: boolean, color = '#293d4b') {
    rect(x, y, width, 48, on ? '#86d5ae' : '#658299')
    rect(x + 2, y + 2, width - 4, 44, on ? '#117666' : color)
    label(text, x + width / 2, y + 24)
  }
  rect(0, 0, 1152, 256, '#0b1724')
  for (const x of [300, 478]) rect(x, 10, 2, 236, '#495666')
  label('FWD', 246, 24)
  label('REV', 246, 232)
  label('PORT', 44, 128, '#ff9b9b')
  label('STBD', 254, 128, '#86d5ae')
  function socket(x: number) {
    for (const radius of [78, 51]) {
      ctx.beginPath()
      ctx.arc(x, 128, radius, 0, 2 * Math.PI)
      ctx.fillStyle = radius === 78 ? '#131c25' : '#354352'
      ctx.fill()
      ctx.strokeStyle = '#758799'
      ctx.lineWidth = 3
      ctx.stroke()
    }
    rect(x - 77, 127, 154, 2, '#758799')
    rect(x - 1, 51, 2, 154, '#758799')
  }
  socket(150)

  let last = ''
  function update() {
    const depth = sub.depth.toFixed(1), speed = (-sub.down).toFixed(1)
    const level = Math.round(sub.ballast), lift = Math.round(sub.lift * 68), slide = Math.round(sub.slide * 68)
    const heading = dive.headingTarget === null ? 'HOLD HEADING' : 'HDG  ' + formatHeading(dive.headingTarget)
    const target = dive.depthTarget === null ? 'HOLD DEPTH' : 'DEPTH  ' + dive.depthTarget.toFixed(1) + ' m'
    const key = [depth, speed, level, lift, slide, heading, target, dive.ballast].join('/')
    if (last === key) return
    last = key
    rect(490, 0, 662, 256, '#0b1724')
    rect(304, 0, 172, 256, '#0b1724')
    socket(390)
    label('ASCEND', 390, 22)
    label('DESCEND', 390, 232)
    label('◀', 328, 100, '#ff9b9b')
    label('▶', 452, 100, '#86d5ae')
    rect(384 + slide, 122 - lift, 12, 12, cyan)
    label('BALLAST', 571, 25)
    rect(652, 18, 336, 14, '#536473')
    rect(652, 18, 336 * level / triton.variable, 14, '#38bdf8')
    rect(819, 13, 3, 24, white)
    label(level + ' kg', 1062, 25, cyan)
    button(498, 50, 204, 'FLOOD', dive.ballast > 0, '#1d506e')
    button(716, 50, 204, 'HOLD', !dive.ballast)
    button(934, 50, 204, 'BLOW', dive.ballast < 0, '#206354')
    button(498, 112, 313, target, dive.depthTarget !== null)
    button(825, 112, 313, heading, dive.headingTarget !== null)
    label('DEPTH  ' + depth + ' m', 654, 208, cyan)
    label('VERT  ' + speed + ' m/s', 982, 208, cyan)
    map.needsUpdate = true
  }
  return { map, update }
}

export function TritonConsole() {
  const face = useRef<Group>(null)
  const hardware = useMemo(() => buildTritonHardware(), [])
  const display = useMemo(() => makeDisplay(), [])
  const next = useRef(0)
  useEffect(() => () => {
    display.map.dispose()
    hardware.dispose()
  }, [display, hardware])

  // Runs after CameraGuard has placed the local eye inside the dome.
  useFrame(({ camera, clock }) => {
    const panel = face.current
    if (!panel) return
    const body = chaseBody()
    const cabin = body?.cabin
    panel.visible = !!cabin && camera.position.distanceToSquared(body) < 1
    if (!panel.visible || !cabin) return
    panel.matrix.multiplyMatrices(cabin.matrix, consoleFace)
    panel.matrixWorldNeedsUpdate = true
    hardware.update(dive.turn, dive.ahead, dive.up, dive.slide)
    if (clock.elapsedTime >= next.current) {
      display.update()
      next.current = clock.elapsedTime + 0.065
    }
  })

  return <group ref={face} matrixAutoUpdate={false}>
    <mesh>
      <planeGeometry args={[1152, 256]} />
      <meshBasicMaterial map={display.map} toneMapped={false} fog={false} />
    </mesh>
    <primitive object={hardware.joystick} />
    <primitive object={hardware.thrust} />
  </group>
}
