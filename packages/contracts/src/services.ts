/**
 * Minimal host service shapes the skin uses, checked against live hosts (D3, D92).
 * `ctx.get` may return undefined for an unmounted service; callers must keep that boundary (D12).
 */

/** A host value that publishes snapshots and changes: sessions, projections, chat. */
export interface HostSnapshotSource<Snapshot> {
  getSnapshot(): Snapshot
  subscribe(listener: () => void): () => void
}

/** The Agent Teams remote: it saves one session's team selection and answers with the host's outcome. */
export interface HostAgentTeamsRemote {
  setEnabled(sessionId: string, enabled: boolean): Promise<{ ok: true } | { ok: false, error: { message: string } }>
}

/** The session's `agentTeam` projection: the saved selection. */
export interface HostAgentTeamProjection {
  enabled: boolean
}

/** The session's `modelSelection` projection: `lastUsed` stays null until the session records a model request. */
export interface HostModelSelectionProjection {
  lastUsed: unknown
}

/** The session list's own snapshot: every row's summary. */
export interface HostSessionListSnapshot {
  /** `pending` until the host's list has answered; the readers wait for `ready`. */
  phase?: string
  ids: string[]
  byId: Record<string, HostSessionSummary>
  /** Per-session projection values the list carries, such as a session's subagent catalog. */
  projectionsBySession: Record<string, { values?: { subagentCatalog?: unknown[] } }>
}

/** One row of the session list: what the search palette and the home figures read of it. */
export interface HostSessionSummary {
  id: string
  /** Whether it runs right now (the mascot's crowd count). */
  running?: boolean
  /** `subagent` or `side` for child/side conversations hidden from the main sidebar and search lists. */
  origin?: string
  /** A placeholder the host never prompted. */
  blank?: boolean
  displayTitle: string
  updatedAt: number
}

/** Whether a session origin belongs to a child or side conversation hidden from the main sidebar and search lists. */
export function isNonPrimarySessionOrigin(origin: string | undefined): boolean {
  return origin === 'subagent' || origin === 'side'
}

/** The workspace list (`workspaces.list`): the workspace rows, and which sessions are archived. */
export interface HostWorkspaceListSnapshot {
  /** `pending` until the host's list has answered; the readers wait for `ready`. */
  phase?: string
  items: HostWorkspaceRow[]
  archivedSessionIds: string[]
  /** Sessions whose permanent deletion is still in flight on the host. */
  deletingSessionIds?: readonly string[]
  /** Absent while the host has not published its session pin set. */
  pinnedSessionIds?: readonly string[]
  /** Absent on hosts older than 0.4.1-alpha.2 where persistence capabilities are not published. */
  readonly capabilities?: { readonly sessionDelete?: boolean }
}

/** One workspace: its identity, its name, where it lives, and the sessions under it. */
interface HostWorkspaceRow {
  workspaceId: string
  title: string
  path: string
  sessionIds: string[]
}

/** The `workspaces` service: the list, and taking one session back out of the archive. */
export interface HostWorkspacesService {
  list: HostSnapshotSource<HostWorkspaceListSnapshot>
  /** Take a session out of the archive; it rejects when the host refuses. */
  unarchiveSession(id: string): Promise<unknown>
}

/** The workspace picker owner share on DSH 0.2.2-rc.5 through 0.2.3-alpha.4 (D3). */
export interface HostWorkspacePickerOwner<Anchor> {
  open: boolean
  anchorRef: { readonly current: Anchor | null }
  /** The projected pick can precede the session that owns the composer. */
  selectedId: string | undefined
  onPick(id: string): void
  onClose(): void
}

/** Session-list grouping: sibling Workspace sections, a Workspace tree, or one flat list. */
export type HostSessionGroupBy = 'workspace' | 'workspace-tree' | 'flat'

/** Session order: the reader's saved positions or current recency. */
export type HostSessionOrderBy = 'manual' | 'updated'

/** Which archived rows the host's tree shows: `default` hides them, `show` keeps them, `only` shows nothing else. */
export type HostArchivedFilter = 'default' | 'show' | 'only'

/** The workspace browser's view state, as the host's own view menu reads it. */
export interface HostWorkspaceViewSnapshot {
  groupBy: HostSessionGroupBy
  /** Absent in hosts that predate manual ordering; ordering features stand down. */
  orderBy?: HostSessionOrderBy
  /** Absent until the host filters; a missing value reads as `default`. */
  archivedFilter?: HostArchivedFilter
}

