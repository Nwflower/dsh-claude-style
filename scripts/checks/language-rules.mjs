/**
 * language-rules.mjs — reject nested conditional expressions and unexplained empty catch blocks (D12).
 */
import path from 'node:path'
import { SyntaxKind, skipTrivia } from 'typescript/unstable/ast'
import { API } from 'typescript/unstable/sync'

const LANGUAGE_SOURCE = /\.(?:ts|mjs|js)$/

export const NESTED_TERNARY_LEDGER = 'packages/testing/data/nested-ternaries.json'

/** A catch with no statements, or only empty statements, needs a comment inside its braces to state why it is safe (D12). */
function catchIsEmpty(node, text) {
  if (node.block.statements.some((statement) => statement.kind !== SyntaxKind.EmptyStatement)) return false
  const open = skipTrivia(text, node.block.pos)
  const body = text.slice(open + 1, node.block.end - 1).replaceAll(';', '').trim()
  return body === ''
}

/**
 * Check the JavaScript and TypeScript sources with the syntax tree, so strings and comments
 * keep their own meanings. Without a nested-ternary allowance every occurrence is reported;
 * lint passes the shrink-only ledger, which suppresses the recorded counts and reports drift.
 */
export function checkLanguageRules(root, files, nestedAllowance) {
  const sources = files.filter((file) => LANGUAGE_SOURCE.test(file))
  if (sources.length === 0) return []
  const opened = sources.map((file) => file.replaceAll('\\', '/'))
  const api = new API({ cwd: root })
  try {
    const snapshot = api.updateSnapshot({ openFiles: opened })
    const problems = []
    const seen = new Set()
    for (let index = 0; index < sources.length; index += 1) {
      const source = snapshot.getDefaultProjectForFile(opened[index])?.program.getSourceFile(opened[index])
      const relative = path.relative(root, sources[index]).replaceAll('\\', '/')
      if (source === undefined) throw new Error(`language-rules: TypeScript opened no source file for ${relative}`)
      const add = (node, message) => {
        const at = source.getLineAndCharacterOfPosition(skipTrivia(source.text, node.pos))
        problems.push(`${relative}:${at.line + 1}:${at.character + 1}: ${message}`)
      }
      const nested = []
      const visit = (node, insideConditional) => {
        const conditional = node.kind === SyntaxKind.ConditionalExpression
        if (conditional && insideConditional) nested.push(node)
        if (node.kind === SyntaxKind.CatchClause && catchIsEmpty(node, source.text)) {
          add(node, 'empty catch block hides the failure; handle or rethrow the error, or explain inside the block why ignoring it is safe (D12)')
        }
        node.forEachChild((child) => visit(child, insideConditional || conditional))
      }
      source.forEachChild((child) => visit(child, false))
      seen.add(relative)
      if (nestedAllowance === undefined) {
        for (const node of nested) add(node, 'nested ternary expression; use if/else or extract a helper function')
      } else {
        const allowed = nestedAllowance[relative] ?? 0
        if (nested.length > allowed) {
          problems.push(`${relative}: ${nested.length} nested ternary expressions, past its recorded ${allowed} in ${NESTED_TERNARY_LEDGER}; use if/else or extract a helper function for the new ones`)
        } else if (nested.length < allowed) {
          problems.push(`${NESTED_TERNARY_LEDGER}: ${relative} now has ${nested.length} nested ternary expressions, below its recorded ${allowed} — lower the entry so the allowance stays tight`)
        }
      }
    }
    if (nestedAllowance !== undefined) {
      for (const [file, allowed] of Object.entries(nestedAllowance)) {
        if (seen.has(file)) continue
        problems.push(`${NESTED_TERNARY_LEDGER}: ${file} records ${allowed} nested ternary expressions, but the file is gone from the checked sources — take the entry out`)
      }
    }
    return problems
  } finally {
    api.close()
  }
}
