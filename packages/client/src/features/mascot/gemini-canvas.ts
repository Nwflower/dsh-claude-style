/** The pinned recipe holds one alignment and trim per action. Keep a single decoded source
 * sheet in memory and clip each cell before drawing to avoid sampling a neighbour. */
import type index from './gemini-index.json'

type Recipe = typeof index.actions[number]
const width = 160
const height = 200
const columns = 10

export async function convertSheet(source: Blob, recipe: Recipe, signal: AbortSignal) {
  const { first, count, scale, center, foot } = recipe
  const rows = Math.ceil(count / columns)
  const canvas = new OffscreenCanvas(width * columns, height * rows)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D')
  const bitmap = await createImageBitmap(source)
  try {
    if (bitmap.width !== recipe.columns * recipe.width ||
        bitmap.height < Math.ceil((first + count) / recipe.columns) * recipe.height) throw new Error('WebP dimensions')
    for (let i = 0; i < count; i++) {
      const x = (i % columns) * width
      const y = Math.floor(i / columns) * height
      const sx = ((first + i) % recipe.columns) * recipe.width
      const sy = Math.floor((first + i) / recipe.columns) * recipe.height
      context.save()
      context.beginPath()
      context.rect(x, y, width, height)
      context.clip()
      context.drawImage(bitmap, sx, sy, recipe.width, recipe.height,
        x + width / 2 - center * scale, y + height - 6 - foot * scale, recipe.width * scale, recipe.height * scale)
      context.restore()
    }
  } finally {
    bitmap.close()
  }
  signal.throwIfAborted()
  // Match the player's 6 × 8 alpha signatures without reading back every full-size cell.
  const small = new OffscreenCanvas(columns * 6, rows * 8).getContext('2d', { willReadFrequently: true })
  if (!small) throw new Error('Canvas 2D')
  small.imageSmoothingQuality = 'high'
  small.drawImage(canvas, 0, 0, columns * 6, rows * 8)
  const pixels = small.getImageData(0, 0, columns * 6, rows * 8).data
  const poses = Array.from({ length: count }, (_, i) => {
    let pose = ''
    const start = Math.floor(i / columns) * columns * 48 + (i % columns) * 6
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 6; col++) {
        const alpha = pixels[(start + row * columns * 6 + col) * 4 + 3]
        pose += Math.round(alpha / 17).toString(16)
      }
    }
    return pose
  })
  const sheet = await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 })
  canvas.width = canvas.height = 0
  if (sheet.type !== 'image/webp') throw new Error('WebP encoding')
  return { sheet, poses, spritesheet: { frameWidth: width, frameHeight: height, columns, rows, frameCount: count, fps: recipe.fps } }
}
