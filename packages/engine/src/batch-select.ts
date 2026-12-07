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
    if (record.type === 'childList') {
      childList.push(record)
    } else if (record.type === 'characterData') {
      characterData.push(record)
    } else {
      attributes.push(record)
      const name = record.attributeName ?? ''
      attrByName ??= new Map()
      let list = attrByName.get(name)
      if (list === undefined) {
        list = []
        attrByName.set(name, list)
      }
      list.push(record)
    }
  }
  const shape: BatchShape = {
    childList,
    characterData,
    attributes,
    attrByName,
    hasChildList: childList.length > 0,
    hasCharacterData: characterData.length > 0,
    quietTargets: new Map(),
    quietRecords: new Map(),
    containment: new Map(),
    bodySelections: new Map(),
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
    if (cached !== undefined) {
      inside = cached
      break
    }
    visited.push(cur)
    if (cur.hasAttribute(quietAttr)) {
      inside = true
      break
    }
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
  const hasNodes = record.addedNodes.length > 0 || record.removedNodes.length > 0
  const quiet = hasNodes &&
    allNodesHaveAttr(record.addedNodes, quietAttr) &&
    allNodesHaveAttr(record.removedNodes, quietAttr)
  shape.quietRecords.set(record, quiet)
  return quiet
}

/** The page-wide targets: a node detached in the batch still reports to them, as it would to their own observer. */
function pageWide(target: Node) {
  return target === document || target === document.documentElement || target === document.body
}

export function selectBatchRecords(subscription: MutationSubscription, records: MutationRecord[]): MutationRecord[] {
  const shape = shapeOf(records)
  const options = subscription.options
  const wantChildList = shape.hasChildList && options.childList === true
  const wantCharData = shape.hasCharacterData && options.characterData === true
  const filter = options.attributeFilter
  const wantAllAttrs = shape.attributes.length > 0 && options.attributes === true && filter === undefined
  let singleAttrList: MutationRecord[] | null = null
  let matchedAttrCount = 0
  if (!wantAllAttrs && filter !== undefined && shape.attrByName !== null) {
    if (filter.length === 1) {
      const list = shape.attrByName.get(filter[0])
      if (list !== undefined) {
        singleAttrList = list
        matchedAttrCount = 1
      }
    } else if (filter.length > 1) {
      for (let i = 0; i < filter.length; i += 1) {
        const list = shape.attrByName.get(filter[i])
        if (list === undefined) continue
        if (singleAttrList === null) {
          singleAttrList = list
          matchedAttrCount = 1
        } else if (singleAttrList !== list) {
          matchedAttrCount = 2
          break
        }
      }
    }
  }
  const wantAttrs = wantAllAttrs || matchedAttrCount > 0
  if (!wantChildList && !wantCharData && !wantAttrs) return []

  const target = subscription.target
  const subtree = options.subtree === true
  const skipQuiet = options.skipQuiet === true
  const bodyKey = target === document.body && subtree && matchedAttrCount === 0
    ? `${wantChildList ? '1' : '0'}${wantCharData ? '1' : '0'}${wantAllAttrs ? '1' : '0'}${skipQuiet ? '1' : '0'}`
    : null
  if (bodyKey !== null) {
    const cached = shape.bodySelections.get(bodyKey)
    if (cached !== undefined) return cached
  }

  const isPageWide = pageWide(target)
  let subCache: Map<Node, boolean> | undefined
  if (subtree) {
    subCache = shape.containment.get(target)
    if (subCache === undefined) {
      subCache = new Map()
      shape.containment.set(target, subCache)
    }
  }

  let source: MutationRecord[]
  let checkKind = false
  let checkFilter = false
  if (wantChildList && !wantCharData && !wantAttrs) {
    source = shape.childList
  } else if (!wantChildList && wantCharData && !wantAttrs) {
    source = shape.characterData
  } else if (!wantChildList && !wantCharData && wantAllAttrs) {
    source = shape.attributes
  } else if (!wantChildList && !wantCharData && matchedAttrCount === 1) {
    source = singleAttrList!
  } else if (!wantChildList && !wantCharData && matchedAttrCount > 1) {
    source = shape.attributes
    checkFilter = true
  } else {
    source = records
    checkKind = true
    checkFilter = matchedAttrCount > 0
  }

  const selected: MutationRecord[] = []
  for (let i = 0; i < source.length; i += 1) {
    const record = source[i]
    if (checkKind) {
      const type = record.type
      if (type === 'childList') {
        if (!wantChildList) continue
      } else if (type === 'characterData') {
        if (!wantCharData) continue
      } else {
        if (!wantAttrs) continue
        if (checkFilter && !filter!.includes(record.attributeName ?? '')) continue
      }
    } else if (checkFilter) {
      if (!filter!.includes(record.attributeName ?? '')) continue
    }
    const recordTarget = record.target
    if (recordTarget !== target) {
      if (!subtree) continue
      if (!(isPageWide && !recordTarget.isConnected)) {
        let inside = subCache!.get(recordTarget)
        if (inside === undefined) {
          inside = target.contains(recordTarget)
          subCache!.set(recordTarget, inside)
        }
        if (!inside) continue
      }
    }
    if (skipQuiet && isQuietRecord(shape, record)) continue
    selected.push(record)
  }

  if (bodyKey !== null) shape.bodySelections.set(bodyKey, selected)
  return selected
}
