/**
 * The host's client services, each read here once (D3): a feature asks for what
 * it does with a service, not for the service's name, so a host that renames one
 * is answered here. The ones the contract does not type come back as HostValue.
 */

import type { HostPermissionModesService } from '@dsh-claude-style/contracts/permission-modes'
import type { HostSessionListSnapshot } from '@dsh-claude-style/contracts/services'
import type { CatalogChild, CatalogSessions, ChildProjection } from '@dsh-claude-style/contracts/subagents'
import type { HostAccountService } from '@dsh-claude-style/contracts/account'
import type { HostAgentTeamsRemote, HostBundleListAnswer, HostChatTarget, HostConfigFormsService, HostConversationService, HostInventoryAnswer, HostLocaleService, HostModelDirectoriesService, HostPluginBundle, HostPluginPackagesSnapshot, HostPluginSectionGroup, HostPluginSectionNavigation, HostServiceLookup, HostSession, HostSessionRenameAnswer, HostSessionsService, HostSessionStatusService, HostShortcutsService, HostSidebarPins, HostSlotOptions, HostSlotsService, HostSnapshotSource, HostUiConversationService, HostUiSessionService, HostUiWorkspaceService, HostWorkspacesService, HostWorkspaceViewStore } from '@dsh-claude-style/contracts/services'
import type { HostRightPageControl, HostRightPageOptions, HostSidebarRightService, HostSidebarRightTabOccurrence, HostSidebarRightTabRecord, HostSidebarRightTabsService } from '@dsh-claude-style/contracts/sidebar-right'
// Bundled into the client artifact by esbuild (`HOST_PACKAGES` does not externalize it),
// so devDependencies must stay aligned with the supported host API (>=0.4.0-alpha.2).
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import type { HostContext, HostFiber, HostValue } from './host-types'

/** The selected session id, as the host's `uiSession` service publishes it; null while the shell shows none. */
export function currentSessionId(ctx: HostContext): string | null {
  const key = hostUiSession(ctx)?.current?.value?.key
  return typeof key === 'string' ? key : null
}

export function currentSession(ctx: HostContext): HostSession | null {
  const id = currentSessionId(ctx)
  if (id === null) return null
  return sessionById(ctx, id)
}

export function sessionById(ctx: HostContext, sessionId: string): HostSession | null {
  const sessions = hostSessions(ctx)
  if (sessions === null) return null
  const binding = sessions.binding(sessionId)
  if (binding === undefined || binding === null) return null
  return binding.session === undefined ? null : binding.session
}

/**
 * One session's chat target (ui-chat's `chat` target of uiConversation): the loaded window's nodes, turns and turn navigation, as the host's own chat view reads them. The host builds the target only for a subscriber or while the shell shows that session's chat view.
 */
export function findChatTarget(ctx: HostContext, sessionId: string): HostChatTarget | null {
  const conversation = ctx.get('uiConversation') as HostUiConversationService | undefined
  const sessions = hostSessions(ctx)
  if (!conversation || !sessions?.binding(sessionId)) return null
  return conversation.binding(sessionId).target('chat') ?? null
}

export function hostSnapshot<Snapshot>(source: HostSnapshotSource<Snapshot> | undefined | null): Snapshot | null {
  return typeof source?.getSnapshot === 'function' ? source.getSnapshot() : null
}

/**
 * Read an associated service key under both spellings Cordis accepts: the
 * colon form is the recommended one since Cordis 4.2.2 (DSH 0.4), while DSH
 * 0.3.0's Cordis only registers the dotted form. The colon spelling is tried
 * first so a host that normalizes old keys still reads the current name.
 */
function associatedService(lookup: HostServiceLookup | null | undefined, name: string): HostValue {
  if (lookup === null || lookup === undefined) return undefined
  return lookup.get(name.replaceAll('.', ':')) ?? lookup.get(name)
}

