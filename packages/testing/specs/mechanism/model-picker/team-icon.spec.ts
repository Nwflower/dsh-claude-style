/**
 * Official `conversation.input.model.teamIcon` on the self-drawn model seat: the
 * slot's winning component is drawn through the shared slot bridge with its
 * `size` owner prop while teamwork is enabled and the slot declared; disabling
 * team, withdrawing the declaration, switching to a host without the slot, or
 * disposing removes the icon and its portals.
 *
 * @capability model-picker
 * @features model
 * @risk Teamwork is on but the self-drawn model seat never shows the official team icon, shows it with wrong size props, keeps it after team is off, or leaves a portal or bridge registration behind on teardown.
 */
import { afterEach, expect, test } from 'vitest'
import { createModelTeamIcon, TEAM_ICON_SLOT_KEY, SLOT_BRIDGE_SLOT_KEY } from '@dsh-claude-style/client/mechanisms'
import { React } from '../../fixtures/react'
import { createDeclaredSlotEnv, runCleanups, settle } from '../../fixtures/declared-slots'
import { surfaceSelector } from '../../fixtures/surface'

afterEach(() => {
  runCleanups()
  document.body.innerHTML = ''
})

function TeamGlyph(props: { size?: number }) {
  return React.createElement('span', { 'data-test-glyph': 'team' }, `official-team-${String(props.size)}`)
}

test('draws the slot icon through the bridge when team is on, and removes it on toggle, collapse or dispose', async () => {
  const env = createDeclaredSlotEnv({ declared: [SLOT_BRIDGE_SLOT_KEY, TEAM_ICON_SLOT_KEY], currentSessionId: 'session-team-a' })
  env.slots.register({ name: TEAM_ICON_SLOT_KEY }, TeamGlyph)
  const teamIcon = createModelTeamIcon({ ctx: env.ctx, slots: () => env.slots, schedule: () => {} })
  const bridgeEntry = env.slots.entries(SLOT_BRIDGE_SLOT_KEY).find(entry => typeof entry.component === 'function')
  expect(bridgeEntry).toBeDefined()
  const Bridge = bridgeEntry!.component as React.ComponentType<Record<string, unknown>>
  const bridgeView = env.mount(React.createElement(Bridge, { sessionId: 'session-team-a' }))
  const button = document.createElement('button')
  document.body.appendChild(button)

  env.bindingSource('agentTeam').set({ enabled: false })
  expect(teamIcon.sync(button, true)).toBe(false)
  expect(button.querySelector(surfaceSelector('model.team-icon'))).toBeNull()

  env.bindingSource('agentTeam').set({ enabled: true })
  expect(teamIcon.sync(button, true)).toBe(true)
  await settle()
  const iconSeat = button.querySelector(surfaceSelector('model.team-icon'))
  expect(iconSeat).not.toBeNull()
  expect(iconSeat?.parentElement).toBe(button)
  expect(button.lastElementChild).toBe(iconSeat)
  expect(iconSeat?.textContent).toContain('official-team-14')

  env.bindingSource('agentTeam').set({ enabled: false })
  expect(teamIcon.sync(button, true)).toBe(false)
  await settle()
  expect(button.querySelector(surfaceSelector('model.team-icon'))).toBeNull()
  expect(bridgeView.container.textContent).not.toContain('official-team-14')

  env.bindingSource('agentTeam').set({ enabled: true })
  expect(teamIcon.sync(button, true)).toBe(true)
  await settle()
  expect(button.querySelector(surfaceSelector('model.team-icon'))).not.toBeNull()

  // Declaration withdrawn while team stays enabled and ledger entry still present: icon stands down.
  env.setDeclared(TEAM_ICON_SLOT_KEY, false)
  expect(teamIcon.sync(button, true)).toBe(false)
  await settle()
  expect(button.querySelector(surfaceSelector('model.team-icon'))).toBeNull()

  env.setDeclared(TEAM_ICON_SLOT_KEY, true)
  expect(teamIcon.sync(button, true)).toBe(true)
  await settle()
  expect(button.querySelector(surfaceSelector('model.team-icon'))).not.toBeNull()

  teamIcon.dispose()
  await settle()
  expect(button.querySelector(surfaceSelector('model.team-icon'))).toBeNull()
  expect(document.body.querySelectorAll('[data-test-glyph]').length).toBe(0)
  expect(env.slots.entries(SLOT_BRIDGE_SLOT_KEY)).toEqual([])
})

test('subscribes agentTeam frames for scheduler wakes and never draws on a host without the declared slot', async () => {
  let wakes = 0
  const env = createDeclaredSlotEnv({ declared: [SLOT_BRIDGE_SLOT_KEY, TEAM_ICON_SLOT_KEY], currentSessionId: 'session-team-b' })
  env.slots.register({ name: TEAM_ICON_SLOT_KEY }, TeamGlyph)
  const teamIcon = createModelTeamIcon({ ctx: env.ctx, slots: () => env.slots, schedule: () => { wakes += 1 } })
  const button = document.createElement('button')
  document.body.appendChild(button)
  expect(teamIcon.sync(button, true)).toBe(false)
  wakes = 0
  env.bindingSource('agentTeam').set({ enabled: true })
  expect(wakes).toBeGreaterThan(0)
  expect(teamIcon.sync(button, true)).toBe(true)
  teamIcon.dispose()

  // Older host: slot never declared via slots.inject, even if a ledger entry is present.
  const legacy = createDeclaredSlotEnv({ declared: [SLOT_BRIDGE_SLOT_KEY], currentSessionId: 'session-team-legacy' })
  legacy.addEntry(TEAM_ICON_SLOT_KEY, { options: {}, component: TeamGlyph })
  const legacyIcon = createModelTeamIcon({ ctx: legacy.ctx, slots: () => legacy.slots, schedule: () => {} })
  legacy.bindingSource('agentTeam').set({ enabled: true })
  expect(legacy.injectedKeys).toContain(TEAM_ICON_SLOT_KEY)
  expect(legacyIcon.sync(button, true)).toBe(false)
  await settle()
  expect(button.querySelector(surfaceSelector('model.team-icon'))).toBeNull()
  legacyIcon.dispose()
})
