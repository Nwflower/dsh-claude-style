import { DORMANT_ADAPTERS } from './dormant'
import type { SelectorRewrite } from '@dsh-claude-style/engine/sheet-rewrite'

/** Sodium rewrite table (D117): host stylesheet adapters grouped by target member. */
export interface SodiumMember {
  readonly id: string
  readonly adapters: readonly SodiumAdapter[]
}

/** The rules of one sheet the table rewrites, and what keeps their replacements true. */
export interface SodiumAdapter extends SelectorRewrite {
  /** Stable name, for the specs. */
  readonly id: string
  /** The sheet as the loader tags it: the owning package, and the sheet's own path in that package. */
  readonly owner: string
  readonly sheet: string
  /** Package-relative stylesheet path emitted by client module loaders via `data-path`. */
  readonly modulePath?: string
  /** Keep the rewritten rules' attributes true; the returned function removes them. */
  maintain?(captured: ReadonlyMap<string, readonly string[]>): () => void
  /** D117: suspend only while all captured root classes are absent. */
  readonly whileAbsent?: boolean
}

export const SODIUM_MEMBERS: readonly SodiumMember[] = [
  { id: 'DeepSeek Harness', adapters: DORMANT_ADAPTERS },
]
