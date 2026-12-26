import type { HostContext } from '@dsh-claude-style/engine/host'
import { installExternalControls } from './core/external-controls'
import type { Ui } from './core/scheduler'
import { mountEffortCard } from './external-effort-card'
import { mountModelPicker } from './external-model-picker'
import { refreshModelExtensions } from './features/model/row-extensions'

/** The controls survive page handoff. Their visual targets belong to each feature (D74). */
export function installPluginApi(ctx: HostContext, ui: Pick<Ui, 'chatWait'>) {
  return installExternalControls({
    'model-picker': options => mountModelPicker(ctx, options),
    'effort-card': mountEffortCard,
  }, refreshModelExtensions, ui)
}
