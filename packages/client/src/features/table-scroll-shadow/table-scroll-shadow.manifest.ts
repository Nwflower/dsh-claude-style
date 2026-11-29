import type { FeatureManifest } from '../../core/feature'

export default {
  id: 'tableScrollShadow',
  order: 268,
  ungated: '宽表右缘的渐隐阴影：表格横向溢出且尚未滚到末端时提示右侧还有内容，不改变表格尺寸',
  contracts: [],
  stylesheets: [{ file: 'table-scroll-shadow.css', rank: 56 }],
  cases: [],
} satisfies FeatureManifest
