/** theme-tokens.mjs — resolve palette seed tones into build-time colors and generate the token stylesheet and table (D9, D97). */
import fs from 'node:fs'
import path from 'node:path'
import Ajv2020 from 'ajv/dist/2020.js'
import { parse, converter, formatHex, formatRgb } from 'culori'
import { tableCell, writeRegion } from '../shared/markdown-table.mjs'
import { loadModule } from '../shared/ts-module.mjs'

const { PALETTE_LINK_SHIFT } = loadModule('packages/contracts/src/palette-schemes.ts')
const { CHAT_ANSWER_ROW_SELECTOR, THINK_ROW_SELECTOR } = loadModule('packages/contracts/src/dom.ts')

/** The token document's place in the source tree: also the sheet list's marker for the generated sheet. */
export const TOKEN_SHEET = 'theme/tokens.json'
const TOKEN_SCHEMA = 'theme/tokens.schema.json'
/** The element and attribute every skin rule hangs off (scripts/build/css.mjs). */
const SCOPE = 'body[data-dsh-claude-style]'
/** The region of docs/STYLE.md the token table is written into. */
const TABLE_BEGIN = '<!-- generated:tokens (packages/client/src/theme/tokens.json) -->'
const TABLE_END = '<!-- /generated:tokens -->'
/** The schemes, in the order the tables show them. */
export const SCHEMES = ['light', 'dark']

const oklch = converter('oklch')
const clamp = (value, max) => Math.min(max, Math.max(0, value))

// D97: presets round each rung to sRGB. Custom schemes keep the same operations
// in CSS so they can follow live seeds without quantizing intermediate colours.
function channel(value, offset = 0, factor) {
  if (typeof value === 'number') return factor === undefined ? value + offset : value * factor
  if (factor !== undefined) return `calc(${value} * ${factor})`
  if (offset === 0) return value
  return `calc(${value} ${offset > 0 ? '+' : '-'} ${Math.abs(offset)})`
}

function stepChannels({ l, c, h }, step) {
  return {
    l: step.l ?? channel(l, step.dl),
    c: step.c ?? channel(c, step.dc, step.m),
    h: channel(h ?? 0, step.h),
  }
}

function toneColour(seed, step, hueSeed = seed) {
  const base = oklch(parse(seed))
  if (hueSeed !== seed) base.h = oklch(parse(hueSeed)).h ?? base.h
  const { l, c, h } = stepChannels(base, step)
  const colour = { mode: 'oklch', l: clamp(l, 1), c: clamp(c, 0.4), h: (h + 360) % 360, alpha: step.a ?? 1 }
  return colour.alpha >= 1 ? formatHex(colour) : formatRgb(colour)
}

function relativeColour(seed, step) {
  const { l, c, h } = stepChannels({ l: 'l', c: 'c', h: 'h' }, step)
  const sameChroma = c === 'c' || (step.m === 1 && step.c === undefined)
  if (l === 'l' && sameChroma && h === 'h' && step.a === undefined) return seed
  const alpha = step.a === undefined ? '' : ` / ${step.a}`
  return `oklch(from ${seed} ${l} ${c} ${h}${alpha})`
}

function linkStep(scheme) {
  return { dl: PALETTE_LINK_SHIFT[scheme] }
}

export function cardLink(card, scheme) {
  return card.link?.[scheme] ?? toneColour(card.accent, linkStep(scheme))
}

const toneName = (id) => `--dsh-tone-${id}`
const toneReference = (id) => `var(${toneName(id)})`

/** Seeds outrank earlier tones of the same name, including canvas and link (D97). */
function toneValues(palette, scheme, seeds, relative = false) {
  const values = new Map()
  const read = (name) => {
    if (Object.hasOwn(seeds, name)) return seeds[name]
    if (!values.has(name)) throw new Error(`build: a tone reads ${name} before it is resolved`)
    return relative ? toneReference(name) : values.get(name)
  }
  for (const tone of palette.tones) {
    const step = tone[scheme]
    if (step === undefined) continue
    const seed = read(step.seed)
    const hueSeed = step.hue === undefined ? seed : read(step.hue)
    values.set(tone.id, relative ? relativeColour(seed, step) : toneColour(seed, step, hueSeed))
  }
  return values
}

