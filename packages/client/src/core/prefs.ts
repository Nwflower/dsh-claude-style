import { writeBodyProperty } from '@dsh-claude-style/engine/body-properties'
import { BACKGROUND_OPACITY_ATTR, BACKGROUND_OPACITY_MAX, BACKGROUND_OPACITY_VAR, BRAND_ATTR, BRAND_DEEPSEEK, COMPOSER_ATTR, COMPOSER_GAP_ATTR, COMPOSER_GAP_THEME, CONTEXT_DISPLAY_ATTR, CONTEXT_NUMBERS_ATTR, EFFORT_ACCENT_ATTR, FOOTER_ATTR, INTERFACE_FONT_SIZE_ATTR, INTERFACE_FONT_SIZE_VAR, MARKDOWN_PALETTE_ATTR, MASCOT_ATTR, MASCOT_BRAND, MASCOT_CRAB, MASCOT_DEEPY, MOTION_ATTR, MOTION_FULL, MOTION_REDUCED, ONGOING_INDICATOR_ATTR, ONGOING_SIDE_ATTR, PAGE_ZOOM_ATTR, PAGE_ZOOM_VAR, PACKAGE_NAME, PALETTE_ATTR, PALETTE_CARD_ATTR, SEARCH_STYLE_ATTR, SETTINGS_ENTRY_FALLBACK, SIDEBAR_BRAND_ATTR, SIDEBAR_LAYOUT_ATTR, STATS_POSITION_ATTR, STATUS_MOTION_ATTR, TURN_NAV_POSITION_ATTR, TYPEFACE_ATTR } from '../constants'
import { backgroundOpacityOf, projectBackgroundOpacity } from '../shared/background-opacity'
import { interfaceFontSizeOf, projectInterfaceFontSize } from '../shared/interface-font-size'
import { pageZoomOf, pageZoomText, projectPageZoomFactor } from '../shared/page-zoom'
import { clearCustomTypefaces, projectCustomTypefaces } from '../shared/typeface'
import type { PrefKey, Prefs } from '../constants'
import type { HostContext } from '@dsh-claude-style/engine/host'
import { APPEARANCE_OVERLAY_DEFAULT, APPEARANCE_OVERLAY_KEYS, APPEARANCE_RECORD_KEYS } from '@dsh-claude-style/contracts/appearance-overlays'
import { clampPrefs, migrationWriteBack, PALETTE_PRESETS } from '@dsh-claude-style/contracts/prefs'
import { parsePaletteScheme } from '@dsh-claude-style/contracts/palette-schemes'
import { parseBrandingPreset } from '@dsh-claude-style/contracts/branding-presets'
import { loadAppearanceOverlay, onAppearanceOverlayLoaded, readAppearanceOverlay, writeAppearanceOverlay } from '../shared/appearance-overlays'
import { readBootAppearance, rememberBootForm } from '../shared/boot-appearance'
import { notifyAll } from '@dsh-claude-style/engine/notify'
import { createSettingsBinding } from '@dsh-claude-style/engine/settings-binding'
import { pageOwner } from '../shared/visual-owner'
import { paletteCardOf } from '../shared/palette-scheme'
import { clearDocumentMarks, installDocumentMarks, mirrorDocumentMarks } from './root-mirror'

/** Record fields whose UI edits always use the overlay, independent of their storage layer. */
const RECORD_FIELDS = new Set<PrefKey>(APPEARANCE_RECORD_KEYS)

// Read one hint per generation. Each host answer replaces only its half, so an
// empty overlay can retire a cached override before the form arrives (D75).
let startup = readBootAppearance()
function appearancePrefs(form: Record<string, unknown> = startup.form) {
  const overlay = readAppearanceOverlay() ?? startup.overlay ?? APPEARANCE_OVERLAY_DEFAULT
  return clampPrefs({ ...form, ...overlay })
}

export let prefs = appearancePrefs()
const prefsListeners: ((prefs: Prefs) => void)[] = []
/** Whether the preferences on hand came from the form: before then they may be the startup hint or the table's defaults. */
let readFromForm = false

