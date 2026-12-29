import type { FeatureManifest } from '../../core/feature'

export default {
  id: 'headerBand',
  order: 255,
  reads: ['viewTabs'],
  overlay: { surface: 'conversation.windows-caption', yieldsTo: ['host.native-window-controls', 'host.shell-overlay'] },
  contracts: [
    'api.window-controls', 'shell.fullscreen', 'shell.platform', 'shell.top-clearance', 'shell.windows-titlebar', 'shell.windows-menu',
    'shell.overlay-slot', 'shell.overlay-controls',
    'shell.rightbar-toggle', 'shell.rightbar-toggle-control', 'shell.rightbar-panel', 'shell.rightbar-open',
    'header.row', 'header.title', 'header.title-cluster', 'header.actions', 'header.agent-preset-slot', 'header.utilities', 'header.utilities-slot', 'header.utilities-outlet',
    'header.corner', 'header.element', 'header.more-trigger', 'header.context-menu-marker', 'header.label', 'header.open-target', 'header.bottom-toggle',
    'header.rightbar-expand', 'header.session-panel-toggle',
  ],
  pref: 'headerBand',
  stylesheets: [{ file: 'header-band.css', rank: 75 }],
  settingsRows: [{
    tab: 'conversation-header',
    rank: 60,
    pref: 'headerBand',
    title: 'headerBandTitle',
    desc: 'headerBandDesc',
    windowsOnly: true,
  }],
  cases: ['header-band', 'switches'],
  scenarios: ['narrowWindow']
} satisfies FeatureManifest