/** `sidebar.workspaces` returns the view menu's own store; writes through `actions` drive that menu. */
export interface HostWorkspaceViewStore {
  getSnapshot(): HostWorkspaceViewSnapshot
  /** The rendered view instance publishes ordering changes even when no row moves. */
  subscribe?(listener: () => void): () => void
  actions: {
    setGroupBy(mode: HostSessionGroupBy): void
    setArchivedFilter(filter: HostArchivedFilter): void
  }
}

/** One shortcut row: its command id, its label, its keycaps and its aliases. */
export interface HostShortcutRow {
  id: string
  label?: string
  /** The keycaps the command answers to; empty where the host names none. */
  keys: string[]
  aliases?: string[]
}

/** The `shortcuts` service: the command catalog and the fixed one. */
export interface HostShortcutsService {
  catalog: HostSnapshotSource<HostShortcutRow[]>
  fixedCatalog: HostSnapshotSource<HostShortcutRow[]>
}

/** `inject` waits for slot declaration; both registration calls return their undo function (D76). */
export interface HostSlotsService {
  entries(key: string): HostSlotRegistration[]
  /** The entries a list slot renders: one per id, the winner of each, as its owner reads them. */
  entriesOfSlot(key: string): HostSlotRegistration[]
  inject(key: string, callback: () => (() => void) | void): () => void
  register(options: HostSlotOptions, component: unknown): () => void
  /** Subscribe to registration changes for one slot key; absent on stand-in doubles that never mutate it. */
  subscribe?(key: string, listener: () => void): () => void
}

/** One entry's own declaration: the slot it fills, the key or id it stands under, and where it stands among the others. */
export interface HostSlotOptions {
  name?: string
  id?: string
  key?: string
  order?: number
  priority?: number
  locale?: string
  label?(): string
  inject?(sessionId?: string): Record<string, unknown>
}

/** The sidebar's pin list, as its registration's business face hands it out: the unpinned panel ids (held in memory until the host plugin reloads) and the one write. */
export interface HostSidebarPins {
  unpinned: HostSnapshotSource<readonly string[]>
  setPinned(id: string, pinned: boolean): void
}

/** One sidebar entry of a contributed Plugins workspace section (`pluginSections` snapshot). */
export interface HostPluginSectionEntry {
  id: string
  label: string
  packageName?: string
  iconSrc?: string
}

/** One contributed Plugins workspace section's current snapshot (`plugins.section.detail` keys its renderer by section id). */
export interface HostPluginSectionSnapshot {
  label: string
  entries: readonly HostPluginSectionEntry[]
  action?: { entryId?: string, label?: string }
}

/** One entry of the aggregated `sections` observable on the Plugins page's `main` slot face. */
export interface HostPluginSectionGroup {
  id: string
  snapshot: HostPluginSectionSnapshot
}

/** `pluginNavigation` members for opening a contributed section's entry without changing the session. */
export interface HostPluginSectionNavigation {
  openSection(sectionId: string, entryId: string): void
}

/** One registered slot entry: how it was declared, the component the owner renders, and the store it hands out. */
export interface HostSlotRegistration {
  /** A label is a string or a thunk the owner re-reads on every projection, so it follows the locale; `order` orders hoc layers, lowest outermost. */
  options: { id?: string, key?: string, label?: string | (() => string), priority?: number, order?: number }
  /** The React component the slot's owner renders for this entry. */
  component?: unknown
  /** The dictionary namespace the owner binds into the entry's `t` prop. */
  locale?: string
  store?: { create(): HostSlotStore }
  /** The registrant's business face; a session-scoped slot hands it the session id, and the sidebar's carries its pin list. */
  inject?(sessionId?: string): Record<string, unknown> & {
    setPinned?: unknown
    hooks?: Record<string, unknown> & { entryPins?: unknown }
    keyedHooks?: Record<string, unknown>
  }
}

/** One customizable panel, as the sidebar's More menu hands it to its rows; Plugins is never one. */
export interface HostPanelActionEntry {
  id: string
  label: string
  pinned: boolean
  active?: boolean
}

/** The owner props of a row in the sidebar's More menu (`sidebar.panellist.actions`). */
export interface HostPanelActionsProps {
  /** Customizable panels in the sidebar's own order. */
  entries: readonly HostPanelActionEntry[]
  /** Open a panel by id; the sidebar does the selecting. */
  onOpen(id: string): void
  /** Pin a panel to the sidebar (true) or unpin it (false); the sidebar's own pin list takes the change. */
  onPinnedChange(id: string, pinned: boolean): void
  /** Close the More menu. */
  onDismiss(): void
}

