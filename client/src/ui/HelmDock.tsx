import { useEffect, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { setHelmMode, useController, useControllerLoop } from '../input/controller'
import { toggleHeadingHold, useHelm, useHelmKeyboard } from '../scene/boat/helm'
import { enginesRunning, formatHeading, telemetry } from '../scene/boat/telemetry'
import { subscribeRenderFrame } from '../scene/framePacing'
import { ExpeditionPanel } from './ExpeditionPanel'
import { expedition, useVessel } from '../scene/boat/vessel'
import { ControllerButton } from './ControllerButton'
import { ControllerSetup } from './ControllerSetup'
import { PodPanel } from './PodPanel'
import { SailingControls } from './SailingControls'
import { Throttles } from './Throttles'

export function HelmDock() {
  const vessel = useVessel()
  if (expedition(vessel)) return <ExpeditionPanel key={vessel} kind={vessel} />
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
        <ControllerButton open={controllers} onOpen={() => setControllers(true)} />
      </div>
      {helmMode === 'engine' ? <Throttles single={single} /> : <SailingControls />}
      {controllers && createPortal(<ControllerSetup onClose={() => setControllers(false)} />, document.body)}
    </div>
  )
}
