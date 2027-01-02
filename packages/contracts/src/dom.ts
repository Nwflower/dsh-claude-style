import { REWIND_PEER_PACKAGE } from '@dsh-claude-style/contracts/session-rewind'

/**
 * Host-owned DOM contract (D3); hashed class names and localized text are excluded.
 * Every literal needs a packages/contracts/src/table.ts entry, enforced by the build.
 */

/** One per flow block: a new block means this piece of the stream moved on. */
export const FLOW_BLOCK_SELECTOR = '[data-chat-flow-key]'
export const CHAT_FLOW_SELECTOR = '[data-chat-flow]'
/** The slot the chat column renders its flow into. */
export const CHAT_FLOW_SLOT_SELECTOR = '[data-slot="conversation.chat.flow"]'
/**
 * On every row of a turn's process: all of a running turn's rows, and once the
 * turn ends, every row but its answer, whether or not the turn stands folded.
 */
export const TURN_PROCESS_MEMBER_ATTRIBUTE = 'data-turn-process-member'
/**
 * One tool call's row. It lives inside the assistant block, so it does not
 * have to arrive as a new flow block of its own.
 */
export const CHAT_CALL_ID_ATTRIBUTE = 'data-chat-call-id'
export const CHAT_CALL_SELECTOR = `[${CHAT_CALL_ID_ATTRIBUTE}]`
/**
 * The tool a call row runs, on the tool view the host renders inside that row.
 * Its name is what the statistics' estimate prices the call's own output by.
 */
export const CHAT_CALL_TOOL_SELECTOR = '[data-tool]'
/** The same contract as an attribute name: the tool a call row runs. */
export const CHAT_CALL_TOOL_ATTRIBUTE = 'data-tool'
/**
 * A program-tool call's header wrapper (`run_code` / `cua_run_code`): while folded
 * it stands in for the call's tool view and names the wire tool directly.
 */
export const PROGRAM_CALL_ATTRIBUTE = 'data-program-call'
export const PROGRAM_CALL_SELECTOR = `[${PROGRAM_CALL_ATTRIBUTE}]`
/**
 * The inert single-row preview of the active sub-call under a collapsed, running
 * program call on hosts through 0.2.3-alpha.3 (removed in 0.2.3-alpha.4): excluded
 * from file-row merging and sized to the column card's row height.
 */
export const CURRENT_SUBCALL_SELECTOR = '[data-current-subcall]'
/** On a message action button while its asynchronous action runs; keeps the hover action row visible. */
export const ACTION_ONGOING_ATTRIBUTE = 'data-action-ongoing'
export const ACTION_ONGOING_SELECTOR = `[${ACTION_ONGOING_ATTRIBUTE}]`
/** One thinking row; its phase is its data-state attribute. */
export const THINK_ROW_SELECTOR = '[data-variant="think"]'
/**
 * The rendered reasoning text inside a thinking row, whatever the host's body
 * wrapper is called: the module slides it inside the window it gives that body.
 */
export const REASONING_TEXT_SELECTOR = '[data-markdown-variant]'
/**
 * The phase of a thinking row or a tool call's own view (the page's phase is
 * `data-phase`, D3); `running` while that piece of work is under way.
 */
export const ROW_PHASE_ATTRIBUTE = 'data-state'
/** The phase value while the model is still thinking, or a call is still running. */
export const RUNNING_STATE = 'running'
/** The markdown layer marks the container with this while an assistant message streams. */
export const STREAMING_SELECTOR = '[data-streaming]'
/** The same contract as an attribute name: the reveal watches it appearing and going. */
export const STREAMING_ATTRIBUTE = 'data-streaming'
/**
 * TextShimmer's swept element: while it is attached, that piece of content
 * is still moving.
 */
export const SHIMMER_ATTRIBUTE = 'data-shimmer'
export const SHIMMER_SELECTOR = `[${SHIMMER_ATTRIBUTE}]`
/** The chat column's scroller; the host hangs its own follow off it. */
export const CONVERSATION_SCROLL_SELECTOR = '[data-conversation-scroll]'
/** The conversation body: the scroller and the width handles stand under it, and the two widths below are declared on it. */
export const CONVERSATION_CONTENT_SELECTOR = '[data-conversation-content]'
/** The conversation column's width, from the reader's handles or the host's own share of the window. */
export const CHAT_CONTENT_WIDTH_PROPERTY = '--dsh-chat-content-width'
/** The composer card's widest: the column's width plus the card's own margin. */
export const COMPOSER_CARD_MAX_WIDTH_PROPERTY = '--dsh-composer-card-max-width'
/** Present while the host's follow is on; its absence is how the follow reads as off. */
export const FOLLOWING_TAIL_ATTRIBUTE = 'data-chat-following-tail'
export const FOLLOWING_TAIL_SELECTOR = '[data-chat-following-tail]'
/** How close to the end counts as reading the tail: the host's own threshold. */
export const FOLLOW_THRESHOLD_PX = 25
/**
 * The live turn's status line, the host's "deep diving" row: the chat flow's
 * last row while the session runs, with its own label and ticking clock.
 */
export const CHAT_RUNNING_SELECTOR = '[data-chat-running]'
/**
 * On the running row while it only holds its slot: kept hidden after the turn
 * stops until the actions row replaces it. It still matches CHAT_RUNNING_SELECTOR
 * and holds its content span, so anything drawn into it sits beside the live row's.
 */
export const CHAT_RUNNING_HOLDING_ATTRIBUTE = 'data-holding'
/** The composer area: a pointer or key inside it is the reader typing, not taking the scroll over. */
export const COMPOSER_SELECTOR = '[data-composer-seat]'
/** The composer's editable surface (contenteditable); the caret motion is drawn for it. */
export const COMPOSER_INPUT_SELECTOR = '[data-composer-input]'
/**
 * The phase the host records on its draft input. `sending` holds from the
 * submission gesture until the Host accepts or refuses it; the editor is
 * read-only meanwhile, which removes focus without the reader leaving (D115).
 */
