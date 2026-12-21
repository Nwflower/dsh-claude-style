import { buildElement } from '@dsh-claude-style/engine/dom'
import { currentSessionId } from '@dsh-claude-style/engine/host'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type {
  HostModelEntry,
  HostModelGroup,
  HostSlotRegistration,
  HostSlotsService,
} from '@dsh-claude-style/contracts/services'
import { activeLocale } from '../../core/i18n'
import { acquireSlotBridge } from './slot-bridge'
import type { BridgeCell } from './slot-bridge'

/**
 * The host's inline model label: the single seat a plugin fills to draw a
 * model's own words — a quota meter, a billing multiplier, a health mark.
 *
 * The host's own menu renders it inside each row and falls back to the model's
 * name (`conversation.input.model.label`). The skin's picker replaces those
 * rows, so this participant takes the seat over: a row asks for a cell, the
 * cell is filled through the slot bridge (slot-bridge.ts) with the entry's own
 * component and the owner props the host would have passed (`provider`,
 * `model`, `placement`, `selected`), and a picker with no contribution keeps
 * drawing its own label — the brand lockup and the release tag — as before. A
 * claimed row keeps the vendor lockup beside the contribution (brand.ts), so a
 * plugin's words never take the skin's own mark off the line.
 *
 * The description line is not this seat: a row's static copy stays the copy
 * document's (D5), and a plugin's words take the model's place on the name line
 * exactly where the host puts them.
 */
export const MODEL_LABEL_SLOT_KEY = 'conversation.input.model.label'

export function createModelLabel(options: {
  ctx: HostContext
  /** The slot registry from the scope that injected it (D75), or null while the host serves none. */
  slots(): HostSlotsService | null
  /** The scheduler wake-up asked for when registrations change. */
  schedule?: () => void
}) {
  const ctx = options.ctx
  /** Cells the last publish handed over: the rows standing when their paint ended. */
  let standing: BridgeCell[] = []
  /** Cells the paint in progress built, added to `standing` by its own publish. */
  let fresh: BridgeCell[] = []
  /** Names one cell for its node's lifetime: two rows may list the same model. */
  let serial = 0

  /**
   * The entry that owns the rows' label right now, or null when no plugin claims
   * it. One paint asks once per row, so the answer is kept for the session, the
   * registration revision and the picker's own wakes it was read under. A host
   * that serves no `slots.subscribe` moves its ledger without a revision, so
   * the picker's `slots/changed` handler calls `invalidate` and the next read
   * asks the registry again.
   */
  let invalidations = 0
  let ownerKey = ''
  let ownerEntry: HostSlotRegistration | null = null
  function owner(): HostSlotRegistration | null {
    const sessionId = currentSessionId(ctx)
    const key = `${sessionId ?? ''}:${bridge.revision(MODEL_LABEL_SLOT_KEY)}:${invalidations}`
    if (key === ownerKey) return ownerEntry
    ownerKey = key
    ownerEntry = null
    const slots = options.slots()
    if (slots !== null && sessionId !== null) {
      const listed = slots.entriesOfSlot(MODEL_LABEL_SLOT_KEY)
      for (let i = 0; i < listed.length; i++) {
        if (listed[i].component !== undefined) {
          ownerEntry = listed[i]
          break
        }
      }
    }
    return ownerEntry
  }

  const bridge = acquireSlotBridge(ctx, options.schedule ?? (() => {}))
  const sinkId = bridge.attach({
    key: MODEL_LABEL_SLOT_KEY,
    sessionId: null,
    locale: activeLocale(),
    props: {},
    cells: [],
  })

  return {
    /**
     * The cell one row's name line carries, or null when no plugin claims the
     * label and the row draws its own.
     */
    cell(group: HostModelGroup, model: HostModelEntry, selected: boolean): HTMLElement | null {
      const entry = owner()
      if (entry === null) return null
      const node = buildElement('span', 'dsh-claude-model-label')
      fresh.push({
        key: `${group.id}/${model.id}`,
        serial: ++serial,
        entry,
        node,
        props: {
          provider: { id: group.id, name: group.name },
          model,
          placement: 'option',
          selected,
        },
      })
      return node
    },
    /**
     * Hand the paint's cells over: the rows still in the document keep their
     * cells, the ones it replaced are dropped, and the cells it built join them.
     * Called at the end of every paint, once the paint's rows are in place.
     */
    publish() {
      const cells = standing.filter(cell => cell.node.isConnected).concat(fresh)
      fresh = []
      standing = cells
      bridge.publish(sinkId, { sessionId: currentSessionId(ctx), locale: activeLocale(), cells })
    },
    /** Whether a contribution stands, and which: what a row's paint depends on besides the catalog. */
    signature(selection = ''): string {
      const entry = owner()
      // Only a contributed label consumes selected as a render prop.
      return `${currentSessionId(ctx) ?? ''}:${bridge.revision(MODEL_LABEL_SLOT_KEY)}:${invalidations}:${entry?.options.id ?? ''}${entry ? selection : ''}`
    },
    /**
     * A registration change the bridge's own subscription cannot see (a host
     * that serves no `slots.subscribe`): drop the kept answer, so the next
     * signature and the next row read the registry again.
     */
    invalidate() {
      invalidations += 1
    },
    dispose() {
      bridge.detach(sinkId)
      bridge.release()
      standing = []
      fresh = []
    },
  }
}