/** Wait for an associated service under either its colon (Cordis >=4.2.2) or dotted spelling, firing once. */
export function injectAssociatedService(
  ctx: HostContext,
  dottedName: string,
  label: string,
  onReady: (scope: HostContext) => (() => void) | void,
): HostFiber | null {
  if (typeof ctx.inject !== 'function') return null
  const colonName = dottedName.replaceAll('.', ':')
  const names = colonName === dottedName ? [dottedName] : [colonName, dottedName]
  let active = false
  let disposed = false
  const fibers: HostFiber[] = []
  const start = (scope: HostContext) => {
    if (active || disposed) return
    active = true
    scope.effect(() => {
      const cleanup = onReady(scope)
      return () => {
        active = false
        if (typeof cleanup === 'function') cleanup()
      }
    }, label)
  }
  for (const name of names) {
    const fiber = ctx.inject([name], start)
    if (fiber !== undefined && fiber !== null) fibers.push(fiber)
  }
  return {
    dispose() {
      if (disposed) return
      disposed = true
      for (const fiber of fibers) {
        if (typeof fiber.dispose === 'function') fiber.dispose()
      }
    },
  }
}

export function hostPermissionModes(lookup: HostServiceLookup | null | undefined): HostPermissionModesService | null {
  const service = lookup?.get('permissionModes') as Partial<HostPermissionModesService> | undefined
  if (service === undefined || service === null || typeof service.store?.getSnapshot !== 'function') return null
  return service as HostPermissionModesService
}

export function hostSessions(lookup: HostServiceLookup | null | undefined): HostSessionsService | null {
  const sessions = lookup?.get('sessions') as HostSessionsService | undefined
  return sessions ?? null
}

export function subagentProjection(id: string, list: HostSessionListSnapshot | null): ChildProjection | undefined {
  return list?.projectionsBySession[id] as ChildProjection | undefined
}

/** One durable, direct-child catalog, shared by the activity and cost readers (D3, D43). */
export function subagentsOf(id: string, list: HostSessionListSnapshot | null): readonly CatalogChild[] {
  const catalog = subagentProjection(id, list)?.values?.subagentCatalog
  return Array.isArray(catalog) ? catalog : []
}

/** A cold child need not have a retained binding; load its missing catalog once through the host. */
export function loadSubagentCatalog(sessions: CatalogSessions, id: string, list: HostSessionListSnapshot | null) {
  const projection = subagentProjection(id, list)
  if (projection?.values?.subagentCatalog !== undefined) return
  if (projection?.state === undefined || projection.state === 'idle') void sessions.refreshProjections?.(id)
}

export function hostUiSession(lookup: HostServiceLookup | null | undefined): HostUiSessionService | null {
  const uiSession = lookup?.get('uiSession') as HostUiSessionService | undefined
  return uiSession ?? null
}

/**
 * Live per-session status: the per-session map every status reader follows. The
 * host offers it either as the standalone `uiSession.sessionStatus` service or
 * as a property of the `uiSession` service (the desktop app ships the property,
 * not the service), so the property is read when the service lookup misses.
 */
export function hostSessionStatus(lookup: HostServiceLookup | null | undefined): HostSessionStatusService | null {
  const direct = associatedService(lookup, 'uiSession.sessionStatus') as HostSessionStatusService | undefined
  if (direct !== undefined && direct !== null) return direct
  return hostUiSession(lookup)?.sessionStatus ?? null
}

export function hostModelDirectories(lookup: HostServiceLookup | null | undefined): HostModelDirectoriesService | null {
  const directories = lookup?.get('modelDirectories') as HostModelDirectoriesService | undefined
  return directories ?? null
}

export function hostLocale(lookup: HostServiceLookup | null | undefined): HostLocaleService | null {
  const locale = lookup?.get('locale') as HostLocaleService | undefined
  return locale ?? null
}

export function hostConversation(lookup: HostServiceLookup | null | undefined): HostConversationService | null {
  const conversation = lookup?.get('conversation') as HostConversationService | undefined
  return conversation ?? null
}

export function hostShortcuts(lookup: HostServiceLookup | null | undefined): HostShortcutsService | null {
  const shortcuts = lookup?.get('shortcuts') as HostShortcutsService | undefined
  return shortcuts ?? null
}

/** The slot registry, read from the scope that injected it (D75). */
export function hostSlots(lookup: HostServiceLookup): HostSlotsService | null {
  const slots = lookup.get('slots') as HostSlotsService | undefined
  return slots ?? null
}

/** One component handed to a host slot, under the declaration it is registered with. */
export interface SlotEntry {
  options: HostSlotOptions & { name: string }
  component: unknown
}

/**
 * Run `use` with the slot registry once the host serves it, in the scope that injected it (D75): the plugin's own context does not hand the registry out. Disposing the returned scope runs the effects `use` registered; a host without late services has no registry and gets null.
 */
