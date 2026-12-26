/** Match the build's depth-first PostCSS ordinals, including nested selectors but excluding keyframes (D101, D114). */
export function* styleRules(list: CSSRuleList): Generator<CSSStyleRule> {
  for (const rule of list) {
    if (rule instanceof CSSStyleRule) yield rule
    if (rule instanceof CSSKeyframesRule || !('cssRules' in rule)) continue
    const children = rule.cssRules
    if (children instanceof CSSRuleList && children.length > 0) yield* styleRules(children)
  }
}
