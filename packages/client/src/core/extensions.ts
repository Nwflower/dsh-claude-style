import { PACKAGE_NAME, QUIET_ATTR } from '../constants'
import type { Ui } from './scheduler'

interface ExtensionContexts {
  'model-option.trailing': { providerId: string, modelId: string, selected: boolean }
  'model-group.trailing': { providerId: string }
  'home.heatmap': {}
  'wait.loader': {}
}

export type ExtensionPoint = keyof ExtensionContexts
type Stop = () => void
export type Renderer<P extends ExtensionPoint> = (slot: HTMLElement, context: Readonly<ExtensionContexts[P]>) => void | Stop
type Placement = { attach: (consumer: Consumer) => void, detach: (consumer: Consumer) => void }
type Consumer = { render: Renderer<ExtensionPoint> }
type Channel = { consumers: Set<Consumer>, placements: Set<Placement> }

// A channel owns only live placements. No registration means no collection,
// observation, placeholder or traversal of the feature's rows (D40).
let channels: Map<ExtensionPoint, Channel> | undefined
let heatmap: HTMLElement | undefined
let stopHeatmap: Stop | undefined

export function hasExtensions(point: ExtensionPoint) {
  return channels?.has(point) === true
}

function refreshHeatmap() {
  const release = stopHeatmap
  stopHeatmap = undefined
  release?.()
  const target = heatmap
  if (!target || stopHeatmap || !hasExtensions('home.heatmap')) return
  const stop = renderExtensions('home.heatmap', target, {})
  if (target === heatmap && !stopHeatmap && hasExtensions('home.heatmap')) stopHeatmap = stop
  else stop()
}

export function setHeatmap(element: HTMLElement) {
  heatmap = element
  if (hasExtensions('home.heatmap')) refreshHeatmap()
}

export function clearHeatmap(element: HTMLElement) {
  if (heatmap !== element) return
  heatmap = undefined
  if (stopHeatmap) refreshHeatmap()
}

export type ModelPoint = Extract<ExtensionPoint, `model-${string}`>

export function registerExtension<P extends ExtensionPoint>(
  point: P, render: Renderer<P>, refreshModel: (point: ModelPoint) => void, ui: Pick<Ui, 'chatWait'>,
) {
  if (typeof render !== 'function') throw new TypeError(`${PACKAGE_NAME}: expected an extension renderer`)
  let refresh: Stop
  switch (point) {
    case 'model-option.trailing':
    case 'model-group.trailing': {
      const name: ModelPoint = point
      refresh = () => refreshModel(name)
      break
    }
    case 'home.heatmap': refresh = refreshHeatmap; break
    case 'wait.loader':
      if (hasExtensions(point)) throw new Error(`${PACKAGE_NAME}: wait.loader already has an owner`)
      refresh = () => ui.chatWait?.refreshLoaders()
      break
    default: throw new Error(`${PACKAGE_NAME}: unknown extension "${point}"`)
  }
  channels ??= new Map()
  let channel = channels.get(point)
  if (!channel) {
    channel = { consumers: new Set(), placements: new Set() }
    channels.set(point, channel)
  }
  const consumer = { render: render as Renderer<ExtensionPoint> }
  channel.consumers.add(consumer)
  if (channel.consumers.size === 1) refresh()
  else for (const placement of [...channel.placements]) placement.attach(consumer)

  return () => {
    if (!channel.consumers.delete(consumer)) return
    if (!channel.consumers.size) {
      channels?.delete(point)
      if (!channels?.size) channels = undefined
      // Drop the feature's old placement handles before a disposer can
      // synchronously register its successor on the same open surface.
      refresh()
    }
    for (const placement of [...channel.placements]) placement.detach(consumer)
  }
}

/** D12: a broken renderer or disposer cannot block another plugin or the host. */
function mount(point: ExtensionPoint, parent: HTMLElement, consumer: Consumer, context: ExtensionContexts[ExtensionPoint]) {
  const slot = document.createElement('span')
  slot.setAttribute('data-dsh-claude-extension', point)
  slot.setAttribute(QUIET_ATTR, '')
  parent.append(slot)
  try {
    const cleanup = consumer.render(slot, context)
    if (cleanup !== undefined && typeof cleanup !== 'function') throw new TypeError(`${PACKAGE_NAME}: expected synchronous extension cleanup`)
    return () => {
      try { cleanup?.() } catch (error) { reportError(error) }
      slot.remove()
    }
  } catch (error) {
    slot.remove()
    reportError(error)
    return undefined
  }
}

export function renderWaitLoader(loader: HTMLElement): Stop | undefined {
  const owners = channels?.get('wait.loader')?.consumers
  const owner = owners?.values().next().value
  if (!owner) return
  const stop = mount('wait.loader', loader, owner, Object.freeze({}))
  if (owners?.has(owner)) return stop
  stop?.()
}

export function renderExtensions<P extends Exclude<ExtensionPoint, 'wait.loader'>>(point: P, parent: HTMLElement, context: ExtensionContexts[P]): Stop {
  const channel = channels?.get(point)
  if (!channel) return () => {}
  const mounted = new Map<Consumer, Stop>()
  const snapshot = Object.freeze(context)
  const placement: Placement = {
    attach(consumer) {
      if (!channel.placements.has(placement) || !channel.consumers.has(consumer)) return
      const stop = mount(point, parent, consumer, snapshot)
      if (!stop) return
      // Rendering can synchronously close the menu or unregister the owner.
      if (!channel.placements.has(placement) || !channel.consumers.has(consumer)) stop()
      else mounted.set(consumer, stop)
    },
    detach(consumer) {
      const stop = mounted.get(consumer)
      mounted.delete(consumer)
      stop?.()
    },
  }
  channel.placements.add(placement)
  for (const consumer of [...channel.consumers]) placement.attach(consumer)
  return () => {
    if (!channel.placements.delete(placement)) return
    for (const consumer of mounted.keys()) placement.detach(consumer)
  }
}
