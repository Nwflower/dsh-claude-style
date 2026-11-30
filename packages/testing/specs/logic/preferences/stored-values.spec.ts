/**
 * What a stored preference reads back as: the settings namespace holds values
 * an earlier build, a hand-edited file or another client wrote, and the clamp
 * turns each into one the skin draws (packages/contracts/src/prefs.ts).
 *
 * @capability preferences
 * @features core, contracts, mascot
 * @risk A reader who upgrades keeps a choice they made under an earlier build, or a hand-edited settings file breaks the whole page instead of falling back to the defaults.
 */
import { expect, test } from 'vitest'
import fc from 'fast-check'
import { resolveMascot } from '@dsh-claude-style/client/pure'
import {
  BRAND_CLAUDE, BRAND_DEEPSEEK, BRAND_DEEPSEEK_LEGACY, BRAND_INK_ORIGINAL, BRAND_INK_TEXT, BRAND_NAME_MAX,
  CHAT_ANIMATIONS_OFF, CONTEXT_DISPLAY_PIE, CONTEXT_DISPLAY_RING, CONTEXT_RAMP_MODE_CLASSIC, CONTEXT_RAMP_MODE_CUSTOM, CONTEXT_RAMP_MODE_DEFAULT,
  MASCOT_CRAB, MASCOT_DEEPY, MASCOT_OFF, ONGOING_INDICATOR_BREATHE, ONGOING_INDICATOR_RING, ONGOING_INDICATOR_SHIMMER, ONGOING_SIDE_LEFT, ONGOING_SIDE_RIGHT, PREFS, PREF_DEFAULTS,
  PALETTE_PRESETS, PANEL_ID_MAX, PLUGINS_PANEL_ID, PROVIDER_ID_MAX, QUICK_PROVIDERS_MAX, SIDEBAR_HIDDEN_MAX, STATS_POSITION_FOOTER, STATS_POSITION_INLINE, STATS_POSITION_OFF, STATUS_MOTION_WASH,
  TURN_NAV_POSITION_LEFT_CENTER, TURN_NAV_POSITION_LEFT_TOP, TURN_NAV_POSITION_RIGHT_CENTER, USERNAME_MAX, clampPrefs,
} from '@dsh-claude-style/contracts/prefs'
import { normalizeAppearanceOverlay } from '@dsh-claude-style/contracts/appearance-overlays'
import { CONTEXT_RAMP_CLASSIC } from '@dsh-claude-style/contracts/context-ramp'
import { parsePaletteScheme } from '@dsh-claude-style/contracts/palette-schemes'
import { OFFICIAL_MODEL_GROUP } from '@dsh-claude-style/contracts/services'

test('an empty or unreadable value reads as the defaults', () => {
  expect(clampPrefs({})).toEqual(PREF_DEFAULTS)
  expect(clampPrefs(null)).toEqual(PREF_DEFAULTS)
  expect(clampPrefs('nonsense')).toEqual(PREF_DEFAULTS)
})

/**
 * Stored values no build ever wrote that once broke the read: an object holding a
 * field with a built-in's name, and that name itself, which an earlier-shape
 * lookup took for one of its own entries.
 */
const ODD_VALUES = [{ brand: { toString: [] } }, { brand: 'toString' }, { statusDetail: 'constructor' }, { autoPopover: { valueOf: 1 } }]

test('a value no build ever wrote reads as the default instead of breaking the read', () => {
  for (const stored of ODD_VALUES) {
    const key = Object.keys(stored)[0] as keyof typeof PREF_DEFAULTS
    expect(clampPrefs(stored)[key]).toBe(PREF_DEFAULTS[key])
  }
})