export function withSlots(ctx: HostContext, use: (slots: HostSlotsService, scope: HostContext) => void): HostFiber | null {
  if (typeof ctx.inject !== 'function') return null
  return ctx.inject(['slots'], scope => {
    const slots = hostSlots(scope)
    if (slots === null || typeof slots.inject !== 'function') return
    use(slots, scope)
  })
}

/** Hand components to host slots, each as soon as its slot is declared (D76); disposing the returned scope takes every entry back. */
export function registerSlotEntries(ctx: HostContext, entries: readonly SlotEntry[], label: string): HostFiber | null {
  return withSlots(ctx, (slots, scope) => {
    for (const entry of entries) {
      scope.effect(() => slots.inject(entry.options.name, () => slots.register(entry.options, entry.component)), label)
    }
  })
}

/**
 * The sidebar's pin list, read from the face its own registration injects: the
 * host keeps no service for it, and the list lives in the sidebar plugin's
 * memory, so the registration is the one seat that hands it out. The unpinned
 * source keeps its identity for as long as the sidebar plugin stands, which is
 * how a reload of that plugin shows. Null while no sidebar registers.
 */
export function hostSidebarPins(slots: HostSlotsService): HostSidebarPins | null {
  for (const entry of slots.entries('sidebar')) {
    if (typeof entry.inject !== 'function') continue
    const face = entry.inject()
    const unpinned = face.hooks?.entryPins as HostSidebarPins['unpinned'] | undefined
    const setPinned = face.setPinned as HostSidebarPins['setPinned'] | undefined
    if (unpinned !== undefined && typeof setPinned === 'function') return { unpinned, setPinned }
  }
  return null
}

/** The Agent Teams service behind the remote; null where the host mounts no team mode. */
export function hostRemoteAgentTeams(lookup: HostServiceLookup | null | undefined): HostAgentTeamsRemote | null {
  return associatedService(lookup, 'remote.agentTeams') as HostAgentTeamsRemote | undefined ?? null
}

/** The client remote: the endpoint every service behind it is reached through. */
export function hostRemote(lookup: HostServiceLookup | null | undefined): HostValue {
  return lookup?.get('remote')
}

export function hostRemoteAccount(lookup: HostServiceLookup | null | undefined): HostAccountService | null {
  const account = associatedService(lookup, 'remote.account') as HostAccountService | undefined
  return account ?? null
}

export function hostRemoteSession(lookup: HostServiceLookup | null | undefined): HostValue {
  return associatedService(lookup, 'remote.session')
}

/** One session's title, written through the host's own rename (`session.rename`, the call behind the host's rename dialog); null where the host carries no session remote or no rename on it. */
export function hostRenameSession(lookup: HostServiceLookup | null | undefined, sessionId: string, title: string): Promise<HostSessionRenameAnswer> | null {
  const session = hostRemoteSession(lookup)
  if (session === null || session === undefined || typeof session.rename !== 'function') return null
  return session.rename({ sessionId, title }) as Promise<HostSessionRenameAnswer>
}

export function hostRemotePermissionPresets(lookup: HostServiceLookup | null | undefined): HostValue {
  return associatedService(lookup, 'remote.permissionPresets')
}

export function hostWorkspaces(lookup: HostServiceLookup | null | undefined): HostWorkspacesService | null {
  const workspaces = lookup?.get('workspaces') as HostWorkspacesService | undefined
  return workspaces ?? null
}

/** The slot the workspace browser registers under, with the store it renders from. */
const WORKSPACE_VIEW_SLOT = 'sidebar.workspaces'

/**
 * The view store each slot registry last answered (or null for none), kept
 * until that registry announces a change to the browser's registration. A
 * registry that announces nothing is walked on every read. The key is the host's
 * registry object, so an entry goes with the registry it was read from.
 */
const workspaceViews = new WeakMap<HostSlotsService, HostWorkspaceViewStore | null>()
/** Active slot subscriptions invalidating `workspaceViews`, released when the generation ends. */
const workspaceViewStops = new Set<() => void>()

/** Drop every slot subscription opened by `hostWorkspaceView` when the generation tears down (D12). */
export function closeHostServices() {
  for (const stop of [...workspaceViewStops]) {
    workspaceViewStops.delete(stop)
    try { stop() } catch (error) { reportError(error) }
  }
}

