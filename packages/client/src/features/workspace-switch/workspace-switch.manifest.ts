import type { FeatureManifest } from '../../core/feature'

export default {
  id: 'workspaceSwitch',
  order: 76,
  contracts: ['composer.access-slot', 'composer.model-slot'],
  ungated: '工作区切换完成前，模型选择仍指向旧会话；这层防护把控件停到绑定结束，避免改动写到旧会话',
  stylesheets: [{ file: 'workspace-switch.css', rank: 262 }],
  cases: [],
} satisfies FeatureManifest
