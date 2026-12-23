import { USERNAME_PATH } from '@dsh-claude-style/contracts/routes'
import { USERNAME_MAX } from '../constants'
import { readPrefs } from '../core/prefs'
import { createHostResource } from '@dsh-claude-style/engine/resource'

/** Identity precedence is custom name, account, cached OS probe, fresh probe; missing avatar shows the brand (D75). */
export let accountName = ''
export let accountAvatar = ''

const identityListeners = new Set<() => void>()

function notifyAccountIdentity() {
  for (const listener of [...identityListeners]) listener()
}

/** The account profile's contribution; called when its read answers. */
export function setAccountIdentity(name: unknown, avatar: unknown) {
  accountName = typeof name === 'string' ? name.trim() : ''
  accountAvatar = typeof avatar === 'string' ? avatar : ''
  notifyAccountIdentity()
}

/**
 * The host half owns the OS user (`os.userInfo().username`); this side fetches
 * it once, caches it and mirrors the answer into local storage so a reload
 * shows the name from the first frame. No workspace parsing, no polling.
 */
let usernameFromHost = ''

/** Last OS-user probe this browser saw; the cache that outlives the page. */
const PROBED_USERNAME_KEY = 'dsh-claude-style.probed-username'
let probedUsername = readStoredProbeUsername()

function readStoredProbeUsername() {
  return localStorage.getItem(PROBED_USERNAME_KEY) || ''
}

function storeProbeUsername(value: string) {
  if (value) localStorage.setItem(PROBED_USERNAME_KEY, value)
}

/** The host half's OS user; an answer the contract does not carry is not adopted. */
const usernameResource = createHostResource(USERNAME_PATH, (data) => {
  if (!data || data.ok !== true || typeof data.username !== 'string') return undefined
  usernameFromHost = data.username.trim().slice(0, USERNAME_MAX)
  if (usernameFromHost) {
    probedUsername = usernameFromHost
    storeProbeUsername(usernameFromHost)
  }
  return usernameFromHost
})

export function onUsernameLoaded(listener: (username: string) => void) {
  return usernameResource.onLoaded(listener)
}

/** Subscribe to OS-username and account-identity changes; the returned function unsubscribes both. */
export function subscribeIdentity(listener: () => void): () => void {
  identityListeners.add(listener)
  const offUsername = onUsernameLoaded(() => listener())
  return () => {
    identityListeners.delete(listener)
    offUsername()
  }
}

export function loadUsername() {
  usernameResource.load()
}

/** The nickname every skin surface shows, or '' when nothing resolved. */
export function resolveDisplayName() {
  const custom = readPrefs().username
  if (custom) return custom
  if (accountName) return accountName
  if (probedUsername) return probedUsername
  return usernameFromHost
}

export function getUsername() {
  return resolveDisplayName() || 'User'
}

/** The picture every skin surface shows, or '' to let the brand mark show. */
export function resolveAvatarUrl() {
  return accountAvatar
}

/**
 * A new host context means a new OS user, so the next apply resolves again.
 * The probe cache survives on purpose: same machine.
 */
export function resetIdentity() {
  usernameResource.reset()
  usernameFromHost = ''
  accountName = ''
  accountAvatar = ''
}