export const COMPOSER_PHASE_ATTRIBUTE = 'data-phase'
export const COMPOSER_PHASE_SELECTOR = `${COMPOSER_INPUT_SELECTOR}[${COMPOSER_PHASE_ATTRIBUTE}]`
export const COMPOSER_SENDING_PHASE = 'sending'
/**
 * One line of draft text in the host's Lexical plain-text editor. Each child
 * of the input is a paragraph; a paragraph holds one such span per line with a
 * `<br>` between lines, plus one more `<br>` Lexical keeps after a final line
 * break, and the host's own widgets as further children. The in-place
 * rendering selects lines by these positions and never writes into the editor
 * (D115).
 */
export const COMPOSER_LINE_TEXT_SELECTOR = '[data-lexical-text]'
/** A host text reference (`@file`, `/command`) the editor styles as a widget; its text is not Markdown. */
export const COMPOSER_TEXT_REF_ATTRIBUTE = 'data-composer-text-ref'
/**
 * A host widget inside a draft line: a reference chip, a command chip, a text
 * reference or a quoted selection. Each is a word of the draft in the host's
 * own count, so a field holding only one of them is not empty.
 */
export const COMPOSER_WIDGET_SELECTOR = '[data-composer-chip], [data-composer-text-ref], [data-composer-quote], [data-composer-command]'
/**
 * KaTeX output. The host's web frontend loads the KaTeX stylesheet and fonts
 * for every page, for the formulas in messages; the composer's formulas are
 * drawn against that sheet, so the plugin ships KaTeX's script at the host's
 * version and none of its styles (D115).
 */
export const HOST_MATH_SELECTOR = '.katex'
/**
 * Host composition state. Never move focus or rewrite selection while set:
 * doing so cancels uncommitted input in the contenteditable editor.
 */
export const COMPOSER_COMPOSING_ATTRIBUTE = 'data-composer-composing'
/** The card the input sits in; the send flight lifts a copy of the whole card. */
export const COMPOSER_CARD_SELECTOR = '[data-composer-card]'
/** The native file picker one composer card owns; its change handler performs the host's upload intake. */
export const COMPOSER_FILE_INPUT_SELECTOR = 'input[type="file"]'
/** Host overlay slot for `@` and `/` menus; positioned above the card and outside its layout. */
export const COMPOSER_OVERLAY_SELECTOR = '[data-composer-overlay]'
/** The draft's own scroll area inside that card. */
export const COMPOSER_SCROLL_SELECTOR = '[data-input-scroll]'
/** Present on the composer card while the host's expand toggle holds the draft open (DSH 0.4.1-alpha.2). */
export const COMPOSER_EXPANDED_ATTRIBUTE = 'data-composer-expanded'
/** The echo bubble the host mounts the moment a submission goes through. */
export const SUBMISSION_ECHO_SELECTOR = '[data-submission-echo]'
/** The bubble the host mounts for a steering message until the turn takes it in. */
export const PENDING_STEERING_SELECTOR = '[data-pending-steering]'
/** The bubble the host mounts for an admitting inbox message (DSH 0.4.1-alpha.1). */
export const INBOX_ADMITTING_SELECTOR = '[data-inbox-admitting]'
/**
 * The bubble the host draws around a reader's message, marked on the bubble
 * itself: the reader's own message is told from the answer's without its text.
 */
export const MESSAGE_BUBBLE_SELECTOR = '[data-message-bubble]'
/**
 * The row of controls under a message, carrying the host's clock and copy
 * button. The value says which side the clock stands on: `start` on the
 * reader's message, `end` under an answer.
 */
export const MESSAGE_ACTION_ROW_ATTRIBUTE = 'data-clock'
export const MESSAGE_ACTION_ROW_SELECTOR = '[data-clock]'
/**
 * The key of the chat node a flow row renders, the same key the loaded
 * timeline's node carries: how a row is matched to its node, whose `seq` is the
 * event the message arrived in.
 */
export const CHAT_NODE_KEY_ATTRIBUTE = 'data-chat-node-key'
/**
 * A textarea in the composer seat: a question card's answer box (under
 * [data-question-key]) or a queued message's inline editor (under
 * [data-queue-dock]), in the main session and the sidebar's subagent sessions alike.
 */
export const COMPOSER_TEXTAREA_SELECTOR = '[data-composer-seat] textarea'
/**
 * The question card the host mounts for a question it asks the reader: the
 * question, the options it offers and the box the answer is written in.
 */
export const QUESTION_CARD_SELECTOR = '[data-question-key]'
/** The scrolling body of a question card: its question heading and answer choices. */
export const QUESTION_BODY_SELECTOR = '[data-question-scroll]'
/**
 * One option row of a question card: the row the reader picks from, and the
 * button in it that carries the mark of the option taken.
 */
export const QUESTION_OPTION_ROW_SELECTOR = '[data-option-row]'
/**
 * The settled reply: the bubble the host mounts for the answer the reader
 * chose, with the question it answers and the answer itself.
 */
export const QUESTION_REPLY_SELECTOR = '[data-question-reply]'
/** The host marks every process group with this attribute. */
export const PROCESS_GROUP_SELECTOR = '[data-step-process]'
/** The host marks every process-group body with this attribute. */
export const PROCESS_BODY_SELECTOR = '[data-step-process-body]'
/** The content layer inside a process group's body; that layer is the one that scrolls. */
export const PROCESS_CONTENT_SELECTOR = '[data-step-process-content]'
/** On a process group's root while this tier does not cap the body (detailed, fully expanded). */
export const PROCESS_EXPANDED_MODE_ATTRIBUTE = 'data-group-expanded-mode'
/**
 * On the chat column while the host animates its own folds: under the next-input
 * collapse timing, while a turn runs and shortly after. There the host rolls a
 * process group's body shut itself, unless the system asks for reduced motion.
 */