/** Walk the browser's registration for its store; null when that shape is absent. */
function findWorkspaceView(slots: HostSlotsService): HostWorkspaceViewStore | null {
  const entries = slots.entries(WORKSPACE_VIEW_SLOT)
  for (let i = 0; i < entries.length; i++) {
    const declaration = entries[i].store
    if (declaration === undefined) continue
    const view = declaration.create() as unknown as HostWorkspaceViewStore
    if (view === null || typeof view !== 'object') continue
    if (typeof view.getSnapshot !== 'function') continue
    if (typeof view.actions?.setArchivedFilter !== 'function' || typeof view.actions?.setGroupBy !== 'function') continue
    return view
  }
  return null
}

/**
 * The workspace browser's viewing store: the grouping and the archived filter behind the host's own view menu. The host registers its browser under `sidebar.workspaces` with a store whose `create` answers the rendered instance, so a write here is the menu's own. Null when that shape is absent, and the caller stays off rather than mounting a control that cannot drive the host (D12).
 *
 * The sidebar's passes read it every frame they run, so the walk is paid once per registration: the answer is kept until the registry says the browser's registration changed, and the subscription that says so ends with that one announcement.
 */
export function hostWorkspaceView(lookup: HostContext | null | undefined): HostWorkspaceViewStore | null {
  const slots = lookup === null || lookup === undefined ? null : hostSlots(lookup)
  if (slots === null) return null
  const kept = workspaceViews.get(slots)
  if (kept !== undefined) return kept
  const view = findWorkspaceView(slots)
  if (typeof slots.subscribe === 'function') {
    workspaceViews.set(slots, view)
    const release = () => {
      workspaceViews.delete(slots)
      workspaceViewStops.delete(release)
      stop()
    }
    const stop = slots.subscribe(WORKSPACE_VIEW_SLOT, release)
    workspaceViewStops.add(release)
  }
  return view
}

/**
 * The shell's workspace actions: open a session, start one. Null when the host
 * carries no such service; a caller that can run against one guards at the call
 * site and fails with a reason (D12).
 */
export function hostUiWorkspace(lookup: HostServiceLookup | null | undefined): HostUiWorkspaceService | null {
  return (lookup?.get('uiWorkspace') as HostUiWorkspaceService | undefined) ?? null
}

function hostRightPane(lookup: HostServiceLookup): HostValue {
  return lookup.get('sidebarRight')
}

function safeOccurrence(
  sidebar: HostSidebarRightService,
  sessionId: string | undefined,
  tabId: string,
): HostSidebarRightTabOccurrence | null {
  if (!sessionId || typeof sidebar.tabDomain?.occurrence !== 'function') return null
  try {
    return sidebar.tabDomain.occurrence(sessionId, { id: tabId })
  } catch {
    // D12: an uncommitted or already removed occurrence throws here; treat it as absent on teardown or older hosts.
    return null
  }
}

function createRightPageControl(
  sidebar: HostSidebarRightService,
  sessionId: string | undefined,
  guards: Map<string, (tab: HostSidebarRightTabRecord) => void | false>,
): HostRightPageControl {
  const keyFor = (tabId: string) => `${sessionId ?? ''}\0${tabId}`
  return {
    retain(tabId) {
      const occ = safeOccurrence(sidebar, sessionId, tabId)
      if (typeof occ?.retain !== 'function') return () => {}
      return occ.retain()
    },
    markDirty(tabId) {
      const occ = safeOccurrence(sidebar, sessionId, tabId)
      if (typeof occ?.markDirty !== 'function') return () => {}
      return occ.markDirty()
    },
    canInterceptClose(tabId) {
      // DSH 0.4.0-rc.2 exposes registerCloseHandler but ignores `false`; probe occurrence.markDirty to gate interception.
      const occ = safeOccurrence(sidebar, sessionId, tabId)
      return typeof occ?.markDirty === 'function'
    },
    onCloseRequest(tabId, handler) {
      if (!sessionId) return () => {}
      const key = keyFor(tabId)
      guards.set(key, handler)
      return () => {
        if (guards.get(key) === handler) guards.delete(key)
      }
    },
    reveal(tabId) {
      if (!sessionId || sidebar.mounted?.getSnapshot() !== sessionId) return
      sidebar.focus?.(tabId, { reveal: true })
    },
    close(tabId) {
      if (!sessionId) return
      sidebar.closeIn?.(sessionId, tabId)
    },
  }
}

