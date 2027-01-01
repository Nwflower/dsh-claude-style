/**
 * Message action eligibility: attachment/empty user messages cannot be rewritten,
 * unfinished answers cannot be acted on, and attachment prompts cannot be rerun.
 *
 * @capability message-actions
 * @features message-actions
 * @risk An attachment or empty message offers edit/retract and loses its files, or an unfinished or attachment-backed answer offers rewrite actions.
 */
import { describe, expect, test } from 'vitest'
import { canRerunAnswer, canRewriteUserMessage, canUseAnswerActions } from '@dsh-claude-style/client/pure'
type ReaderMessage = NonNullable<Parameters<typeof canRewriteUserMessage>[0]>

function message(patch: Partial<ReaderMessage> = {}): ReaderMessage {
  return { sessionId: 's1', seq: 1, text: 'hello', turn: 1, attachments: false, open: false, ...patch }
}

describe('message action eligibility', () => {
  test('only a text user message without attachments may be rewritten', () => {
    expect(canRewriteUserMessage(message())).toBe(true)
    expect(canRewriteUserMessage(message({ attachments: true }))).toBe(false)
    expect(canRewriteUserMessage(message({ text: '' }))).toBe(false)
    expect(canRewriteUserMessage(null)).toBe(false)
  })

  test('answer actions wait for a settled turn', () => {
    expect(canUseAnswerActions(message())).toBe(true)
    expect(canUseAnswerActions(message({ open: true }))).toBe(false)
    expect(canUseAnswerActions(null)).toBe(false)
  })

  test('rerun is unavailable to attachment prompts and open answers', () => {
    expect(canRerunAnswer(message())).toBe(true)
    expect(canRerunAnswer(message({ attachments: true }))).toBe(false)
    expect(canRerunAnswer(message({ open: true }))).toBe(false)
  })
})