export const CHAT_MOTION_SCOPE_SELECTOR = '[data-chat-motion]'
/** On every chat row: the turn the row belongs to. */
export const CHAT_TURN_ATTRIBUTE = 'data-chat-turn'
/** On a settled user row; the submission hold keys on its arrival. */
export const USER_ROW_KIND = 'user'
/** On a steering message's row: a message the reader sent into the running turn, rendered with the reader's own bubble. */
export const STEERING_ROW_KIND = 'steering'
/** The kind attribute itself, whose values say what a flow row is. */
export const FLOW_KIND_ATTRIBUTE = 'data-chat-flow-kind'
/** The kind of an assistant step's row: its thinking or its output. */
export const ASSISTANT_STEP_KIND = 'assistant-step'
export const TOOL_CALL_KIND = 'tool-call'
/** The kind of a turn's process group. */
export const TURN_PROCESS_ROW_KIND = 'turn-process'
/** A settled turn's tail row, which carries the answer's own action controls. */
const TURN_TAIL_KIND = 'turn-tail'
export const TURN_TAIL_SELECTOR = `[${FLOW_KIND_ATTRIBUTE}="${TURN_TAIL_KIND}"]`
/** The divider a host fork places between inherited events and its own events. */
export const INHERITED_HISTORY_ROW_SELECTOR = `[${FLOW_KIND_ATTRIBUTE}="inherited-history"]`
/**
 * The assistant step outside the turn's process. A running turn marks its answer
 * as a process member too, so this matches the process-closing answer only after the turn ends.
 */
export const TURN_PROCESS_ANSWER_SELECTOR = `[${FLOW_KIND_ATTRIBUTE}="${ASSISTANT_STEP_KIND}"]:not([${TURN_PROCESS_MEMBER_ATTRIBUTE}])`
/**
 * Which part of an assistant step a row holds: the host splits a step into its
 * thinking and its output and writes the part on the row.
 */
export const CHAT_GROUP_PART_ATTRIBUTE = 'data-chat-group-part'
/** The part value of a step's thinking row. */
export const CHAT_GROUP_PART_REASONING = 'reasoning'
/** The part value of a step's output row. */
export const CHAT_GROUP_PART_RESPONSE = 'response'
/** Non-reasoning assistant row; live turns also mark this row as a process member until they close. */
export const CHAT_ANSWER_ROW_SELECTOR = `[${FLOW_KIND_ATTRIBUTE}="${ASSISTANT_STEP_KIND}"]:not([${CHAT_GROUP_PART_ATTRIBUTE}="${CHAT_GROUP_PART_REASONING}"])`
/** The header's non-decorative child; host icon and chevron are aria-hidden. */
export const PROCESS_HEADER_LABEL_SELECTOR = ':scope > :not([aria-hidden="true"])'
/** Select the shimmered text specifically; sibling plugin lines can share the content span. */
export const CHAT_RUNNING_TEXT_SELECTOR = `:scope > span > [${SHIMMER_ATTRIBUTE}]`
/** Host running icon has no stable attribute; keep the part match scoped to the running row (D3). */
export const CHAT_RUNNING_ICON_SELECTOR = '[data-dsh-claude-part~="running-icon"]'
/** TurnNavigator's rail; absent below two turns and hidden in narrow conversations. */
export const TURN_RAIL_SELECTOR = `${CONVERSATION_SCROLL_SELECTOR} nav[data-dsh-claude-part~="rail-frame"]`
/** The rail's own scroller, its first child: the marks scroll inside it. */
export const TURN_RAIL_SCROLLER_SELECTOR = ':scope > [data-dsh-claude-part~="rail-scroller"]'
/** Virtualized rails provide `data-index`; fully rendered rails use mark order as the turn index. */
export const TURN_RAIL_MARK_SELECTOR = 'button'
/** The mark of the turn at the reading position. */
export const TURN_RAIL_CURRENT_SELECTOR = 'button[aria-current="true"]'
/** TurnNavigator geometry: content height is `count × pitch + 2 × (inset − pitch / 2)`. */
export const TURN_RAIL_PITCH = 10
export const TURN_RAIL_INSET = 6
/** A process group's header control. */
export const PROCESS_ACTIVITY_SELECTOR = 'button[data-process-activity]'
/** A fold: the host's DisclosureRow, and every other control that opens and closes something. */
export const DISCLOSURE_ROW_SELECTOR = '[data-disclosure-row]'
/** Optional DisclosureRow wrapper; when present, the body is its sibling rather than the row's. */
export const DISCLOSURE_HEADER_SELECTOR = '[data-disclosure-header]'
/** Marks a DisclosureRow header carrying a trailing accessory (DSH 0.4.1-alpha.1). */
export const DISCLOSURE_HAS_ACCESSORY_ATTRIBUTE = 'data-has-accessory'
/** The trailing accessory wrapper inside a DisclosureRow header (DSH 0.4.1-alpha.1). */
export const DISCLOSURE_ACCESSORY_SELECTOR = '[data-disclosure-accessory]'
/** A DisclosureRow that has a body to open; a row without one draws no chevron. */
export const DISCLOSURE_EXPANDABLE_SELECTOR = '[data-expandable="true"]'
/** Separator exists only for a nonempty description; shimmer copies omit it. */
export const SHIMMER_DECORATION_SELECTOR = '[data-shimmer-decoration]'
/** On a thinking row whose folded line shows the thought itself beside its title. */
export const THINK_PREVIEW_ATTRIBUTE = 'data-preview'
/** The row of a call no named tool row draws: its title is the generic word, its description the tool and its purpose. */
export const GENERIC_TOOL_ROW_SELECTOR = '[data-variant="others"]'
/**
 * On a row the host lets the reader open and fold: present while it stands
 * open. A thinking row is folded when this is absent.
 */
