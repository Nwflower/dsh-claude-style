import * as React from 'react'
import { BACKGROUND_OPACITY_DEFAULT, BACKGROUND_OPACITY_MAX, BACKGROUND_OPACITY_MIN, PALETTE_CLAUDE, PALETTE_HOST, TYPEFACE_CLAUDE, TYPEFACE_HOST, TYPEFACE_SYSTEM } from '../../constants'
import { backgroundOpacityPercent } from '../../shared/background-opacity'
import { webfontsUnavailable } from '../../shared/webfonts'
import { brandRows } from './settings-brand'
import { paletteCardsRow, paletteManageButton } from './palette-cards'
import { PercentControl } from './settings-percent-control'
import { TypefaceCards } from './typeface-cards'
import { copy } from './copy'
import { noteDesc } from './settings-controls'
import type { Prefs } from '../../constants'
import type { SettingsRow, SettingsTab, SettingsView } from './settings-controls'

/**
 * The background fill's opacity row: the percentage field and the seekbar the
 * page's own scale row shares its control with (settings-percent-control.ts),
 * writing the preference the canvas fills read as a colour mix toward
 * transparent (shared/background-opacity.ts). The row stands only under the
 * skin's own palette, like the colour cards above it, and only while a
 * wallpaper plugin holds a layer behind the canvas for it to show through
 * (theme/third-party.css reads that plugin's mark on the body).
 */
function backgroundOpacityRow(view: SettingsView): SettingsRow {
  return {
    rank: 53,
    node: view.controls.row(
      'backgroundOpacity',
      copy('backgroundOpacityTitle'),
      null,
      React.createElement(PercentControl, {
        percent: backgroundOpacityPercent(view.prefs.backgroundOpacity),
        min: BACKGROUND_OPACITY_MIN,
        max: BACKGROUND_OPACITY_MAX,
        defaultPercent: Number(BACKGROUND_OPACITY_DEFAULT),
        fieldLabel: copy('backgroundOpacityPercentLabel'),
        trackLabel: copy('backgroundOpacityTrackLabel'),
        resetLabel: copy('backgroundOpacityReset'),
        onPick: percent => { view.write({ backgroundOpacity: String(percent) }) },
        onReset: () => { view.write({ backgroundOpacity: BACKGROUND_OPACITY_DEFAULT }) },
      }),
      { experimental: true, mark: 'backgroundOpacity', sub: true },
    ),
  }
}

/**
 * The typeface row's description, with the faces the page cannot draw under it
 * while the skin's own faces are chosen (D75): a face counts as there wherever it
 * comes from, installed on the system or dropped at the fonts route, so the note
 * names a face only where neither provides it. The answer is the page's own
 * measurement (shared/webfonts.ts), read here rather than taken again; before it
 * arrives nothing is claimed about the faces.
 */
function typefaceDesc(prefs: Prefs): React.ReactNode {
  const missing = webfontsUnavailable()
  if (prefs.typeface !== TYPEFACE_CLAUDE || missing === null || missing.length === 0) return null
  return noteDesc(null, copy('typefaceMissing', { names: missing.join(' / ') }))
}

/** The home layout and mascot rows come from their feature manifests (D76). */
export function createSettingsAppearanceTab(): SettingsTab {
  function rows(view: SettingsView) {
    const prefs = view.prefs
    const write = view.write
    const controls = view.controls
    const themeColours = prefs.palette !== PALETTE_HOST
    return [
      ...brandRows(view),
      {
        rank: 50,
        node: controls.row(
          'palette',
          copy('paletteTitle'),
          null,
          controls.toggle(themeColours, on => { write({ palette: on ? PALETTE_CLAUDE : PALETTE_HOST }) }),
          { lead: themeColours ? paletteManageButton() : null },
        ),
      },
      ...(themeColours ? [
        paletteCardsRow(view),
        {
          rank: 52,
          node: controls.row(
            'markdownPalette',
            copy('markdownPaletteTitle'),
            copy('markdownPaletteDesc'),
            controls.toggle(prefs.markdownPalette, markdownPalette => { write({ markdownPalette }) }),
            { sub: true },
          ),
        },
        backgroundOpacityRow(view),
      ] : []),
      {
        rank: 20,
        node: controls.row(
          'typeface',
          copy('typefaceTitle'),
          typefaceDesc(prefs),
          React.createElement(TypefaceCards, { prefs, write }),
          {
            block: true,
            aside: controls.segment([
              { value: TYPEFACE_CLAUDE, label: copy('typefaceClaude') },
              { value: TYPEFACE_SYSTEM, label: copy('typefaceSystem') },
              { value: TYPEFACE_HOST, label: copy('typefaceHost') },
            ], prefs.typeface, value => { write({ typeface: value }) }),
          },
        ),
      },
    ]
  }
  return { id: 'appearance', label: () => copy('tabAppearance'), rows }
}