const binding = createSettingsBinding({
  namespaces: [PACKAGE_NAME, SETTINGS_ENTRY_FALLBACK],
  adoptForm(value, stored) {
    readFromForm = true
    rememberBootForm(stored)
    adoptPrefs(appearancePrefs(value))
    loadAppearanceOverlay()
    writeBackMigrated(stored)
  },
})

/** Re-adopt preferences after the overlay loads or saves, using the form snapshot when ready (D75). */
function syncOverlayPrefs() {
  if (readFromForm) loadPrefs()
  else adoptPrefs(appearancePrefs())
}

/** Unsubscribes the overlay reload listener owned by the active generation. */
let offOverlayLoaded: (() => void) | null = null

/** Bind the official settings form (engine/src/settings-binding.ts); true once a form is bound. */
export function adoptSettingsForm(ctx: HostContext) {
  if (offOverlayLoaded === null) offOverlayLoaded = onAppearanceOverlayLoaded(syncOverlayPrefs)
  const adopted = binding.adopt(ctx)
  // The injecting scope owns the binding: when the form service leaves, its
  // scope unloads and gives the old controller and subscriptions back, so the
  // replacement service is bound on the next adoption (D75).
  ctx.effect(() => () => { binding.dispose() }, `${PACKAGE_NAME}: settings form`)
  return adopted
}

/** Start reading the overlay at plugin start, before the host settings form arrives (D75). */
export function armOverlayEarly() {
  loadAppearanceOverlay()
}

/** Release the form and overlay subscriptions and reset per-generation state (D12). */
export function disposePrefsBinding() {
  binding.dispose()
  if (offOverlayLoaded !== null) {
    offOverlayLoaded()
    offOverlayLoaded = null
  }
  startup = readBootAppearance()
  prefs = appearancePrefs()
  readFromForm = false
  footerTakeoverRetired = false
  composerRestyleRetired = false
  migrationWritten = false
}

/** Read the preferences from the form, once it carries values. */
export function loadPrefs() {
  binding.read()
}

/** Retired takeovers must reveal the host controls they hid. */
let footerTakeoverRetired = false
export let composerRestyleRetired = false

/** Give the sidebar footer back to the host for the rest of this generation. */
export function retireFooterTakeover() {
  footerTakeoverRetired = true
  document.body.removeAttribute(FOOTER_ATTR)
}

/** Give the composer back to the host for the rest of this generation. */
export function retireComposerRestyle() {
  composerRestyleRetired = true
  document.body.removeAttribute(COMPOSER_ATTR)
}

/** The current preferences (live object; treat as read-only). */
export function readPrefs() {
  return prefs
}

/**
 * Whether the preferences came from the reader's form: a decision taken on the
 * reader's behalf (the sodium probe, D114) waits for this, since a startup hint
 * or the defaults that hold until then say nothing about what the reader chose.
 */
export function prefsFromForm() {
  return readFromForm
}

/** A migration that writes whole records needs both authoritative sources (D75). */
export function appearanceFromHost() {
  return readFromForm && readAppearanceOverlay() !== null
}

/** Observe preference changes; returns the unsubscriber. */
export function subscribePrefs(listener: (prefs: Prefs) => void) {
  prefsListeners.push(listener)
  return () => {
    const index = prefsListeners.indexOf(listener)
    if (index !== -1) prefsListeners.splice(index, 1)
  }
}

/** Literal mirrors let the build match stylesheet attributes to writes; cleanup uses the same list (D9). */
interface PrefMirror {
  key: PrefKey
  attr: string
  /** The value to write; a `false` takes the attribute off. */
  value(prefs: Prefs): string | boolean
}

const directMirror = <K extends { [P in PrefKey]: Prefs[P] extends string | boolean ? P : never }[PrefKey], const A extends string>(key: K, attr: A) =>
  ({ key, attr, value: (current: Prefs) => current[key] })

