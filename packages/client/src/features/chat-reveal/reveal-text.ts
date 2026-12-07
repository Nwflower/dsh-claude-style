import type { RevealSnapshot, RevealTextEntry } from './reveal-params'

/** The first text entry ending after an offset; empty text nodes hold no range. */
export function revealEntryAt(entries: readonly RevealTextEntry[], offset: number) {
  let low = 0
  let high = entries.length
  while (low < high) {
    const middle = (low + high) >>> 1
    const entry = entries[middle]!
    if (entry.start + entry.data.length <= offset) low = middle + 1
    else high = middle
  }
  return low
}

/** Read only the entries intersecting this text interval. */
export function revealTextSlice(entries: readonly RevealTextEntry[], from: number, to: number) {
  let text = ''
  for (let index = revealEntryAt(entries, from); index < entries.length; index += 1) {
    const entry = entries[index]!
    if (entry.start >= to) break
    text += entry.data.slice(Math.max(from, entry.start) - entry.start, Math.min(to, entry.start + entry.data.length) - entry.start)
  }
  return text
}

function isTailPath(target: Node, container: Element): boolean {
  if (!(target instanceof Element) || !target.isConnected) return false
  let current: Node | null = target
  while (current !== container) {
    if (current === null || current.nextSibling !== null) return false
    current = current.parentNode
  }
  return true
}

function appendNodeText(node: Node, entries: RevealTextEntry[], length: number): number {
  if (node.nodeType === Node.TEXT_NODE) {
    const textNode = node as Text
    const data = textNode.data
    entries.push({ node: textNode, start: length, data })
    return length + data.length
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return length
  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    length = appendNodeText(child, entries, length)
  }
  return length
}

function insideAddedRoots(addedRoots: readonly Node[], target: Node): boolean {
  for (let i = 0; i < addedRoots.length; i += 1) {
    if (addedRoots[i]!.contains(target)) return true
  }
  return false
}

/**
 * Reuse the text index only when every record preserves its prefix and tail-only structure.
 * Supports tail `characterData` appends and strictly tail-appended `childList` nodes; rolls back on failure.
 */
export function appendRevealSnapshot(
  previous: RevealSnapshot | undefined,
  records: readonly MutationRecord[] | undefined,
  container?: Element,
): RevealSnapshot | null {
  if (previous === undefined || records === undefined || records.length === 0) return null
  const entries = previous.entries
  const savedCount = entries.length
  const savedTail = savedCount > 0 ? entries[savedCount - 1] : undefined
  let length = previous.length
  let addedRoots: Node[] | null = null

  const rollback = () => {
    entries.length = savedCount
    if (savedTail !== undefined) entries[savedCount - 1] = savedTail
    return null
  }

  for (let i = 0; i < records.length; i += 1) {
    const record = records[i]!
    if (addedRoots !== null && insideAddedRoots(addedRoots, record.target)) continue

    if (record.type === 'characterData') {
      const tailIndex = entries.length - 1
      const tail = tailIndex >= 0 ? entries[tailIndex] : undefined
      if (tail === undefined || record.target !== tail.node) return rollback()
      if (container !== undefined && !tail.node.isConnected) return rollback()
      const data = tail.node.data
      if (!data.startsWith(tail.data)) return rollback()
      if (data !== tail.data) {
        entries[tailIndex] = { node: tail.node, start: tail.start, data }
        length = tail.start + data.length
      }
      continue
    }

    if (record.type === 'childList') {
      if (container === undefined) return rollback()
      if (record.removedNodes.length > 0 || record.nextSibling !== null) return rollback()
      const target = record.target
      if (!isTailPath(target, container)) return rollback()
      const addedNodes = record.addedNodes
      if (addedNodes.length === 0) continue
      const tail = entries.length > 0 ? entries[entries.length - 1] : undefined
      if (tail !== undefined) {
        if (!tail.node.isConnected) return rollback()
        const first = addedNodes[0]!
        if (first.parentNode !== target || !first.isConnected) return rollback()
        if ((tail.node.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) === 0) return rollback()
      }
      for (let j = 0; j < addedNodes.length; j += 1) {
        const added = addedNodes[j]!
        if (added.parentNode !== target || !added.isConnected) return rollback()
        length = appendNodeText(added, entries, length)
        if (addedRoots === null) addedRoots = [added]
        else addedRoots.push(added)
      }
      continue
    }

    return rollback()
  }

  return { length, entries }
}