test('whatever is stored, every key reads back as a value of its own kind', () => {
  fc.assert(fc.property(fc.dictionary(fc.constantFrom(...Object.keys(PREFS)), fc.anything()), (stored) => {
    const read = clampPrefs(stored)
    expect(Object.keys(read).sort()).toEqual(Object.keys(PREF_DEFAULTS).sort())
    for (const key of Object.keys(PREF_DEFAULTS) as (keyof typeof PREF_DEFAULTS)[]) {
      expect(Array.isArray(read[key])).toBe(Array.isArray(PREF_DEFAULTS[key]))
      if (!Array.isArray(PREF_DEFAULTS[key])) expect(typeof read[key]).toBe(typeof PREF_DEFAULTS[key])
    }
  }), { examples: ODD_VALUES.map((stored): [Record<string, unknown>] => [stored]) })
})

test('a value already read back reads back the same', () => {
  fc.assert(fc.property(fc.dictionary(fc.constantFrom(...Object.keys(PREFS)), fc.anything()), (stored) => {
    const once = clampPrefs(stored)
    expect(clampPrefs(once)).toEqual(once)
  }), { examples: ODD_VALUES.map((stored): [Record<string, unknown>] => [stored]) })
})

test('a switch stays on unless stored as false', () => {
  expect(clampPrefs({ viewTabs: false }).viewTabs).toBe(false)
  expect(clampPrefs({ viewTabs: 0 }).viewTabs).toBe(true)
  expect(clampPrefs({ viewTabs: 'false' }).viewTabs).toBe(true)
})

test('a choice outside its set reads as its default', () => {
  expect(clampPrefs({ motion: 'reduced' }).motion).toBe('reduced')
  expect(clampPrefs({ motion: 'sometimes' }).motion).toBe(PREF_DEFAULTS.motion)
  expect(clampPrefs({ motion: 1 }).motion).toBe(PREF_DEFAULTS.motion)
  expect(clampPrefs({ statusMotion: STATUS_MOTION_WASH }).statusMotion).toBe(STATUS_MOTION_WASH)
  expect(clampPrefs({ statusMotion: 'glow' }).statusMotion).toBe(PREF_DEFAULTS.statusMotion)
  expect(clampPrefs({ statusDetail: 'simple' }).statusDetail).toBe(false)
  expect(clampPrefs({ statusDetail: 'precise' }).statusDetail).toBe(true)
  expect(clampPrefs({ statusDetail: 'verbose' }).statusDetail).toBe(PREF_DEFAULTS.statusDetail)
  expect(clampPrefs({ ongoingIndicator: ONGOING_INDICATOR_RING }).ongoingIndicator).toBe(ONGOING_INDICATOR_RING)
  expect(clampPrefs({ ongoingIndicator: 'pulse' }).ongoingIndicator).toBe(PREF_DEFAULTS.ongoingIndicator)
})

test('ongoing styles preserve breathe and ring and accept shimmer without changing the default', () => {
  expect(PREF_DEFAULTS.ongoingIndicator).toBe(ONGOING_INDICATOR_BREATHE)
  for (const choice of [ONGOING_INDICATOR_BREATHE, ONGOING_INDICATOR_RING, ONGOING_INDICATOR_SHIMMER]) {
    expect(clampPrefs({ ongoingIndicator: choice }).ongoingIndicator).toBe(choice)
  }
  expect(clampPrefs({}).ongoingIndicator).toBe(ONGOING_INDICATOR_BREATHE)
})

test('the marker side defaults to the leading end and a stored side survives', () => {
  expect(PREF_DEFAULTS.ongoingIndicatorSide).toBe(ONGOING_SIDE_LEFT)
  expect(clampPrefs({}).ongoingIndicatorSide).toBe(ONGOING_SIDE_LEFT)
  expect(clampPrefs({ ongoingIndicatorSide: ONGOING_SIDE_RIGHT }).ongoingIndicatorSide).toBe(ONGOING_SIDE_RIGHT)
  expect(clampPrefs({ ongoingIndicatorSide: 'middle' }).ongoingIndicatorSide).toBe(ONGOING_SIDE_LEFT)
})