/** A slot's own store, as far as the palette presses it (the shortcut reference). */
export interface HostSlotStore {
  actions: { open(): void, search(query: string): void }
}

/** The profile manager's plugin inventory: whether it can manage anything at all. */
export interface HostInventoryAnswer {
  ok?: boolean
  error?: { message?: string }
  value: { managementAvailable?: boolean }
}

/** One plugin bundle the profile manager lists; a bundle that failed to load carries `error`. */
export interface HostPluginBundle {
  name: string
  error?: unknown
  /** The bundle's own description, for a bundle whose manifest names none. */
  description?: string
  /** The bundle's own manifest text, which the host resolves through the locale service. */
  meta?: { title?: unknown, description?: unknown, icon?: string }
  /** The installed package's version, when its manifest declares one. */
  version?: string
}

/** One package record in the Plugins manager's `pluginManager` store (`PackageView` fields the page's `listed` filter reads). */
export interface HostPluginPackageInfo {
  name: string
  official?: boolean
  installed?: boolean
  enabled?: boolean
  listedByDefault?: boolean
  error?: unknown
  rows?: readonly { enabled?: boolean }[]
}

/** The Plugins manager store snapshot `PluginManagerPage` filters into `listed` and `listedByName` (`state.packages`). */
export interface HostPluginPackagesSnapshot {
  status?: string
  packages?: readonly HostPluginPackageInfo[]
}

/** The plugin manager's answer to `listBundles({})`. */
export interface HostBundleListAnswer {
  ok?: boolean
  error?: { message?: string }
  value: HostPluginBundle[]
}

/** One skill of the open session's catalog. */
export interface HostSkill {
  name: string
  description?: string
}

/** The skill catalog's answer (`remote.skills.list`). */
export interface HostSkillListAnswer {
  ok?: boolean
  error?: { message?: string }
  value: { skills: HostSkill[] }
}

/** Conversation input is keyed by this binding context; plugin `HostContext` satisfies it structurally. */
export interface HostServiceLookup {
  get(name: string): any
}

/** The `conversation` service: the composer input of one session's context. */
export interface HostConversationService {
  input: { for(ctx: HostServiceLookup): HostConversationInput }
}

/** One session's composer input: its draft, writing it back, and the actions a composer control presses. */
export interface HostConversationInput {
  state: HostSnapshotSource<{ draft: string }>
  setDraft(draft: string): void
  focus(): void
  /** `submit` follows the host send button's action on the current draft. */
  actions?: {
    submit?(): void
    addAttachments?(ids: string[]): void
  }
}

/** The `modelDirectories` service: one session's model directory, by session id. */
export interface HostModelDirectoriesService {
  directoryFor(sessionId: string): HostModelDirectory
}

/** Model loading, selection and reactive catalog state for one session. */
export interface HostModelDirectory {
  store?: HostSnapshotSource<HostModelCatalogSnapshot>
  load?(): Promise<unknown> | undefined
  /** Pick a provider and model; it rejects on a failed selection, which the host's toast reports. */
  select(selection: { provider: string, model: string, reasoningEffort?: string }): Promise<unknown> | undefined
}

/** The model catalog's snapshot: the provider groups, what is picked, and how the load is doing. */
export interface HostModelCatalogSnapshot {
  groups: HostModelGroup[]
  current: { provider: string, model: string, reasoningEffort?: string } | null
  /** The store's load state: `idle` before the first load, `ready` once it answered. */
  status?: string
}

/** One provider group: its id, its display name, and its models. */
export interface HostModelGroup {
  id: string
  name?: string
  models: HostModelEntry[]
}

/** The host's official provider group: the picker's default, and prefs drops a stored id for it. */
export const OFFICIAL_MODEL_GROUP = 'deepseek-official'

/** Signed-in account group; it leads when the API-key catalog is empty without a key. */
export const ACCOUNT_MODEL_GROUP = 'deepseek-account'

/** Tone declared on a host catalog model badge. */
export type HostModelBadgeTone = 'neutral' | 'info' | 'success' | 'warning'

/** Package text supplied by the host: a literal string or translations keyed by lowercase locale id. */
export type HostLocalizedText = string | Readonly<Record<string, string>>

/** Optional selector badge declared by the host's model catalog. */
export interface HostModelBadge {
  text: HostLocalizedText
  tone?: HostModelBadgeTone
}