/** A singleton page in the same session pane that hosts files and terminals. */
export function registerRightPage(ctx: HostContext, id: string, title: () => string, component: unknown,
  connect: (open: () => boolean) => () => void, options?: HostRightPageOptions) {
  return ctx.inject?.(['slots', 'sidebarRight', 'sidebarRightTabs'], scope => {
    const slots = hostSlots(scope)
    const tabs = scope.get('sidebarRightTabs') as HostSidebarRightTabsService | undefined
    const sidebar = hostRightPane(scope) as HostSidebarRightService | undefined
    if (!slots || !tabs?.register || !sidebar?.openTab) return
    const name = 'sidebar.right.pane.tab'
    const guards = new Map<string, (tab: HostSidebarRightTabRecord) => void | false>()
    scope.effect(() => tabs.register({
      id,
      kind: id,
      title,
      ...(options?.keepMounted === true ? { keepMounted: true } : {}),
    }), id)
    scope.effect(() => slots.inject(name, () => slots.register({
      name,
      key: id,
      inject: (sessionId?: string) => ({ rightPage: createRightPageControl(sidebar, sessionId, guards) }),
    }, component)), id)
    if (typeof sidebar.registerCloseHandler === 'function') {
      const registerClose = sidebar.registerCloseHandler.bind(sidebar)
      scope.effect(() => {
        const unregister = registerClose(id, (sessionId, tab) => {
          const guard = guards.get(`${sessionId}\0${tab.id}`)
          if (guard === undefined) return undefined
          if (typeof safeOccurrence(sidebar, sessionId, tab.id)?.markDirty !== 'function') return undefined
          return guard(tab)
        })
        return () => {
          guards.clear()
          unregister()
        }
      }, id)
    }
    scope.effect(() => connect(() => {
      if (!sidebar.mounted?.getSnapshot()) return false
      sidebar.openTab(id)
      return true
    }), id)
  })
}

/** Open a file in the host's preview through its canonical resource address (D3, D113). */
export function openHostFile(
  lookup: HostServiceLookup,
  sessionId: string,
  directory: string | undefined,
  path: string,
  hostId?: string,
  addressFor: (sessionId: string, cwd: string | undefined, path: string, hostId?: string) => string = fileAddressFor,
): void {
  const sidebar = hostRightPane(lookup)
  if (typeof sidebar?.openResource !== 'function') throw new Error('the host has no file preview controller')
  const address = hostId !== undefined && hostId !== ''
    ? addressFor(sessionId, directory, path, hostId)
    : addressFor(sessionId, directory, path)
  sidebar.openResource(address)
}

export function hostPluginNavigation(lookup: HostServiceLookup | null | undefined): HostValue {
  return lookup?.get('pluginNavigation')
}

/**
 * Report whether a host slot is declared through `slots.inject`'s declaration
 * lifetime, for callers that read or bridge an existing slot rather than
 * registering into it. `listener` receives true while the declaration stands and
 * false when it is withdrawn or the returned fiber is disposed. Null fiber where
 * the host carries no slot service.
 */
export function watchSlotDeclared(ctx: HostContext, name: string, label: string, listener: (declared: boolean) => void): HostFiber | null {
  return withSlots(ctx, (slots, scope) => {
    scope.effect(() => slots.inject(name, () => {
      listener(true)
      return () => { listener(false) }
    }), label)
  })
}

const pluginSectionNavigations = new WeakMap<object, HostPluginSectionNavigation>()

/** `pluginNavigation.openSection` when the host serves it (DSH 0.4 section navigation), else null. */
export function hostPluginSectionNavigation(lookup: HostServiceLookup | null | undefined): HostPluginSectionNavigation | null {
  const nav = lookup?.get('pluginNavigation') as object | null | undefined
  if (nav === null || nav === undefined || typeof (nav as { openSection?: unknown }).openSection !== 'function') return null
  const held = pluginSectionNavigations.get(nav)
  if (held !== undefined) return held
  const openSection = (nav as { openSection: (sectionId: string, entryId: string) => void }).openSection
  const face: HostPluginSectionNavigation = { openSection: (sectionId, entryId) => { openSection.call(nav, sectionId, entryId) } }
  pluginSectionNavigations.set(nav, face)
  return face
}

