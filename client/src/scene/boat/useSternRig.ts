import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { TenderVisual } from '../../net/protocol'
import { useHullWake } from '../hullWake'
import { useRunningLights } from '../navigationLights'
import { DROP_DISTANCE } from './cradle'
import { buildTriton, expeditionLights } from './expeditionGeometry'
import { diveHeight } from './physics'

const pivot = new THREE.Vector3(-5, 9, -77)
const bed = new THREE.Vector3(0, 7.8, -70)
const parkedAngle = Math.atan2(bed.z - pivot.z, bed.x - pivot.x)
const parkedSpan = Math.hypot(bed.x - pivot.x, bed.z - pivot.z)
const up = new THREE.Vector3(0, 1, 0)
const { smoothstep, lerp } = THREE.MathUtils

/** One reversible path. First lift clear of the rails, slew and extend the boom,
 * then pay out cable. The last part puts the empty hook back over the cradle. */
export function slingPosition(out: THREE.Vector3, water: THREE.Vector3, travel: number) {
  const slew = smoothstep(travel, 0.2, 0.53)
  const angle = lerp(parkedAngle, Math.atan2(water.z - pivot.z, water.x - pivot.x), slew)
  const span = lerp(parkedSpan, Math.hypot(water.x - pivot.x, water.z - pivot.z), slew)
  const raised = lerp(bed.y, 10.5, smoothstep(travel, 0, 0.2))
  return out.set(pivot.x + span * Math.cos(angle), lerp(raised, water.y, smoothstep(travel, 0.53, 0.8)),
    pivot.z + span * Math.sin(angle))
}

// The two telescoping sections, sheave, fall and two slings share one draw.
function makeRig() {
  const hull = buildTriton()
  hull.frustumCulled = true
  const boom = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial(), 6)
  const base = new THREE.Group()
  base.matrixAutoUpdate = false
  base.add(boom)
  const group = new THREE.Group()
  group.add(base, hull)
  const transform = new THREE.Object3D()
  const direction = new THREE.Vector3()
  const load = new THREE.Vector3(), water = new THREE.Vector3(), head = new THREE.Vector3()
  const joint = new THREE.Vector3(), hook = new THREE.Vector3(), foot = new THREE.Vector3()
  const orientation = new THREE.Quaternion(), yaw = new THREE.Quaternion()
  const rotation = new THREE.Euler()
  for (const [i, color] of [0xf1f6f8, 0x7993a4, 0xf2ad25, 0x24323a, 0xf6b429, 0xf6b429].entries()) {
    boom.setColorAt(i, new THREE.Color(color))
  }
  function segment(i: number, a: THREE.Vector3, b: THREE.Vector3, width: number) {
    direction.subVectors(b, a)
    transform.position.lerpVectors(a, b, 0.5)
    transform.scale.set(width, direction.length(), width)
    transform.quaternion.setFromUnitVectors(up, direction.normalize())
    transform.updateMatrix()
    boom.setMatrixAt(i, transform.matrix)
  }

  let last = -1
  function update(deck: THREE.Group, shipYaw: number, t: TenderVisual | undefined, time: number) {
    const travel = t?.travel ?? 0
    base.matrix.copy(deck.matrixWorld)
    base.matrixWorldNeedsUpdate = true
    // Static poses only need the yacht transform. Convert the actual water
    // endpoint to local coordinates during a lift, including swell and roll.
    water.set(0, 0, -DROP_DISTANCE)
    if (t && travel < 1) {
      deck.worldToLocal(water.set(t.x, diveHeight(t.x, t.z, time, t.depth) - t.sink, t.z))
    }
    const turn = t ? Math.atan2(Math.sin(t.yaw - shipYaw), Math.cos(t.yaw - shipYaw)) : 0
    // The launch heading is a half turn. Keep rounding in remote poses from
    // changing the direction of that turn halfway through the swing.
    const twist = (Math.abs(turn) > Math.PI - 0.001 ? Math.PI : turn) * smoothstep(travel, 0.2, 0.53)
    if (t && travel === 1) {
      hull.position.set(t.x, diveHeight(t.x, t.z, time, t.depth) - t.sink, t.z)
      hull.rotation.set(t.pitch, t.yaw, t.roll, 'YXZ')
    } else {
      slingPosition(load, water, travel)
      hull.position.copy(load).applyMatrix4(deck.matrixWorld)
      deck.getWorldQuaternion(hull.quaternion).multiply(yaw.setFromAxisAngle(up, twist))
      if (t) {
        orientation.setFromEuler(rotation.set(t.pitch, t.yaw, t.roll, 'YXZ'))
        hull.quaternion.slerp(orientation, smoothstep(travel, 0.53, 0.8))
      }
    }
    hull.updateWorldMatrix(true, false)
    if (travel === last && (travel === 0 || travel === 1)) return
    last = travel
    const retract = smoothstep(travel, 0.8, 0.89)
    const reach = Math.min(travel, 0.53) * (1 - smoothstep(travel, 0.89, 1))
    slingPosition(head, water, reach)
    head.y = 14.3
    joint.lerpVectors(pivot, head, 0.49)
    segment(0, pivot, joint, 0.64)
    segment(1, joint, head, 0.44)
    joint.copy(head).y -= 0.65
    segment(2, head, joint, 0.68)
    hook.copy(head).y = lerp(load.y + 2.5, 13.1, retract)
    segment(3, joint, hook, 0.085)
    boom.count = retract === 1 ? 4 : 6
    if (retract < 1) {
      for (const side of [-1, 1]) {
        foot.set(side * 1.4, -0.1, 0).applyAxisAngle(up, twist).add(load).lerp(hook, retract)
        segment(side < 0 ? 4 : 5, hook, foot, 0.09)
      }
    }
    boom.instanceMatrix.needsUpdate = true
    boom.computeBoundingSphere()
  }
  function setVisible(visible: boolean) { group.visible = visible }
  function dispose() {
    hull.geometry.dispose()
    hull.material.dispose()
    boom.dispose()
    boom.geometry.dispose()
    boom.material.dispose()
  }
  return { hull, group, update, setVisible, dispose }
}

export function useSternRig() {
  const rig = useMemo(() => makeRig(), [])
  const wake = useHullWake('triton')
  const lights = useRunningLights(rig.hull, expeditionLights.triton)
  useEffect(() => () => rig.dispose(), [rig])
  function update(deck: THREE.Group | null, yaw: number, tender: TenderVisual | undefined, time: number) {
    rig.setVisible(!!deck)
    const afloat = !!deck && tender?.travel === 1 && !tender.sink
    lights(afloat && !tender.depth ? 'power' : 'off')
    if (afloat) wake.update(tender, time, tender.depth > 0.45)
    else wake.hide()
    if (deck) rig.update(deck, yaw, tender, time)
  }
  return { hull: rig.hull, group: rig.group, update }
}
