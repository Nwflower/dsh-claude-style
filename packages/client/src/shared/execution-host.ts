/**
 * `workingDirectoryHost` projection reads shared by the session panel and the
 * home workspace mark. Validation lives in contracts so both halves read it once.
 */
import * as React from 'react'
import { workingDirectoryHostOf } from '@dsh-claude-style/contracts/working-directory'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { HostSnapshotSource } from '@dsh-claude-style/contracts/services'
import { sessionProjectionFaces } from './session-projections'

import type { WorkingDirectoryHostValue } from '@dsh-claude-style/contracts/working-directory'

export type { WorkingDirectoryHostValue as ExecutionHostInfo } from '@dsh-claude-style/contracts/working-directory'

export const executionHostOf = workingDirectoryHostOf

const EXECUTION_HOST_KEY = 'workingDirectoryHost'

/** Follow one session's live `workingDirectoryHost` projection without polling or opening a route. */
export function useExecutionHost(ctx: HostContext | null, sessionId: string): WorkingDirectoryHostValue | null {
  const face: HostSnapshotSource<unknown> | undefined = React.useMemo(
    () => sessionProjectionFaces(ctx, sessionId, [EXECUTION_HOST_KEY])?.[EXECUTION_HOST_KEY],
    [ctx, sessionId],
  )
  const subscribe = React.useCallback((listener: () => void) => {
    if (face === undefined || typeof face.subscribe !== 'function') return () => {}
    return face.subscribe(listener)
  }, [face])
  const getSnapshot = React.useCallback(() => face?.getSnapshot(), [face])
  const raw = React.useSyncExternalStore(subscribe, getSnapshot)
  return executionHostOf(raw)
}
