import type { FeatureManifest } from '../../core/feature'

export default {
  id: 'workspaceSelection',
  order: 151,
  contracts: ['chat.content', 'composer.card', 'composer.seat', 'composer.workspace-auxiliary', 'composer.workspace-chip-label', 'conversation.session-attribute', 'sidebar.chat'],
  ungated: '保护首页的原生输入区和主题输入区',
  stylesheets: [{ file: 'workspace-selection.css', rank: 121 }],
  cases: [],
  scenarios: ['workspaceSelection'],
} satisfies FeatureManifest