/** One model: its id, its name, its own description text, its catalog badge, and the reasoning metadata the effort control reads. */
export interface HostModelEntry {
  id: string
  name: string
  /** The host's own description line, which the plugin's copy document overrides when it has one. */
  description?: string
  reasoning?: HostModelReasoning
  /** The host catalog's own selector badge, resolved in the shell's active locale when present. */
  badge?: HostModelBadge
}

/** How a model reasons: its default effort, and the efforts it offers. */
export interface HostModelReasoning {
  defaultEffort?: string
  efforts: { id: string, name: string }[]
}

/** Running and settled tool-call stages carry different fields, hence the optional members. */
export interface HostChatBlock {
  /** Set on a settled node; a running block carries none. */
  kind?: string
  phase?: string
  name?: string
  argsRaw?: string
  /** Stable across running/settled stages; distinguishes calls when the host reuses a row element. */
  callId?: string
  /** The call a settled node reports: its tool name and the raw arguments. */
  call?: { name: string, argsRaw: string }
  isError?: boolean
  /** The host's own error, when the call failed. */
  error?: { code?: string, message?: string, name?: string }
  /** What the tool reported, as the row's hunks read it. */
  meta?: unknown
  /** A settled result's blocks. */
  content?: { type?: string, text?: string }[]
}

/** The live status map (`uiSession.sessionStatus`): how each session is doing right now, by id. */
export interface HostSessionStatusSnapshot extends Iterable<[string, HostSessionStatus]> {
  get(id: string): HostSessionStatus | undefined
  values(): IterableIterator<HostSessionStatus>
}

/** The live status service (`uiSession.sessionStatus`): the per-session map, and the host's own unread mark where the package ships one. */
export interface HostSessionStatusService extends HostSnapshotSource<HostSessionStatusSnapshot> {
  mark?(sessionId: string, unread: boolean): Promise<void>
  readingReady?: HostSnapshotSource<boolean>
}

/** One session's live status: whether it runs, waits on the reader, or finished unread. */
interface HostSessionStatus {
  running?: boolean
  pendingInteraction?: unknown
  completionUnread?: boolean
}

/** A subagent as the session list catalogues it: its id, and the ones it started. */
export interface HostSubagentEntry {
  id: string
}

/** One row of the remote session list (`remote.session.list`): its projections, and when it moved. */
export interface HostSessionRow {
  updatedAt: number
  projections?: { values?: HostSessionProjectionValues }
}

/** Session-list projections used by home usage aggregation. */
interface HostSessionProjectionValues {
  sessionListMetadata?: { blank?: boolean, lastPromptAt?: number }
  tokenUsage?: {
    uncachedInputTokens?: number
    outputTokens?: number
    cacheReadTokens?: number
    cacheWriteTokens?: number
  }
  modelSelection?: { next?: { model?: string }, lastUsed?: { model?: string } }
}

/** What the remote session list answers: whether it worked, and the rows. */
export interface HostRemoteListAnswer {
  ok?: boolean
  value?: { items?: HostSessionRow[] }
}

/** `value.title` is the host-normalized title that the row and header will display. */
export interface HostSessionRenameAnswer {
  ok?: boolean
  value?: { title?: string, seq?: number }
  error?: { message?: string }
}

/** Feed events used by the skin; readers must ignore unknown host event types. */
export type HostSessionEvent =
  | { type: 'turn/end', data: { reason: { kind?: string } } }
  | { type: 'tool/result', data: { message: { isError?: boolean }, error?: { name?: string } } }
  | { type: 'compaction/start', data: { compactionId: string } }
  | { type: 'compaction/end', data: { compactionId: string, error?: unknown } }

/** One entry of a feed window: a live event, or the host's own bookkeeping. */
export interface HostFeedEntry {
  type: string
  event: HostSessionEvent
}

/** `atSeq` is the inclusive source-event boundary; omitted means the latest completed turn. */
export interface HostSessionForkRequest {
  sessionId: string
  atSeq?: number
  increaseTitle?: boolean
  onCreated?(childId: string): void
}

/** The `sessions` service: the list, one session's binding, and a refresh. */
export interface HostSessionsService {
  list: HostSnapshotSource<HostSessionListSnapshot>
  binding(id: string): HostSessionBinding | undefined | null
  /** Fork rejects `atSeq` values that are not source-log event boundaries. */
  fork?(request: HostSessionForkRequest): Promise<string>
  /** Pull the list again; the host's own single-flight refresh, so a pull under way is reused. */
  refresh(): Promise<unknown>
}

