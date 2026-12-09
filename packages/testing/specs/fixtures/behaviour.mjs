/**
 * What a behaviour spec is written with (D92): `spec()` to declare its page and
 * its tests, the readers that take user-observable results off the built page,
 * and the predicates that judge them. A spec reaches the page only through the
 * host contract by id, the skin's surface by id, or what the reader sees.
 */
import parser from 'postcss-selector-parser'
import { surfaceAttribute, surfaceProperty, surfaceSelector } from '../../surface.mjs'
import { loadModule } from '../../../../scripts/shared/ts-module.mjs'

const { HOST_DOM } = loadModule('packages/contracts/src/table.ts')

function surface(id) {
  return surfaceSelector(id)
}

surface.attribute = surfaceAttribute

surface.property = surfaceProperty

function host(id) {
  const entry = HOST_DOM.find((candidate) => candidate.id === id)
  if (entry === undefined) throw new Error(`host: no entry "${id}" in packages/contracts/src/table.ts`)
  return entry.value
}

/** The one attribute a `[name]` contract selector reads, for building that element in the page. */
host.attribute = (id) => {
  const root = parser().astSync(host(id))
  const only = root.nodes[0]?.nodes
  if (root.nodes.length !== 1 || only?.length !== 1 || only[0].type !== 'attribute') throw new Error(`host: "${id}" is not one attribute`)
  return only[0].attribute
}

/** The attributes a compound contract selector reads, as name and value pairs, for building that element in the page. */
host.attributes = (id) => {
  const root = parser().astSync(host(id))
  if (root.nodes.length !== 1) throw new Error(`host: "${id}" is a list, not one element`)
  return root.nodes[0].nodes.map((node) => {
    if (node.type !== 'attribute') throw new Error(`host: "${id}" holds ${node.type} "${String(node)}", not attributes alone`)
    return [node.attribute, node.value ?? '']
  })
}

/**
 * Declare one spec: its stand-in page, the viewport bands it is judged at (`wide`
 * unless named), and its tests as name and body. A test declared `frames` is
 * judged against the clock — animation progress, a frame's quiet time — so a
 * parallel run that fails it re-judges it alone before calling it a failure.
 */
function spec(options, define) {
  const tests = []
  define({ test: (name, body, flags) => tests.push({ name, body, frames: flags?.frames === true }) })
  return { page: options.page, bands: options.bands ?? ['wide'], densities: options.densities ?? [1], tests }
}

/** A failed predicate, with what was expected and what the page showed. */
class PredicateError extends Error {
  constructor(predicate, label, expected, actual) {
    super(`${predicate}: ${label}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`)
    this.evidence = { predicate, label, expected, actual }
  }
}

/** The page readers: each takes a selector (piercing open shadow roots via Playwright locators) and answers what the reader sees there, as plain data. */
function readers(page) {
  return {
    /** The first visible element's box in the viewport, or null where nothing matching is drawn. */
    box: (selector) => page.locator(selector).evaluateAll((elements) => {
      for (const element of elements) {
        const rect = element.getBoundingClientRect()
        if (rect.width > 0 && rect.height > 0 && element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) {
          return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }
        }
      }
      return null
    }),
    count: (selector) => page.locator(selector).count(),
    /**
     * Every animation running on a matching element: play state and one cycle's
     * length. Iteration count is left out: an infinite one crosses the page
     * boundary as null, and a judgement reading it would answer about the transport.
     */
    animations: (selector) => page.locator(selector).evaluateAll((elements) => {
      const targets = new Set(elements)
      const roots = new Set([document])
      for (const el of elements) {
        const root = el.getRootNode()
        if (root instanceof ShadowRoot || root instanceof Document) roots.add(root)
      }
      const list = []
      for (const root of roots) {
        for (const animation of root.getAnimations()) {
          if (animation.effect !== null && animation.effect.target instanceof Element && targets.has(animation.effect.target)) {
            const timing = animation.effect.getComputedTiming()
            list.push({ playState: animation.playState, duration: Number(timing.duration) })
          }
        }
      }
      return list
    }),
    overflow: (selector) => page.locator(selector).evaluateAll((elements) => {
      const element = elements[0] ?? null
      return element === null ? null : { scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, scrollHeight: element.scrollHeight, clientHeight: element.clientHeight }
    }),
    /** An attribute of the first match, or null. */
    attribute: (selector, name) => page.locator(selector).evaluateAll((elements, attr) => elements[0]?.getAttribute(attr) ?? null, name),
    text: (selector) => page.locator(selector).evaluateAll((elements) => {
      const element = elements[0] ?? null
      if (element === null) return null
      const collect = (node) => {
        const parts = []
        if (node instanceof HTMLElement && node.innerText) parts.push(node.innerText)
        for (const descendant of [node, ...node.querySelectorAll('*')]) {
          if (descendant.shadowRoot) {
            for (const child of descendant.shadowRoot.children) {
              if (child instanceof HTMLElement && child.innerText) parts.push(child.innerText)
            }
          }
        }
        return parts.join('\n').trim()
      }
      return collect(element)
    }),
    computed: (selector, property, pseudo) => page.locator(selector).evaluateAll((elements, [p, e]) => {
      const element = elements[0] ?? null
      return element === null ? null : getComputedStyle(element, e ?? null).getPropertyValue(p)
    }, [property, pseudo]),
    /**
     * What a matching canvas holds, as one number: the drawn channels summed.
     * A field that plays changes it between two readings, a field that stands
     * still repeats it, and a canvas that is not there reads null. Copy into a
     * software readback canvas: reading the product context can migrate its
     * rendering backend and change rasterized edges. The probe must leave that
     * context's rendering choices alone (D92).
     */
    pixels: (selector) => page.locator(selector).evaluateAll((elements) => {
      const canvas = elements[0] ?? null
      if (!(canvas instanceof HTMLCanvasElement) || canvas.width === 0 || canvas.height === 0) return null
      const snapshot = document.createElement('canvas')
      snapshot.width = canvas.width
      snapshot.height = canvas.height
      const context = snapshot.getContext('2d', { willReadFrequently: true })
      if (context === null) throw new Error('behaviour/pixels: the snapshot canvas has no 2d context')
      context.drawImage(canvas, 0, 0)
      const { data } = context.getImageData(0, 0, snapshot.width, snapshot.height)
      let sum = 0
      for (let at = 0; at < data.length; at += 4) sum += data[at] * 3 + data[at + 1] * 5 + data[at + 2] * 7 + data[at + 3]
      return sum
    }),
  }
}

