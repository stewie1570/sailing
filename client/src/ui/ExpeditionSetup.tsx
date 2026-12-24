import { Fragment, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { readPads } from '../input/controller'
import {
  assignInput, expeditionActions, profileFor, restoreInputs, type ExpeditionAction, type InputType,
} from '../input/expeditionBindings'
import { captureInput, shortPadName, type Binding, type PadSample } from '../input/gamepad'
import { bindingLabel, DEFAULT_PAD_ID, labelsFor } from '../input/layouts'
import type { ExpeditionKind } from '../scene/boat/vessel'

function keyLabel(code: string) {
  if (code === 'Equal') return '= / +'
  if (code === 'Minus') return '−'
  return code.replace(/^(Key|Digit)/, '').replace(/([a-z])([A-Z])/g, '$1 $2')
}

function padLabel(binding: Binding, pads: PadSample[]) {
  const layout = binding.padId === DEFAULT_PAD_ID ? 'default' : 'custom'
  const name = bindingLabel(binding, labelsFor(layout, pads, binding))
  return pads.length > 1 && layout === 'custom' ? shortPadName(binding.padId) + ' · ' + name : name
}

export function ExpeditionSetup({ kind, onClose }: { kind: ExpeditionKind; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const selectedRef = useRef<HTMLButtonElement>(null)
  const [profile, setProfile] = useState(() => profileFor(kind))
  const [type, setType] = useState<InputType>('key')
  const [listening, listen] = useState<ExpeditionAction | null>(null)
  const [pads, setPads] = useState(readPads)
  const keyboard = type === 'key'
  const rows = expeditionActions[kind]
  // Follow the displayed order across groups and stay on the last row, as on the sailboat.
  const nextAction = listening && (rows[rows.findIndex(row => row.id === listening) + 1]?.id ?? listening)
  const boat = kind === 'eclipse' ? 'Eclipse' : 'Triton'

  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => modal.close()
  }, [])

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'nearest' })
  }, [listening])

  useEffect(() => {
    if (!keyboard || !listening) return
    const capture = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
      event.preventDefault()
      if (event.repeat || !event.code || event.code === 'Unidentified') return
      setProfile(assignInput(kind, listening, 'key', event.code))
      listen(nextAction)
    }
    window.addEventListener('keydown', capture, true)
    return () => window.removeEventListener('keydown', capture, true)
  }, [kind, keyboard, listening, nextAction])

  useEffect(() => {
    if (keyboard) return
    let previous = readPads()
    const timer = setInterval(() => {
      const next = readPads()
      if (next.length !== previous.length || next.some((p, i) => p.id !== previous[i]?.id)) setPads(next)
      if (listening) {
        for (const pad of next) {
          const hit = captureInput(previous.find(p => p.index === pad.index) ?? null, pad)
          if (!hit) continue
          setProfile(assignInput(kind, listening, 'pad', hit))
          listen(nextAction)
          break
        }
      }
      previous = next
    }, listening ? 30 : 400)
    return () => clearInterval(timer)
  }, [kind, keyboard, listening, nextAction])

  return createPortal(
    <dialog ref={dialog} className="controller-modal expedition-settings" aria-labelledby="setup-title"
      onCancel={event => {
        event.preventDefault()
        if (listening) listen(null)
        else onClose()
      }}
      onClick={event => {
        if (event.target !== event.currentTarget) return
        const rect = event.currentTarget.getBoundingClientRect()
        if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) onClose()
      }}>
      <div className="controller-head">
        <h2 id="setup-title">{boat} controls</h2>
        <button className="controller-close" onClick={onClose}>Done</button>
      </div>
      <div className="controller-modes" role="group" aria-label="Input device">
        {(['key', 'pad'] as const).map(input => <button key={input} aria-pressed={input === type}
          className={input === type ? 'active' : ''}
          onClick={() => {
            listen(null)
            if (input === 'pad') setPads(readPads())
            setType(input)
          }}>
          {input === 'key' ? 'Keyboard' : 'Controller'}
        </button>)}
      </div>
      <div className="controller-scroll">
        {!keyboard && <p className="controller-status" role="status">
          {pads.length ? pads.map(p => shortPadName(p.id)).join(' · ') : 'Connect a controller and press a button to wake it.'}
        </p>}
        <p className="controller-help">{kind === 'eclipse'
          ? 'Hold to move each lever. Release to leave it in place. Use All stop for neutral.'
          : 'Release movement controls to center the joystick and thrust lever.'}</p>
        <p className="controller-help">Select a function, then {keyboard ? 'press a key' : 'press a button or move a stick'}.
          {' '}Reusing an input moves it to the new function. Changes save automatically for {boat}.</p>
        <button className="controller-match" onClick={() => {
          listen(null)
          setProfile(restoreInputs(kind, type))
        }}>Restore {keyboard ? 'keyboard' : 'controller'} defaults</button>
        <div className="controller-list">
          {rows.map(({ id, label, group }, i) => {
            const selected = listening === id
            const key = profile.key[id]
            const pad = profile.pad[id]
            const name = keyboard ? key && keyLabel(key) : pad && padLabel(pad, pads)
            return <Fragment key={id}>
              {group !== rows[i - 1]?.group && <div className="controller-group">{group}</div>}
              <div className={'controller-row' + (selected ? ' selected' : '')}>
                <button ref={selected ? selectedRef : undefined} className="controller-pick"
                  aria-pressed={selected} onClick={() => listen(selected ? null : id)}>
                  {label}
                  <span className="controller-bind" aria-live="polite">
                    {selected ? (keyboard ? 'Press a key…' : 'Press a button or move a stick…') : name || 'Unassigned'}
                  </span>
                </button>
                {name && <button className="controller-clear" aria-label={'Clear ' + label} onClick={() => {
                  listen(null)
                  setProfile(assignInput(kind, id, type))
                }}>Clear</button>}
              </div>
            </Fragment>
          })}
        </div>
      </div>
    </dialog>, document.body,
  )
}
