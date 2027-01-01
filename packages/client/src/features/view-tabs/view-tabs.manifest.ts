import type { FeatureManifest } from '../../core/feature'

export default {
  id: 'viewTabs',
  order: 250,
  overlay: { surface: 'conversation.view-strip-layout', yieldsTo: ['conversation.windows-caption'] },
  contracts: [
    'composer.dedicated-mobile',
    'header.conversation-tabs', 'header.conversation-active-tab', 'header.conversation-tab', 'header.tabs-strip',
    'header.views-more', 'header.corner', 'header.element', 'header.row', 'header.utilities',
    'header.title-cluster', 'header.title-fade', 'shell.header-slot',
  ],
  pref: 'viewTabs',
  stylesheets: [{ file: 'view-tabs.css', rank: 60 }],
  settingsRows: [{
    tab: 'conversation-header',
    rank: 50,
    pref: 'viewTabs',
    title: 'viewTabsTitle',
  }],
  cases: ['view-tabs', 'switches'],
  scenarios: ['sessionPanel'],
} satisfies FeatureManifest
