/** The browser-measured checks shared by the composer-crowding layout specs. */
import { expect } from 'vitest'
import type { CrowdedComposer } from './fixture'

/** Browser evidence only: intersect all clipping ancestors and the actual hit plate. */
export function visibleBox(element: HTMLElement, plate: HTMLElement = element) {
  const rect = element.getBoundingClientRect(); const boundary = plate.getBoundingClientRect()
  let left = Math.max(rect.left, boundary.left); let right = Math.min(rect.right, boundary.right)
  let top = Math.max(rect.top, boundary.top); let bottom = Math.min(rect.bottom, boundary.bottom)
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return { width: 0, height: 0 }
    const box = node.getBoundingClientRect()
    if (['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowX)) { left = Math.max(left, box.left); right = Math.min(right, box.right) }
    if (['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowY)) { top = Math.max(top, box.top); bottom = Math.min(bottom, box.bottom) }
  }
  return { width: Math.max(0, right - left), height: Math.max(0, bottom - top) }
}

export function intrinsic(node: HTMLElement, text: string, zoom: number) {
  const probe = document.createElement('span')
  probe.style.cssText = `position:fixed;left:-10000px;white-space:pre;visibility:hidden;font:${getComputedStyle(node).font}`
  probe.textContent = text; document.body.append(probe)
  const width = probe.getBoundingClientRect().width * zoom; probe.remove(); return width
}

export function usable(node: HTMLElement, view: CrowdedComposer) {
  const box = node.getBoundingClientRect(); const card = view.card.getBoundingClientRect()
  expect(box.width).toBeGreaterThan(0); expect(box.height).toBeGreaterThan(0)
  expect(box.left).toBeGreaterThanOrEqual(card.left - 0.5); expect(box.right).toBeLessThanOrEqual(card.right + 0.5)
  expect(box.top).toBeGreaterThanOrEqual(card.top - 0.5); expect(box.bottom).toBeLessThanOrEqual(card.bottom + 0.5)
  expect(node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))).toBe(true)
}

export function core(view: CrowdedComposer, name = 'DeepSeek-V4.1-Flash') {
  const threshold = Math.min(intrinsic(view.label, '0000000000', view.zoom), intrinsic(view.label, name, view.zoom))
  expect(visibleBox(view.label, view.model).width).toBeGreaterThanOrEqual(threshold - 0.5)
  expect(visibleBox(view.label, view.model).height).toBeGreaterThan(0)
  expect(view.label.textContent).toContain(name)
  expect(visibleBox(view.effort).width).toBeGreaterThanOrEqual(intrinsic(view.effort, 'High', view.zoom) - 0.5)
  expect(view.effort.scrollWidth).toBeLessThanOrEqual(view.effort.clientWidth + 1)
  expect(view.effort.textContent).toBe('High')
  const nodes: HTMLElement[] = [view.model, view.effort, view.usage, view.permission, view.commands, view.extension, view.voice, view.vision, view.primary]
  for (const extra of [view.pressure, view.foreign]) if (extra.checkVisibility()) nodes.push(extra)
  for (const node of nodes) usable(node, view)
  for (const [index, node] of nodes.entries()) {
    const a = node.getBoundingClientRect()
    for (const other of nodes.slice(index + 1)) {
      const b = other.getBoundingClientRect()
      expect(Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5).toBe(false)
    }
  }
  expect(view.card.scrollWidth).toBeLessThanOrEqual(view.card.clientWidth + 1)
  for (const [node, parent] of view.parents) expect(node.parentElement).toBe(parent)
  expect(view.nativeTrigger.checkVisibility()).toBe(false)
  expect(view.hiddenFile.checkVisibility()).toBe(false)
}

export function geometry(view: CrowdedComposer) {
  const origin = view.card.getBoundingClientRect()
  return [view.row, view.model, view.effort, view.usage, view.primary].map(node => {
    const box = node.getBoundingClientRect(); return [box.left - origin.left, box.top - origin.top, box.width, box.height]
  })
}

export function sameGeometry(left: number[][], right: number[][]) {
  left.forEach((box, index) => box.forEach((value, axis) => expect(right[index][axis]).toBeCloseTo(value, 1)))
}
