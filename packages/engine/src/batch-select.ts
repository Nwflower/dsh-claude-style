import { skin } from './skin'

/**
 * Per-batch mutation partitioning and shared target/quiet lookup caches (D40).
 * Keeps record selection O(|matching partition|) and shares filtered arrays
 * across `document.body` subtree subscribers that ask the same question.
 */

export interface MutationOptions {
  childList?: boolean
  characterData?: boolean
  characterDataOldValue?: boolean
  /** Attribute changes; `attributeFilter` alone implies them, as MutationObserver has it. */
  attributes?: boolean
  attributeFilter?: string[]
  attributeOldValue?: boolean
  subtree?: boolean
  /** Leave out the skin's own quiet writes (skin().quiet): they are no page change. */
  skipQuiet?: boolean
  /** Run even in large batches when the callback writes state required by the same frame's paint. */
  beforePaint?: boolean
}

export interface MutationSubscription {
  target: Node
  options: MutationOptions
  callback: (records: MutationRecord[]) => void
}

export interface BatchShape {
  childList: MutationRecord[]
  characterData: MutationRecord[]
  attributes: MutationRecord[]
  attrByName: Map<string, MutationRecord[]> | null
  hasChildList: boolean
  hasCharacterData: boolean
  quietTargets: Map<Node, boolean>
  quietRecords: Map<MutationRecord, boolean>
  containment: Map<Node, Map<Node, boolean>>
  bodySelections: Map<string, MutationRecord[]>
}

const batchShapes = new WeakMap<MutationRecord[], BatchShape>()

export function knownBatchShape(records: MutationRecord[]): BatchShape | undefined {
  return batchShapes.get(records)
}

function shapeOf(records: MutationRecord[]): BatchShape {
  const known = batchShapes.get(records)
  if (known !== undefined) return known
  const childList: MutationRecord[] = []
  const characterData: MutationRecord[] = []
  const attributes: MutationRecord[] = []
  let attrByName: Map<string, MutationRecord[]> | null = null
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i]
    if (record.type === 'childList') childList.push(record)
    else if (record.type === 'characterData') characterData.push(record)
    else {
      attributes.push(record)
      const name = (record.attributeName ?? '').toLowerCase()
      const list = (attrByName ??= new Map()).get(name)
      if (list === undefined) attrByName.set(name, [record])
      else list.push(record)
    }
  }
  const shape: BatchShape = {
    childList, characterData, attributes, attrByName,
    hasChildList: childList.length > 0,
    hasCharacterData: characterData.length > 0,
    quietTargets: new Map(), quietRecords: new Map(), containment: new Map(), bodySelections: new Map(),
  }
  batchShapes.set(records, shape)
  return shape
}

function allNodesHaveAttr(nodes: NodeList, attr: string): boolean {
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]
    if (!(node instanceof Element) || !node.hasAttribute(attr)) return false
  }
  return true
}

function isInsideQuiet(shape: BatchShape, target: Element, quietAttr: string): boolean {
  const known = shape.quietTargets.get(target)
  if (known !== undefined) return known
  const visited: Element[] = []
  let inside = false
  for (let cur: Element | null = target; cur !== null; cur = cur.parentElement) {
    const cached = shape.quietTargets.get(cur)
    if (cached !== undefined) { inside = cached; break }
    visited.push(cur)
    if (cur.hasAttribute(quietAttr)) { inside = true; break }
  }
  for (let i = 0; i < visited.length; i += 1) shape.quietTargets.set(visited[i], inside)
  return inside
}

function isQuietRecord(shape: BatchShape, record: MutationRecord): boolean {
  const quietAttr = skin().quiet
  const target = record.target instanceof Element ? record.target : record.target.parentElement
  if (target !== null && isInsideQuiet(shape, target, quietAttr)) return true
  if (record.type !== 'childList') return false
  const known = shape.quietRecords.get(record)
  if (known !== undefined) return known
  const quiet = (record.addedNodes.length > 0 || record.removedNodes.length > 0)
    && allNodesHaveAttr(record.addedNodes, quietAttr)
    && allNodesHaveAttr(record.removedNodes, quietAttr)
  shape.quietRecords.set(record, quiet)
  return quiet
}

