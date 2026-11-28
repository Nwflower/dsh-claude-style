import {
  TURN_NAV_POSITION_LEFT_CENTER,
  TURN_NAV_POSITION_LEFT_TOP,
  TURN_NAV_POSITION_RIGHT_CENTER,
} from '../../constants'
import type { FeatureManifest } from '../../core/feature'

export default {
  id: 'turnNav',
  order: 180,
  load: 'deferred',
  contracts: ['boot.peer-sheet', 'chat.scroller', 'chat.turn-attribute', 'conversation.session', 'conversation.session-attribute', 'shell.foreground', 'turn.rail', 'turn.rail-current', 'turn.rail-inset', 'turn.rail-mark', 'turn.rail-pitch', 'turn.rail-scroller'],
  ungated: '消息导航随主题常驻开启，仅提供位置选择',
  stylesheets: [{ file: 'turn-nav.css', rank: 150 }],
  settingsRows: [{
    tab: 'conversation',
    rank: 82,
    pref: 'turnNavPosition',
    title: 'turnNavPositionTitle',
    choiceLabels: {
      [TURN_NAV_POSITION_LEFT_TOP]: 'turnNavPositionLeftTop',
      [TURN_NAV_POSITION_LEFT_CENTER]: 'turnNavPositionLeftCenter',
      [TURN_NAV_POSITION_RIGHT_CENTER]: 'turnNavPositionRightCenter',
    },
  }],
  cases: ['turn-nav']
} satisfies FeatureManifest
