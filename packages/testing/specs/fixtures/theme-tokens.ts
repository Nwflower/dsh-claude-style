import source from '../../../client/src/theme/tokens.json?raw'

interface LiteralTokens {
  typeface: { token: string; claude?: string; system?: string; host?: string }[]
  palette: { tokens: { token: string; literal?: { light: string; dark: string } }[] }
  motion: { token: string; value: string }[]
  apex: { token: string; light: string; dark: string }[]
}
const tokens: LiteralTokens = JSON.parse(source)

/** Typeface declarations from the shipped source of truth. */
export function typefaceTokens() {
  return tokens.typeface
}

/** One shipped motion value, so mechanism expectations follow the token rather than a copied literal. */
export function motionToken(token: string) {
  const value = tokens.motion.find(item => item.token === token)?.value
  if (value === undefined) throw new Error(`theme tokens: no motion token ${token}`)
  return value
}

export const MOTION_EASE_SETTLE = '--dsh-claude-ease-settle'

/** Literal palette and motion declarations from the shipped source of truth, for stylesheet mechanisms. */
export function literalThemeSheet(scope: string, darkAttribute: string) {
  const literals = tokens.palette.tokens.filter(item => item.literal !== undefined)
  const colors = (['light', 'dark'] as const).map(scheme => {
    const selector = scheme === 'dark' ? `[${darkAttribute}]` : `:not([${darkAttribute}])`
    const values = literals.map(item => `${item.token}:${item.literal?.[scheme]};`).join('')
      + tokens.apex.map(item => `${item.token}:${item[scheme]};`).join('')
    return `${scope}${selector}{${values}}`
  }).join('')
  return colors + `${scope}{${tokens.motion.map(item => `${item.token}:${item.value};`).join('')}}`
}