/** The page-wide targets: a node detached in the batch still reports to them, as it would to their own observer. */
function pageWide(target: Node) {
  return target === document || target === document.documentElement || target === document.body
}

/** Return the lone matching attribute bucket, `true` when multiple filter names hit, or `null` when none hit. */
function matchFilter(filter: readonly string[] | undefined, attrByName: Map<string, MutationRecord[]> | null): MutationRecord[] | true | null {
  if (filter === undefined || attrByName === null) return null
  let single: MutationRecord[] | null = null
  for (let i = 0; i < filter.length; i += 1) {
    const list = attrByName.get(filter[i].toLowerCase())
    if (list === undefined) continue
    if (single === null) single = list
    else if (single !== list) return true
  }
  return single
}

function hasNormalizedAttr(filter: readonly string[], name: string | null): boolean {
  const lower = (name ?? '').toLowerCase()
  for (let i = 0; i < filter.length; i += 1) if (filter[i].toLowerCase() === lower) return true
  return false
}

export function selectBatchRecords(subscription: MutationSubscription, records: MutationRecord[]): MutationRecord[] {
  const shape = shapeOf(records)
  const options = subscription.options
  const wantChildList = shape.hasChildList && options.childList === true
  const wantCharData = shape.hasCharacterData && options.characterData === true
  const filter = options.attributeFilter
  const wantAllAttrs = shape.attributes.length > 0 && options.attributes === true && filter === undefined
  const attrMatch = wantAllAttrs ? null : matchFilter(filter, shape.attrByName)
  const wantAttrs = wantAllAttrs || attrMatch !== null
  if (!wantChildList && !wantCharData && !wantAttrs) return []

  const target = subscription.target
  const subtree = options.subtree === true
  const skipQuiet = options.skipQuiet === true
  const bodyKey = target === document.body && subtree && attrMatch === null
    ? `${Number(wantChildList)}${Number(wantCharData)}${Number(wantAllAttrs)}${Number(skipQuiet)}`
    : null
  if (bodyKey !== null) {
    const cached = shape.bodySelections.get(bodyKey)
    if (cached !== undefined) return cached
  }

  const kinds = Number(wantChildList) + Number(wantCharData) + Number(wantAttrs)
  const source = kinds > 1 ? records
    : wantChildList ? shape.childList
      : wantCharData ? shape.characterData
        : Array.isArray(attrMatch) ? attrMatch : shape.attributes
  const checkKind = kinds > 1
  const checkFilter = attrMatch === true || (checkKind && attrMatch !== null)
  const isPageWide = pageWide(target)
  let subCache = subtree ? shape.containment.get(target) : undefined
  if (subtree && subCache === undefined) shape.containment.set(target, subCache = new Map())

  const selected: MutationRecord[] = []
  for (let i = 0; i < source.length; i += 1) {
    const record = source[i]
    if (checkKind && (record.type === 'childList' ? !wantChildList : record.type === 'characterData' ? !wantCharData : !wantAttrs)) continue
    if (checkFilter && record.type === 'attributes' && !hasNormalizedAttr(filter!, record.attributeName)) continue
    const recordTarget = record.target
    if (recordTarget !== target) {
      if (!subtree) continue
      if (!(isPageWide && !recordTarget.isConnected)) {
        let inside = subCache!.get(recordTarget)
        if (inside === undefined) subCache!.set(recordTarget, inside = target.contains(recordTarget))
        if (!inside) continue
      }
    }
    if (skipQuiet && isQuietRecord(shape, record)) continue
    selected.push(record)
  }

  if (bodyKey !== null) shape.bodySelections.set(bodyKey, selected)
  return selected
}