test('the retired overlay search style reads as the standalone button', () => {
  expect(clampPrefs({}).searchStyle).toBe('standalone')
  expect(clampPrefs({ searchStyle: 'overlay' }).searchStyle).toBe('standalone')
  expect(clampPrefs({ searchStyle: 'icon' }).searchStyle).toBe('icon')
})

test('the caret switch reads the retired explicit-moves tier as on', () => {
  expect(clampPrefs({ caretMotion: 'typing' }).caretMotion).toBe('typing')
  expect(clampPrefs({ caretMotion: 'off' }).caretMotion).toBe('off')
  expect(clampPrefs({ caretMotion: 'move' }).caretMotion).toBe(PREF_DEFAULTS.caretMotion)
})

test('the brand stored under its earlier name lands on its choice, anything else on Claude', () => {
  expect(clampPrefs({ brand: BRAND_DEEPSEEK }).brand).toBe(BRAND_DEEPSEEK)
  expect(clampPrefs({ brand: BRAND_DEEPSEEK_LEGACY }).brand).toBe(BRAND_DEEPSEEK)
  expect(clampPrefs({ brand: 'anthropic' }).brand).toBe(BRAND_CLAUDE)
})

test('the hover-open preference takes its earlier boolean shape', () => {
  expect(clampPrefs({ autoPopover: true }).autoPopover).toBe('all')
  expect(clampPrefs({ autoPopover: false }).autoPopover).toBe('off')
  expect(clampPrefs({ autoPopover: 'account' }).autoPopover).toBe('account')
  expect(clampPrefs({ autoPopover: 'often' }).autoPopover).toBe(PREF_DEFAULTS.autoPopover)
})

test('the chat-area animation switch keeps its boolean shape, and a value stored under the retired choice reads as on', () => {
  expect(clampPrefs({ chatAnimations: true }).chatAnimations).toBe(true)
  expect(clampPrefs({ chatAnimations: false }).chatAnimations).toBe(false)
  expect(clampPrefs({ chatAnimations: CHAT_ANIMATIONS_OFF }).chatAnimations).toBe(false)
  expect(clampPrefs({ chatAnimations: 'enhanced' }).chatAnimations).toBe(true)
  expect(clampPrefs({ chatAnimations: 'redraw' }).chatAnimations).toBe(true)
  expect(clampPrefs({ chatAnimations: 7 }).chatAnimations).toBe(PREF_DEFAULTS.chatAnimations)
})

test('quick providers keep distinct ids in order, without the official group, within both limits', () => {
  const long = 'x'.repeat(PROVIDER_ID_MAX + 1)
  expect(clampPrefs({ quickProviders: ['a', 'b', 'a', '', 3, long, OFFICIAL_MODEL_GROUP, 'c'] }).quickProviders).toEqual(['a', 'b', 'c'])
  expect(clampPrefs({ quickProviders: 'a' }).quickProviders).toEqual([])
  const many = Array.from({ length: QUICK_PROVIDERS_MAX + 5 }, (_, index) => `p${index}`)
  expect(clampPrefs({ quickProviders: many }).quickProviders).toHaveLength(QUICK_PROVIDERS_MAX)
})

test('the typeface, custom font stacks, reasoning and interface font choices survive storage', () => {
  const stored = clampPrefs({
    typeface: 'system',
    fontProse: ['LXGW WenKai', 'lxgw wenkai', 'bad;css', 'Georgia'],
    fontUi: ['PingFang SC'],
    fontCode: ['Fira Code', 'JetBrains Mono'],
    reasoningDisplay: 'stepped',
    interfaceFontSize: ' 125 ',
  })
  expect(stored.typeface).toBe('system')
  expect(stored.fontProse).toEqual(['LXGW WenKai', 'Georgia'])
  expect(stored.fontUi).toEqual(['PingFang SC'])
  expect(stored.fontCode).toEqual(['Fira Code', 'JetBrains Mono'])
  expect(stored.reasoningDisplay).toBe('stepped')
  expect(stored.interfaceFontSize).toBe('125')
  expect(clampPrefs({ typeface: 'other' }).typeface).toBe(PREF_DEFAULTS.typeface)
  expect(clampPrefs({ fontProse: 'Inter' }).fontProse).toEqual([])
  expect(clampPrefs({ reasoningDisplay: 'collapsed' }).reasoningDisplay).toBe('collapsed')
  expect(clampPrefs({ reasoningDisplay: 'other' }).reasoningDisplay).toBe(PREF_DEFAULTS.reasoningDisplay)
  expect(clampPrefs({}).interfaceFontSize).toBe('100')
})

