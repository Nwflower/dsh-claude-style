/** Pure lifecycle coordinator for the mascot workshop's right-pane keep-alive, dirty dot, and close prompt. */
export type WorkshopClosePrompt = 'transfer' | 'unsaved' | null

export interface WorkshopActivityState {
  readonly transferring: boolean
  readonly saving: boolean
  readonly draftDirty: boolean
  readonly previewOpen: boolean
}

export interface WorkshopGuardSnapshot {
  readonly shouldRetain: boolean
  readonly isDirty: boolean
  readonly closePromptKind: WorkshopClosePrompt
}

export function evaluateWorkshopGuard(state: WorkshopActivityState): WorkshopGuardSnapshot {
  const isDirty = state.transferring || state.saving || state.draftDirty
  const shouldRetain = isDirty || state.previewOpen
  let closePromptKind: WorkshopClosePrompt = null
  if (state.transferring) closePromptKind = 'transfer'
  else if (state.draftDirty || state.saving) closePromptKind = 'unsaved'
  return { shouldRetain, isDirty, closePromptKind }
}

export function shouldInterceptWorkshopClose(state: WorkshopActivityState, closingConfirmed: boolean): WorkshopClosePrompt {
  if (closingConfirmed) return null
  return evaluateWorkshopGuard(state).closePromptKind
}

export function clearedWorkshopActivity(): WorkshopActivityState {
  return { transferring: false, saving: false, draftDirty: false, previewOpen: false }
}
