import { SODIUM_OFF, SODIUM_ON } from '../../constants'
import type { FeatureManifest } from '../../core/feature'

export default {
  id: 'sodium',
  order: 5,
  contracts: ['chat.node', 'chat.flow-slot', 'chat.flow-block', 'chat.group-key', 'chat.running', 'composer.echo', 'chat.pending-steering', 'chat.process-answer', 'chat.turn-process-kind', 'chat.group-part', 'chat.group-part-response', 'chat.user-row', 'chat.steering-batch', 'shell.menu', 'shell.menu-item-role', 'shell.slot-anchor', 'shell.slot-item', 'shell.slot-error', 'shell.general-group', 'shell.panel-activities', 'head.plugin-sheets', 'head.plugin-sheet-owner', 'head.plugin-sheet-path', 'head.plugin-style-path'],
  ungated: 'the switch starts undecided and the probe runs while it is; the feature follows the switch itself (D114)',
  stylesheets: [],
  settingsRows: [{
    tab: 'general',
    rank: 50,
    pref: 'sodium',
    title: 'sodiumTitle',
    desc: 'sodiumDesc',
    switch: { on: SODIUM_ON, off: SODIUM_OFF },
    experimental: true,
  }],
  cases: ['settings'],
} satisfies FeatureManifest
