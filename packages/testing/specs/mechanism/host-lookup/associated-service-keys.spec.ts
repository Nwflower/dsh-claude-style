/**
 * DSH 0.4 moves the associated Cordis service keys from the dotted form to the
 * colon form (`remote:account`, `uiSession:sessionStatus`). The accessors read
 * both spellings: the colon form is the one the supporting library recommends,
 * while DSH 0.3.0's Cordis only registers the dotted name.
 *
 * @capability host-lookup
 * @features engine
 * @risk A service the host serves under the colon key reads as absent, so the account rows, permission catalog, session rename or sounds stay silent on a host that only uses the recommended spelling.
 */
import { expect, test } from 'vitest'
import { hostRemoteAccount, hostRemoteAgentTeams, hostRemotePermissionPresets, hostRemoteSession, hostRemoteSkills, hostSessionStatus } from '@dsh-claude-style/engine/host'

const lookup = (services: Record<string, unknown>) => ({ get: (name: string) => services[name] })

test('the associated service accessors read the colon service key', () => {
  const account = { marker: 'account' }
  const team = { marker: 'team' }
  const presets = { marker: 'presets' }
  const session = { marker: 'session' }
  const skills = { marker: 'skills' }
  const status = { marker: 'status' }
  expect(hostRemoteAccount(lookup({ 'remote:account': account }))).toBe(account)
  expect(hostRemoteAgentTeams(lookup({ 'remote:agentTeams': team }))).toBe(team)
  expect(hostRemotePermissionPresets(lookup({ 'remote:permissionPresets': presets }))).toBe(presets)
  expect(hostRemoteSession(lookup({ 'remote:session': session }))).toBe(session)
  expect(hostRemoteSkills(lookup({ 'remote:skills': skills }))).toBe(skills)
  expect(hostSessionStatus(lookup({ 'uiSession:sessionStatus': status }))).toBe(status)

  // DSH 0.3.0's Cordis registers only the dotted key, so it still resolves.
  expect(hostRemoteAccount(lookup({ 'remote.account': account }))).toBe(account)
  expect(hostRemoteAgentTeams(lookup({ 'remote.agentTeams': team }))).toBe(team)
  expect(hostRemotePermissionPresets(lookup({ 'remote.permissionPresets': presets }))).toBe(presets)
  expect(hostRemoteSession(lookup({ 'remote.session': session }))).toBe(session)
  expect(hostRemoteSkills(lookup({ 'remote.skills': skills }))).toBe(skills)
  expect(hostSessionStatus(lookup({ 'uiSession.sessionStatus': status }))).toBe(status)
})