/** The same token bindings serve static cards and the page's relative ladder (D97). */
function tokenValues(palette, scheme, edges, tone, card) {
  const flat = edges === 'surface' && scheme === 'dark'
  const valueOf = (spec) => {
    if (spec.literal !== undefined) return spec.literal[scheme]
    if (spec.alias !== undefined) return `var(${spec.alias})`
    if (spec.tone !== undefined) return tone(flat && spec.flat !== undefined ? spec.flat : spec.tone)
    if (spec.card === 'logoInk') {
      if (!card) return undefined
      return card.logoInk === 'ink' ? tone('ink') : card.accent
    }
    const property = `--dsh-claude-custom-${spec.card}-${scheme}`
    if (spec.card === 'code') return card ? card.code[scheme] : `var(${property})`
    if (spec.card === 'sidebar' || spec.card === 'bubble') {
      const fallback = tone(flat && spec.card === 'bubble' ? 'bubble-flat' : spec.card)
      return card ? card[spec.card]?.[scheme] ?? fallback : `var(${property}, ${fallback})`
    }
    throw new Error('build: a palette token names no colour source')
  }
  const values = new Map()
  for (const spec of palette.tokens) {
    if (spec.schemes !== undefined && !spec.schemes.includes(scheme)) continue
    const value = valueOf(spec)
    if (value !== undefined) values.set(spec.token, value)
  }
  if (!card) {
    // The brand layer chooses the ink over custom accent fills by contrast.
    const ink = 'var(--dsh-claude-custom-accent-ink)'
    values.set('--dsw-alias-brand-text', ink)
    values.set('--dsw-alias-label-primary-foreground', ink)
  }
  return values
}

/** Every colour token's resolved value: card id → scheme → token → colour. */
export function resolvePalette({ palette }) {
  const out = new Map()
  for (const card of palette.cards) {
    const schemes = new Map()
    for (const scheme of SCHEMES) {
      const tones = toneValues(palette, scheme, {
        canvas: card.canvas[scheme], text: card.text[scheme], accent: card.accent,
        code: card.code[scheme], link: cardLink(card, scheme),
      })
      schemes.set(scheme, tokenValues(palette, scheme, card.edges, (id) => tones.get(id), card))
    }
    out.set(card.id, schemes)
  }
  return out
}

/** Read tokens.json and hold it to its schema, a name once per group, and every tone a token names. */
export function loadTokens(srcDir) {
  const schema = JSON.parse(fs.readFileSync(path.join(srcDir, TOKEN_SCHEMA), 'utf8'))
  const validate = new Ajv2020({ allErrors: true }).compile(schema)
  const doc = JSON.parse(fs.readFileSync(path.join(srcDir, TOKEN_SHEET), 'utf8'))
  if (!validate(doc)) throw new Error(`build: packages/client/src/${TOKEN_SHEET} ${validate.errors.map((error) => `${error.instancePath || '/'} ${error.message}`).join('; ')}`)
  for (const group of ['typeface', 'apex', 'motion', 'layer']) {
    const seen = new Set()
    for (const item of doc[group]) {
      if (seen.has(item.token)) throw new Error(`build: packages/client/src/${TOKEN_SHEET} names ${item.token} twice in ${group}`)
      seen.add(item.token)
    }
  }
  const tones = new Set()
  for (const tone of doc.palette.tones) {
    if (tones.has(tone.id)) throw new Error(`build: packages/client/src/${TOKEN_SHEET} names the tone ${tone.id} twice`)
    // A tone reads a card seed or a tone resolved above it: the ladder is one pass, in document order.
    for (const scheme of SCHEMES) {
      const seed = tone[scheme]?.seed
      const hue = tone[scheme]?.hue
      if (seed === undefined) continue
      for (const name of [seed, hue]) {
        if (name === undefined || ['canvas', 'text', 'accent', 'link', 'code'].includes(name) || tones.has(name)) continue
        throw new Error(`build: packages/client/src/${TOKEN_SHEET} has the tone ${tone.id} read ${name}, which is neither a card seed nor a tone above it`)
      }
    }
    tones.add(tone.id)
  }
  const cards = new Set()
  for (const card of doc.palette.cards) {
    if (cards.has(card.id)) throw new Error(`build: packages/client/src/${TOKEN_SHEET} names the card ${card.id} twice`)
    cards.add(card.id)
  }
  const tokens = new Set()
  for (const spec of doc.palette.tokens) {
    if (tokens.has(spec.token)) throw new Error(`build: packages/client/src/${TOKEN_SHEET} names ${spec.token} twice in palette`)
    tokens.add(spec.token)
    for (const id of [spec.tone, spec.flat]) {
      if (id === undefined || tones.has(id)) continue
      throw new Error(`build: packages/client/src/${TOKEN_SHEET} gives ${spec.token} the tone ${id}, which no tone declares`)
    }
  }
  return doc
}

