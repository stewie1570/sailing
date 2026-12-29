import { useState } from 'react'
import {
  applyLayout, bindAction, clearBinding, followConnectedController, getController, restoreDefaultLayout,
  setActiveThrottles, setConnectedPads, useController,
} from '../input/controller'
import { actionsFor, sameBinding, scopeOf, type ActionId, type Binding, type PadSample } from '../input/gamepad'
import { detectedLayout, f310HardwareNote, LAYOUTS, layoutName, type LayoutChoice, type LayoutId } from '../input/layouts'
import { assignInput, profileActions, profileFor, restoreInputs, type ProfileKind } from '../input/vesselProfiles'
import { bindWheelKey, restoreWheelKeys, wheelKeys, type WheelKind } from '../input/wheelKeys'
import type { HelmMode } from '../scene/boat/helm'
import type { VesselKind } from '../scene/boat/vessel'
import { AssignmentDialog } from './AssignmentDialog'
import { HelmTabs } from './HelmTabs'

function otherModeUse(id: ActionId, binding: Binding | undefined, mode: HelmMode) {
  if (!binding || scopeOf(id) !== mode) return null
  const other: HelmMode = mode === 'engine' ? 'sailing' : 'engine'
  const bucket = getController().bindings[other]
  for (const action of actionsFor(other)) {
    if (scopeOf(action.id) !== other) continue
    const existing = bucket[action.id]
    if (existing && sameBinding(existing, binding)) {
      return `${other === 'engine' ? 'Engine' : 'Sailing'}: ${action.label}`
    }
  }
  return null
}

function layoutHelp(layout: LayoutChoice, detected: LayoutId | null, active: boolean) {
  const levers = active ? ' Active throttles are on.' : ''
  if (layout === 'custom') {
    return 'These assignments are yours. Pick Default or a controller above to replace them, including active throttles.'
  }
  if (layout === 'default') {
    const who = detected ? `${layoutName(detected)} is connected. ` : ''
    return `${who}Default uses the standard positions, so the same physical control does the same thing on an Xbox, PlayStation, Nintendo, or other standard pad.${levers} Change a row and your assignments stay.`
  }
  if (layout === 'auto') {
    if (!detected) return 'Plug in a standard controller and it uses that layout, with active throttles. Or pick one above.'
    return `${layoutName(detected)} defaults follow the connected controller.${levers} Change a row and your assignments stay.`
  }
  if (detected && detected !== layout) {
    return `${layoutName(layout)} defaults are selected.${levers} The connected controller looks like ${layoutName(detected)}.`
  }
  return `${layoutName(layout)} defaults.${levers} Change a row and your assignments stay.`
}

function ControllerLayouts({ pads }: { pads: PadSample[] }) {
  const { layout, activeThrottles } = useController()
  const detected = detectedLayout(pads)
  const pressed = layout === 'auto' ? detected : layout
  const hardware = f310HardwareNote(pads)
  return <>
    <p className="controller-kicker">Default layout</p>
    <div className="controller-modes controller-layouts" role="group" aria-label="Default layout">
      <button
        type="button"
        className={layout === 'default' ? 'active controller-default' : 'controller-default'}
        aria-pressed={layout === 'default'}
        onClick={() => restoreDefaultLayout()}
      >
        Default
      </button>
      {LAYOUTS.map((item) => (
        <button
          key={item.id}
          type="button"
          className={pressed === item.id ? 'active' : ''}
          aria-pressed={pressed === item.id}
          onClick={() => applyLayout(item.id)}
        >
          {item.name}
        </button>
      ))}
    </div>
    <p className="controller-help">{layoutHelp(layout, detected, activeThrottles)}</p>
    {hardware && <p className="controller-help">{hardware}</p>}
    {layout !== 'auto' && layout !== 'default' && detected && (
      <button type="button" className="controller-match" onClick={() => followConnectedController()}>
        {layout === 'custom'
          ? `Replace with the connected ${layoutName(detected)}`
          : `Follow the connected ${layoutName(detected)}`}
      </button>
    )}
  </>
}

