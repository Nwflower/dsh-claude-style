import { ANY_COMPOSER_REQUIRES } from '../../constants'
import type { FeatureManifest } from '../../core/feature'

export default {
  id: 'model',
  order: 80,
  reads: ['composer', 'peakrate'],
  // The seat stands in the page's main composer card; a sub-agent's docked
  // conversation draws one of its own (packages/engine/src/host.ts::findPrimaryModelSlot).
  contracts: ['composer.model-slot', 'sidebar.chat', 'model.plugin-option-id', 'model.plugin-part', 'model.pane-entry'],
  pref: 'modelPicker',
  stylesheets: [{ file: 'model-picker.css', rank: 260 }, { file: 'model-plugins.css', rank: 261 }],
  settingsRows: [{
    tab: 'composer',
    rank: 30,
    pref: 'modelPicker',
    title: 'pickerTitle',
    // The menu is drawn into the restyled composer.
    requires: ANY_COMPOSER_REQUIRES,
  }, {
    // The catalog's own description lines, which the picker draws, under it.
    tab: 'composer',
    rank: 35,
    pref: 'modelDescriptions',
    parent: 'modelPicker',
    title: 'modelDescriptionsTitle',
    desc: 'modelDescriptionsDesc',
  }, {
    // Start each provider group folded; the toggle still opens it per group.
    tab: 'composer',
    rank: 37,
    pref: 'modelGroupsFolded',
    parent: 'modelPicker',
    title: 'modelGroupsFoldedTitle',
    desc: 'modelGroupsFoldedDesc',
  }],
  cases: ['brand', 'composer', 'settings', 'sync-fault', 'model-meter', 'model-account']
} satisfies FeatureManifest