/**
 * The contributed workspace sections' aggregated observable, read from the
 * Plugins page's `main` slot registration face (`hooks.sections`, the same seat
 * the page itself renders from). Subscribing attaches each section's source.
 * Null on hosts without a contributed-section ledger or face.
 */
interface PluginManagerMainFace {
  hooks?: Record<string, unknown>
  ensure?: unknown
}

function pluginManagerMainFace(slots: HostSlotsService | null): PluginManagerMainFace | null {
  if (slots === null || typeof slots.entries !== 'function') return null
  for (const entry of slots.entries('main')) {
    if (entry.options.key !== 'plugins' || typeof entry.inject !== 'function') continue
    const face = entry.inject() as PluginManagerMainFace
    if (face !== null && typeof face === 'object') return face
  }
  return null
}

function faceSnapshotSource<Snapshot>(face: PluginManagerMainFace | null, key: string): HostSnapshotSource<Snapshot> | null {
  const source = face?.hooks?.[key] as Partial<HostSnapshotSource<Snapshot>> | undefined
  if (source === undefined || source === null || typeof source !== 'object') return null
  return typeof source.getSnapshot === 'function' && typeof source.subscribe === 'function'
    ? source as HostSnapshotSource<Snapshot>
    : null
}

export function hostPluginSectionsSource(slots: HostSlotsService | null): HostSnapshotSource<readonly HostPluginSectionGroup[]> | null {
  return faceSnapshotSource(pluginManagerMainFace(slots), 'sections')
}

/**
 * The Plugins page's own `pluginManager` store (`hooks.pluginManager`) and `ensure` hook from the `main` slot face:
 * `state.packages` is the exact input the page filters into `listedByName` to choose package detail vs section detail.
 */
export function hostPluginPackagesSource(slots: HostSlotsService | null): { source: HostSnapshotSource<HostPluginPackagesSnapshot>, ensure: (() => void) | null } | null {
  const face = pluginManagerMainFace(slots)
  const source = faceSnapshotSource<HostPluginPackagesSnapshot>(face, 'pluginManager')
  if (face === null || source === null) return null
  const ensure = face.ensure
  return { source, ensure: typeof ensure === 'function' ? () => { (ensure as () => void)() } : null }
}

export function hostLayout(lookup: HostServiceLookup | null | undefined): HostValue {
  return lookup?.get('layout')
}

/** The installed plugin inventory, behind the remote; read only by profileBundles, so it stays out of the access surface. */
function hostRemotePluginInventory(lookup: HostServiceLookup | null | undefined): HostValue {
  return associatedService(lookup, 'remote.pluginInventory')
}

/** The plugin manager behind the remote; read only by profileBundles, so it stays out of the access surface. */
function hostRemotePluginManager(lookup: HostServiceLookup | null | undefined): HostValue {
  return associatedService(lookup, 'remote.pluginManager')
}

/**
 * The bundles the profile carries, those that loaded: the inventory is read first because the manager Remote is mounted whether or not a profile is managed, and only the inventory says whether one is.
 * @returns null where the host carries neither service; otherwise a promise for the list, rejected when either service answers with an error.
 */
export function profileBundles(lookup: HostServiceLookup | null | undefined): Promise<HostPluginBundle[]> | null {
  const inventory = hostRemotePluginInventory(lookup)
  const manager = hostRemotePluginManager(lookup)
  if (!inventory || !manager) return null
  return inventory.list().then((answer: HostInventoryAnswer) => {
    if (!answer.ok) throw new Error(answer.error?.message ?? 'the plugin inventory answered without a reason')
    if (answer.value.managementAvailable !== true) return []
    // The remote method takes one options object; a call without it is refused.
    return manager.listBundles({}).then((bundles: HostBundleListAnswer) => {
      if (!bundles.ok) throw new Error(bundles.error?.message ?? 'the plugin manager answered without a reason')
      return bundles.value.filter((bundle) => bundle.error === undefined)
    })
  })
}

export function hostRemoteSkills(lookup: HostServiceLookup | null | undefined): HostValue {
  return associatedService(lookup, 'remote.skills')
}

/** The host's settings-form service (`configForms`, D75); null where the host serves no namespaces to the browser. */
export function hostConfigForms(lookup: HostServiceLookup | null | undefined): HostConfigFormsService | null {
  const forms = lookup?.get('configForms') as HostConfigFormsService | undefined
  return typeof forms?.get === 'function' ? forms : null
}
