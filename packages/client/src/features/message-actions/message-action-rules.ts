/**
 * Which message-action writes a message permits. The DOM fallback and the official
 * host slots share these rules: a message that carries attachments or only an
 * attachment has no text to rewrite, and an unfinished answer has no settled
 * turn to rerun or delete.
 */
import type { ReaderMessage } from './message-cut'

/** A user message may offer retract/edit only when it has text and no attachments. */
export function canRewriteUserMessage(message: ReaderMessage | null): message is ReaderMessage {
  return message !== null && message.text !== '' && !message.attachments
}

/** An answer may offer its actions only after its turn has settled. */
export function canUseAnswerActions(message: ReaderMessage | null): message is ReaderMessage {
  return message !== null && !message.open
}

/** An answer can be rerun only when its prompt has no attachments. */
export function canRerunAnswer(message: ReaderMessage): boolean {
  return !message.open && !message.attachments
}