test('the username is trimmed and cut to its limit', () => {
  expect(clampPrefs({ username: '  Ada  ' }).username).toBe('Ada')
  expect(clampPrefs({ username: 'y'.repeat(USERNAME_MAX + 10) }).username).toHaveLength(USERNAME_MAX)
  expect(clampPrefs({ username: 42 }).username).toBe('')
})

test('the brand name is trimmed and cut to its limit', () => {
  expect(clampPrefs({ brandName: '  Acme  ' }).brandName).toBe('Acme')
  expect(clampPrefs({ brandName: 'n'.repeat(BRAND_NAME_MAX + 10) }).brandName).toHaveLength(BRAND_NAME_MAX)
  expect(clampPrefs({ brandName: false }).brandName).toBe('')
})

test('a stored accent moves into the custom scheme, keeping its colour, and the scheme takes over', () => {
  const migrated = clampPrefs({ brandAccent: '#1A7F5A' })
  expect(migrated.customAccent).toBe('')
  expect(migrated.paletteColors).toBe('custom')
  expect(migrated.brandAccent).toBe('')
  expect(migrated.paletteSchemes.map(entry => parsePaletteScheme(entry, PALETTE_PRESETS))).toEqual([{ id: 'custom', name: '', base: 'claude', accent: '#1a7f5a' }])
  expect(clampPrefs({ brandAccent: '#abc' }).paletteSchemes).toEqual([])
  expect(clampPrefs({ brandAccent: 'red' }).paletteSchemes).toEqual([])
  expect(clampPrefs({}).paletteColors).toBe('brand')
  expect(clampPrefs({ paletteColors: 'claude' }).paletteColors).toBe('claude')
  expect(clampPrefs({ paletteColors: 'deepseek' }).paletteColors).toBe('deepseek')
})

test('the custom images keep their own colours unless the text colour is chosen', () => {
  expect(clampPrefs({}).brandInk).toBe(BRAND_INK_ORIGINAL)
  expect(clampPrefs({ brandInk: BRAND_INK_TEXT }).brandInk).toBe(BRAND_INK_TEXT)
  expect(clampPrefs({ brandInk: 'mono' }).brandInk).toBe(BRAND_INK_ORIGINAL)
})

test('"follow the brand" puts the crab under Claude and Deepy under DeepSeek; a fixed choice stands', () => {
  expect(resolveMascot(clampPrefs({ brand: BRAND_CLAUDE }))).toBe(MASCOT_CRAB)
  expect(resolveMascot(clampPrefs({ brand: BRAND_DEEPSEEK }))).toBe(MASCOT_DEEPY)
  expect(resolveMascot(clampPrefs({ brand: BRAND_DEEPSEEK, mascot: MASCOT_CRAB }))).toBe(MASCOT_CRAB)
  expect(resolveMascot(clampPrefs({ mascot: MASCOT_OFF }))).toBe(MASCOT_OFF)
})

test('the retired conversation statistics positions map to off and inline, and turns-and-steps defaults to off', () => {
  expect(PREF_DEFAULTS.statsPosition).toBe(STATS_POSITION_OFF)
  expect(PREF_DEFAULTS.statsFooterCounts).toBe(false)
  expect(clampPrefs({ statsPosition: 'context' }).statsPosition).toBe(STATS_POSITION_OFF)
  expect(clampPrefs({ statsPosition: 'rail' }).statsPosition).toBe(STATS_POSITION_INLINE)
  expect(clampPrefs({ statsPosition: STATS_POSITION_FOOTER }).statsPosition).toBe(STATS_POSITION_FOOTER)
  expect(clampPrefs({ statsPosition: STATS_POSITION_INLINE }).statsPosition).toBe(STATS_POSITION_INLINE)
  expect(clampPrefs({ statsPosition: 'sidebar' }).statsPosition).toBe(STATS_POSITION_OFF)
})

