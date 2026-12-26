import type { HostArchivedFilter, HostSessionGroupBy, HostWorkspaceViewSnapshot, HostWorkspaceViewStore } from '@dsh-claude-style/contracts/services'

/** The section's view (工作区 / 已归档 / 全部), as far as the host's own view store tells it. */
export type WorkspaceView = 'active' | 'archived' | 'all'

/** The reader's grouping in 工作区 and 全部, outliving a reload spent in 已归档. */
const GROUP_BY_STORAGE = 'dsh-claude-style.workspaceGroupBy'
const DATE_BACKUP = 'dsh-claude-group-before-date-view'

// D88: the date view survives a workspace menu reinstall. Only the store
// actually borrowed by this generation can have a borrowed flat grouping.
const borrowed = new WeakMap<HostWorkspaceViewStore, HostSessionGroupBy>()

/** A reader can choose flat explicitly, so a missing backup is distinct from flat. */
function storedGroup(key: string): HostSessionGroupBy | null {
  try {
    const stored = localStorage.getItem(key)
    if (stored === 'workspace' || stored === 'workspace-tree' || stored === 'flat') return stored
  } catch {
    // Storage may be disabled. In-memory restoration still works until reload.
  }
  return null
}

function storeGroup(key: string, group: HostSessionGroupBy | null) {
  try {
    if (group === null) localStorage.removeItem(key)
    else localStorage.setItem(key, group)
  } catch {
    // A private browser can refuse persistence without invalidating this lease.
  }
}

/** The store's filter, with a snapshot older than the filter read as the host reads it. */
function filterOf(snapshot: HostWorkspaceViewSnapshot): HostArchivedFilter {
  return snapshot.archivedFilter === 'show' || snapshot.archivedFilter === 'only' ? snapshot.archivedFilter : 'default'
}

function groupOf(snapshot: HostWorkspaceViewSnapshot): HostSessionGroupBy {
  return snapshot.groupBy === 'workspace-tree' || snapshot.groupBy === 'flat' ? snapshot.groupBy : 'workspace'
}

/** D88: only restore our own write, even if a host pick races the bell or teardown. */
function restoreFlat(store: HostWorkspaceViewStore, previous: HostSessionGroupBy) {
  if (previous !== 'flat' && groupOf(store.getSnapshot()) === 'flat') store.actions.setGroupBy(previous)
  storeGroup(DATE_BACKUP, null)
}

/** The host registers late and persists groupBy even across an unclean exit. */
export function createDateGrouping(read: () => HostWorkspaceViewStore | null) {
  let held: HostWorkspaceViewStore | null = null
  let healed = false

  function current() {
    const store = read()
    if (typeof store?.getSnapshot !== 'function' || typeof store.actions?.setGroupBy !== 'function') return null
    return store
  }

  function heal() {
    if (healed) return
    const store = current()
    if (store === null) return
    const previous = storedGroup(DATE_BACKUP)
    if (previous !== null && !borrowed.has(store)) restoreFlat(store, previous)
    healed = true
  }

  function borrowFlat() {
    const store = current()
    if (store === null || (held !== null && store !== held)) return 'unavailable'
    const snapshot = store.getSnapshot()
    if (filterOf(snapshot) !== 'default') return 'archived'
    const group = groupOf(snapshot)
    if (held !== null) return group === 'flat' ? 'flat' : 'unavailable'
    held = store
    borrowed.set(store, group)
    if (group !== 'flat') {
      storeGroup(DATE_BACKUP, group)
      store.actions.setGroupBy('flat')
    }
    return 'flat'
  }

  function release() {
    if (held === null) return
    const store = held
    held = null
    const previous = borrowed.get(store)
    borrowed.delete(store)
    // Keep the recovery record if the registration vanished mid-lease (D43).
    if (current() !== store) healed = false
    else if (previous !== undefined) restoreFlat(store, previous)
  }

  return { heal, borrowFlat, release }
}

/**
 * The host's view store, followed: the host's view menu and the archive notice's
 * 「筛选已归档会话」 write the same state, so a change made there moves the
 * menu with it. 工作区 reads `default`, 全部 reads `show` (the host's own tree
 * keeps archived rows among the others), and 已归档 reads `only`, where the
 * skin's own paged list owns the seat. A grouping change while 工作区 or 全部
 * is the reader's and becomes the one a later 已归档 visit puts back.
 *
 * The store is the registration the host keeps under `sidebar.workspaces`
 * (packages/engine/src/host.ts `hostWorkspaceView`), the same
 * instance its own view menu writes; the grouping the reader had before 已归档
 * is put back on the way out, and kept in this browser for a reload spent
 * inside 已归档.
 */
