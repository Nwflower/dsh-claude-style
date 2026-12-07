/** D3/D43: check overlay ownership and prevent retired selector tokens returning. */
import fs from 'node:fs'
import path from 'node:path'
import postcss from 'postcss'
import selectorParser from 'postcss-selector-parser'

const retiredError = (where, rule) => new Error(
  `build: ${where} reintroduces ${rule.feature}/${rule.contract}; use ${rule.replacedBy} (D43)`,
)

function checkOverlayOwners(manifests, contracts) {
  const overlays = manifests.filter((manifest) => manifest.overlay !== undefined)
  const owners = new Map()
  for (const { id, overlay, scenarios, contracts: claims } of overlays) {
    const { surface, yieldsTo } = overlay
    if (typeof surface !== 'string' || surface === '' || !Array.isArray(yieldsTo) || yieldsTo.length === 0) {
      throw new Error(`build: ${id} overlay needs a surface and its precedence (D43)`)
    }
    if (owners.has(surface)) throw new Error(`build: ${id} and ${owners.get(surface)} both own ${surface} (D43)`)
    owners.set(surface, id)
    if (!scenarios?.length) throw new Error(`build: ${id} overlay needs a real-host scenario (D92)`)
    for (const claim of claims) {
      if (contracts.get(claim)?.overlay === undefined) throw new Error(`build: ${id} overlay contract ${claim} needs a classification (D43)`)
    }
  }
  for (const { id, overlay: { surface, yieldsTo } } of overlays) {
    for (const target of yieldsTo) {
      if (typeof target === 'string' && target !== surface && (target.startsWith('host.') || owners.has(target))) continue
      throw new Error(`build: ${id} overlay yields to unknown surface ${target} (D43)`)
    }
  }
  for (const { id, overlay } of contracts.values()) {
    if (overlay === undefined) continue
    const fields = overlay.kind === 'structure' ? ['failure', 'exit'] : ['source']
    if (!['public', 'marker', 'structure'].includes(overlay.kind) || fields.some((key) => !overlay[key]?.trim())) {
      throw new Error(`build: ${id} has an incomplete overlay classification (D43)`)
    }
  }
}

/** Match the retired identity across direct selectors, attribute operator changes and CSS escapes. */
export function checkRetiredSelector(rules, where, selector) {
  selectorParser().astSync(selector).walk((node) => {
    const retired = rules.find((rule) => {
      if (node.type === 'class') return rule.attribute === 'class' && node.value.includes(rule.value)
      if (node.type !== 'attribute' || rule.attribute !== node.attribute || typeof node.value !== 'string') return false
      return rule.attribute === 'class' ? node.value.includes(rule.value) : node.value.split(/\s+/).includes(rule.value)
    })
    if (retired !== undefined) throw retiredError(where, retired)
  })
}

export function checkOverlayContracts(manifests, table, retirements, src, stringsByFile) {
  const contracts = new Map(table.map((entry) => [entry.id, entry]))
  for (const rule of retirements) {
    const owner = manifests.find(({ id }) => id === rule.feature)
    if (owner === undefined || !owner.contracts.includes(rule.replacedBy)) {
      throw new Error(`build: ${rule.feature}/${rule.contract} retirement has no replacement claim ${rule.replacedBy} (D43)`)
    }
    if (contracts.has(rule.contract) || manifests.some(({ contracts: claims }) => claims.includes(rule.contract))) {
      throw retiredError('host contracts', rule)
    }
  }
  checkOverlayOwners(manifests, contracts)
  for (const { id, dir, stylesheets } of manifests) {
    const rules = retirements.filter((rule) => rule.feature === id)
    if (rules.length === 0) continue
    for (const sheet of stylesheets) {
      if (sheet.file === undefined) continue
      const relative = `features/${dir}/${sheet.file}`
      const file = path.join(src, relative)
      postcss.parse(fs.readFileSync(file, 'utf8'), { from: file }).walkRules((rule) => {
        checkRetiredSelector(rules, `${relative}:${rule.source.start.line}`, rule.selector)
      })
    }
    const prefix = `packages/client/src/features/${dir}/`
    for (const [file, literals] of stringsByFile) {
      if (!file.startsWith(prefix)) continue
      // Literal tokens also catch selectors assembled as templates around a vocabulary name.
      for (const rule of rules) {
        const escaped = rule.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const token = new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`)
        if ([...literals].some((text) => token.test(text))) throw retiredError(file, rule)
      }
    }
  }
}
