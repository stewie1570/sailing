import { useEffect, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { setHelmMode, useController, useControllerLoop } from '../input/controller'
import { toggleHeadingHold, useHelm, useHelmKeyboard } from '../scene/boat/helm'
import { enginesRunning, formatHeading, telemetry } from '../scene/boat/telemetry'
import { subscribeRenderFrame } from '../scene/framePacing'
import { ExpeditionPanel } from './ExpeditionPanel'
import { expedition, useVessel } from '../scene/boat/vessel'
import { ControllerSetup } from './ControllerSetup'
import { PodPanel } from './PodPanel'
import { SailingControls } from './SailingControls'
import { Throttles } from './Throttles'

function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path
        fill="currentColor"
        d="M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.1 7.1 0 0 0-1.63-.94l-.36-2.54a.5.5 0 0 0-.49-.42h-3.8a.5.5 0 0 0-.49.42l-.36 2.54c-.59.24-1.13.55-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.71 8.48a.5.5 0 0 0 .12.64l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.13.23.4.32.64.22l2.39-.96c.5.39 1.04.7 1.63.94l.36 2.54c.05.24.26.42.49.42h3.8c.24 0 .44-.18.49-.42l.36-2.54c.59-.24 1.13-.55 1.63-.94l2.39.96c.23.1.51 0 .64-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58zM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7z"
      />
    </svg>
  )
}

export function HelmDock() {
  const vessel = useVessel()
  if (expedition(vessel)) return <ExpeditionPanel kind={vessel} />
  if (vessel === 'ferry') return <FerryHelm />
  return <WheelHelm single={vessel === 'motor'} />
}

function FerryHelm() {
  useControllerLoop()
  return (
    <div className="hud throttles mode-pods">
      <PodPanel />
    </div>
  )
}

function HeadingHold({ target }: { target: number | null }) {
  const ready = useSyncExternalStore(subscribeRenderFrame, () => telemetry.ready)
  const holding = target !== null
  return (
    <button
      type="button"
      className="heading-hold"
      disabled={!ready}
      aria-label="Hold heading"
      aria-pressed={holding}
      title={holding ? `Holding ${formatHeading(target)}. Press to release` : 'Hold current heading with the rudder'}
      onClick={toggleHeadingHold}
    >
      Hold <span>{holding ? formatHeading(target) : 'heading'}</span>
    </button>
  )
}

function WheelHelm({ single }: { single: boolean }) {
  const controller = useController()
  const helmMode = single ? 'engine' : controller.helmMode
  const helm = useHelm()
  const enginesOn = enginesRunning(helm.port, helm.starboard)
  const [controllers, setControllers] = useState(false)
  useHelmKeyboard(helmMode, single)
  useControllerLoop()

  useEffect(() => {
    document.body.dataset.helm = helmMode
    return () => {
      delete document.body.dataset.helm
    }
  }, [helmMode])

  return (
    <div className={`hud throttles mode-${helmMode}${single ? ' single' : ''}`}>
      <div className="helm-tabs">
        {single ? <span className="throttle-title">Outboard</span> : (
          <div className="helm-tablist" role="tablist" aria-label="Boat controls">
            <button
              type="button"
              role="tab"
              id="tab-engine"
              aria-selected={helmMode === 'engine'}
              aria-controls="panel-engine"
              className={[helmMode === 'engine' ? 'active' : '', enginesOn ? 'engines-on' : ''].filter(Boolean).join(' ')}
              title={enginesOn ? 'Engines running' : undefined}
              onClick={() => setHelmMode('engine')}
            >
              Engine
            </button>
            <button
              type="button"
              role="tab"
              id="tab-sailing"
              aria-selected={helmMode === 'sailing'}
              aria-controls="panel-sailing"
              className={helmMode === 'sailing' ? 'active' : ''}
              onClick={() => setHelmMode('sailing')}
            >
              Sailing
            </button>
          </div>
        )}
        {!single && <HeadingHold target={helm.heldYaw} />}
        <button
          type="button"
          className={`helm-gear${controllers ? ' open' : ''}`}
          aria-label="Controller setup"
          aria-haspopup="dialog"
          aria-expanded={controllers}
          onClick={() => setControllers(true)}
        >
          <GearIcon />
        </button>
      </div>
      {helmMode === 'engine' ? <Throttles single={single} /> : <SailingControls />}
      {controllers && createPortal(<ControllerSetup onClose={() => setControllers(false)} />, document.body)}
    </div>
  )
}