export const EXPANDED_ATTRIBUTE = 'data-expanded'
export const FOLD_TOGGLE_SELECTOR = '[aria-expanded]'
/** Controls whose opening is skipped whole: a turn's header and its trigger notice. */
export const FOLD_SKIPPED_CONTROL_SELECTOR = '[data-turn-process], [data-turn-trigger]'

/** The shown conversation column, and the session id it carries. */
export const CONVERSATION_SESSION_SELECTOR = '[data-phase="active"] [data-conversation-session]'
export const CONVERSATION_SESSION_ATTRIBUTE = 'data-conversation-session'
/** The host's per-session store key prefix; its `view` field names the active view before React commits it. */
export const CONVERSATION_VIEW_STORAGE_PREFIX = 'dsh.conversation.'
export const CONVERSATION_VIEW_TRAJECTORY = 'trajectory'
export const CONVERSATION_VIEW_CONTEXT = 'context'
export const CONVERSATION_VIEW_STATS = 'stats'
/** The page's own phase: `hero` before a session is chosen, `active` once one is shown. */
export const PHASE_ATTRIBUTE = 'data-phase'
/** The composer card and the stack of cards above it. */
export const COMPOSER_STACK_SELECTOR = '[data-dsh-claude-part~="composer-stack"]'
/** The dock below the composer card, which contains the host's session figures. */
export const COMPOSER_DOCK_SELECTOR = '[data-dsh-claude-part~="composer-dock"]'
/** The toolbar's trailing cluster containing the model and context controls. */
export const COMPOSER_TRAILING_SELECTOR = '[data-dsh-claude-part~="trailing"]'
/** The ui-attachment rail, named by the parts walk before the composer reads it (D3). */
export const COMPOSER_ATTACHMENT_RAIL_SELECTOR = '[data-dsh-claude-part~="attachment-rail"]'
/** Every draft attachment shape named by the parts walk: image, generic item, or file card. */
export const COMPOSER_ATTACHMENT_ITEM_SELECTOR = ':is([data-dsh-claude-part~="attachment-image-item"], [data-dsh-claude-part~="attachment-thumbnail"], [data-dsh-claude-part~="attachment-item"], [data-dsh-claude-part~="composer-card-box"])'
/** The placeholder the host's own editor draws inside the draft. */
export const COMPOSER_PLACEHOLDER_SELECTOR = '[data-composer-placeholder]'
/** The host's own sentence for the composer card's field, which the skin reads beside whether the card carries it. */
export const COMPOSER_PLACEHOLDER_ATTRIBUTE = 'data-placeholder'
/** One figure of the statistics in the composer stack; the context panel repeats the figures. */
export const COMPOSER_STAT_SELECTOR = '[data-composer-stat]'
/** dsh-remote-web-ui portrait mark; mirror it to the skin so phone rules avoid competing transforms. */
export const MOBILE_PORTRAIT_SELECTOR = 'body.dsh-remote-portrait'
/** dsh-mobile's documented marker for the lifetime of its dedicated page. */
export const DEDICATED_MOBILE_SELECTOR = 'html.dsh-native-mobile-active'
/** Presence hooks for dsh-mobile's toolbar CSS. Mobile writes "true" on a row it recognizes. */
export const MOBILE_COMPOSER_ROW_ATTRIBUTE = 'data-dsh-mobile-composer-row'
export const MOBILE_COMPOSER_TOOLS_ATTRIBUTE = 'data-dsh-mobile-composer-tools'
export const MOBILE_COMPOSER_TRAILING_ATTRIBUTE = 'data-dsh-mobile-composer-trailing'
export const MOBILE_COMPOSER_CONTROLS_ATTRIBUTE = 'data-dsh-mobile-composer-controls'
/** The filled meter circle has a dash array; its track circle does not. */
export const CONTEXT_METER_FILL_SELECTOR = '[data-dsh-claude-context-meter] circle[stroke-dasharray]'
/** The composer variant mirrored by the skin onto each card and stack (`hero` / `inline`). */
export const COMPOSER_VARIANT_ATTRIBUTE = 'data-composer-variant'
/** The permission slot the host mounts in a composer card's toolbar. */
export const PERMISSION_SLOT_SELECTOR = '[data-slot="conversation.input.permission"]'
/** Host access trigger only; exclude the skin's whole-token `dsh-claude-` classes (D3). */
export const PERMISSION_TRIGGER_SELECTOR = `${PERMISSION_SLOT_SELECTOR} button:not([class^="dsh-claude-"], [class*=" dsh-claude-"])`
/** Plugin entry slot beside the model seat; the host expands the seat only while an entry is live. */
export const CONVERSATION_ACTIVITY_SLOT_SELECTOR = '[data-slot="conversation.input.activity"]'
/** One model slot per composer card, including docked conversations; resolve within the target card. */
export const MODEL_SLOT_SELECTOR = '[data-slot="conversation.input.model"]'
/** The session controls beside the workspace picker and above the composer card (D3). */
export const WORKSPACE_COMPOSER_AUXILIARY_SELECTOR = ':is([data-slot="conversation.hero.agentPreset"], [data-slot="conversation.hero.options"], [data-slot="conversation.input.dock"])'
export const WORKSPACE_CHIP_LABEL_SELECTOR = '[data-dsh-claude-part~="workspace-chip-label"]'
/** The option id one third-party model menu row carries, written by the picker so the row and its portal target stay matched (D76). */
export const MODEL_PLUGIN_OPTION_ID_ATTRIBUTE = 'data-option-id'
/** The key of the plugin pane a host model-menu entry opens; the host reads the same attribute for its own panels. */
export const MODEL_PANE_ATTRIBUTE = 'data-model-menu-pane'
/** A host button that opens a dialog: the model and effort pickers in the composer stack. */
export const DIALOG_TRIGGER_SELECTOR = 'button[aria-haspopup="dialog"]'
/** The sidebar footer block; the skin's account entry lives inside it. */
export const FOOT_AREA_SELECTOR = '[data-dsh-claude-part~="foot-area"]'
/** Host sidebar search slot; both replacement and click-taking `icon` styles depend on it. */
export const SIDEBAR_SEARCH_SLOT_SELECTOR = '[data-slot="sidebar"] [data-dsh-claude-part~="search-slot"]'
/** The sidebar's own column box, whose width follows the collapse and the reader's drag. */
export const SIDEBAR_ROOT_SELECTOR = '[data-slot="sidebar"] > [data-dsh-claude-part~="sidebar-root"]'
/** The wide brand in the sidebar's top row; the collapsed rail has none. */
export const SIDEBAR_BRAND_SELECTOR = '[data-slot="sidebar"] [data-dsh-claude-part~="logo-row"] > [data-dsh-claude-part~="brand-button"]'
/** The New session button; the skin's standalone search button takes the next row. */
export const SIDEBAR_NEW_SESSION_SELECTOR = '[data-slot="sidebar"] [data-dsh-claude-part~="new-session"]'
/** Desktop fixes this toggle into the caption strip; web keeps it in the top row. */
export const SIDEBAR_TOGGLE_SELECTOR = '[data-slot="sidebar"] [data-dsh-claude-part~="logo-row"] > [data-dsh-claude-part~="sidebar-toggle"]'
/** Native sidebar collapse buttons, including the unmarked caption control in DSH Desktop 0.3.0-rc.4 (D3). */
export const NATIVE_SIDEBAR_TOGGLE_SELECTOR = '[data-sidebar-toggle]'
/** The host's own composer is replaced by a panel of its own choice; this is that panel's seat. */
export const CHAIN_OVERLAY_FALLBACK_ATTRIBUTE = 'data-chain-overlay-fallback'
/** Host modals portal to `<body>`; do not assume they remain near the invoking row. */
export const MODAL_DIALOG_SELECTOR = '[role="dialog"][aria-modal="true"]'
/** The host's own open menus and modal dialogs: the foreground the skin must not walk over. */
export const FOREGROUND_SELECTOR = `${MODAL_DIALOG_SELECTOR}, [role="menu"]`
/** The host's menu card and its list, which the skin injects a row into. */
export const MENU_ROLE_SELECTOR = '[role="menu"]'
export const MENU_ITEM_ROLE_SELECTOR = '[role="menuitem"]'
/**
 * A host menu card with a search field (ui-primitives Menu.tsx, since
 * 0.2.3-alpha.1): the card answers `data-menu-popup` instead of `role="menu"`,
 * which moves to the inner row container. The card itself is still the element
 * carrying the inline `position-anchor`, so the anchor pair tells the two apart.
 */
