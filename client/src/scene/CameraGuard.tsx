import { addAfterEffect, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { cameraGround, solidsNear } from './boat/collision'
import { overFerryDeck, worldToShip } from './boat/ferryBridge'
import { TRITON_EYE, tritonCockpit } from './boat/tritonView'
import { rotateYaw } from './boat/physics'
import { publishWheel, wheelScreen, wheelWorld } from './boat/telemetry'
import { cockpitDirection, cockpitOffset, facingForward, sailHelmPitch } from './cameraDrive'
import {
  anchoredViewBlocked,
  cameraInsideVessel,
  cameraNear,
  cargoBoxes,
  chaseBody,
  motorHelmView,
  resolveChaseCamera,
} from './cameraClip'
import { getChallenge } from './challenge'

const hub = new THREE.Vector3()
const rim = new THREE.Vector3()
const toHub = new THREE.Vector3()
const camDir = new THREE.Vector3()

type Orbit = {
  enabled?: boolean
  minDistance: number
  target: THREE.Vector3
}

/**
 * Runs before the chase and the orbit. Both of those read the camera, and
 * they have to see the aim the sailor set. drei's OrbitControls updates at
 * priority -1, and a drag calls that update between frames. The picture is
 * put back to the aim after the render, and again here if a frame still
 * starts on the picture. A positive priority would turn rendering off.
 */
const RESTORE = -2

/**
 * Keeps the picture outside the hull, the cargo and the harbour solids, and
 * closes the near plane when the lens gets close to one of them. Mounted
 * after the orbit so it sees this frame's aim. The wheel slider is projected
 * from that same picture, or it would sit on the aim rather than the view.
 */
export function CameraGuard() {
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls)
  const aim = useRef(new THREE.Vector3())
  const target = useRef(new THREE.Vector3())
  const shown = useRef(new THREE.Vector3())
  const tracking = useRef(false)
  const seated = useRef(false)

  useFrame(() => {
    const orbit = readOrbit(controls)
    if (!orbit || orbit.enabled === false || !tracking.current) return
    // Already back on the aim, or a look-at landed since the picture was drawn.
    if (camera.position.distanceToSquared(shown.current) > 1e-4) return
    camera.position.copy(aim.current)
  }, RESTORE)

  // The render has already used the pushed picture. Put the aim back so a
  // drag or the next orbit reads the distance the sailor chose, not the
  // distance the hull pushed the lens out to.
  useEffect(() => {
    return addAfterEffect(() => {
      if (!tracking.current) return
      if (camera.position.distanceToSquared(shown.current) > 1e-4) return
      camera.position.copy(aim.current)
    })
  }, [camera])

  useFrame((state) => {
    const orbit = readOrbit(controls)
    if (!orbit || orbit.enabled === false) {
      tracking.current = false
      return
    }
    const body = chaseBody()
    if (!body) {
      tracking.current = false
      return
    }

    aim.current.copy(camera.position)
    const distance = aim.current.distanceTo(orbit.target)
    const cabin = body.cabin
    const inBubble = cabin && tritonCockpit(distance, orbit.minDistance, seated.current)
    const station = inBubble ? cabin : body.bridge
    if (station) {
      if (inBubble && !seated.current) {
        // Snap forward even when the zoom started beside the boat.
        cockpitOffset(aim.current, distance, station.orbitYaw, -0.14).add(orbit.target)
      }
      seated.current = true
      camera.position.copy(body.bridge?.eye ?? TRITON_EYE).applyMatrix4(station.matrix)
      cockpitDirection(camDir.subVectors(aim.current, orbit.target), station.orbitYaw, station.matrix)
      target.current.copy(camera.position).add(camDir)
    } else {
      seated.current = false
      target.current.copy(orbit.target)
    }
    const around = solidsNear(body.world, camera.position.x, camera.position.z)
    const challenge = getChallenge()
    const cargo = cargoBoxes({
      kind: challenge.cargo === 'deck' ? body.kind : challenge.kind,
      cargo: challenge.cargo,
      dock: challenge.dockCargo,
      pose: { x: body.x, z: body.z, yaw: body.yaw, y: body.y },
    })
    const boxes = cargo.length === 0 ? around.boxes : around.boxes.concat(cargo)
    const local = worldToShip(body, body.y, camera.position.x, camera.position.y, camera.position.z)
    const helm = body.kind === 'motor' && wheelWorld.on && motorHelmView(local, wheelWorld.hy - body.y)
    if (helm) {
      const { x: dx, z: dz } = rotateYaw(helm.x, 0, body.yaw)
      camera.position.set(camera.position.x + dx, body.y + helm.eye, camera.position.z + dz)
      target.current.set(body.x + dx, body.y + helm.look, body.z + dz)
    }
    // Allow the open space over the motorboat seat and the approach to the ferry chair.
    const allowInsideHull = seated.current || !!helm || (body.kind === 'ferry' && overFerryDeck(local.x, local.y, local.z))
    // The cabin and the bridge ride inside the driven hull. The motorboat
    // helm stays on the guard, so the near plane closes before the seat
    // and the T-top.
    const insideVessel = cameraInsideVessel(seated.current)
    const resolved = resolveChaseCamera({
      camera: camera.position,
      target: target.current,
      hull: body,
      anchored: body.anchored,
      allowInsideHull,
      insideVessel,
      boxes,
      discs: around.discs,
      groundAt: (x, z) => cameraGround(body.world, x, z),
    })
    if (!insideVessel && body.kind === 'triton') {
      const floor = cameraGround(body.world, resolved.x, resolved.z)
      resolved.y = Math.max(resolved.y, floor + 0.45)
      resolved.clearance = Math.min(resolved.clearance, resolved.y - floor)
    }
    // The chase camera can meet the yacht while the look target is still clear.
    // Leaving that blocked aim in place holds the picture on the hull while the
    // sub keeps closing. Keep the cleared position as the aim the next frame carries.
    if (!insideVessel && body.kind === 'triton' && body.anchored
      && anchoredViewBlocked(body.anchored, aim.current, target.current)) {
      aim.current.set(resolved.x, resolved.y, resolved.z)
    }
    camera.position.set(resolved.x, resolved.y, resolved.z)
    camera.lookAt(target.current)
    if (body.kind === 'sail') {
      // Pitch only the rendered view. Both the phone and desktop keep their
      // own orbit pivot and zoom limit, even if the guard moved the lens.
      const zoomOut = aim.current.distanceTo(orbit.target) - orbit.minDistance
      camera.rotateX(sailHelmPitch(camera.getWorldDirection(camDir), body.yaw, zoomOut))
    }
    shown.current.copy(camera.position)
    tracking.current = true

    const persp = camera as THREE.PerspectiveCamera
    if (persp.isPerspectiveCamera) {
      // The open bridge has nearly a metre to its nearest rail. Give the
      // depth buffer more precision than the close bubble cockpit allows.
      const next = cameraNear(body.bridge ? 0.85 : seated.current ? 0 : resolved.clearance)
      if (Math.abs(persp.near - next) > 0.02) {
        persp.near = next
        persp.updateProjectionMatrix()
      }
    }
    projectWheel(camera, state.size, body.yaw)
  })

  return null
}