test('context meter faces map legacy ring choices to ring, carry ring-band to classic mode, and normalize custom ramps', () => {
  expect(PREF_DEFAULTS.contextDisplay).toBe(CONTEXT_DISPLAY_PIE)
  expect(PREF_DEFAULTS.contextRampMode).toBe(CONTEXT_RAMP_MODE_DEFAULT)
  expect(PREF_DEFAULTS.contextRamp).toBe('')
  expect(clampPrefs({ contextDisplay: 'ring-ramp' })).toMatchObject({
    contextDisplay: CONTEXT_DISPLAY_RING,
    contextRampMode: CONTEXT_RAMP_MODE_DEFAULT,
  })
  expect(clampPrefs({ contextDisplay: 'ring-band' })).toMatchObject({
    contextDisplay: CONTEXT_DISPLAY_RING,
    contextRampMode: CONTEXT_RAMP_MODE_CLASSIC,
  })
  expect(clampPrefs({ contextRamp: '85:#FF2244, 25:#11AA55' })).toMatchObject({
    contextRampMode: CONTEXT_RAMP_MODE_CUSTOM,
    contextRamp: '25:#11aa55,85:#ff2244',
  })
  expect(clampPrefs({ contextRampMode: CONTEXT_RAMP_MODE_DEFAULT, contextRamp: CONTEXT_RAMP_CLASSIC })).toMatchObject({
    contextRampMode: CONTEXT_RAMP_MODE_DEFAULT,
    contextRamp: CONTEXT_RAMP_CLASSIC,
  })
  expect(clampPrefs({ contextRamp: 'only-one:50:#11aa55' }).contextRamp).toBe('')
})

test('the turn navigator position defaults to top left and clamps unknown values', () => {
  expect(PREF_DEFAULTS.turnNavPosition).toBe(TURN_NAV_POSITION_LEFT_TOP)
  expect(clampPrefs({}).turnNavPosition).toBe(TURN_NAV_POSITION_LEFT_TOP)
  expect(clampPrefs({ turnNavPosition: TURN_NAV_POSITION_LEFT_CENTER }).turnNavPosition).toBe(TURN_NAV_POSITION_LEFT_CENTER)
  expect(clampPrefs({ turnNavPosition: TURN_NAV_POSITION_RIGHT_CENTER }).turnNavPosition).toBe(TURN_NAV_POSITION_RIGHT_CENTER)
  expect(clampPrefs({ turnNavPosition: 'bottom-left' }).turnNavPosition).toBe(TURN_NAV_POSITION_LEFT_TOP)
})

test('appearance overlay normalization deduplicates sidebarHidden, drops plugins, and enforces panel id limits', () => {
  const long = 'x'.repeat(PANEL_ID_MAX + 1)
  const many = Array.from({ length: SIDEBAR_HIDDEN_MAX + 5 }, (_, index) => `panel-${index}`)
  expect(normalizeAppearanceOverlay({
    sidebarHidden: ['a', 'b', 'a', '', 3, long, PLUGINS_PANEL_ID, 'c'],
  }, PALETTE_PRESETS).sidebarHidden).toEqual(['a', 'b', 'c'])
  expect(normalizeAppearanceOverlay({
    sidebarHidden: [PLUGINS_PANEL_ID, 'a', 'a', ...many],
  }, PALETTE_PRESETS).sidebarHidden).toHaveLength(SIDEBAR_HIDDEN_MAX)
  expect(normalizeAppearanceOverlay({ sidebarHidden: 'not-a-list' }, PALETTE_PRESETS).sidebarHidden).toEqual([])
})
