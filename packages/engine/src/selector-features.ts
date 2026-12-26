/** Only extract observation dependencies (D40). The browser resolves compound selectors. */
export function selectorFeatures(selector: string, kind: 'seat' | 'marker') {
  const unquoted = selector.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '')
  const attrs = new Set<string>()
  for (const [, local, suffix] of unquoted.matchAll(/\[\s*([\w-]+)([:\w-]*)/g)) {
    if (kind === 'seat' && !/^[A-Za-z_]/.test(local)) continue
    const name = kind === 'seat' ? local + suffix : local
    attrs.add(name)
    attrs.add(name.toLowerCase())
  }
  const bare = unquoted.replace(/\[[^\]]*\]/g, '')
  if (/\.[A-Za-z_-]/.test(kind === 'seat' ? bare : unquoted)) attrs.add('class')
  if (kind === 'seat' && /#[A-Za-z_-]/.test(bare)) attrs.add('id')
  const complex = /[+~]|:(?:first|last|nth|only|empty|checked|disabled|enabled|focus|hover|open|target)/i.test(bare)
  return { attrs: [...attrs], complex }
}

/** A single unescaped attribute test can be indexed without interpreting CSS (D40, D101). */
const STANDALONE_ATTR = /^\[\s*([A-Za-z_][\w-]*)\s*(?:([~^]?=)\s*(?:"([^"\\]*)"|'([^'\\]*)'))?\s*\]$/

function standaloneAttribute(selector: string) {
  const match = STANDALONE_ATTR.exec(selector.trim())
  if (match === null) return null
  const [, attr, op, quoted, singleQuoted] = match
  return { attr, op, quoted, value: quoted ?? singleQuoted ?? '' }
}

/** Mixed-case names must go through Element.matches because HTML folds names and SVG preserves them. */
export function indexableAttribute(selector: string) {
  const test = standaloneAttribute(selector)
  if (test === null || test.attr.startsWith('_') || test.attr !== test.attr.toLowerCase()) return null
  return test
}

/** Hold tables spell part tokens as double-quoted words (D101). Other relations use the full selector. */
export function partTokens(selector: string, partAttr: string): string[] | null {
  const tokens: string[] = []
  for (const branch of selector.split(',')) {
    const test = standaloneAttribute(branch)
    if (test === null || test.attr !== partAttr || test.op !== '~=' || !test.quoted) return null
    tokens.push(test.quoted)
  }
  return tokens
}
