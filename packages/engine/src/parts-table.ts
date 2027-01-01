/**
 * The vocabulary the tables are built from: the two attributes the marking pass writes and the anchors three of the host's menus stand in, handed over at install (packages/engine/src/parts.ts, D73).
 */
export interface PartsTableVocabulary {
  /** The attribute a marked node carries: the part names it stands for, space-separated. */
  part: string
  /** The anchors the skin's own menus stand in, which the menu parts are read under. */
  regions: { account: string, hero: string, more: string }
  /** Skin-owned class and attribute names read as the held side of hold relations (D73). */
  marks: {
    homeSeat: string
    footerLine: string
    accountHostRow: string
    footerBlock: string
    footerMenu: string
  }
}

/**
 * The host class names the skin reads, as data (D3): host CSS-module local name → the skin's own part name. The host hashes its class names, so a stylesheet cannot name one at build time and a substring match takes whatever else holds the fragment. A sheet names the part instead: packages/engine/src/parts.ts walks these tables, reports each hashed name it meets and writes the part names onto the elements for the browser half's queries and the hold relations, and packages/engine/src/part-classes.ts finishes the sheet on the page with the names reported (D101). This file is data only, so the build reads it directly (scripts/build/css.mjs, the part gate); a host rename is one line here.
 */
import { COMPOSER_CARD_SELECTOR, COMPOSER_OVERLAY_SELECTOR, CONVERSATION_HEADER_SLOT_SELECTOR, CONVERSATION_SCROLL_SELECTOR, RIGHTBAR_COLUMN_SELECTOR, ROOT_SLOT_SELECTOR, SESSION_PANEL_EXEC_HOST_ATTRIBUTE, SESSION_PANEL_ENVIRONMENT_ATTRIBUTE, SESSION_PANEL_ENVIRONMENT_SELECTOR, SESSION_PANEL_SECTION_SELECTOR, SHIMMER_DECORATION_SELECTOR, SIDEBAR_SETTINGS_ACTIONS_ATTRIBUTE, SIDEBAR_SETTINGS_ACTIONS_SELECTOR, SIDEBAR_SLOT_SELECTOR } from '@dsh-claude-style/contracts/dom'

/** Host CSS-module local name → the skin's part name. */
export type PartTable = Record<string, string>

/** The shell's three columns, read from the root slot down. */
export const FRAME_PARTS: PartTable = {
  sidebarCol: 'sidebar-column',
  centerCol: 'center-column',
  rightbarCol: 'rightbar-column',
}

/** The sidebar, from its slot anchor down. */
const SIDEBAR_PARTS: PartTable = {
  logoRow: 'logo-row',
  topStrip: 'top-strip',
  brand: 'brand-button',
  brandIdentity: 'brand-identity',
  brandMark: 'brand-mark',
  brandName: 'brand-name',
  railMark: 'rail-mark',
  toggle: 'sidebar-toggle',
  panelIcon: 'panel-icon',
  newSessionRow: 'new-session-row',
  newSession: 'new-session',
  newSessionLabelMask: 'new-session-mask',
  newSessionContent: 'new-session-content',
  newSessionShortcut: 'new-session-shortcut',
  separator: 'key-separator',
  scrollRegion: 'sidebar-scroll-region',
  scrollArea: 'sidebar-scroll-area',
  panelList: 'panel-list',
  panelEntry: 'panel-entry',
  panelRow: 'panel-row',
  moreAnchor: 'more-anchor',
  panelGlyph: 'panel-glyph',
  regionArea: 'region-area',
  footArea: 'foot-area',
  footerActions: 'footer-actions',
  footerButtons: 'footer-buttons',
  settingsArea: 'settings-area',
  sectionHeader: 'section-header',
  sectionLabel: 'section-label',
  sectionActions: 'section-actions',
  headerActions: 'section-actions',
  headerActionsHidden: 'section-actions-hidden',
  treeBody: 'tree-body',
  groupSection: 'group-section',
  projectRow: 'project-row',
  sessionRow: 'session-row',
  sessionOverflowButton: 'session-overflow',
  title: 'row-title',
  travel: 'row-title-travel',
  projectText: 'row-project-text',
  time: 'row-time',
  rowActions: 'row-actions',
  iconButton: 'row-icon-button',
  slot: 'row-slot',
  folder: 'row-folder',
  folderActive: 'row-folder-active',
  chevron: 'row-chevron',
  arrow: 'row-arrow',
  active: 'row-active',
  selected: 'row-selected',
  menuOpen: 'row-menu-open',
  searchSlot: 'search-slot',
  searchButton: 'search-button',
  triggerRow: 'settings-trigger',
  list: 'list',
  listArea: 'list-area',
}