/** One rule of the token sheet; a block with nothing in it is left out. */
function tokenBlock(selector, declarations) {
  if (declarations.length === 0) return ''
  return `${selector} {\n${declarations.map(([token, value]) => `  ${token}: ${value};`).join('\n')}\n}\n`
}

function changes(values, base) {
  return [...values].filter(([token, value]) => base?.get(token) !== value)
}

/** The attribute selector a gate names. */
function gateOf({ attribute }, value) {
  return `[${attribute}="${value}"]`
}

/** A streaming answer is still a process member. Use the same row contract as the
 * chat anchor (D3), excluding compact reasoning within an unsplit step. */
function answerPaletteBlocks(palette) {
  const scope = `${palette}[data-dsh-claude-markdown-palette] ${CHAT_ANSWER_ROW_SELECTOR} [data-dsh-claude-part~="markdown"]:not([data-markdown-variant="compact"])`
  const rule = (target, ...declarations) => tokenBlock(`${scope} ${target}:not(:is(${THINK_ROW_SELECTOR}, pre, code, .md-code-block) *)`, declarations)
  const ink = 'var(--dsh-claude-answer-ink)'
  // Lower levels approach the same midtone from either side. Their own chroma
  // keeps them distinct even when a reader chose a grey accent for the title.
  const tone = (share, chroma, hue) => relativeColour(ink, { l: `calc(l + (0.59 - l) * ${share})`, c: chroma, h: hue })
  return [
    rule('h1', ['color', ink]),
    rule('h2', ['color', tone(0.12, 0.13, -49)]),
    rule('h3', ['color', tone(0.24, 0.12, 44)]),
    rule('h4', ['color', tone(0.36, 0.11, -88)]),
    rule('h5', ['color', tone(0.48, 0.095, 92)]),
    rule('h6', ['color', tone(0.6, 0.08, 155)]),
    rule('strong:not(:is(h1, h2, h3, h4, h5, h6, a, button) *)', ['color', `color-mix(in oklab, ${ink} 80%, var(--dsw-alias-label-primary))`]),
    rule('blockquote', ['color', tone(0.4, 0.05, 0)], ['border-left-color', 'var(--dsw-alias-brand-primary)']),
  ]
}

/** Each contour mode uses the same ladder. Only dark flat edges need overrides (D97). */
function customPaletteBlocks({ palette }, gates, scope, schemeOf) {
  const blocks = []
  const [first, ...rest] = gates.customEdges.values
  for (const scheme of SCHEMES) {
    const selector = (edges) => `${scope}[data-dsh-claude-custom-palette]${gateOf(gates.customEdges, edges)}${schemeOf(scheme)}`
    const accent = 'var(--dsh-claude-custom-accent)'
    const tones = toneValues(palette, scheme, {
      canvas: `var(--dsh-claude-custom-canvas-${scheme})`,
      text: `var(--dsh-claude-custom-text-${scheme})`,
      code: `var(--dsh-claude-custom-code-${scheme})`,
      accent,
      link: `var(--dsh-claude-custom-link-${scheme}, ${relativeColour(accent, linkStep(scheme))})`,
    }, true)
    const bindings = (edges) => tokenValues(palette, scheme, edges, toneReference)
    const base = bindings(first)
    blocks.push(tokenBlock(gates.customEdges.values.map(selector).join(', '), [
      ...Array.from(tones, ([id, value]) => [toneName(id), value]),
      ...base,
    ]))
    for (const edges of rest) {
      blocks.push(tokenBlock(selector(edges), changes(bindings(edges), base)))
    }
  }
  return blocks
}

/**
 * The token stylesheet, in cascade order: brand marks first, then the ungated motion
 * and layer blocks, the typeface and apex blocks, the palette, and the custom palette.
 *
 * Every block writing a host token carries the Claude gate, so "follow the host" keeps
 * the host's own tokens (D97). Dark names `[data-ds-dark-theme]` on purpose: the host's
 * own dark block weighs the same (0,1,1) as a bare `body[data-dsh-claude-style]`, and
 * naming the attribute lifts these to (0,2,1). The first card is the default look; every
 * later card states only the tokens that differ from it.
 *
 * @param images - brand mark name → its address (data URI or route).
 */
