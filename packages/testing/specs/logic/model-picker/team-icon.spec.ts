/**
 * Team icon visibility on the skin's self-drawn model seat: only while the
 * `conversation.input.model.teamIcon` slot is declared, teamwork is enabled and
 * a slot contribution exists.
 *
 * @capability model-picker
 * @features model
 * @risk The skin seat shows a team glyph on older hosts without the slot, or without an official icon contributor, or while teamwork is switched off.
 */
import { expect, test } from 'vitest'
import { teamIconSeatVisible } from '@dsh-claude-style/client/pure'

test('teamIconSeatVisible requires declaration, enabled team and contribution together', () => {
  expect(teamIconSeatVisible(true, true, true)).toBe(true)
  expect(teamIconSeatVisible(false, true, true)).toBe(false)
  expect(teamIconSeatVisible(true, false, true)).toBe(false)
  expect(teamIconSeatVisible(true, true, false)).toBe(false)
})