/** The conversation's header, from its slot anchor down. */
export const HEADER_PARTS: PartTable = {
  header: 'conversation-header',
  headerLeading: 'header-leading',
  titleRow: 'title-row',
  titleCluster: 'title-cluster',
  crumbs: 'header-title',
  crumbSeg: 'header-crumb',
  headerActions: 'header-actions',
  headerUtilities: 'header-utilities',
  headerCorner: 'header-corner',
  // The host draws the tab row as `tabs`, with the tablist in its own
  // `viewTabs` and the overflow menu beside it.
  tabs: 'view-tabs',
  viewTabs: 'view-tabs-list',
  viewsMore: 'view-tabs-more',
  tab: 'view-tab',
  tabActive: 'view-tab-active',
  label: 'header-label',
}

/** The conversation's scrolling body: the transcript and the composer seat under it, so the composer's own parts are read here too. */
export const CONVERSATION_PARTS: PartTable = {
  viewArea: 'view-area',
  scrollBody: 'scroll-body',
  composerSeat: 'composer-seat',
  composerStack: 'composer-stack',
  runningIcon: 'running-icon',
  runningContent: 'running-content',
  callRow: 'call-row',
  scroll: 'input-scroll',
  draft: 'composer-draft',
  resizeButton: 'composer-resize',
  grow: 'input-grow',
  row: 'row',
  // A disclosure row's icon seat, which also holds the chevron its hover shows.
  leading: 'row-leading',
  rows: 'rows',
  tools: 'tools',
  trailing: 'trailing',
  modes: 'modes',
  dock: 'composer-dock',
  overlayAnchor: 'composer-overlay-anchor',
  standardControls: 'composer-controls',
  // The host names its one activity seat two ways: `activity` while the slot is
  // idle, `activityExpanded` while a plugin (the voice input) expands it. The
  // seat keeps its part through both, or the rules reading it stop at the switch.
  activity: 'composer-activity',
  activityExpanded: 'composer-activity',
  primary: 'composer-primary',
  trigger: 'trigger',
  // The model trigger's effort span was local `triggerEffort` before DSH 0.4 and is `triggerCaption` there; both mark the same part.
  triggerEffort: 'trigger-effort',
  triggerCaption: 'trigger-effort',
  chevron: 'trigger-chevron',
  rail: 'attachment-rail',
  image: 'attachment-image',
  preview: 'attachment-preview',
  close: 'attachment-remove',
  delete: 'attachment-remove',
  remove: 'attachment-remove',
  badge: 'badge',
  tag: 'tag',
  kindTag: 'kind-tag',
  kindTagIcon: 'kind-tag-icon',
  kindTagLabel: 'kind-tag-label',
  rowTag: 'row-tag',
  optionLine: 'option-line',
  attemptBadge: 'attempt-badge',
  keyBadge: 'key-badge',
  cardWorkspaceTrigger: 'card-workspace-trigger',
  composerHero: 'composer-hero',
  heroWorkspaceRow: 'hero-workspace-row',
  heroOptions: 'hero-options',
  headline: 'hero-headline',
  titleGroup: 'hero-title-group',
  fishHitbox: 'hero-mark',
  previewBadge: 'hero-preview-badge',
  // The host's turn rail, which the skin stands in for (features/turn-nav reads
  // these before its own stamp lands, so the host name is the only anchor).
  frame: 'rail-frame',
  scroller: 'rail-scroller',
  // The attachment tiles and the composer's own parts the features read by name.
  imageItem: 'attachment-image-item',
  thumbnail: 'attachment-thumbnail',
  item: 'attachment-item',
  card: 'composer-card-box',
  workspaceLabel: 'workspace-chip-label',
  clearButton: 'clear-button',
}

