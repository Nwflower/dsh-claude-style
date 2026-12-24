/**
 * The last appearance adopted from the host, kept as a startup hint while the
 * settings form and appearance overlay travel over their own routes (D75).
 * Nothing here is authoritative: a fresh host answer replaces it at once, and
 * the last answer remains a display fallback while those routes cannot answer.
 */
import { normalizeAppearanceOverlay } from '@dsh-claude-style/contracts/appearance-overlays'
import type { AppearanceOverlay } from '@dsh-claude-style/contracts/appearance-overlays'
import { normalizeBrandingPresets } from '@dsh-claude-style/contracts/branding-presets'
import { normalizePaletteSchemes } from '@dsh-claude-style/contracts/palette-schemes'
import { clampStoredPref, PALETTE_PRESETS, PREFS } from '@dsh-claude-style/contracts/prefs'
import type { PrefKey } from '@dsh-claude-style/contracts/prefs'

export const BOOT_APPEARANCE_KEY = 'dsh-claude-style.lastAppearance'
const BOOT_APPEARANCE_VERSION = 1

/** Host-form prefs that decide the first painted colors and typefaces. */
const BOOT_FORM_KEYS = [
  'brand', 'brandName', 'brandInk', 'brandAccent', 'brandingPreset', 'brandingPresets', 'sidebarBrand',
  'palette', 'paletteColors', 'paletteSchemes', 'markdownPalette', 'backgroundOpacity',
  'customAccent', 'customCanvasLight', 'customCanvasDark', 'customCode', 'inlineCodeColor',
  'typeface', 'fontProse', 'fontUi', 'fontCode',
] as const satisfies readonly PrefKey[]

/**
 * Preferences restored before any host route answers. The overlay carries only
 * paint-affecting fields; `sidebarHidden` replays writes into the host's pin
 * list, so it waits for the overlay route's answer.
 */
export interface BootAppearance {
  readonly form: Record<string, string | boolean | string[]>
  readonly overlay: AppearanceOverlay | null
}

function emptyAppearance(): BootAppearance {
  return { form: {}, overlay: null }
}

/** Keep the form independent of the overlay: the selected id may only exist there (D97). */
function cacheableFormValue(key: typeof BOOT_FORM_KEYS[number], raw: unknown) {
  if (PREFS[key].type === 'list') {
    if (!Array.isArray(raw)) return undefined
    if (key === 'paletteSchemes') return normalizePaletteSchemes(clampStoredPref(key, raw), PALETTE_PRESETS).entries
    if (key === 'brandingPresets') return normalizeBrandingPresets(clampStoredPref(key, raw)).entries
    if (!raw.every(entry => typeof entry === 'string')) return undefined
  } else if (typeof raw !== (PREFS[key].type === 'boolean' ? 'boolean' : 'string')) return undefined
  return clampStoredPref(key, raw)
}

/** Keep only declared appearance fields whose values have a JSON-safe stored shape. */
function pickBootForm(source: unknown): Record<string, string | boolean | string[]> {
  const out: Record<string, string | boolean | string[]> = {}
  if (source === null || typeof source !== 'object') return out
  for (const key of BOOT_FORM_KEYS) {
    const value = cacheableFormValue(key, (source as Record<string, unknown>)[key])
    if (value !== undefined) out[key] = value
  }
  return out
}

function cacheableOverlay(value: unknown): AppearanceOverlay | null {
  if (value == null) return null
  try {
    return { ...normalizeAppearanceOverlay(value, PALETTE_PRESETS), sidebarHidden: [] }
  } catch {
    // A malformed overlay leaves the independent form hint usable.
    return null
  }
}

/** Read the last host-confirmed appearance; corrupt or unavailable storage means no hint. */
export function readBootAppearance(): BootAppearance {
  try {
    const raw = globalThis.localStorage.getItem(BOOT_APPEARANCE_KEY)
    if (raw === null || raw === '') return emptyAppearance()
    const stored: unknown = JSON.parse(raw)
    if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return emptyAppearance()
    const record = stored as Record<string, unknown>
    if (record.v !== BOOT_APPEARANCE_VERSION) return emptyAppearance()
    return { form: pickBootForm(record.form), overlay: cacheableOverlay(record.overlay) }
  } catch {
    // Storage may be blocked, or a partial entry may not be valid JSON.
    return emptyAppearance()
  }
}

function writeBootAppearance(value: BootAppearance) {
  try {
    globalThis.localStorage.setItem(BOOT_APPEARANCE_KEY, JSON.stringify({
      v: BOOT_APPEARANCE_VERSION,
      form: value.form,
      overlay: value.overlay,
    }))
  } catch { /* restricted or full storage keeps the in-memory host answer */ }
}

/** Remember the settings-form snapshot the page is using as the next startup's form hint. */
export function rememberBootForm(value: Record<string, unknown>) {
  const current = readBootAppearance()
  writeBootAppearance({ form: pickBootForm(value), overlay: current.overlay })
}

/** Remember the overlay the page is using as the next startup's overlay hint. */
export function rememberBootOverlay(value: AppearanceOverlay) {
  const overlay = cacheableOverlay(value)
  if (overlay !== null) writeBootAppearance({ form: readBootAppearance().form, overlay })
}
