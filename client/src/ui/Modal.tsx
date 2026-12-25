import { useEffect, useId, useRef, type KeyboardEventHandler, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export function Modal({ title, onClose, onCancel, onKeyDown, children }: {
  title: string
  onClose: () => void
  onCancel: () => void
  onKeyDown: KeyboardEventHandler<HTMLDialogElement>
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const native = typeof HTMLDialogElement !== 'undefined' && typeof HTMLDialogElement.prototype.showModal === 'function'
  useEffect(() => {
    const dialog = ref.current!
    if (native) {
      dialog.showModal()
      return () => dialog.close()
    }
    const opener = document.activeElement
    dialog.querySelector('button')?.focus()
    return () => { if (opener instanceof HTMLElement) opener.focus() }
  }, [native])

  const dialog = <dialog ref={ref} open={native ? undefined : true} role="dialog" aria-modal="true"
    className="controller-modal" aria-labelledby={titleId}
    onKeyDown={event => {
      if (!native && event.key === 'Escape') {
        event.preventDefault()
        onCancel()
        return
      }
      if (!native && event.key === 'Tab') {
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button, input, summary'))
          .filter(item => item.offsetWidth > 0)
        const first = items[0], last = items[items.length - 1]
        if (event.target === (event.shiftKey ? first : last)) {
          event.preventDefault()
          const next = event.shiftKey ? last : first
          next?.focus()
        }
      }
      onKeyDown(event)
    }}
    onCancel={event => { event.preventDefault(); onCancel() }}
    onClick={event => {
      if (event.target !== event.currentTarget) return
      const rect = event.currentTarget.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) onClose()
    }}>
    <div className="controller-head">
      <h2 id={titleId}>{title}</h2>
      <button className="controller-close" onClick={onClose}>Done</button>
    </div>
    <div className="controller-scroll">{children}</div>
  </dialog>
  return createPortal(native ? dialog : <div className="controller-overlay"
    onClick={event => { if (event.target === event.currentTarget) onClose() }}>{dialog}</div>, document.body)
}