/** Session, live event feed and service lookup context for one binding. */
export interface HostSessionBinding {
  session?: HostSession
  eventSource?: HostSnapshotSource<{ entries: HostFeedEntry[], change: HostFeedChange }>
  /** The binding's own context, which its services are read through. */
  ctx: HostServiceLookup
}

/** What the feed's last change was: whether the compaction list was replaced, or one entry arrived. */
export interface HostFeedChange {
  kind: string
  entries?: HostFeedEntry[]
}

/** One session: its projections, which the skin reads by face name, its state, and its command seat. */
export interface HostSession {
  projections?: {
    faceOf(name: string): HostSnapshotSource<unknown>
  }
  /** The session's own state: `open` while the shell has it mounted. */
  getSnapshot?(): { openState?: string }
  /** Run one of the host's own slash commands in this session (`/permission …`); null where the host offers none. */
  command(text: string): Promise<HostCommandResult> | null | undefined
}

/** What a host slash command answers: whether it ran, and what it matched. */
interface HostCommandResult {
  ok?: boolean
  value?: { matched?: boolean, [field: string]: unknown }
}

/** The shell's `uiSession`: which session is selected. */
export interface HostUiSessionService {
  current?: {
    value?: { key?: unknown }
    /** Main-view identity changes; absent where a host publishes none. */
    subscribe?(listener: () => void): () => void
  }
  /** The live status table the host also publishes under `uiSession.sessionStatus`; present where that standalone service is not offered. */
  sessionStatus?: HostSessionStatusService
}

/** The shell's `uiWorkspace`: open one session, or start a new one in a workspace, as a single UI navigation action. */
export interface HostUiWorkspaceService {
  openSession(id: string): void
  /** Start a new session, in `workspaceId` when one is named; the search palette's project row and its new-session action press it. */
  startSession(workspaceId?: string): void
  /**
   * Create a session in the picked workspace and bind it. The conversation's
   * workspace picker calls this while its chip already names the target; absent
   * on a host that does not expose the picker's navigation, where the switch
   * guard stands down.
   */
  openWorkspace?(workspaceId: string, beforeOpen?: (sessionId: string) => void, options?: { agentPreset?: string }): Promise<void>
  deleteSession?(sessionId: string): Promise<readonly string[]>
  requestSessionDelete?(sessionId: string): void
}

/** The shell's `uiConversation`: one session's conversation binding. */
export interface HostUiConversationService {
  binding(id: string): HostConversationBinding
}

/** `target('chat')` exists only for a subscriber or while the shell shows that chat view. */
interface HostConversationBinding {
  target(name: string): HostChatTarget | null | undefined
}

/** The chat view's data: the loaded window, its turns, and the turn navigator. */
export interface HostChatTarget {
  getSnapshot(): HostChatSnapshot | null | undefined
  subscribe(listener: () => void): () => void
  turnNavigation?: unknown
}

/** The chat snapshot: the assembled timeline, the legacy view of it, and the turn navigator. */
export interface HostChatSnapshot {
  /** The assembled timeline; the host builds it before publishing the snapshot. */
  timeline: HostChatTimeline
  legacy?: { runningCalls?: HostRunningCall[] }
  /** The turn navigator's own list of the loaded window's turns. */
  navigation?: { items?(): HostLoadedTurn[] }
  /** Loaded nodes map to rows by `data-chat-node-key`; user-message data carries its event `seq`, and a visible `tool-call` node's `data.root` carries the call's root lifecycle block. */
  nodes?: { values?(): HostChatNode[] }
}

/** One loaded node of the chat timeline: its key, its kind, and the data its renderer reads. */
export interface HostChatNode {
  key: string
  kind: string
  anchorSeq?: number
  /** `visible` or `hidden` where the host keeps hidden nodes in the store. */
  visibility?: string
  /** A reader's message carries `seq`; a tool-call node's `data.root` is running while it has no `kind`; every renderer's own payload rides the rest. */
  data?: { seq?: unknown, messageId?: unknown, content?: unknown, root?: HostChatBlock & { turn?: number }, [field: string]: unknown }
}

/** One turn of the loaded window, as the chat snapshot's turn navigation lists them. */
export interface HostLoadedTurn {
  turn: number
  prompt: string
}

/** One turn of the whole-log outline (the `turnOutline` projection), with the sequence it arrived in. */
export interface HostOutlineTurn {
  turn: number
  seq: number
  prompt?: string
}