export function tokenSheet(doc, gates, images) {
  const dark = '[data-ds-dark-theme]'
  const light = ':not([data-ds-dark-theme])'
  const gate = gateOf
  const palette = `${SCOPE}${gate(gates.palette, gates.palette.claude)}`
  const typeface = (value) => `${SCOPE}${gate(gates.typeface, value)}`
  const values = resolvePalette(doc)
  const [first] = doc.palette.cards
  const schemeOf = (scheme) => scheme === 'dark' ? dark : light
  const blocks = []
  for (const card of doc.palette.cards) {
    const scope = card === first ? palette : palette + gate(gates.paletteCard, card.id)
    for (const scheme of SCHEMES) {
      const base = card === first ? undefined : values.get(first.id).get(scheme)
      const tokens = changes(values.get(card.id).get(scheme), base)
      // The brand art always takes its ink from the brand's own preset.
      blocks.push(tokenBlock(scope + schemeOf(scheme), tokens.filter(([token]) => token !== '--dsh-claude-logo-ink')))
    }
  }
  // One block per brand, from the card that brand defaults to; a card no brand defaults to draws no brand art.
  // The own ink repeats it under a name the selected set's ink never overrides (brand.ts), for drawing another set beside it.
  for (const [brand, preset] of Object.entries(gates.brand.defaults)) {
    for (const scheme of SCHEMES) {
      const ink = values.get(preset).get(scheme).get('--dsh-claude-logo-ink')
      blocks.push(tokenBlock(`${palette}${gate(gates.brand, brand)}${schemeOf(scheme)}`, [
        ['--dsh-claude-logo-ink', ink],
        ['--dsh-claude-logo-ink-own', ink],
      ]))
    }
  }
  // The document element sits above <body> and cannot read its tokens, so each
  // card's light canvas is generated here directly from tokens.json (D9, D97).
  const rootCanvases = doc.palette.cards.map((card) => tokenBlock(
    `html[data-dsh-claude-style]${gate(gates.palette, gates.palette.claude)}${gate(gates.paletteCard, card.id)}:not([data-dsh-claude-dark])`,
    [['background-color', card.canvas.light]],
  ))
  return [
    `/* Generated from packages/client/src/${TOKEN_SHEET} by scripts/build/theme-tokens.mjs; edit the JSON. */\n`,
    tokenBlock(SCOPE, Object.entries(images).map(([name, url]) => [`--dsh-claude-image-${name}`, `url("${url}")`])),
    tokenBlock(SCOPE, doc.motion.map((item) => [item.token, item.value])),
    tokenBlock(SCOPE, doc.layer.map((item) => [item.token, item.value])),
    tokenBlock(`${typeface(gates.typeface.claude)}`, doc.typeface.flatMap((item) => (item.claude === undefined ? [] : [[item.token, item.claude]]))),
    tokenBlock(`${typeface(gates.typeface.system)}`, doc.typeface.flatMap((item) => (item.system === undefined ? [] : [[item.token, item.system]]))),
    tokenBlock(`${typeface(gates.typeface.host)}`, doc.typeface.flatMap((item) => (item.host === undefined ? [] : [[item.token, item.host]]))),
    tokenBlock(`${SCOPE}${dark}`, doc.apex.map((item) => [item.token, item.dark])),
    tokenBlock(`${SCOPE}${light}`, doc.apex.map((item) => [item.token, item.light])),
    ...rootCanvases,
    ...blocks,
    ...customPaletteBlocks(doc, gates, palette, schemeOf),
    ...answerPaletteBlocks(palette),
    tokenBlock(`${SCOPE}${gate(gates.palette, gates.palette.host)}`, doc.palette.tokens.flatMap((spec) => (spec.host === undefined ? [] : spec.token === '--dsh-claude-logo-ink' ? [[spec.token, spec.host], ['--dsh-claude-logo-ink-own', spec.host]] : [[spec.token, spec.host]]))),
  ].filter((block) => block !== '').join('\n')
}