const MIRRORS = [
  directMirror('brand', BRAND_ATTR),
  // The brand area's presence is a stylesheet decision: the row it stands in
  // keeps drawing the sidebar toggle, so the sheet hides the brand alone.
  { key: 'sidebarBrand', attr: SIDEBAR_BRAND_ATTR, value: (prefs: Prefs) => prefs.sidebarBrand ? false : 'off' },
  directMirror('palette', PALETTE_ATTR),
  // Following the brand paints the brand's preset and a reader's scheme paints
  // on top of its base preset; a pinned preset is the token layer of its own,
  // whichever mark stands above it.
  { key: 'paletteColors', attr: PALETTE_CARD_ATTR, value: paletteCardOf },
  directMirror('markdownPalette', MARKDOWN_PALETTE_ATTR),
  directMirror('typeface', TYPEFACE_ATTR),
  { key: 'mascot', attr: MASCOT_ATTR, value: resolveMascot },
  directMirror('searchStyle', SEARCH_STYLE_ATTR),
  directMirror('sidebarLayout', SIDEBAR_LAYOUT_ATTR),
  directMirror('ongoingIndicator', ONGOING_INDICATOR_ATTR),
  directMirror('ongoingIndicatorSide', ONGOING_SIDE_ATTR),
  directMirror('statsPosition', STATS_POSITION_ATTR),
  directMirror('contextDisplay', CONTEXT_DISPLAY_ATTR),
  { key: 'contextNumbers', attr: CONTEXT_NUMBERS_ATTR, value: (prefs: Prefs) => prefs.contextNumbers ? 'on' : 'off' },
  { key: 'composerBottomGap', attr: COMPOSER_GAP_ATTR, value: (prefs: Prefs) => prefs.composerBottomGap === COMPOSER_GAP_THEME ? false : prefs.composerBottomGap },
  directMirror('effortAccent', EFFORT_ACCENT_ATTR),
  directMirror('statusMotion', STATUS_MOTION_ATTR),
  directMirror('turnNavPosition', TURN_NAV_POSITION_ATTR),
  // The page's scale is this attribute alone; the sheet's `zoom` reads it
  // through the property `projectPageZoomFactor` projects from it, written
  // right after the mirrors below. At 100% the attribute is taken off, and the
  // page keeps the size the system and the host give it.
  {
    key: 'pageZoom',
    attr: PAGE_ZOOM_ATTR,
    value: (prefs: Prefs) => {
      const factor = pageZoomOf(prefs.pageZoom)
      return factor === 1 ? false : pageZoomText(factor)
    },
  },
  {
    key: 'interfaceFontSize',
    attr: INTERFACE_FONT_SIZE_ATTR,
    value: (prefs: Prefs) => {
      const percent = interfaceFontSizeOf(prefs.interfaceFontSize) * 100
      return percent === 100 ? false : String(percent)
    },
  },
  // The background's opacity is this attribute alone; the canvas fills read it
  // through the property `projectBackgroundOpacity` projects from it, written
  // right after the mirrors below. At 100 the attribute is taken off, and the
  // fills keep the opaque canvas they have always painted.
  {
    key: 'backgroundOpacity',
    attr: BACKGROUND_OPACITY_ATTR,
    value: (prefs: Prefs) => {
      const percent = Math.round(backgroundOpacityOf(prefs.backgroundOpacity) * 100)
      return percent === BACKGROUND_OPACITY_MAX ? false : String(percent)
    },
  },
  { key: 'collapseFooter', attr: FOOTER_ATTR, value: (prefs: Prefs) => prefs.collapseFooter && !footerTakeoverRetired },
] as const satisfies readonly PrefMirror[]

/** Every attribute the mirror writes, plus the animation answer `writeMotionAttribute` resolves. */
const MIRROR_ATTRS: readonly string[] = [...MIRRORS.map(mirror => mirror.attr), MOTION_ATTR]

/** The host-theme subscription of the document element's mirror, opened with the first write (core/root-mirror.ts). */
let stopDocumentMarks: (() => void) | null = null