export function createViewStoreFollower() {
  /** The host's view store; null until its registration is on the page. */
  let store: HostWorkspaceViewStore | null = null
  let view: WorkspaceView = 'active'
  /**
   * The filter the store answered last: a write of the skin's own is not read
   * back as a change of the reader's, and the filter before an archived visit
   * is what tells a return from a pick.
   */
  let seenFilter: HostArchivedFilter | null = null
  /** The reader's own grouping across visits to 已归档 and reloads. */
  let activeGroupBy: HostSessionGroupBy = storedGroup(GROUP_BY_STORAGE) ?? 'workspace'
  const listeners: (() => void)[] = []
  let disposed = false

  /** The host's view store, once the browser's registration is on the page. */
  function attach(next: HostWorkspaceViewStore) {
    store = next
  }

  function attached() {
    return store !== null
  }

  function currentView() {
    return view
  }

  function subscribe(listener: () => void) {
    listeners.push(listener)
    return () => {
      const at = listeners.indexOf(listener)
      if (at !== -1) listeners.splice(at, 1)
    }
  }

  function notify() {
    const current = listeners.slice()
    for (let i = 0; i < current.length; i++) current[i]()
  }

  function setView(next: WorkspaceView) {
    if (next === view) return
    view = next
    notify()
  }

  /** The reader's grouping, kept for the way out of 已归档 and across a reload inside it. */
  function rememberGroup(group: HostSessionGroupBy) {
    activeGroupBy = group
    storeGroup(GROUP_BY_STORAGE, group)
  }

  /**
   * Follow the host's store. Its view menu and the archive notice's
   * 「筛选已归档会话」 write the same state, so a change made there moves the
   * menu with it: `default` is 工作区, `show` is 全部 (the host's tree keeps
   * archived rows among the others), `only` is 已归档, where the skin's list
   * owns the seat and the grouping is forced flat. A grouping change while
   * 工作区 or 全部 is the reader's and becomes the one a later 已归档 visit
   * puts back.
   */
  function reconcile() {
    const followed = store
    if (followed === null || disposed) return
    const snapshot = followed.getSnapshot()
    const filter = filterOf(snapshot)
    const group = groupOf(snapshot)
    const dated = borrowed.has(followed)
    const previous = seenFilter
    seenFilter = filter
    if (filter === 'only') {
      setView('archived')
      // The flat list 已归档 runs in is the skin's arrangement, not the reader's
      // grouping: only a filter that was not already the archived one tells the
      // two apart.
      if (!dated) {
        if (previous === 'default' || previous === 'show') rememberGroup(group)
        else if (previous === null && group !== 'flat') rememberGroup(group)
      }
      if (group !== 'flat') followed.actions.setGroupBy('flat')
      return
    }
    setView(filter === 'show' ? 'all' : 'active')
    if (previous === 'only') {
      // Leaving 已归档 puts the reader's grouping back; the flat the page forced
      // is not his.
      if (!dated && group !== activeGroupBy) followed.actions.setGroupBy(activeGroupBy)
    } else if (group !== activeGroupBy && (!dated || group !== 'flat')) {
      // D88: a non-flat pick belongs to the reader even before the date view yields.
      rememberGroup(group)
    }
  }

  /**
   * The menu's own pick: write the host's filter and grouping, then let the
   * next pass follow the store's answer. The store keeps both, so the choice
   * survives a reload without the skin persisting anything but the reader's
   * grouping.
   */
  function drive(next: WorkspaceView) {
    const followed = store
    if (followed === null) return
    const dated = borrowed.has(followed)
    if (next === 'archived') {
      const snapshot = followed.getSnapshot()
      if (filterOf(snapshot) !== 'only' && !dated) rememberGroup(groupOf(snapshot))
      followed.actions.setArchivedFilter('only')
      followed.actions.setGroupBy('flat')
      seenFilter = 'only'
    } else {
      followed.actions.setArchivedFilter(next === 'all' ? 'show' : 'default')
      // While date-groups owns the flat list (D88), keep flat intact and preserve the reader's saved activeGroupBy.
      if (!dated) followed.actions.setGroupBy(activeGroupBy)
      seenFilter = next === 'all' ? 'show' : 'default'
    }
    setView(next)
  }

  /**
   * The view's listeners, run without a change: a locale switch has to reach
   * what the view already rendered (the row actions' labels).
   */
  function refresh() {
    notify()
  }

  return { attach, attached, view: currentView, subscribe, reconcile, drive, refresh, dispose() { disposed = true } }
}