export const MENU_POPUP_SELECTOR = '[data-menu-popup]'
/**
 * The tie between a host menu trigger and its portaled card (ui-primitives
 * Menu.tsx): the Menu names an anchor through an inline `anchor-name` on the
 * wrapper around its trigger, or on the element its `anchorRef` holds, and the
 * card it portals onto <body> reads the same name back through an inline
 * `position-anchor`.
 */
export const MENU_ANCHOR_NAME_PROPERTY = 'anchor-name'
export const MENU_POSITION_ANCHOR_PROPERTY = 'position-anchor'
/** The material card host menus share; account preparation must not hide unrelated cards. */
export const MENU_MATERIAL_SELECTOR = '[data-menu-material]'
export const MENU_LIST_SELECTOR = '[role="presentation"]'
/** The host's account trigger in the sidebar footer. */
export const ACCOUNT_TRIGGER_SELECTOR = '[aria-haspopup="menu"][data-signed-out]'
/** A control that opens a menu, read on a footer entry itself or on a control inside one. */
export const MENU_TRIGGER_SELECTOR = '[aria-haspopup="menu"]'
/** The host's sign-out glyph (ui-primitives LogoutIcon), told by its geometry, never by its localized label. */
export const SIGN_OUT_GLYPH_SELECTOR = 'svg[viewBox="0 0 13.664 13.571"]'
/** Footer popup trigger; `aria-haspopup` varies across supported hosts and is intentionally unconstrained. */
export const SETTINGS_BUTTON_SELECTOR = '[data-dsh-claude-part~="settings-area"] button[aria-haspopup]'
/** The sidebar's action list, whose entries the skin mirrors into its drawer. */
export const FOOTER_ACTIONS_SELECTOR = '[data-dsh-claude-part~="footer-actions"]'
/** The host's `sidebar.settings.action` controls inside `settingsArea` (DSH 0.2.2-rc.5). */
export const SIDEBAR_SETTINGS_ACTIONS_ATTRIBUTE = 'data-dsh-sidebar-settings-actions'
export const SIDEBAR_SETTINGS_ACTIONS_SELECTOR = `[${SIDEBAR_SETTINGS_ACTIONS_ATTRIBUTE}]`
/** A slot anchor; its children are the host's real entries. */
export const SLOT_ANCHOR_SELECTOR = '[data-slot]'
/**
 * Per-registrant item root inside a list slot (`display: contents`): remains
 * mounted even when a registrant returns null, so list-slot readers unwrap it
 * and ignore empty wrappers.
 */