/** Update state even while yielded, but write attributes only while this theme owns the page; notify after mirroring (D74). */
export function adoptPrefs(next: Prefs) {
  prefs = next
  if (pageOwner() === null) {
    for (const mirror of MIRRORS) {
      const value = mirror.value(next)
      if (value === false) {
        if (document.body.hasAttribute(mirror.attr)) document.body.removeAttribute(mirror.attr)
      } else {
        const text = String(value)
        if (document.body.getAttribute(mirror.attr) !== text) document.body.setAttribute(mirror.attr, text)
      }
    }
    // After the attribute, which is what it reads: the sheet's half of the page's
    // scale, written here rather than a frame later by the scale watcher.
    projectPageZoomFactor()
    projectInterfaceFontSize()
    // The canvas fills' opacity rides the same channel: the property is written
    // from the attribute here, like the scale above.
    projectBackgroundOpacity()
    projectCustomTypefaces(next)
    writeMotionAttribute(next.motion)
    // After the body marks: a rule painting the document reads the copy on
    // <html> (core/root-mirror.ts). The sheet mounts after this call (entry.ts),
    // so the copy stands before the generation's first paint; the host flips its
    // own theme attribute under the same subscription.
    if (stopDocumentMarks === null) stopDocumentMarks = installDocumentMarks()
    else mirrorDocumentMarks()
  }
  notifyAll(prefsListeners, next)
}

/** Take back every attribute adoptPrefs mirrors onto the document: the page goes back to the host (entry.ts). */
export function clearPrefsAttributes() {
  for (const name of MIRROR_ATTRS) document.body.removeAttribute(name)
  // The document element's copy is the same marks, so it goes with them; the
  // host's theme watch belongs to this generation and ends here.
  if (stopDocumentMarks !== null) {
    stopDocumentMarks()
    stopDocumentMarks = null
  }
  clearDocumentMarks()
  writeBodyProperty(PAGE_ZOOM_VAR, null)
  writeBodyProperty(INTERFACE_FONT_SIZE_VAR, null)
  writeBodyProperty(BACKGROUND_OPACITY_VAR, null)
  clearCustomTypefaces()
}

/** Whether the operating system asks for reduced motion right now. */
export function systemPrefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Resolve the animation choice onto the document. Only the two answers the
 * rest of the plugin acts on reach the attribute: a stylesheet cannot rewrite
 * its own media queries, so "always play" has to be a value the rules test.
 */
function writeMotionAttribute(mode: string) {
  const reduced = mode === MOTION_REDUCED || (mode !== MOTION_FULL && systemPrefersReducedMotion())
  const next = reduced ? MOTION_REDUCED : MOTION_FULL
  if (document.body.getAttribute(MOTION_ATTR) !== next) document.body.setAttribute(MOTION_ATTR, next)
}

/**
 * Re-resolve the current choice when the system's own setting flips. The
 * listeners hear about it only when the resolved answer really moved, because
 * features act on that answer rather than reading it lazily (D40).
 */
export function refreshMotionAttribute() {
  if (pageOwner() !== null) return
  const before = document.body.getAttribute(MOTION_ATTR)
  writeMotionAttribute(prefs.motion)
  if (document.body.getAttribute(MOTION_ATTR) !== before) notifyAll(prefsListeners, prefs)
}

/**
 * Re-run everything that asked to hear about the environment without the
 * stored preferences having changed: the other chat plugin appearing or
 * leaving (packages/client/src/shared/peer-plugin.ts, D74).
 */
export function notifyEnvironmentChange() {
  notifyAll(prefsListeners, prefs)
}

/**
 * Whether the skin must hold its animations still, right now. The mascots ask
 * this instead of the media query, which cannot express "always play".
 */
export function motionReduced() {
  const resolved = document.body.getAttribute(MOTION_ATTR)
  if (resolved === MOTION_REDUCED) return true
  if (resolved === MOTION_FULL) return false
  return systemPrefersReducedMotion()
}

/** The mascot actually on the page: `brand` resolves through the brand. */
export function resolveMascot(current: Prefs) {
  if (current.mascot !== MASCOT_BRAND) return current.mascot
  return current.brand === BRAND_DEEPSEEK ? MASCOT_DEEPY : MASCOT_CRAB
}