/** The timeline: its turns by number, the order they come in, and the newest turn's id. */
interface HostChatTimeline {
  turns: Map<number, HostTurn>
  turnOrder: number[]
  newestTurnId?: string | null
}

/** One turn: its steps in order, its own number, whether it is still open, and how it ended. */
export interface HostTurn {
  turn: number
  status?: string
  steps: HostStep[]
  /** When the turn started, on the host's clock. */
  start?: { time: number }
  /** Present once the turn closed: when it did, and the host's own reason for it. */
  end?: { time: number, data: { reason: { kind?: string } } }
}

/** One step: the blocks it carries, by kind. */
interface HostStep {
  data: { get(kind: string): HostAssistantStep | undefined }
}

/** Assistant block kind and streamed text, where applicable. */
export interface HostStepBlock {
  kind: string
  /** The block's text so far, on a reasoning or an answer block. */
  text?: string
}

/** A running or settled assistant step: its status, its number in the turn, its blocks and its usage. */
export interface HostAssistantStep {
  status?: string
  step?: number
  blocks: HostStepBlock[]
  /** The step's own token usage, once the host reports it. */
  usage?: { outputTokens?: number, [field: string]: unknown }
}

/** Running call with its turn and partial arguments received so far. */
export interface HostRunningCall extends HostChatBlock {
  turn: number
}

/** The `locale` service: a namespace's translate seat, and its raw resolver. */
export interface HostLocaleService {
  bind(namespace: string): HostText
  /** Current locale snapshot, carrying the active language code. */
  getSnapshot?(): { active?: string } | null | undefined
  /** Listen to a language switch; the function it returns stops listening. */
  subscribe?(listener: () => void): () => void
  resolveText?(value: unknown, params?: Record<string, string | number>): unknown
}

/** `configForms` settings forms and their namespace catalog (D75). */
export interface HostConfigFormsService {
  get(namespace: string): HostConfigForm | undefined | null
  /** The catalogue of served namespaces; it loads on demand. */
  describe?(): HostSnapshotSource<HostFormsDescription> & { ensure?(): unknown }
}

/** What the form service says it serves: one entry per served namespace. */
interface HostFormsDescription {
  view?: { namespaces?: { ns?: unknown }[] }
}

/** One namespace's form: its current values, their changes, and a field write. */
export interface HostConfigForm {
  getSnapshot(): HostConfigSnapshot
  /** Write one field; the host answers with a promise, or a plain boolean when it settles at once. */
  set(field: string, value: unknown): Promise<unknown> | boolean | undefined
  subscribe?(listener: () => void): () => void
}

/** One form snapshot: whether its controller is ready, and the values it holds. */
interface HostConfigSnapshot {
  status?: string
  value?: unknown
}

/** A host locale namespace's translate seat (`locale.bind(namespace)`). */
export type HostText = (key: string, params?: Record<string, string | number>) => string

/** `remote.$stream` handle reconnects itself and requires owner disposal. */
export interface HostStream<Frame> {
  dispose(): void
  [Symbol.asyncIterator](): { next(): Promise<HostStreamStep<Frame>> }
}

/** One step of a stream: the frame, whether the stream ended, and the frame's own acknowledgement. */
export interface HostStreamStep<Frame> {
  done?: boolean
  value: { value: Frame, accept?(): void }
}

/** The permission catalog (`permissionPresets` namespace): the options and the default. */
export interface HostPermissionCatalogAnswer {
  ok?: boolean
  value?: { options?: HostPermissionOption[], defaultPreset?: string }
}

/** One permission preset the host serves, including a third-party plugin's. */
export interface HostPermissionOption {
  value: string
  name?: string
  description?: string
}

/** Session timing and token statistics; zero means no corresponding host row. */
export interface HostSessionStatsProjection {
  /** Distinct turns with a closed step, and closed steps: the host row's two counts. */
  turns: number
  steps: number
  llmMs: number
  toolMs: number
  ttftMs: number
  ttftSteps: number
  decodeMs: number
  decodeTokens: number
  dialog?: unknown
}

/** The token usage projection: the same session's billed tokens, by bucket. */
export interface HostTokenUsageProjection {
  uncachedInputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  outputTokens: number
}

/** Host context-pressure reading; prefer `projectedTokens` over `pressureTokens` when both exist. */
export interface HostContextPressureProjection {
  projectedTokens?: number
  pressureTokens?: number
  contextWindow?: number
}
