/**
 * The two spellings a session id has: the logical id the host's services name
 * it by, and the single directory name the storage keeps it under.
 *
 * This restates `encodeSegment` in the host's session persistence
 * (`@deepseek-ai/dsh-session-persistence-jsonl`), which no shared module hands
 * to the host half. A code unit outside `A-Za-z0-9._-` becomes `~XXXX`, `.` and
 * `..` included, so a plugin-generated id (`im:<channel>:dm:<user>:<token>@<domain>`)
 * has a name of its own.
 *
 * The restatement is load-bearing on the storage's exact rule. If the host
 * changes what it escapes, `deleteSession` in session-delete.ts looks for a directory
 * the storage never wrote (so a deleted session stays behind), and usage-fold.ts
 * reads usage by a stored name that resolves to a different session id, so the
 * figures count the wrong directories. The two implementations are kept in
 * step across host upgrades.
 */

const ESCAPE = /^[0-9A-F]{4}$/

/**
 * An id a route or a commit accepts: the characters a plugin-generated id
 * carries (`:`, `@`) and none that could name a place of its own. The stored
 * name escapes `/`, `\` and `~`, so an id carrying one is refused here rather
 * than resolved through the escape.
 */
export const SESSION_ID_RE = /^[A-Za-z0-9._\-:@]{1,200}$/

export function sessionDirectoryName(id: string): string {
  if (id === '.') return '~002E'
  if (id === '..') return '~002E~002E'
  let name = ''
  for (let index = 0; index < id.length; index += 1) {
    const unit = id.charAt(index)
    name += unit !== '~' && /^[A-Za-z0-9._-]$/.test(unit)
      ? unit
      : `~${id.charCodeAt(index).toString(16).toUpperCase().padStart(4, '0')}`
  }
  return name
}

/**
 * The logical id a stored directory name stands for.
 *
 * The mapping is reversible in both directions: every `~` is itself escaped to
 * `~007E`, so a `~XXXX` in a name can only be an escape, never a literal tilde
 * followed by four hex digits.
 *
 * @param name - the directory name.
 * @returns the logical id.
 */
export function sessionIdFromDirectoryName(name: string): string {
  let id = ''
  for (let index = 0; index < name.length; index += 1) {
    const hex = name.charAt(index) === '~' ? name.slice(index + 1, index + 5) : ''
    if (ESCAPE.test(hex)) {
      id += String.fromCharCode(Number.parseInt(hex, 16))
      index += 4
      continue
    }
    id += name.charAt(index)
  }
  return id
}

/**
 * Whether an entry inside a project directory is deletion residue rather than a
 * stored session (`DELETION_RESIDUE_INFIX` in `session-persistence-jsonl/deletion`,
 * DSH 0.4+). Deletion renames `<dir>` to `<dir>~deleting-<hex>` before removing it,
 * so a crash can leave a directory still holding session logs under a name that
 * is not a session id. `encodeSegment` writes `~` only before four uppercase hex
 * digits, so no encoded session id contains `~deleting-`.
 */
export function isDeletionResidue(name: string): boolean {
  return name.includes('~deleting-')
}