function readOrbit(controls: unknown): Orbit | null {
  if (!controls || typeof controls !== 'object') return null
  const orbit = controls as { enabled?: boolean; target?: THREE.Vector3 }
  if (!orbit.target) return null
  return orbit as Orbit
}

function projectWheel(
  camera: THREE.Camera,
  rect: { left: number; top: number; width: number; height: number },
  yaw: number,
) {
  if (!wheelWorld.on || !facingForward(camera.getWorldDirection(camDir), yaw)) {
    if (wheelScreen.facingForward) publishWheel(0, 0, 0, false)
    return
  }
  hub.set(wheelWorld.hx, wheelWorld.hy, wheelWorld.hz)
  rim.set(wheelWorld.rx, wheelWorld.ry, wheelWorld.rz)
  toHub.copy(hub).sub(camera.position)
  const ahead = toHub.dot(camDir) > 0.2
  hub.project(camera)
  rim.project(camera)
  const sx = rect.left + (hub.x * 0.5 + 0.5) * rect.width
  const sy = rect.top + (-hub.y * 0.5 + 0.5) * rect.height
  const rsx = rect.left + (rim.x * 0.5 + 0.5) * rect.width
  const rsy = rect.top + (-rim.y * 0.5 + 0.5) * rect.height
  publishWheel(sx, sy, Math.hypot(rsx - sx, rsy - sy), ahead, true)
}