export const SLOT_ITEM_ATTRIBUTE = 'data-slot-item'
export const SLOT_ITEM_SELECTOR = `[${SLOT_ITEM_ATTRIBUTE}]`
/** Error boundary wrapper rendered when a slot registrant throws. */
export const SLOT_ERROR_ATTRIBUTE = 'data-slot-error'
export const PANEL_ACTIVITIES_SELECTOR = '[data-session-panel-activities]'
/** `dsh-client-ui-subagent` embedded conversation column, including its composer. */
export const SIDEBAR_CHAT_SELECTOR = '[data-sidebar-chat]'
/** Slot anchors delimit part-walk regions, avoiding document-wide queries (D3). */
export const SIDEBAR_SLOT_SELECTOR = '[data-slot="sidebar"]'

/** The workspace header by host marker, or by the parts walk on hosts before that marker (D3). */
export const SIDEBAR_WORKSPACE_HEADER_SELECTOR = ':is([data-sidebar-workspace-header], [data-dsh-claude-part~="section-header"])'
export const CONVERSATION_HEADER_SLOT_SELECTOR = '[data-slot="conversation.header"]'
/** The root slot: the shell frame is its own element child, and the three columns are inside. */
export const ROOT_SLOT_SELECTOR = '[data-slot="root"]'
/** The public shell overlay slot: what other plugins contribute above the shell frame. */
export const SHELL_OVERLAY_SLOT_SELECTOR = '[data-slot="shell.overlay"]'
/**
 * Interactive controls contributed to that slot. One standing inside an open
 * menu or dialog is transient foreground, not a control of the caption row.
 */
export const SHELL_OVERLAY_CONTROL_SELECTOR = `${SHELL_OVERLAY_SLOT_SELECTOR} :is(button, a[href], input, select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"]):not(:is([role="menu"], [role="dialog"], [aria-modal="true"], dialog) *)`
/** The right sidebar's own column: the host marks it, and its docked panels are the skin's cards. */
export const RIGHTBAR_COLUMN_SELECTOR = '[data-rightbar-col]'
/**
 * The bottom panel `dsh-better-sidebar` mounts over the conversation's lower
 * edge: a floating surface of its own, mounted inside the frame rather than in
 * a column, so it takes the floor from every column standing above it.
 */
export const BOTTOM_PANEL_SELECTOR = '[data-dsh-bottom-panel]'
/**
 * The host's session panel beside the transcript (`dsh-client-ui-session-panel`):
 * the element stands only while the panel shows, docked or as an overlay, and
 * its value names which.
 */
export const SESSION_PANEL_SELECTOR = '[data-session-panel]'
/** One section of the host's session panel, valued with the section's registration id (D113). */
export const SESSION_PANEL_SECTION_ATTRIBUTE = 'data-session-panel-section'
export const SESSION_PANEL_SECTION_SELECTOR = `[${SESSION_PANEL_SECTION_ATTRIBUTE}]`
/** A section's trailing actions slot in the host's session panel: the seat the skin's folded summary readings register into (D113). */
export const SESSION_PANEL_ACTIONS_SLOT_SELECTOR = '[data-slot="conversation.session.panel.section.actions"]'
/** The current execution-host row (`dsh-client-ui-exec-host`), and the previous generation's attribute. */
export const SESSION_PANEL_EXEC_HOST_ATTRIBUTE = 'data-session-panel-exec-host'
export const SESSION_PANEL_ENVIRONMENT_ATTRIBUTE = 'data-session-panel-environment'
export const SESSION_PANEL_ENVIRONMENT_SELECTOR = `:is([${SESSION_PANEL_EXEC_HOST_ATTRIBUTE}], [${SESSION_PANEL_ENVIRONMENT_ATTRIBUTE}])`
/** The right panel publishes its expanded state before the frame starts its width transition. */
export const RIGHTBAR_OPEN_ATTRIBUTE = 'data-sidebar-right-open'
/** The panel chrome strip's own collapse control; present only while the panel is open. */
export const RIGHTBAR_TOGGLE_CONTROL_SELECTOR = '[data-sidebar-right-toggle]'
/** Host collapse control is usable only while open; its transformed, clipped subtree requires a header proxy. */
export const RIGHTBAR_TOGGLE_SELECTOR = `[${RIGHTBAR_OPEN_ATTRIBUTE}] ${RIGHTBAR_TOGGLE_CONTROL_SELECTOR}`
/** The right panel's own box; the host states its width from the viewport's pixels. */
export const RIGHTBAR_PANEL_SELECTOR = '[data-sidebar-right-panel]'
/** The right column's drag handle; the host places it from the viewport's own width. */
export const RIGHTBAR_HANDLE_SELECTOR = '[data-side="rightbar"]'
/** The sidebar's drag handle; the host places it at the sidebar's own width. */
export const SIDEBAR_HANDLE_SELECTOR = '[data-side="sidebar"]'
/** Host reveals the handle's `::after` bar on hover; the skin controls that timing. */
export const WIDTH_HANDLE_SELECTOR = '[data-width-handle]'
/** Present whenever the sidebar is closed, regardless of how it was opened or closed. */
export const SIDEBAR_COLLAPSED_ATTRIBUTE = 'data-sidebar-collapsed'
/** Narrow-frame sidebar drawer replaces the grid column entirely. */
export const SIDEBAR_DRAWER_ATTRIBUTE = 'data-sidebar-drawer'
/** The frame's mark while it gives the right panel no track at all. */
export const RIGHTBAR_COLLAPSED_ATTRIBUTE = 'data-rightbar-collapsed'
/** Host drops the right track below the combined 280px sidebar, 400px centre and 300px right minima. */
export const SIDEBAR_BESIDE_RIGHTBAR_MIN_PX = 980

