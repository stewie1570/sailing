import { Fragment, useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { Modal } from './Modal'
import { readPads } from '../input/controller'
import { captureInput, samePads, shortPadName, type Binding, type PadSample } from '../input/gamepad'
import { bindingLabel, DEFAULT_PAD_ID, labelsFor, type LayoutChoice } from '../input/layouts'
import type { InputType } from '../input/vesselProfiles'

interface Assignment<Id extends string> {
  id: Id
  group: string
  label: string
  code?: string
  binding?: Binding
  padNote?: string | null
}

interface DialogProps<Id extends string> {
  mode?: 'engine' | 'sailing'
  title: string
  rows: readonly Assignment<Id>[]
  layout?: LayoutChoice
  settings?: (pads: PadSample[]) => ReactNode
  onPads?: (pads: PadSample[]) => void
  onKey: (id: Id, code?: string) => void
  onPad: (id: Id, binding?: Binding) => void
  onClose: () => void
}

function keyLabel(code: string) {
  if (code === 'Equal') return '= / +'
  if (code === 'Minus') return '−'
  return code.replace(/^(Key|Digit)/, '').replace(/([a-z])([A-Z])/g, '$1 $2')
}

function padLabel(binding: Binding, pads: PadSample[], layout: LayoutChoice) {
  const name = bindingLabel(binding, labelsFor(layout, pads, binding))
  return pads.length > 1 && !binding.padId.startsWith('preset:') ? shortPadName(binding.padId) + ' · ' + name : name
}

export function AssignmentDialog<Id extends string>({ title, rows, mode, layout, settings, onPads, onKey, onPad, onClose }: DialogProps<Id>) {
  const pick = useRef<HTMLButtonElement>(null)
  const [selection, select] = useState<{ id: Id; device: InputType } | null>(null)
  const [pads, setPads] = useState(readPads)
  const advance = () => {
    if (!selection) return
    const next = rows[rows.findIndex(row => row.id === selection.id) + 1]
    if (next) select({ ...selection, id: next.id })
  }

  useEffect(() => {
    pick.current?.focus({ preventScroll: true })
    pick.current?.scrollIntoView({ block: 'nearest' })
  }, [selection])

  useEffect(() => { onPads?.(pads) }, [onPads, pads])
  const capture = useEffectEvent((previous: PadSample[], next: PadSample[]) => {
    if (selection?.device !== 'pad') return
    for (const pad of next) {
      const hit = captureInput(previous.find(p => p.index === pad.index) ?? null, pad)
      if (hit) {
        onPad(selection.id, hit)
        advance()
        return
      }
    }
  })
  const report = useEffectEvent((next: PadSample[]) => {
    if (!samePads(pads, next)) setPads(next)
  })
  const capturingPad = selection?.device === 'pad'
  useEffect(() => {
    let previous = readPads()
    const timer = setInterval(() => {
      const next = readPads()
      report(next)
      capture(previous, next)
      previous = next
    }, capturingPad ? 30 : 400)
    return () => clearInterval(timer)
  }, [capturingPad])

  return <Modal title={title} onClose={onClose} onCancel={() => selection ? select(null) : onClose()}
    onKeyDown={event => {
      if (event.key === 'Tab') select(null)
      if (selection?.device !== 'key' || event.key === 'Escape' || event.key === 'Tab'
        || event.altKey || event.ctrlKey || event.metaKey) return
      event.preventDefault()
      if (event.repeat || !event.code || event.code === 'Unidentified') return
      onKey(selection.id, event.code)
      advance()
    }}>
    <p className="controller-status" role="status">
      {pads.length ? pads.map(p => shortPadName(p.id)).join(' · ') : 'Connect a controller and press a button to wake it.'}
    </p>
    <div className="controller-settings" onFocus={() => select(null)} onPointerDown={() => select(null)}>{settings?.(pads)}</div>
    <p className="controller-help">Choose a keyboard or controller binding. Press Esc to cancel.</p>
    <div role={mode ? 'tabpanel' : undefined} id={mode && 'setup-panel-' + mode} aria-labelledby={mode && 'setup-tab-' + mode}>
      {rows.map(({ id, group, label, code, binding, padNote }, i) => <Fragment key={id}>
        {group !== rows[i - 1]?.group && <h3 className="controller-group">{group}</h3>}
        <fieldset className="assignment-row">
          <legend>{label}</legend>
          {(['key', 'pad'] as const).map(device => {
            const selected = selection?.id === id && selection.device === device
            const deviceName = device === 'key' ? 'Keyboard' : 'Controller'
            const name = device === 'key' ? code && keyLabel(code)
              : binding && padLabel(binding, pads, layout ?? (binding.padId === DEFAULT_PAD_ID ? 'default' : 'custom'))
            return <div key={device} className="assignment-cell">
              <button ref={selected ? pick : undefined} className="controller-pick"
                aria-label={deviceName + ' · ' + group + ' · ' + label + ' · ' + (name ?? 'Unassigned')}
                aria-pressed={selected} onClick={() => select(selected ? null : { id, device })}>
                {deviceName}
                <span className="controller-bind">{selected ? (device === 'key' ? 'Press a key…' : 'Press a button or move a stick…') : name ?? 'Unassigned'}</span>
                {device === 'pad' && padNote && <span className="controller-bind">{padNote}</span>}
              </button>
              {name && <button className="controller-clear" aria-label={'Clear ' + deviceName + ' · ' + group + ' · ' + label}
                onClick={() => {
                  select(null)
                  if (device === 'key') onKey(id)
                  else onPad(id)
                }}>Clear</button>}
            </div>
          })}
        </fieldset>
      </Fragment>)}
    </div>
  </Modal>
}
