import { COMPOSER_GAP_COMPACT, COMPOSER_GAP_ROOMY, COMPOSER_GAP_THEME, COMPOSER_SCOPE_ALL, COMPOSER_SCOPE_CONVERSATION, COMPOSER_SCOPE_HERO, CONVERSATION_COMPOSER_REQUIRES } from '../../constants'
import type { FeatureManifest } from '../../core/feature'

export default {
  id: 'composer',
  order: 20,
  overlay: { surface: 'conversation.composer-layout', yieldsTo: ['host.inspection-views', 'host.expanded-composer-activity', 'host.temporary-composer'] },
  contracts: ['chat.flow', 'chat.main-slot', 'chat.scroller', 'composer.access-trigger', 'composer.activity-slot', 'composer.attachment-item', 'composer.attachment-rail', 'composer.bar', 'composer.card', 'composer.composing', 'composer.dedicated-mobile', 'composer.dialog-trigger', 'composer.expanded', 'composer.file-input', 'composer.input', 'composer.mobile-controls', 'composer.mobile-portrait', 'composer.mobile-row', 'composer.mobile-tools', 'composer.mobile-trailing', 'composer.model-slot', 'composer.placeholder', 'composer.placeholder-attribute', 'composer.right-slot', 'composer.seat', 'composer.standard-controls', 'composer.stack', 'composer.trailing', 'composer.variant', 'composer.widget', 'conversation.session', 'conversation.session-attribute', 'conversation.view-context', 'conversation.view-stats', 'conversation.view-storage', 'conversation.view-trajectory', 'shell.phase', 'sidebar.chat'],
  pref: 'composerScope',
  prefValues: [COMPOSER_SCOPE_HERO, COMPOSER_SCOPE_CONVERSATION, COMPOSER_SCOPE_ALL],
  stylesheets: [
    { file: 'vars.css', rank: 78 },
    { file: 'card.css', rank: 80, gate: true },
    { file: 'inline.css', rank: 90, gate: true },
    { file: 'inline-bar.css', rank: 100, gate: true },
    { file: 'bottom-gap.css', rank: 101, gate: true },
    { file: 'responsive.css', rank: 102, gate: true },
  ],
  settingsRows: [{
    tab: 'composer',
    rank: 10,
    pref: 'composerScope',
    title: 'composerTitle',
    choiceLabels: { off: 'scopeOff', hero: 'scopeHero', conversation: 'scopeConversation', all: 'scopeAll' },
  }, {
    tab: 'composer',
    // Right under the restyle it depends on, before the picker rows (rank 30).
    rank: 11,
    pref: 'composerBottomGap',
    parent: 'composerScope',
    title: 'composerBottomGapTitle',
    choiceLabels: {
      [COMPOSER_GAP_COMPACT]: 'gapCompact',
      [COMPOSER_GAP_THEME]: 'gapTheme',
      [COMPOSER_GAP_ROOMY]: 'gapRoomy',
    },
    requires: CONVERSATION_COMPOSER_REQUIRES,
  }],
  cases: ['composer', 'sync-fault', 'hero', 'late-forms'],
  scenarios: ['composerViewport', 'mobileImportance', 'usernameIme', 'streamPace', 'streamJitter', 'streamJitterFooter', 'streamJitterInline'],
} satisfies FeatureManifest