function ActiveThrottles({ motor = false }: { motor?: boolean }) {
  const { activeThrottles } = useController()
  return <label className="controller-active">
    <input type="checkbox" checked={activeThrottles} onChange={event => setActiveThrottles(event.target.checked)} />
    <span><span className="controller-active-name">{motor ? 'Active throttle and steering' : 'Active throttles'}</span>
      <span className="controller-help">{motor
        ? activeThrottles
          ? 'Throttle and steering follow the sticks. Release both to return to neutral and steer straight.'
          : 'Sticks adjust throttle and steering. Release them to hold both settings.'
        : activeThrottles
          ? 'Stick position sets the lever. Center the stick to stop.'
          : 'Sticks move the levers. Release a stick to leave its lever in place.'}</span>
    </span>
  </label>
}

const titles: Record<VesselKind, string> = {
  sail: 'Sailboat controls', motor: 'Motorboat controls', ferry: 'Ferry controls',
  eclipse: 'Eclipse controls', triton: 'Triton controls',
}

function ProfileSetup({ kind, onClose }: { kind: ProfileKind; onClose: () => void }) {
  const [profile, setProfile] = useState(() => profileFor(kind))
  return <AssignmentDialog title={titles[kind]} onClose={onClose}
    rows={profileActions[kind].map(row => ({ ...row, code: profile.key[row.id], binding: profile.pad[row.id] }))}
    onKey={(id, code) => setProfile(assignInput(kind, id, 'key', code))}
    onPad={(id, binding) => setProfile(assignInput(kind, id, 'pad', binding))}
    settings={() => <>
      {kind === 'ferry' && <ActiveThrottles />}
      {kind !== 'ferry' && <p className="controller-help">{kind === 'eclipse'
        ? 'Hold to move each lever. Release to leave it in place. Use All stop for neutral.'
        : 'Release movement controls to center both joysticks.'}</p>}
      <button className="controller-match" onClick={() => setProfile(restoreInputs(kind, 'key'))}>Restore keyboard defaults</button>
      <button className="controller-match" onClick={() => setProfile(restoreInputs(kind, 'pad'))}>Restore controller defaults</button>
    </>}
  />
}

function WheelSetup({ kind, onClose }: { kind: WheelKind; onClose: () => void }) {
  const { bindings, helmMode, layout } = useController()
  const single = kind === 'motor'
  const mode = single ? 'engine' : helmMode
  const [keys, setKeys] = useState(() => wheelKeys(kind))
  const rows = actionsFor(mode, single).map(action => {
    const binding = bindings[scopeOf(action.id)][action.id]
    const label = single ? action.label.replace('Starboard throttle', 'Throttle').replace('Rudder', 'Steer') : action.label
    return { ...action, label, code: keys[action.id], binding, padNote: single ? null : otherModeUse(action.id, binding, mode) }
  })
  return <AssignmentDialog title={titles[kind]} rows={rows} layout={layout} onClose={onClose}
    mode={single ? undefined : mode}
    onPads={setConnectedPads}
    onKey={(id, code) => setKeys(bindWheelKey(kind, id, code))}
    onPad={(id, binding) => binding ? bindAction(id, binding) : clearBinding(id)}
    settings={pads => <>
      {!single && <HelmTabs mode={mode} setup />}
      {single && <p className="controller-help">Controller bindings are shared with the sailboat’s wheel and starboard engine.</p>}
      <details className="controller-presets"><summary>Controller layout · {layout === 'default' ? 'Default' : layout}</summary>
        <ControllerLayouts pads={pads} />
      </details>
      {mode === 'engine' && <ActiveThrottles motor={single} />}
      <button className="controller-match" onClick={() => setKeys(restoreWheelKeys(kind))}>Restore keyboard defaults</button>
    </>}
  />
}

export function ControllerSetup({ kind, onClose }: { kind: VesselKind; onClose: () => void }) {
  return kind === 'sail' || kind === 'motor'
    ? <WheelSetup kind={kind} onClose={onClose} />
    : <ProfileSetup kind={kind} onClose={onClose} />
}
