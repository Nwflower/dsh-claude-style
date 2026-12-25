import { DEPLOY_ROOT, assetUrlUnder } from '@dsh-claude-style/contracts/routes'
import { decodeImage } from './mascot-canvas'
import type { DecodedSheetImages } from './mascot-canvas'

/**
 * A mascot's sheets, as the addresses the sprite paints from.
 *
 * Each sheet is served by the host half under the assets route and named after
 * its own content, so the browser fetches a sheet once and caches it for good.
 * Nothing is converted here: the first time an animation is wanted its image
 * is decoded ahead of the frame that paints it, and a sheet that does not
 * arrive leaves its animation out and says so once — the host half serves the
 * sheets, so a host that predates the plugin's build answers 404.
 *
 * @param urls - sheet key → its address on the route.
 * @param name - the character's name, for the one warning a failed sheet prints.
 * @param onReady - `onReady(key)`: a sheet became playable; the caller reads the
 *     state again and plays what it asks for.
 * @returns `{ ready, failed, url, dispose }`.
 */
export function createRoutedSheets(urls: Record<string, string>, name: string, onReady: (key: string) => void) {
  const sheets = new Map<string, 'loading' | HTMLImageElement | 'failed'>()
  /** False once disposed: a load landing after the character left is dropped. */
  let alive = true
  // The build bakes origin-root addresses; resolve them against the page's deployment
  // root so a prefix-stripping proxy reaches the assets route under the mount (D73).
  const addresses = Object.fromEntries(Object.entries(urls).map(([key, address]) => [key, assetUrlUnder(address, DEPLOY_ROOT)]))

  /**
   * Whether a sheet is ready to paint, starting its load the first time.
   * @param key - the animation.
   */
  function ready(key: string) {
    const known = sheets.get(key)
    if (known !== undefined) return typeof known !== 'string'
    const address = addresses[key]
    // The table and the sheets are one list; a name outside it is a bug here.
    if (address === undefined) throw new Error(`dsh-claude-style: no ${name} sheet for "${key}"`)
    sheets.set(key, 'loading')
    decodeImage(address).then((image) => {
      if (!alive || sheets.get(key) !== 'loading') return
      sheets.set(key, image)
      onReady(key)
    }, () => {
      if (sheets.get(key) !== 'loading') return
      sheets.set(key, 'failed')
      console.warn(`[dsh-claude-style] ${name}'s "${key}" sheet did not load from ${address}; the host half serves it, so restart the host after an update.`)
    })
    return false
  }

  /** Whether a sheet's load already failed: an animation that will never come. */
  function failed(key: string) {
    return sheets.get(key) === 'failed'
  }

  function images(key: string): DecodedSheetImages | null {
    const known = sheets.get(key)
    return known !== undefined && typeof known !== 'string' ? { body: known } : null
  }

  function url(key: string) {
    return addresses[key]
  }

  function dispose() {
    alive = false
    sheets.clear()
  }

  return { ready, failed, images, url, dispose }
}

/**
 * A routed character's `createSheets` in one place: both Deepy and Whalegirl
 * paint the same shared `--dsh-claude-mascot-sheet` and differ only in their
 * addresses and the name a failed load mentions.
 *
 * @param urls - sheet key → its address on the route.
 * @param name - the character's name, for the failed-load warning.
 */
export function createRoutedSheetAdapter(urls: Record<string, string>, name: string) {
  return (onReady: () => void) => {
    const sheets = createRoutedSheets(urls, name, onReady)
    return {
      ready: sheets.ready,
      failed: sheets.failed,
      images: sheets.images,
      paint(style: CSSStyleDeclaration, key: string) {
        style.setProperty('--dsh-claude-mascot-sheet', `url("${sheets.url(key)}")`)
      },
      dispose: sheets.dispose,
    }
  }
}
