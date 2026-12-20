export const PACK_SIDE = 120
export const PACK_BASE_HEIGHT = 96
export interface PackBounds { opening: number, minimum: number, center: number, foot: number }
/** The first visible frame anchors the whole action; later frames only lower its minimum height. */
export function measurePackBand(pixels: Uint8ClampedArray, width: number, height: number, count: number, previous?: PackBounds): PackBounds | undefined {
  const stride = width * count
  let bounds = previous
  for (let cell = 0; cell < count; cell++) {
    let top = height
    let bottom = 0
    let left = width
    let right = 0
    for (let y = 0; y < height; y++) {
      const start = (y * stride + cell * width) * 4 + 3
      for (let x = 0; x < width; x++) {
        if (pixels[start + x * 4] < 55) continue
        top = Math.min(top, y)
        bottom = y + 1
        if (bounds) break
        left = Math.min(left, x)
        right = Math.max(right, x + 1)
      }
    }
    if (!bottom) continue
    const minimum = bottom - top
    if (!bounds) bounds = { opening: minimum, minimum, center: (left + right) / 2, foot: bottom }
    else if (minimum < bounds.minimum) bounds = { ...bounds, minimum }
  }
  return bounds
}
export function packPlacement(bounds: PackBounds, side: number) {
  const reference = bounds.opening > bounds.minimum * 1.05 ? bounds.opening : bounds.minimum
  const scale = (side / PACK_SIDE) * PACK_BASE_HEIGHT / reference
  const x = side / 2 - bounds.center * scale
  const y = side * (1 - 4 / PACK_SIDE) - bounds.foot * scale
  return { x, y, scale }
}