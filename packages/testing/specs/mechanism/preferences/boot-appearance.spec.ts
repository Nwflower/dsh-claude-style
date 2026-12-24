/**
 * The startup hint used before the host settings form and appearance overlay
 * answer. Only confirmed, JSON-safe appearance values may survive a reload;
 * damaged or unavailable storage must leave the normal defaults untouched.
 *
 * @capability preferences
 * @features engine, settings
 * @risk A stale, corrupt or sensitive value is restored as an authoritative preference, or startup fails when browser storage is unavailable.
 */
import { afterEach, expect, test } from 'vitest'
import type { AppearanceOverlay } from '@dsh-claude-style/contracts/appearance-overlays'
import { clampPrefs } from '@dsh-claude-style/contracts/prefs'
import {
  BOOT_APPEARANCE_KEY,
  readBootAppearance,
  rememberBootForm,
  rememberBootOverlay,
} from '@dsh-claude-style/client/mechanisms'

const overlay: AppearanceOverlay = {
  paletteSchemeOverrides: ['{"id":"deepseek","edges":"highlight"}'],
  paletteSchemeDeleted: [],
  paletteColorsOverride: 'brand',
  brandingPresetOverrides: [],
  brandingPresetDeleted: [],
  brandingPresetOverride: '',
  sidebarHidden: ['schedules'],
}

afterEach(() => {
  localStorage.removeItem(BOOT_APPEARANCE_KEY)
})

test('restores the confirmed form fields and overlay without keeping non-appearance or private values', () => {
  rememberBootForm({
    brand: 'deepseek',
    brandInk: 'text',
    customAccent: '#1a7f5a',
    palette: 'claude',
    paletteColors: 'brand',
    paletteSchemes: ['{"id":"dawn","base":"claude"}'],
    typeface: 'host',
    fontUi: ['IBM Plex Sans'],
    username: 'reader@example.invalid',
    rewindStorageDir: 'D:\\private\\checkpoints',
    billingTable: ['deepseek-chat|1|2|3'],
    systemNotifications: true,
    soundCues: 'off',
    quickProviders: ['private-provider'],
    statusDetail: false,
  })
  rememberBootOverlay({ ...overlay, sidebarHidden: ['schedules', 'plugins'] })

  const restored = readBootAppearance()
  expect(restored.form).toEqual({
    brand: 'deepseek',
    brandInk: 'text',
    customAccent: '#1a7f5a',
    palette: 'claude',
    paletteColors: 'brand',
    paletteSchemes: ['{"id":"dawn","base":"claude"}'],
    typeface: 'host',
    fontUi: ['IBM Plex Sans'],
  })
  expect(restored.overlay).toEqual({ ...overlay, sidebarHidden: [] })
})

test('the first paint keeps the selected Markdown colours and file-defined palette and logo records', () => {
  const form = {
    paletteColors: 'dawn',
    paletteSchemes: [
      { id: 'dawn', base: 'claude', accent: '#1a7f5a', privateNote: 'not-for-storage' },
      '{"id":"deepseek","edges":"surface"}',
    ],
    brandingPreset: 'team',
    brandingPresets: [{ id: 'team', name: 'Team', ink: 'text' }],
    markdownPalette: true,
    backgroundOpacity: '65',
  }
  rememberBootForm(form)
  const restored = readBootAppearance().form
  expect(clampPrefs(restored)).toEqual(clampPrefs(form))
  expect(localStorage.getItem(BOOT_APPEARANCE_KEY)).not.toContain('not-for-storage')
})

test('the overlay may supply the selected scheme without being folded into the stored form', () => {
  rememberBootForm({ paletteColors: 'dawn', markdownPalette: false })
  rememberBootOverlay({ ...overlay, paletteSchemeOverrides: ['{"id":"dawn","base":"claude"}'], paletteColorsOverride: '' })
  const stored = readBootAppearance()
  expect(clampPrefs({ ...stored.form, ...stored.overlay }).paletteColors).toBe('dawn')
  expect(stored.form).toEqual({ paletteColors: 'dawn', markdownPalette: false })
})

test('sidebar visibility waits for the host overlay because its replay writes back to the host', () => {
  rememberBootOverlay({ ...overlay, sidebarHidden: ['schedules', 'plugins'] })
  expect(readBootAppearance().overlay?.sidebarHidden).toEqual([])
  const stored = JSON.parse(localStorage.getItem(BOOT_APPEARANCE_KEY)!) as { overlay: { sidebarHidden: string[] } }
  expect(stored.overlay.sidebarHidden).toEqual([])

  localStorage.setItem(BOOT_APPEARANCE_KEY, JSON.stringify({ v: 1, form: {}, overlay }))
  expect(readBootAppearance().overlay?.sidebarHidden).toEqual([])
})

test('a later form answer keeps the remembered overlay and vice versa', () => {
  rememberBootForm({ brand: 'deepseek', typeface: 'host' })
  rememberBootOverlay(overlay)
  rememberBootForm({ brand: 'claude', brandInk: 'original' })
  expect(readBootAppearance().form).toEqual({ brand: 'claude', brandInk: 'original' })
  expect(readBootAppearance().overlay).toEqual({ ...overlay, sidebarHidden: [] })

  rememberBootOverlay({ ...overlay, paletteColorsOverride: 'rose', sidebarHidden: [] })
  expect(readBootAppearance().form).toEqual({ brand: 'claude', brandInk: 'original' })
  expect(readBootAppearance().overlay?.paletteColorsOverride).toBe('rose')
})

test('malformed or versioned records fall back to defaults without losing a recoverable form hint', () => {
  localStorage.setItem(BOOT_APPEARANCE_KEY, '{broken')
  expect(readBootAppearance()).toEqual({ form: {}, overlay: null })

  localStorage.setItem(BOOT_APPEARANCE_KEY, JSON.stringify({
    v: 0,
    form: { brand: 'deepseek' },
    overlay,
  }))
  expect(readBootAppearance()).toEqual({ form: {}, overlay: null })

  localStorage.setItem(BOOT_APPEARANCE_KEY, JSON.stringify({
    v: 1,
    form: { brand: 'deepseek', username: 'private', fontUi: ['valid', 42], typeface: 'host' },
    overlay: null,
  }))
  expect(readBootAppearance()).toEqual({ form: { brand: 'deepseek', typeface: 'host' }, overlay: null })
})

test('a confirmed answer replaces a malformed earlier hint', () => {
  localStorage.setItem(BOOT_APPEARANCE_KEY, '{broken')
  rememberBootForm({ brand: 'deepseek', typeface: 'host' })
  rememberBootOverlay(overlay)
  expect(readBootAppearance()).toEqual({
    form: { brand: 'deepseek', typeface: 'host' },
    overlay: { ...overlay, sidebarHidden: [] },
  })
})
