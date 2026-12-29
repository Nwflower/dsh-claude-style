import type { HostSnapshotSource } from './services'

/** Host catalog option fields read by the `permissionModes` browser registry (DSH 0.4.1-alpha.1). */
export interface HostPermissionModeOption {
  readonly value: string
  readonly name: string
  readonly description?: string | undefined
  readonly requiresConfirmation?: boolean | undefined
}

/** Localized risk confirmation copy declared by a gated permission mode. */
export interface HostPermissionModeConfirmation {
  readonly title: string
  readonly description: string
  readonly acknowledgeLabel?: string | undefined
  readonly cancelLabel?: string | undefined
  readonly confirmLabel: string
  readonly allowSkip?: boolean | undefined
}

/** UI presentation fields resolved for one permission mode option. */
export interface HostPermissionModePresentation {
  readonly label: string
  readonly badge?: string | undefined
  readonly description?: string | undefined
  readonly confirmation?: HostPermissionModeConfirmation | undefined
  readonly defaultConfirmation?: HostPermissionModeConfirmation | undefined
}

export type HostPermissionModeResolver = (option: HostPermissionModeOption) => Partial<HostPermissionModePresentation>
export type HostPermissionModeMap = ReadonlyMap<string, HostPermissionModeResolver>

/** Minimal surface of the host `permissionModes` registry service. */
export interface HostPermissionModesService {
  readonly store: HostSnapshotSource<HostPermissionModeMap>
}
