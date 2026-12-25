import { setHelmMode } from '../input/controller'
import type { HelmMode } from '../scene/boat/helm'

export function HelmTabs({ mode, enginesOn, setup = false }: { mode: HelmMode; enginesOn?: boolean; setup?: boolean }) {
  const prefix = setup ? 'setup-' : ''
  return <div className={setup ? 'controller-modes' : 'helm-tablist'} role="tablist" aria-label="Boat controls">
    {(['engine', 'sailing'] as const).map(id => {
      const running = id === 'engine' && enginesOn
      return <button key={id} type="button" role="tab" id={prefix + 'tab-' + id}
        aria-selected={mode === id} aria-controls={prefix + 'panel-' + id}
        className={[mode === id && 'active', running && 'engines-on'].filter(Boolean).join(' ')}
        title={running ? 'Engines running' : undefined} onClick={() => setHelmMode(id)}>
        {id === 'engine' ? 'Engine' : 'Sailing'}
      </button>
    })}
  </div>
}