/** The right sidebar's docked panels. */
const RIGHTBAR_PARTS: PartTable = {
  guide: 'panel-guide',
  panel: 'panel',
  divider: 'dock-divider',
}

/**
 * The rows of a host menu card. The host portals its menus to `<body>` with no marker of its own, so the region is the skin's own stamp on the card: only the feature that recognises it (features/account, features/hero-menu, features/sidebar-entries) writes one, and the rows are read the moment it lands.
 */
const MENU_PARTS: PartTable = {
  itemWrap: 'menu-item',
  itemIcon: 'menu-item-icon',
  itemLabel: 'menu-item-label',
  itemName: 'menu-item-name',
  itemDesc: 'menu-item-desc',
  check: 'menu-check',
  viewport: 'menu-viewport',
  footer: 'menu-footer',
  submenu: 'menu-submenu',
  selected: 'menu-item-selected',
  divider: 'menu-divider',
}

/**
 * Names read on the whole page: the host's own text and badge roles, which its
 * sheets and the skin's both style wherever they stand. The table keeps a name
 * even when no element carries it, so a rule stays exact regardless of which
 * names the page mounts.
 */
export const PAGE_PARTS: PartTable = {
  // The host renders its markdown renderer's own names wherever a transcript,
  // a search hit or a preview shows one, so they are read page-wide (D3).
  markdown: 'markdown',
  tableScroll: 'table-scroll',
  fileMention: 'file-mention',
  fileLink: 'file-link',
  // The host's own `root` of whatever component an element belongs to: the hero
  // page's root sits in the centre column, the composer's and the model seat's
  // sit in the conversation, so the name is read page-wide and a rule that wants
  // one of them qualifies it with that component's own marker.
  root: 'host-root',
  title: 'text-title',
  headline: 'text-headline',
  caption: 'text-caption',
  sectionLabel: 'section-label',
  triggerLabel: 'trigger-label',
  selectLabel: 'text-select-label',
  monoLabel: 'text-mono-label',
  mono: 'text-mono',
  codeBlock: 'text-code',
  linkIcon: 'link-icon',
  linkButton: 'link-button',
  panel: 'panel',
  overlay: 'overlay',
  navIcon: 'nav-icon',
  // The settings dialog's section rail, which the skin reads to mark its own
  // tab. The dialog is an overlay outside the conversation's box, so this name
  // is page-wide.
  navList: 'nav-list',
  mask: 'mask',
  // The image preview's full-window root (ui-primitives' ImageLightbox): the
  // dialog the reader faces is the backdrop itself, so this name keeps a
  // full-window layer out of the dialog card's size cap (theme/chrome.css).
  backdrop: 'backdrop',
  tagSystem: 'tag-system',
  tagUser: 'tag-user',
  tagContext: 'tag-context',
  tagMessage: 'tag-message',
  tagTool: 'tag-tool',
  tagSubtool: 'tag-subtool',
  kindTag: 'kind-tag',
  kindTagIcon: 'kind-tag-icon',
  kindTagLabel: 'kind-tag-label',
  rowTag: 'row-tag',
  optionLine: 'option-line',
  // The host's ongoing StateDot root (`ui-primitives` StateDot.module.css `.spinner`),
  // distinguishing the loader itself from outer wrappers that also carry `data-state="ongoing"`.
  spinner: 'state-spinner',
  badge: 'badge',
  attemptBadge: 'attempt-badge',
  keyBadge: 'key-badge',
}

export interface PartRegion {
  /** The host subtree the region's parts are read in; a host contract (D3). */
  within: string
  parts: PartTable
  /**
   * A subtree the region does not read inside, another element of the host's mounted in the region's box: the element carrying the mark keeps its parts, nothing standing in it does (the composer's overlay seat holds the host's `@` and `/` menus, D3).
   */
  skip?: string
  /** Parts read on the anchor's own element children alone, where the host puts a slot's content; a local name as common as `root` cannot be read anywhere deeper. */
  rootParts?: PartTable
}

