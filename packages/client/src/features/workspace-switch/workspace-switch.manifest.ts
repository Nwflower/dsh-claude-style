import type { FeatureManifest } from '../../core/feature'

export default {
  id: 'workspaceSwitch',
  order: 76,
  contracts: ['chat.content', 'composer.access-slot', 'composer.card', 'composer.model-slot', 'composer.seat', 'composer.workspace-auxiliary', 'composer.workspace-chip-label', 'conversation.session-attribute', 'sidebar.chat'],
  ungated: '保护首页的原生输入区和主题输入区',
  stylesheets: [{ file: 'workspace-switch.css', rank: 262 }],
  cases: [],
  scenarios: ['workspaceSelection'],
} satisfies FeatureManifest
