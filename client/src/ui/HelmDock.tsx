import { useEffect, useState, useSyncExternalStore } from 'react'
import { useController, useControllerLoop } from '../input/controller'
import { toggleHeadingHold, useHelm } from '../scene/boat/helm'
import { enginesRunning, formatHeading, telemetry } from '../scene/boat/telemetry'
import { subscribeRenderFrame } from '../scene/framePacing'
import { ExpeditionPanel } from './ExpeditionPanel'
import { expedition, useVessel } from '../scene/boat/vessel'
import { ControllerButton } from './ControllerButton'
import { ControllerSetup } from './ControllerSetup'
import { HelmTabs } from './HelmTabs'
import { PodPanel } from './PodPanel'
import { SailingControls } from './SailingControls'
import { Throttles } from './Throttles'

export function HelmDock() {
  const vessel = useVessel()
  if (expedition(vessel)) return <ExpeditionPanel key={vessel} kind={vessel} />
  if (vessel === 'ferry') return <FerryHelm />
  return <WheelHelm key={vessel} single={vessel === 'motor'} />
}

function FerryHelm() {
  const [editing, setEditing] = useState(false)
  useControllerLoop('ferry', editing)
  return (
    <div className="hud throttles mode-pods">
      <div className="helm-tabs">
        <span className="throttle-title">Azimuth pods</span>
        <ControllerButton open={editing} onOpen={() => setEditing(true)} />
      </div>
      <PodPanel />
      {editing && <ControllerSetup kind="ferry" onClose={() => setEditing(false)} />}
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
  const kind = single ? 'motor' : 'sail'
  useControllerLoop(kind, controllers)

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
          <HelmTabs mode={helmMode} enginesOn={enginesOn} />
        )}
        {!single && <HeadingHold target={helm.heldYaw} />}
        <ControllerButton open={controllers} onOpen={() => setControllers(true)} />
      </div>
      {helmMode === 'engine' ? <Throttles single={single} /> : <SailingControls />}
      {controllers && <ControllerSetup kind={kind} onClose={() => setControllers(false)} />}
    </div>
  )
}