/** Every region, in the order the walk enters them. */
export function partRegions(vocabulary: PartsTableVocabulary): PartRegion[] {
  return [
    { within: 'body', parts: PAGE_PARTS },
    {
    within: ROOT_SLOT_SELECTOR,
    parts: FRAME_PARTS,
    rootParts: { frame: 'layout-frame' },
    },
    {
    within: SIDEBAR_SLOT_SELECTOR,
    parts: SIDEBAR_PARTS,
    rootParts: { root: 'sidebar-root', collapsed: 'sidebar-collapsed', quietBars: 'sidebar-quiet', fading: 'sidebar-fading' },
    },
    { within: CONVERSATION_HEADER_SLOT_SELECTOR, parts: HEADER_PARTS },
    { within: `${CONVERSATION_SCROLL_SELECTOR}, ${COMPOSER_CARD_SELECTOR}`, parts: CONVERSATION_PARTS, skip: COMPOSER_OVERLAY_SELECTOR },
    { within: RIGHTBAR_COLUMN_SELECTOR, parts: RIGHTBAR_PARTS },
    { within: `[${vocabulary.regions.account}], [${vocabulary.regions.hero}], [${vocabulary.regions.more}]`, parts: MENU_PARTS },
  ]
}

/** Every part name the tables define, sorted: the whole vocabulary a sheet may read. */
export function partNames(vocabulary: PartsTableVocabulary): string[] {
  const names = new Set<string>()
  for (const region of partRegions(vocabulary)) {
    for (const part of Object.values(region.parts)) names.add(part)
    for (const part of Object.values(region.rootParts ?? {})) names.add(part)
  }
  return [...names].sort()
}


/**
 * The structural relations a stylesheet reads as a hold: a rule naming an element because of what its subtree contains (`A:has(B)`) reads the skin's holds attribute instead, and packages/engine/src/parts.ts keeps that mark current (D9). `holder` names the element that takes the mark (`*` for whichever ancestor holds the node); `scope` keeps the mark inside one box; `direct` is the `>` in `:has(> B)`; `attributes` are the names whose change can move the mark.
 */
export interface HoldRelation {
  /** The word a stylesheet reads in the holds attribute. */
  name: string
  /** The element that takes the mark, or `*` for any ancestor that holds the node. */
  holder: string
  /** The held side, matched on each node the pass walks. */
  held: string
  /** Only nodes strictly inside this element are marked. */
  scope?: string
  /** Only the held node's own parent counts. */
  direct?: boolean
  /** Attributes whose changes can move this mark. */
  attributes: string[]
}

