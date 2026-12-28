import { useEffect } from 'react'
import { formatAzimuth, setPodDrag, snapFerryAzimuth, updatePods, usePods, type PodEnd, type Pods } from '../scene/boat/pods'
import { useController } from '../input/controller'
import { AzimuthDial } from './AzimuthDial'

function Unit({ end, pods }: { end: PodEnd; pods: Pods }) {
  const azKey = end === 'bow' ? 'bowAz' : 'sternAz'
  const thrustKey = end === 'bow' ? 'bowThrust' : 'sternThrust'
  const azimuth = pods[azKey]
  const thrust = pods[thrustKey]
  const heading = (end === 'bow' ? pods.bowAim : pods.sternAim) ?? azimuth
  const name = end === 'bow' ? 'Bow' : 'Stern'
  useEffect(() => () => setPodDrag(end, false), [end])
  return (
    <section className="pod-unit" aria-label={name + ' pod'}>
      <header className="pod-name">{name}</header>
      <svg className="pod-dial" viewBox="-80 -80 160 160">
        <AzimuthDial wideNeutral name={name + ' pod'} azimuth={azimuth} thrust={thrust} heading={heading}
          snapOnRelease={snapFerryAzimuth}
          setAzimuth={value => updatePods({ [azKey]: value })}
          setThrust={value => updatePods({ [thrustKey]: value })}
          onDrag={active => setPodDrag(end, active)} />
      </svg>
      <p className="pod-read">
        <span>{formatAzimuth(azimuth)}</span>
        <span>{thrust === 0 ? 'Stop' : Math.round(thrust * 100) + '%'}</span>
      </p>
      <p className="pod-lag">Pod {formatAzimuth(heading)}</p>
    </section>
  )
}

export function PodPanel() {
  const pods = usePods()
  const { activeThrottles, pads } = useController()
  const sticks = pads.length > 0
  return (
    <div className="pod-panel" aria-label="Azimuth pods">
      {sticks && (
        <div className="throttle-mode">
          {activeThrottles ? 'Sticks are the levers' : 'Sticks move the levers'}
        </div>
      )}
      <div className="pod-units">
        <Unit end="bow" pods={pods} />
        <Unit end="stern" pods={pods} />
      </div>
    </div>
  )
}