/** Placement measures this row; similar sidebar rows require matching title or utilities, not first match. */
export const HEADER_TITLE_ROW_SELECTOR = '[data-dsh-claude-part~="title-row"]'
/** Breadcrumb text box, not its stretching flex cluster; placement needs the actual title end. */
export const HEADER_TITLE_SELECTOR = '[data-dsh-claude-part~="header-title"]'
/** Preset/chip seat beside the title; the band moves it into the caption row after the title. */
export const HEADER_ACTIONS_SELECTOR = '[data-dsh-claude-part~="header-actions"]'
/** Preset selector slot inside the conversation header (DSH 0.4.1-alpha.1). */
export const HEADER_AGENT_PRESET_SLOT_SELECTOR = '[data-slot="conversation.header.agentPreset"]'
/** The host's public list slot for header contributions; the DOM wrapper is a separate contract. */
export const HEADER_UTILITIES_SLOT = 'conversation.session.header.utilities'
export const HEADER_UTILITIES_OUTLET_SELECTOR = `[data-slot="${HEADER_UTILITIES_SLOT}"]`
/** The host's background-work chips in that seat: the jobs count (a trigger with no popup) and the subagent catalog, whose own root holds the trigger that opens it; a host that draws that catalog as a tree is still read. Each chip is drawn only while its work exists. */
export const HEADER_ACTION_CHIPS_SELECTOR = '[data-dsh-claude-part~="header-actions"] [data-subagent-action], [data-dsh-claude-part~="header-actions"] button[aria-haspopup="tree"], [data-dsh-claude-part~="header-actions"] button[aria-expanded]:not([aria-haspopup])'
/** The header's utilities cluster: the workspace opener, the overflow menu, the bottom-panel toggle. */
export const HEADER_UTILITIES_SELECTOR = '[data-dsh-claude-part~="header-utilities"]'
/** The native trigger follows the public contribution outlet; a contributed menu keeps its own place (D43). */
export const HEADER_MORE_TRIGGER_ATTRIBUTE = 'data-context-menu-trigger'
export const HEADER_MORE_TRIGGER_SELECTOR = `${HEADER_UTILITIES_SELECTOR} button[${HEADER_MORE_TRIGGER_ATTRIBUTE}][aria-haspopup="menu"]:not(${HEADER_UTILITIES_OUTLET_SELECTOR} *)`
export const HEADER_RIGHTBAR_EXPAND_SELECTOR = '[data-sidebar-right-expand]'
export const HEADER_SESSION_PANEL_TOGGLE_SELECTOR = '[data-session-panel-toggle]'
/** The corner seat beside the utilities, carrying the right-sidebar toggle. */
export const HEADER_CORNER_SELECTOR = '[data-dsh-claude-part~="header-corner"]'
/** Resolve with `closest` from the title row; this substring also matches unrelated bars. */
export const CONVERSATION_HEADER_SELECTOR = '[data-dsh-claude-part~="conversation-header"]'
/** Host-marked view tablist; plugin tablists elsewhere in the conversation are excluded. */
export const CONVERSATION_TABS_SELECTOR = '[data-conversation-tabs]'
/** The peer's own bottom-panel button in the header utilities slot (D43). */
export const HEADER_BOTTOM_TOGGLE_ATTRIBUTE = 'data-dsh-bottom-toggle'
export const HEADER_BOTTOM_TOGGLE_SELECTOR = `button[${HEADER_BOTTOM_TOGGLE_ATTRIBUTE}]`
/** Private layout inputs read by the header overlays (D43). */
export const HEADER_VIEW_STRIP_SELECTOR = '[data-dsh-claude-part~="view-tabs"]'
export const HEADER_TITLE_CLUSTER_SELECTOR = '[data-dsh-claude-part~="title-cluster"]'
export const HEADER_LABEL_SELECTOR = '[data-dsh-claude-part~="header-label"]'
export const HEADER_MORE_VIEWS_SELECTOR = '[data-dsh-claude-part~="view-tabs-more"]'
export const HEADER_TITLE_FADE_PROPERTY = '--title-cluster-fade'
export const HEADER_OPEN_TARGET_SELECTOR = '[data-open-target]'
/** The host's native view tabs, excluding other plugins' controls in the same strip. */
export const CONVERSATION_TAB_SELECTOR = '[data-dsh-claude-part~="view-tab"]'
/** The selected native tab when the current view is visible in the tablist. */
export const CONVERSATION_ACTIVE_TAB_SELECTOR = `${CONVERSATION_TAB_SELECTOR}[aria-selected="true"]`

/** The shell's window marks: the Windows caption row, the platform, and fullscreen. */
export const WINDOWS_TITLEBAR_ATTRIBUTE = 'data-windows-titlebar'
/** Native-menu seat; Windows caption content starts to its right. */
export const WINDOWS_MENU_SELECTOR = '[data-windows-menu]'
export const PLATFORM_ATTRIBUTE = 'data-platform'
export const FULLSCREEN_ATTRIBUTE = 'data-fullscreen'
/** Caption content offset, declared only while the sidebar is collapsed; native menu placement reads it. */
export const WINDOWS_MENU_START_PROPERTY = '--dsh-windows-menu-start'
/** The host's declared caption-strip height, as a custom property on the document element. */
export const FRAME_TOP_CLEARANCE_PROPERTY = '--dsh-frame-top-clearance'
/** The skin center's stamp on the document element: another skin owns the page (D74). */
export const SKIN_CENTER_ATTRIBUTE = 'data-dsh-skin'
/** The host's own light/dark flip, written on `<body>`. */
export const DARK_THEME_ATTRIBUTE = 'data-ds-dark-theme'
/** A sibling plugin's stylesheet in `<head>`, read to tell that plugin is on the page. */
export const PEER_SHEET_SELECTOR = 'style[data-plugin-css="dsh-plugin-msg-nav/style.css"], style[data-plugin="dsh-plugin-msg-nav"][data-path="style.css"], style[data-plugin="dsh-plugin-msg-nav"][data-path$="/style.css"]'
/** Every untagged stylesheet in `<head>`: the host's claim sweep would otherwise take a sibling's. */
export const UNTAGGED_SHEET_SELECTOR = 'style:not([data-plugin])'
/** Loader tags identify package and sheet path; sodium lookup depends on both (D117). */
export const PLUGIN_SHEET_SELECTOR = 'style[data-plugin]'
export const PLUGIN_SHEET_OWNER_ATTRIBUTE = 'data-plugin'
export const PLUGIN_SHEET_PATH_ATTRIBUTE = 'data-plugin-css'
export const PLUGIN_STYLE_PATH_ATTRIBUTE = 'data-path'
/** The sheet dsh-rewind's browser half tags with its package name while it runs, read to hand the rewind write actions over (D111). */
export const REWIND_PEER_SHEET_SELECTOR = `style[data-plugin="${REWIND_PEER_PACKAGE}"]`

