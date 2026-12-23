/**
 * Session working-directory and execution-host reads shared by the session panel
 * fold and turn checkpoint recording (D3).
 *
 * `workingDirectory` is the recorded directory of the Session after any Host
 * `workspace-root/change` move, ahead of the immutable `header.cwd`. The separate
 * `workingDirectoryHost` projection carries `{ id, cwd }` only while tool calls
 * target a non-local execution host (`null` on the local machine, and omitted
 * from summary-only payloads). A remote execution directory belongs to that
 * machine: local Git snapshots and local file captures must never run against it.
 */
import type { DshContext } from '@dsh-claude-style/engine/node/dsh'
import { workingDirectoryHostOf } from '@dsh-claude-style/contracts/working-directory'
import type { WorkingDirectoryHostValue } from '@dsh-claude-style/contracts/working-directory'
import type { HostLiveSession } from './host-services.js'

export type { WorkingDirectoryHostValue }

export interface WorkingDirectoryReading {
  /** Local recorded working directory: `workingDirectory` projection, else `header.cwd`, else null. */
  directory: string | null
  /** Non-local execution host and its directory, or null on the local machine. */
  host: WorkingDirectoryHostValue | null
}

const DIRECTORY_KEYS = ['workingDirectory', 'workingDirectoryHost'] as const

interface ProjectionSnapshotLike {
  values?: Record<string, unknown>
}

interface SessionProjectionsReader {
  getProjections?(subject: unknown, keys?: readonly string[]): ProjectionSnapshotLike | undefined
  snapshot?(subject: unknown, keys?: readonly string[]): ProjectionSnapshotLike | undefined
}

/** Non-empty string or null. */
function directoryText(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

/** Projection-first local working directory, falling back to `header.cwd`. */
export function localWorkingDirectory(projected: unknown, headerCwd: unknown): string | null {
  return directoryText(projected) ?? directoryText(headerCwd)
}

/** Fold both working-directory projections with `header.cwd` fallback. */
export function directoryReadingOf(values: Record<string, unknown> | undefined, headerCwd: unknown): WorkingDirectoryReading {
  return {
    directory: localWorkingDirectory(values?.workingDirectory, headerCwd),
    host: workingDirectoryHostOf(values?.workingDirectoryHost),
  }
}

/**
 * Read the live session's directory and execution host from `sessionProjections`
 * (`getProjections`, or `snapshot` on an older projection registry), falling back
 * to `session.header.cwd` and local execution when the service or keys are absent.
 */
export function liveDirectoryReading(ctx: DshContext, session: HostLiveSession | undefined): WorkingDirectoryReading {
  const registry = ctx.get('sessionProjections') as SessionProjectionsReader | null | undefined
  let values: Record<string, unknown> | undefined
  if (session !== undefined && typeof registry?.getProjections === 'function') values = registry.getProjections(session, DIRECTORY_KEYS)?.values
  else if (session !== undefined && typeof registry?.snapshot === 'function') values = registry.snapshot(session, DIRECTORY_KEYS)?.values
  return directoryReadingOf(values, session?.header?.cwd)
}

/**
 * Turn-start checkpoint target: local `workingDirectory` (fallback `header.cwd`)
 * for local execution, or `remote: true` when `workingDirectoryHost` selects a
 * non-local machine. Remote targets must record message-only checkpoints rather
 * than snapshotting a remote POSIX path on the host's local filesystem.
 */
export function rewindTurnTarget(ctx: DshContext, session: HostLiveSession): { cwd: string, remote: boolean } | null {
  const reading = liveDirectoryReading(ctx, session)
  if (reading.directory === null || session.header?.origin === 'subagent') return null
  return { cwd: reading.directory, remote: reading.host !== null }
}