/**
 * Stored shapes an earlier build wrote: the first form read of a generation
 * writes the canonical patch back through the form, so the legacy mappings and
 * the palette carry can retire with the version docs/changes names. The write
 * goes straight to the form store rather than the UI overlay; a refused
 * revision retries on the next load.
 */
let migrationWritten = false

function writeBackMigrated(value: Record<string, unknown>) {
  if (migrationWritten) return
  migrationWritten = true
  const patch = migrationWriteBack(value)
  if (patch === null) return
  void binding.save(patch).then(accepted => {
    if (accepted === false) migrationWritten = false
  })
}

/**
 * Write a partial preference change through the official form.
 *
 * @returns a promise for the resolved preferences, or null when the form does
 *          not carry values yet or refused the change.
 */
function nextDeletedIds(
  previousDeleted: readonly string[],
  before: readonly string[],
  after: readonly string[],
  readId: (text: string) => string,
) {
  const kept = new Set(after.map(readId))
  const deleted = new Set(previousDeleted.filter(id => !kept.has(id)))
  for (const entry of before) {
    const id = readId(entry)
    if (!kept.has(id)) deleted.add(id)
  }
  return [...deleted]
}

/** Route record edits into the UI overlay so file-defined bases remain immutable. */
export function preferenceWritePatch(patch: Partial<Prefs>, locked: ReadonlySet<PrefKey> = RECORD_FIELDS): Partial<Prefs> {
  const out: Partial<Prefs> = { ...patch }
  const current = readPrefs()
  if (locked.has('paletteSchemes') && patch.paletteSchemes !== undefined) {
    out.paletteSchemeOverrides = patch.paletteSchemes
    out.paletteSchemeDeleted = nextDeletedIds(current.paletteSchemeDeleted, current.paletteSchemes, patch.paletteSchemes, text => parsePaletteScheme(text, PALETTE_PRESETS).id)
    delete out.paletteSchemes
  }
  if (locked.has('paletteColors') && patch.paletteColors !== undefined) {
    out.paletteColorsOverride = patch.paletteColors
    delete out.paletteColors
  }
  if (locked.has('brandingPresets') && patch.brandingPresets !== undefined) {
    out.brandingPresetOverrides = patch.brandingPresets
    out.brandingPresetDeleted = nextDeletedIds(current.brandingPresetDeleted, current.brandingPresets, patch.brandingPresets, text => parseBrandingPreset(text).id)
    delete out.brandingPresets
  }
  if (locked.has('brandingPreset') && patch.brandingPreset !== undefined) {
    out.brandingPresetOverride = patch.brandingPreset
    delete out.brandingPreset
  }
  return out
}

const OVERLAY_FIELDS = new Set<PrefKey>(APPEARANCE_OVERLAY_KEYS)

export function savePrefs(patch: Partial<Prefs>): Promise<Prefs | null> {
  // A queued edit must not use a cached list to replace newer host records (D75).
  if (!appearanceFromHost() && APPEARANCE_RECORD_KEYS.some(key => patch[key] !== undefined)) return Promise.resolve(null)
  const write = preferenceWritePatch(patch)
  const overlay: Record<string, unknown> = {}
  const form: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(write) as [PrefKey, Prefs[PrefKey]][]) {
    if (OVERLAY_FIELDS.has(key)) overlay[key] = value
    else form[key] = value
  }
  const overlayWrite = Object.keys(overlay).length > 0 ? writeAppearanceOverlay(overlay) : Promise.resolve(null)
  const formWrite = Object.keys(form).length > 0 ? binding.save(form) : Promise.resolve(true)
  return Promise.all([overlayWrite, formWrite]).then(([overlaySaved, accepted]) => {
    if (overlaySaved !== null) syncOverlayPrefs()
    else loadPrefs()
    // A form that carries no values yet has not answered: the change stays on
    // the page and the next read brings the host's value. Only a refusal is a
    // failure to report (D75).
    return accepted === false ? null : prefs
  })
}
