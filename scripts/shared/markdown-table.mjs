/** Shared Markdown table cell escaping and generated-region replacement for build scripts. */
import fs from 'node:fs'
import path from 'node:path'

/**
 * A token value as a Markdown table cell: a code span, with the backslash
 * escaped before the pipe, since a value's own `\` would otherwise escape the
 * `\|` that keeps the cell from ending at a pipe inside the value.
 */
export function tableCell(value) {
  return '`' + value.replace(/\\/g, '\\\\').replace(/\|/g, '\\|') + '`'
}

/**
 * Write `table` into the region of a Markdown file between `begin` and `end`.
 * @returns whether the file changed.
 */
export function writeRegion(filePath, begin, end, table) {
  const text = fs.readFileSync(filePath, 'utf8')
  const from = text.indexOf(begin)
  const to = text.indexOf(end)
  if (from === -1 || to < from) throw new Error(`build: ${path.basename(filePath)} lacks the ${begin} … ${end} region`)
  const next = text.slice(0, from + begin.length) + '\n' + table + '\n' + text.slice(to)
  if (next === text) return false
  fs.writeFileSync(filePath, next)
  return true
}
