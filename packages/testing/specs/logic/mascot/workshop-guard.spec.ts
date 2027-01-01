/**
 * Mascot workshop guard rules: transfers, in-flight saves, unsaved keyword
 * drafts and open trim dialogs derive keep-alive, dirty and close-prompt
 * states cleanly.
 *
 * @capability mascot
 * @features mascot
 * @risk Closing the workshop aborts an active transfer or drops an unblurred keyword edit without confirmation.
 */
import { expect, test } from 'vitest'
import { clearedWorkshopActivity, evaluateWorkshopGuard, shouldInterceptWorkshopClose } from '@dsh-claude-style/client/pure'

test('idle workshop neither retains nor marks dirty nor intercepts close', () => {
  const idle = clearedWorkshopActivity()
  expect(evaluateWorkshopGuard(idle)).toEqual({
    shouldRetain: false,
    isDirty: false,
    closePromptKind: null,
  })
  expect(shouldInterceptWorkshopClose(idle, false)).toBeNull()
})

test('preview dialog retains without lighting the dirty dot or blocking close', () => {
  const state = { ...clearedWorkshopActivity(), previewOpen: true }
  expect(evaluateWorkshopGuard(state)).toEqual({
    shouldRetain: true,
    isDirty: false,
    closePromptKind: null,
  })
  expect(shouldInterceptWorkshopClose(state, false)).toBeNull()
})

test('transfer takes priority over unsaved edits and confirmed close lets through', () => {
  const unsaved = { ...clearedWorkshopActivity(), draftDirty: true }
  expect(evaluateWorkshopGuard(unsaved)).toEqual({
    shouldRetain: true,
    isDirty: true,
    closePromptKind: 'unsaved',
  })
  expect(shouldInterceptWorkshopClose(unsaved, false)).toBe('unsaved')
  expect(shouldInterceptWorkshopClose(unsaved, true)).toBeNull()

  const saving = { ...clearedWorkshopActivity(), saving: true }
  expect(evaluateWorkshopGuard(saving)).toEqual({
    shouldRetain: true,
    isDirty: true,
    closePromptKind: 'unsaved',
  })

  const transferring = { ...clearedWorkshopActivity(), transferring: true, draftDirty: true }
  expect(evaluateWorkshopGuard(transferring)).toEqual({
    shouldRetain: true,
    isDirty: true,
    closePromptKind: 'transfer',
  })
  expect(shouldInterceptWorkshopClose(transferring, false)).toBe('transfer')
  expect(shouldInterceptWorkshopClose(transferring, true)).toBeNull()
})
