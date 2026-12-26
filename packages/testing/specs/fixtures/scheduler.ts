import { installScheduler } from '@dsh-claude-style/engine/scheduler'
import type { ChangeSource, SchedulerUi } from '@dsh-claude-style/engine/scheduler'

/** Run the shared browser scheduler without host services. */
export function startScheduler<Name extends string>(ui: SchedulerUi<Name>, names: Name[], copyChange: ChangeSource[] = []) {
  return installScheduler(undefined as never, ui, names, {
    copyChange,
    refresh: [],
    start() {},
    systemMotionChanged() {},
  })
}
