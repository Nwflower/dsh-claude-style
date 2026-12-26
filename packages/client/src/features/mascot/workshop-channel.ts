import type * as React from 'react'
import { ensureFeatureChunk } from '../../core/feature'
import type { Catalogue } from './pack-store'

export type StudioTab = 'discover' | 'library' | 'actions'

export const WORKSHOP_LAUNCH_EVENT = 'dsh-claude-style:open-workshop'

export interface WorkshopRuntime {
  Workshop: React.ComponentType<{ start?: StudioTab }>
  importFiles(files: File[]): Promise<Catalogue>
}

let runtime: WorkshopRuntime | null = null

export function openWorkshop(tab: StudioTab) {
  return !window.dispatchEvent(new CustomEvent(WORKSHOP_LAUNCH_EVENT, { cancelable: true, detail: tab }))
}

export function registerWorkshopRuntime(next: WorkshopRuntime) {
  runtime = next
}

export function getWorkshopRuntime() {
  return runtime
}

/** Load the deferred mascot chunk when settings needs the inline workshop or pack importer (D76). */
export async function loadWorkshopRuntime(): Promise<WorkshopRuntime> {
  if (runtime !== null) return runtime
  await ensureFeatureChunk('mascot')
  if (runtime === null) throw new Error('Mascot workshop failed to register')
  return runtime
}