/** The predicates a behaviour spec judges with; each throws a PredicateError carrying its evidence. */
const expectThat = {
  visible(box, label) {
    if (box === null || box === undefined || !(box.width > 0 && box.height > 0)) throw new PredicateError('visible', label, 'a drawn box', box)
  },
  absent(value, label) {
    if (!(value === null || value === undefined || value === 0 || (Array.isArray(value) && value.length === 0))) throw new PredicateError('absent', label, 'nothing', value)
  },
  equal(actual, expected, label) {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new PredicateError('equal', label, expected, actual)
  },
  /** A box lies inside another, to `slack` pixels on each edge. */
  boxWithin(inner, outer, label, slack = 0.5) {
    const inside = inner !== null && outer !== null && inner.left >= outer.left - slack && inner.right <= outer.right + slack && inner.top >= outer.top - slack && inner.bottom <= outer.bottom + slack
    if (!inside) throw new PredicateError('boxWithin', label, { within: outer }, inner)
  },
  boxesApart(a, b, label, slack = 0.5) {
    const apart = a !== null && b !== null && (a.right <= b.left + slack || b.right <= a.left + slack || a.bottom <= b.top + slack || b.bottom <= a.top + slack)
    if (!apart) throw new PredicateError('boxesApart', label, 'two boxes that do not overlap', { a, b })
  },
  /**
   * The content fits its box across: no horizontal scrollbar can appear. A
   * clipped sub-pixel child reads one pixel past its box without any bar being
   * possible, so one step is the tolerance the reading needs.
   */
  noHorizontalOverflow(overflow, label) {
    if (overflow === null || overflow.scrollWidth - overflow.clientWidth > 1) throw new PredicateError('noHorizontalOverflow', label, 'scrollWidth <= clientWidth', overflow)
  },
  /**
   * Nothing moves: no animation with a cycle a reader can see. The
   * reduced-motion net forces a 0.01ms cycle but leaves iteration count alone,
   * so an infinite animation keeps reporting `running` over one still frame;
   * `moving` reads the same floor.
   */
  still(animations, label) {
    const moving = animations.filter((animation) => animation.playState === 'running' && animation.duration >= 100)
    if (moving.length > 0) throw new PredicateError('still', label, 'no running animation', moving.slice(0, 3))
  },
  /** Something moves: at least one animation running with a visible cycle. */
  moving(animations, label, shortestMs = 100) {
    if (!animations.some((animation) => animation.playState === 'running' && animation.duration >= shortestMs)) {
      throw new PredicateError('moving', label, `a running animation of at least ${shortestMs} ms`, animations.slice(0, 3))
    }
  },
  /** A sequence the page recorded runs one way: never back, and through more than one value. */
  sequenceMonotonic(values, label, direction = 'up') {
    const backwards = values.some((value, at) => at > 0 && (direction === 'up' ? value < values[at - 1] : value > values[at - 1]))
    if (backwards || new Set(values).size < 2) throw new PredicateError('sequenceMonotonic', label, `a sequence that only goes ${direction}`, values)
  },
}

export { spec, surface, host, readers, expectThat, PredicateError }
