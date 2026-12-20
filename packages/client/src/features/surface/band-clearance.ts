/** The horizontal span of a visible native control in the caption strip. */
export interface SurfaceToggleBox {
  left: number
  right: number
  top: number
  bottom: number
}

/**
 * Move a surface switch left until it clears every native control it overlaps.
 * Controls are visited from right to left: clearing one can bring the switch
 * over the next one to its left. A switch already clear of all controls keeps
 * its place; coordinates are page pixels and the returned position is rounded
 * down to stay clear of fractional edges.
 */
export function clearSurfaceFromToggles(left: number, width: number, top: number, height: number, toggles: readonly SurfaceToggleBox[], clearance: number): number {
  let placed = left
  for (const toggle of [...toggles].sort((first, second) => second.left - first.left)) {
    if (toggle.bottom <= top || toggle.top >= top + height) continue
    if (placed + width + clearance > toggle.left && placed < toggle.right + clearance) {
      placed = Math.floor(toggle.left - width - clearance)
    }
  }
  return placed
}
