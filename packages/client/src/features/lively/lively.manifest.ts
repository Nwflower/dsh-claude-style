import { LIVELINESS_CALM, LIVELINESS_LIVELY, LIVELINESS_PARTY } from '../../constants'
import type { FeatureManifest } from '../../core/feature'

export default {
  id: 'lively',
  order: 700,
  contracts: [
    'chat.flow', 'chat.running', 'chat.running-holding', 'chat.call-tool', 'chat.call-state', 'chat.message-bubble', 'chat.user-kind',
    'chat.code-block', 'chat.code-content', 'chat.markdown-table', 'chat.markdown-table-head', 'composer.card', 'composer.input', 'session.row-key', 'chat.code-banner', 'shell.sidebar-slot', 'shell.sidebar-toggle', 'shell.native-sidebar-toggle', 'shell.sidebar-collapsed',
  ],
  pref: 'liveliness',
  prefValues: [LIVELINESS_CALM, LIVELINESS_LIVELY, LIVELINESS_PARTY],
  stylesheets: [{ file: 'lively.css', rank: 930 }, { file: 'surface.css', rank: 931 }],
  settingsRows: [{
    tab: 'motion',
    rank: 5,
    pref: 'liveliness',
    title: 'livelinessTitle',
    desc: 'livelinessDesc',
    choiceLabels: { off: 'livelinessOff', calm: 'livelinessCalm', lively: 'livelinessLively', party: 'livelinessParty' },
  }],
  cases: ['switches'],
} satisfies FeatureManifest
