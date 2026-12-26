/**
 * The draft's Markdown blocks and their sanitized rendering (D115). Formulas
 * follow the host's message rules: `$…$` and `$$…$$` inside a line are inline,
 * `$$` fences on lines of their own are a display block, even straight under a
 * paragraph line.
 */
import DOMPurify from 'dompurify'
import katex from 'katex'
import { Marked } from 'marked'
import type { Token, Tokens, TokensList } from 'marked'
import markedKatex from 'marked-katex-extension'

/** Marks a formula placeholder; its value holds `<nonce>:<index>` into the active render's table. */
export const MATH_ATTRIBUTE = 'data-dsh-claude-math'
let activeMathNonce = ''
let activeFormulas: { mode: 'inline' | 'display', tex: string }[] = []

/** Placeholder markup for one formula: KaTeX draws it only after the HTML is sanitized. */
function placeholder(tag: 'span' | 'div', mode: 'inline' | 'display', tex: string) {
  const index = activeFormulas.length
  activeFormulas.push({ mode, tex })
  const element = document.createElement(tag)
  element.setAttribute(MATH_ATTRIBUTE, `${activeMathNonce}:${index}`)
  return element.outerHTML
}

/**
 * Where a `$$` fence line begins in a paragraph's remaining source. The host's
 * renderer lets such a fence interrupt the paragraph above it, as a code fence
 * does; Marked cuts a paragraph only where a block extension says one starts.
 * Marked hands over the source from its second character, so a match is
 * always preceded by its line break.
 */
function displayFenceStart(source: string) {
  const match = /\n\$\$[ \t]*(?=\n|$)/.exec(source)
  return match === null ? undefined : match.index + 1
}

// The extension's tokenizers find the formulas; the renderers registered after
// it take precedence and emit placeholders in place of KaTeX's styled HTML,
// which the sanitizer below would strip. Its non-standard rule accepts a `$`
// next to any character, as the host's message renderer does for Chinese text.
const katexExtension = markedKatex({ nonStandard: true })
const markdown = new Marked(
  { gfm: true, breaks: true },
  { extensions: katexExtension.extensions!.map(extension => extension.name === 'blockKatex' ? { ...extension, start: displayFenceStart } : extension) },
  {
    extensions: [
      { name: 'inlineKatex', renderer: token => placeholder('span', 'inline', (token as Tokens.Generic).text as string) },
      { name: 'blockKatex', renderer: token => placeholder('div', 'display', (token as Tokens.Generic).text as string) },
    ],
  },
)

export interface DraftBlock {
  /** Index of the block's first line in the draft. */
  first: number
  /** Index of the block's last line in the draft. */
  last: number
  token: Token
}

export interface DraftBlocks {
  source: string
  blocks: DraftBlock[]
  /** Reference-style link definitions, which a block reads from anywhere in the draft. */
  links: TokensList['links']
  linksKey: string
}

/** Lex the draft and place each top-level block on the lines its source spans. */
export function splitBlocks(lines: readonly string[], previous?: DraftBlocks): DraftBlocks {
  const source = lines.join('\n')
  if (previous?.source === source) return previous
  const tokens = markdown.lexer(source)
  const blocks: DraftBlock[] = []
  let line = 0
  for (const token of tokens) {
    const breaks = token.raw.split('\n').length - 1
    if (token.type !== 'space') {
      const ownBreaks = token.raw.replace(/\n+$/, '').split('\n').length - 1
      blocks.push({ first: line, last: line + ownBreaks, token })
    }
    line += breaks
  }
  const links = tokens.links
  return { source, blocks, links, linksKey: JSON.stringify(links) }
}

/**
 * One block as sanitized DOM with its formulas drawn, or null where it renders
 * to nothing a reader could see (a link definition, an HTML comment).
 * Scripts, handlers and inline styles never reach the page; KaTeX builds its
 * own nodes, so the styles it needs come from KaTeX and the `trust: false`
 * default keeps `\href` and the like inert.
 */
export function renderBlock(token: Token, links: TokensList['links']): DocumentFragment | null {
  const list = Object.assign([token], { links }) as TokensList
  // Per-render random nonce prevents user-authored raw HTML with `data-dsh-claude-math` from invoking KaTeX.
  const nonce = Math.random().toString(36).slice(2)
  const formulas: { mode: 'inline' | 'display', tex: string }[] = []
  activeMathNonce = nonce
  activeFormulas = formulas
  let html: string
  try {
    html = markdown.parser(list)
  } finally {
    activeMathNonce = ''
    activeFormulas = []
  }
  const fragment = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style'],
    FORBID_ATTR: ['style'],
    RETURN_DOM_FRAGMENT: true,
  })
  const prefix = `${nonce}:`
  for (const element of fragment.querySelectorAll<HTMLElement>('[' + MATH_ATTRIBUTE + ']')) {
    const marker = element.getAttribute(MATH_ATTRIBUTE) ?? ''
    element.removeAttribute(MATH_ATTRIBUTE)
    if (!marker.startsWith(prefix) || !fragment.contains(element)) continue
    const entry = formulas[Number(marker.slice(prefix.length))]
    if (entry === undefined) continue
    katex.render(entry.tex, element, {
      displayMode: entry.mode === 'display',
      throwOnError: false,
      strict: 'ignore',
    })
  }
  const visible = (fragment.textContent ?? '').trim() !== '' || fragment.querySelector('hr, img, input, table') !== null
  return visible ? fragment : null
}
