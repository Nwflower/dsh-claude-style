import type { PackAction } from '@dsh-claude-style/contracts/mascot-packs'
import { measurePackBand, packPlacement } from './pack-geometry'
import type { PackBounds } from './pack-geometry'
const measurements = new WeakMap<PackAction, PackBounds>()
async function measure(action: PackAction, image: HTMLImageElement) {
  const { width, height, columns, frames } = action
  const batch = Math.min(columns, Math.max(1, Math.floor(1048576 / (width * height))))
  const canvas = new OffscreenCanvas(width * batch, height)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Cannot measure mascot sheet')
  context.globalCompositeOperation = 'copy'
  let bounds: PackBounds | undefined
  let start = performance.now()
  for (let i = 0; i < frames;) {
    const column = i % columns
    const count = Math.min(batch, columns - column, frames - i)
    const span = width * count
    context.drawImage(image, column * width, Math.floor(i / columns) * height, span, height, 0, 0, span, height)
    bounds = measurePackBand(context.getImageData(0, 0, span, height).data, width, height, count, bounds)
    i += count
    if (i < frames && performance.now() - start > 8) {
      await new Promise<void>(resolve => setTimeout(resolve, 0))
      start = performance.now()
    }
  }
  if (!bounds) throw new Error('Empty mascot sheet')
  measurements.set(action, bounds)
  return bounds
}
export async function loadPackSheet(action: PackAction, url: string, side: number) {
  const image = new Image()
  image.src = url
  await image.decode()
  if (image.naturalWidth !== action.width * action.columns || image.naturalHeight !== action.height * Math.ceil(action.frames / action.columns))
    throw new Error('Invalid sheet dimensions')
  const bounds = measurements.get(action) ?? await measure(action, image)
  const { x, y, scale } = packPlacement(bounds, side)
  return { image, transform: `translate(${x}px,${y}px) scale(${scale})` }
}