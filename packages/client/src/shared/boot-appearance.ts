/**
 * The last appearance adopted from the host, kept as a startup hint while the
 * settings form and appearance overlay travel over their own routes (D75).
 * Nothing here is authoritative: a fresh host answer replaces it at once, and
 * the last answer remains a display fallback while those routes cannot answer.
 */
import { normalizeAppearanceOverlay } from '@dsh-claude-style/contracts/appearance-overlays'
import type { AppearanceOverlay } from '@dsh-claude-style/contracts/appearance-overlays'
import { PALETTE_PRESETS } from '@dsh-claude-style/contracts/prefs'
import type { PrefKey } from '@dsh-claude-style/contracts/prefs'

export const BOOT_APPEARANCE_KEY = 'dsh-claude-style.lastAppearance'
const BOOT_APPEARANCE_VERSION = 1

/** Host-form prefs that decide the first painted colors and typefaces. */
const BOOT_FORM_KEYS = [
  'brand', 'brandName', 'brandInk', 'brandingPreset', 'brandingPresets',
  'palette', 'paletteColors', 'paletteSchemes',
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

function cacheableFormValue(value: unknown): string | boolean | string[] | undefined {
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (Array.isArray(value) && value.every((entry): entry is string => typeof entry === 'string')) return [...value]
  return undefined
}

/** Keep only declared appearance fields whose values have a JSON-safe stored shape. */
function pickBootForm(source: unknown): Record<string, string | boolean | string[]> {
  const out: Record<string, string | boolean | string[]> = {}
  if (source === null || typeof source !== 'object') return out
  for (const key of BOOT_FORM_KEYS) {
    const value = cacheableFormValue((source as Record<string, unknown>)[key])
    if (value !== undefined) out[key] = value
  }
  return out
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
    let overlay: AppearanceOverlay | null = null
    try {
      overlay = { ...normalizeAppearanceOverlay(record.overlay, PALETTE_PRESETS), sidebarHidden: [] }
    } catch { /* a malformed hint keeps the form hint and waits for the host overlay */ }
    return { form: pickBootForm(record.form), overlay }
  } catch {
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
  try {
    const normalized = { ...normalizeAppearanceOverlay(value, PALETTE_PRESETS), sidebarHidden: [] }
    const current = readBootAppearance()
    writeBootAppearance({ form: current.form, overlay: normalized })
  } catch { /* the host answer is used in memory even when the hint cannot be stored */ }
}