/** One tone step as a cell: the lightness step, its chroma, hue shift and alpha. */
function toneCell(step) {
  if (step === undefined) return '—'
  const parts = [`Δl ${step.dl === undefined ? 0 : step.dl > 0 ? `+${step.dl}` : step.dl}`]
  if (step.c !== undefined) parts.push(`C ${step.c}`)
  if (step.dc !== undefined) parts.push(`ΔC ${step.dc > 0 ? `+${step.dc}` : step.dc}`)
  if (step.m !== undefined) parts.push(`C ×${step.m}`)
  if (step.h !== undefined) parts.push(`h ${step.h > 0 ? `+${step.h}` : step.h}`)
  if (step.a !== undefined) parts.push(`α ${step.a}`)
  return tableCell(parts.join(' · '))
}

function row(cells) {
  return `| ${cells.join(' | ')} |`
}

/**
 * The palette as Markdown tables: the cards with their seeds, the tones with
 * their steps, and every token with its resolved value in the card × scheme
 * cells, its host alias and its use.
 */
function tokenTable(doc) {
  const values = resolvePalette(doc)
  const cards = doc.palette.cards
  const cell = (value) => (value === undefined ? '—' : tableCell(value))
  const cardRows = cards.map((card, index) => row([
    index === 0 ? `${card.id} (default)` : card.id,
    tableCell(card.accent),
    tableCell(card.canvas.light),
    tableCell(card.canvas.dark),
    tableCell(card.text.light),
    tableCell(card.text.dark),
    cell(card.sidebar?.light),
    cell(card.sidebar?.dark),
    cell(card.bubble?.light),
    cell(card.bubble?.dark),
    cell(card.link?.light),
    cell(card.link?.dark),
    card.edges,
    card.logoInk,
    tableCell(card.code.light),
    tableCell(card.code.dark),
  ]))
  const toneSeed = (tone) => {
    const light = tone.light?.seed ?? tone.seed
    const dark = tone.dark?.seed ?? tone.seed
    if (light !== undefined && dark !== undefined) return light === dark ? `\`${light}\`` : `\`${light}\` / \`${dark}\``
    if (light !== undefined) return `\`${light}\` (light)`
    if (dark !== undefined) return `\`${dark}\` (dark)`
    return '—'
  }
  const toneRows = doc.palette.tones.map((tone) => row([`\`${tone.id}\``, toneSeed(tone), toneCell(tone.light), toneCell(tone.dark)]))
  const schemeHeader = cards.flatMap((card) => [`${card.id} light`, `${card.id} dark`])
  const tokenRows = doc.palette.tokens.map((spec) => {
    const source = spec.tone !== undefined ? `\`${spec.tone}\`${spec.flat === undefined ? '' : ` / \`${spec.flat}\``}` : spec.literal !== undefined ? 'literal' : spec.alias !== undefined ? `\`${spec.alias}\`` : `card \`${spec.card}\``
    const byCard = cards.flatMap((card) => {
      const byScheme = values.get(card.id)
      return [cell(byScheme.get('light').get(spec.token)), cell(byScheme.get('dark').get(spec.token))]
    })
    const host = spec.host === undefined && spec.token.startsWith('--dsw-') ? "host's own" : cell(spec.host)
    return row([`\`${spec.token}\``, source, ...byCard, host, spec.use ?? ''])
  })
  const tokenHeader = ['Token', 'Tone', ...schemeHeader, 'Host alias', 'Use']
  return [
    row(['Card', 'Accent', 'Canvas light', 'Canvas dark', 'Text light', 'Text dark', 'Sidebar light', 'Sidebar dark', 'Bubble light', 'Bubble dark', 'Link light', 'Link dark', 'Edges', 'Logo ink', 'Code light', 'Code dark']),
    row(['---', '---', '---', '---', '---', '---', '---', '---', '---', '---', '---', '---', '---', '---', '---', '---']),
    ...cardRows,
    '',
    row(['Tone', 'Seed', 'Light', 'Dark']),
    row(['---', '---', '---', '---']),
    ...toneRows,
    '',
    row(tokenHeader),
    row(tokenHeader.map(() => '---')),
    ...tokenRows,
  ].join('\n')
}

/**
 * Write the card, tone and token tables into the region of docs/STYLE.md.
 * @returns whether the file changed.
 */
export function writeTokenTable(stylePath, doc) {
  return writeRegion(stylePath, TABLE_BEGIN, TABLE_END, tokenTable(doc))
}