/** Every relation a stylesheet reads, and the rule that reads it. */
export function holdRelations(vocabulary: PartsTableVocabulary): HoldRelation[] {
  /** The selector for one part name, so the relations below spell their sides in this vocabulary. */
  const part = (name: string) => `[${vocabulary.part}~="${name}"]`
  return [
    // theme/chrome.css, theme/wallpaper.css: the frame paints to the window's top
    // only where its own first column is the sidebar.
    { name: 'sidebar-column', holder: part('layout-frame'), held: part('sidebar-column'), direct: true, attributes: [] },
  // theme/chrome.css, theme/wallpaper.css, features/view-tabs/view-tabs.css: the
  // header owns the tab strip, and only that header loses its bottom edge.
  { name: 'view-tabs', holder: part('conversation-header'), held: part('view-tabs'), attributes: [] },
  // theme/hero.css: the headline takes the display cut where it carries the mark.
  { name: 'hero-mark', holder: part('hero-headline'), held: part('hero-mark'), attributes: [] },
  // features/home/home-panel.css: the boxes the host's `display: contents` slot
  // anchors expose are the ones that sort the studio's greeting.
  { name: 'hero-headline', holder: '*', held: part('hero-headline'), scope: part('composer-hero'), attributes: [] },
  // features/composer/card.css, features/home/home-panel.css: sort the boxes above the card.
  { name: 'composer-card', holder: '*', held: '[data-composer-card]', scope: part('composer-stack'), attributes: ['data-composer-card'] },
  // features/home/home-panel.css: keep the studio dock, context row and bottom anchor working across wrapper depths.
  { name: 'home-dock', holder: '*', held: `[data-slot="conversation.input.dock"], .${vocabulary.marks.homeSeat}`, scope: part('composer-hero'), attributes: ['data-slot'] },
  { name: 'hero-workspace-row', holder: '*', held: part('hero-workspace-row'), scope: part('composer-hero'), attributes: [] },
  { name: 'has-hero-workspace-row', holder: part('composer-hero'), held: part('hero-workspace-row'), attributes: [] },
  // theme/wallpaper.css: the phase box holding the transcript paints the canvas.
  { name: 'conversation-scroll', holder: '[data-phase]', held: '[data-conversation-scroll]', attributes: ['data-phase', 'data-conversation-scroll'] },
  // features/composer/inline-bar.css: the host's own statistics dialogs stand down.
  {
    name: 'host-stats',
    holder: '[role="dialog"]',
    held: '[data-session-stats-details], [data-session-stats-usage]',
    attributes: ['data-session-stats-details', 'data-session-stats-usage'],
  },
  // features/context-stats/footer-layout.css: the dock's reserved row stands
  // only for figures that keep their own line under the toolbar.
  {
    name: 'footer-below',
    holder: part('composer-dock'),
    held: `[${vocabulary.marks.footerLine}="below"]`,
    direct: true,
    attributes: [vocabulary.marks.footerLine],
  },
  // features/composer/responsive.css: an occupied right slot keeps its control's
  // content width and gives the conversation row its min-content wrapping floor.
  // List slots wrap each registrant in a display:contents `[data-slot-item]` root
  // that stays mounted when a registrant returns null; only real elements inside
  // the slot (or directly under it on older hosts) mark the slot filled.
  // This relation writes only the holder's attribute. React-owned slot children
  // stay under their slot so a later insertBefore keeps its reference sibling.
  {
    name: 'composer-right-filled',
    holder: '[data-composer-card]',
    held: '[data-slot="conversation.input.right"] > :not([data-slot-item]):not([data-slot-error]), [data-slot="conversation.input.right"] > [data-slot-item] > :not([data-slot-error])',
    attributes: ['data-slot', 'data-slot-item', 'data-slot-error'],
  },
  // theme/sidebar.css: list slots keep an empty `[data-slot-item]` mounted when a
  // registrant returns null, so `[data-slot]:empty` no longer marks an idle row.
  // Track list-slot item wrappers and real elements separately so dynamic mounts
  // and removals inside an item wrapper update the empty-outlet styling cleanly.
  {
    name: 'leading-slot-item',
    holder: '[data-slot="sidebar.session.row.leading"]',
    held: '[data-slot="sidebar.session.row.leading"] > [data-slot-item]',
    attributes: ['data-slot', 'data-slot-item'],
  },
  {
    name: 'leading-slot-filled',
    holder: '[data-slot="sidebar.session.row.leading"]',
    held: '[data-slot="sidebar.session.row.leading"] > :not([data-slot-item]):not([data-slot-error]), [data-slot="sidebar.session.row.leading"] > [data-slot-item] > :not([data-slot-error])',
    attributes: ['data-slot', 'data-slot-item', 'data-slot-error'],
  },
  // features/message-actions/message-actions.css: keep the user message's action
  // row visible while an action button reports an ongoing operation.
  {
    name: 'message-action-ongoing',
    holder: '[data-chat-flow-kind="user"]',
    held: '[data-action-ongoing]',
    attributes: ['data-chat-flow-kind', 'data-action-ongoing'],
  },
  // features/composer/inline-bar.css: the activity seat carries the stop button
  // while a turn runs, and its flex item is out of the flow while it is empty —
  // its gap would otherwise stand between the seat and the docked meter.
  {
    name: 'composer-activity-filled',
    holder: part('composer-activity'),
    held: '[data-slot="conversation.input.activity"] > *',
    attributes: [],
  },
  // features/account/account-footer.css, footer-takeover.css: only the footer
  // boxes around the host's own account row keep their size.
  {
    name: 'account-row',
    holder: '*',
    held: `[${vocabulary.marks.accountHostRow}]`,
    scope: part('foot-area'),
    attributes: [vocabulary.marks.accountHostRow],
  },
  // features/account/footer-takeover.css: hosts that render `sidebar.settings.action`
  // inside `settingsArea` (DSH 0.2.2-rc.5) need `settingsArea` to keep its box so
  // the action bar stacks above the account row rather than overflowing onto it.
  {
    name: 'settings-actions',
    holder: part('settings-area'),
    held: `${SIDEBAR_SETTINGS_ACTIONS_SELECTOR} :is(button, [role="button"], a)`,
    attributes: [SIDEBAR_SETTINGS_ACTIONS_ATTRIBUTE, 'role'],
  },
  // features/account/footer-takeover.css: only the footer's action box that holds a
  // plugin's block keeps its size; the takeover zeroes it for the entries it
  // gathers into the account menu.
  {
    name: 'footer-block',
    holder: part('footer-actions'),
    held: `[${vocabulary.marks.footerBlock}]`,
    attributes: [vocabulary.marks.footerBlock],
  },
  // features/account/footer-takeover.css: the footer's action box keeps its size for
  // an entry that opens a menu, which the takeover leaves in place in the sidebar
  // rather than gathering into the account menu.
  {
    name: 'footer-menu',
    holder: part('footer-actions'),
    held: `[${vocabulary.marks.footerMenu}]`,
    attributes: [vocabulary.marks.footerMenu],
  },
  // features/account/footer-takeover.css: the host mounts its own account menu on
  // <body>, outside the sidebar, so the collapsed rail's card width cannot be read
  // from a sidebar ancestor; the body takes the mark from the frame's own attribute.
  {
    name: 'sidebar-rail',
    holder: 'body',
    held: '[data-sidebar-collapsed]',
    attributes: ['data-sidebar-collapsed'],
  },
  // features/search/search.css: the wrapper the host's rail puts around its own
  // search button carries no part of its own, and the skin's box takes that seat
  // in the collapsed rail — so the wrapper stands down, and its button is the node
  // the pass knows.
  {
    name: 'rail-search',
    holder: '*',
    held: part('search-button'),
    scope: part('region-area'),
    direct: true,
    attributes: [],
  },
  // features/row-skip/row-skip.css: a row the host has folded stands no box, and the row keeps
  // its content-visibility: auto only while nothing under it is hidden. The host's own
  // mark, any element's hidden attribute, and the chat area as the scope.
  {
    name: 'hidden-row',
    holder: '[data-chat-flow-kind]',
    held: '[data-turn-process-hidden], [hidden]',
    scope: '[data-chat-flow]',
    attributes: ['data-turn-process-hidden', 'hidden'],
  },
  // features/row-skip/row-skip.css: the host draws a non-portal tooltip beside its anchor as a
  // fixed bubble inside the row, and a skipped row is the bubble's containing block and its
  // crop. The row keeps its layout while one stands under it; the bubble only exists while its
  // anchor is hovered, so the row is on screen and the skip saves nothing there.
  {
    name: 'tooltip-row',
    holder: '[data-chat-flow-kind]',
    held: '[role="tooltip"]',
    scope: '[data-chat-flow]',
    attributes: ['role'],
  },
  // features/session-panel/session-panel.css: hide the skin's static local-machine
  // row while dsh-client-ui-exec-host renders the session's active execution-host row (D113).
  {
    name: 'host-environment-row',
    holder: SESSION_PANEL_SECTION_SELECTOR,
    held: SESSION_PANEL_ENVIRONMENT_SELECTOR,
    attributes: [SESSION_PANEL_EXEC_HOST_ATTRIBUTE, SESSION_PANEL_ENVIRONMENT_ATTRIBUTE],
  },
  // features/process-column/process-column.css: a row's title steps aside only
  // where a description follows it; the host writes the decorative separator
  // only in front of a description that is not empty.
  {
    name: 'row-summary',
    holder: part('row'),
    held: SHIMMER_DECORATION_SELECTOR,
    attributes: [],
  },
  // features/chat-fold/fold-motion.css: suspend native scroll anchoring only on a conversation scroller carrying a height roll.
  {
    name: 'fold-rolling',
    holder: CONVERSATION_SCROLL_SELECTOR,
    held: '[data-dsh-claude-rolling]',
    attributes: ['data-dsh-claude-rolling'],
  },
  ]
}