/** Plugin-owned footer naming lets the skin find update controls without hashed class names. */
export const PLUGIN_ENTRY_ATTRIBUTE = 'data-dsh-part'
export const PLUGIN_ENTRY_OWNER_ATTRIBUTE = 'data-dsh-plugin'
export const PLUGIN_ENTRY_UPDATE_SELECTOR = `button[${PLUGIN_ENTRY_OWNER_ATTRIBUTE}="update"][${PLUGIN_ENTRY_ATTRIBUTE}="entry"]`

/** ds-bot writes this on `<body>` only while its Bot surface owns the page. */
export const DS_BOT_SURFACE_ATTRIBUTE = 'data-bt-motion'
/** In Agent mode, ds-bot's one control on the shell's own page: the footer button back to its Bot surface. */
export const DS_BOT_RETURN_SELECTOR = '.bt-return'
/** ds-bot's account button, which opens its menu on the Bot surface. */
export const DS_BOT_ACCOUNT_SELECTOR = '.bt-account'
/** That menu, portalled into `<body>` while open. */
export const DS_BOT_ACCOUNT_MENU_SELECTOR = '.bt-account-menu'
/** The Agent group follows the menu's first separator; signing in appends the sign-out group after it. */
export const DS_BOT_AGENT_ITEM_SELECTOR = '.bt-account-menu > .bt-menu-sep:first-of-type + [role="menuitem"]'
/** The top row of ds-bot's own sidebar: its brand, search and new buttons. */
export const DS_BOT_SIDEBAR_TOP_SELECTOR = '.bt-side-top'

/** The boot animation is a full-window layer, not a dialog card capped against the scaled page (D81). */
export const DSVS_BOOT_SELECTOR = '.dsvs-boot'

/** `session:<id>` distinguishes session rows; their parent element remains the containing list. */
export const SESSION_ROW_KEY_ATTRIBUTE = 'data-row-key'
export const SESSION_ROW_SELECTOR = '[data-row-key^="session:"]'
/** Session phase lives on the inner dot, not the row; `ongoing` marks active work. */
export const SESSION_PHASE_ATTRIBUTE = 'data-state'
export const SESSION_ONGOING_STATE = 'ongoing'
export const SESSION_ONGOING_SELECTOR = '[data-state="ongoing"]'
/**
 * The fade marks the host's title marquee writes on a hovered row's title,
 * every animation frame and whether or not the value changed: `data-scrolled`
 * while the title has left its start, `data-clipped` while text remains past
 * its end. They move the title's own scroll position and nothing the skin reads.
 */
export const SESSION_TITLE_SCROLLED_ATTRIBUTE = 'data-scrolled'
export const SESSION_TITLE_CLIPPED_ATTRIBUTE = 'data-clipped'
/** MarqueeText owns the title's animation while it reveals clipped text. */
export const SESSION_TITLE_MARQUEE_ATTRIBUTE = 'data-marquee'
/**
 * One workspace row of the grouped session list: the host keys it
 * `workspace:<workspaceId>`, and this is the row whose title stands in for the
 * session rows a closed workspace does not draw.
 */
export const WORKSPACE_ROW_SELECTOR = `[${SESSION_ROW_KEY_ATTRIBUTE}^="workspace:"]`
/** Whether a workspace row's workspace stands open; the host writes it beside the row's role. */
export const WORKSPACE_ROW_EXPANDED_ATTRIBUTE = 'aria-expanded'

/** Idle rows render this optional third-party leading decoration outlet. */
export const SESSION_STATUS_OUTLET_SELECTOR = '[data-slot="sidebar.session.row.leading"]'

export const CONVERSATION_MAIN_SLOT_SELECTOR = '[data-slot="main.conversation"]'

export const COMPOSER_CONTROLS_SELECTOR = '[data-dsh-claude-part~="composer-controls"]'

export const CONVERSATION_INPUT_RIGHT_SLOT_SELECTOR = '[data-slot="conversation.input.right"]'

/** Ephemeral out-of-flow clone measured by the plugin manager page's scroll header. */
export const PLUGIN_BAR_ATTRIBUTE = 'data-plugin-bar'
export const PLUGIN_MEASURING_ATTRIBUTE = 'data-measuring'
export const PLUGIN_HEADER_MEASURING_SELECTOR = `[${PLUGIN_BAR_ATTRIBUTE}][${PLUGIN_MEASURING_ATTRIBUTE}]`

/** Host tooltip bubbles, including non-portaled fixed bubbles positioned in viewport pixels (D81). */
export const TOOLTIP_ROLE_SELECTOR = '[role="tooltip"]'
/** Hold-duration custom property on the host's Toast banner, identifying anchor-centered toasts that write inline `left` without `top` (D81). */
export const TOAST_HOLD_PROPERTY = '--dsh-toast-hold'
/** Set by the host on the focused control while input modality is pointer (DSH 0.4.0-rc.1+, D3). */
export const POINTER_FOCUS_SELECTOR = '[data-dsh-pointer-focus]'
