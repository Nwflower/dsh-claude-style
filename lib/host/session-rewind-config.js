// packages/host/src/session-rewind-config.ts
import { isAbsolute, resolve } from "node:path";

// packages/contracts/src/branding-presets.ts
var BRANDING_PRESET_LIMIT = 16;
var BRANDING_PRESET_ENTRY_MAX = 1600;
var BRANDING_PRESET_ID_MAX = 40;
var BRAND_INK_ORIGINAL = "original";
var BRAND_INK_ACCENT = "accent";
var BRAND_INK_TEXT = "text";
var BRAND_INKS = [BRAND_INK_ORIGINAL, BRAND_INK_ACCENT, BRAND_INK_TEXT];
var BRANDING_VENDORS = ["openai", "gemini", "qwen", "kimicode", "zcode", "minimax", "grok", "xiaomimimo"];
var VENDOR_PREFIX = "vendor-";
var BRANDING_VENDOR_IDS = BRANDING_VENDORS.map((brand) => VENDOR_PREFIX + brand);

// packages/contracts/src/palette-schemes.ts
var PALETTE_SCHEME_LIMIT = 16;
var PALETTE_SCHEME_ENTRY_MAX = 400;
var PALETTE_SCHEME_ID_MAX = 24;
var PALETTE_SCHEME_FOLLOW = "brand";

// packages/contracts/src/appearance-overlays.ts
var SIDEBAR_HIDDEN_MAX = 32;
var PANEL_ID_MAX = 128;
var PLUGINS_PANEL_ID = "plugins";
var APPEARANCE_OVERLAY_DEFAULT = Object.freeze({
  paletteSchemeOverrides: [],
  paletteSchemeDeleted: [],
  paletteColorsOverride: "",
  brandingPresetOverrides: [],
  brandingPresetDeleted: [],
  brandingPresetOverride: "",
  sidebarHidden: []
});

// packages/contracts/src/services.ts
var OFFICIAL_MODEL_GROUP = "deepseek-official";

// packages/contracts/src/prices.ts
var CURRENCY_CNY = "CNY";
var CURRENCY_USD = "USD";
var CURRENCIES = [CURRENCY_CNY, CURRENCY_USD];
var CURRENCY_SYMBOL = {
  [CURRENCY_CNY]: "\xA5",
  [CURRENCY_USD]: "$"
};

// packages/contracts/src/context-ramp.ts
var CONTEXT_RAMP_ENTRY_MAX = 120;
var CONTEXT_RAMP_MODE_DEFAULT = "default";
var CONTEXT_RAMP_MODE_CLASSIC = "classic";
var CONTEXT_RAMP_MODE_CUSTOM = "custom";
var CONTEXT_RAMP_MODES = [
  CONTEXT_RAMP_MODE_DEFAULT,
  CONTEXT_RAMP_MODE_CLASSIC,
  CONTEXT_RAMP_MODE_CUSTOM
];

// packages/contracts/src/sound.ts
var SOUND_LEVEL_OFF = "off";
var SOUND_LEVEL_SOFT = "soft";
var SOUND_LEVEL_CLEAR = "clear";
var SOUND_LEVELS = [SOUND_LEVEL_OFF, SOUND_LEVEL_SOFT, SOUND_LEVEL_CLEAR];
var SOUND_GAIN = {
  [SOUND_LEVEL_OFF]: 0,
  [SOUND_LEVEL_SOFT]: 0.2,
  [SOUND_LEVEL_CLEAR]: 0.55
};

// packages/contracts/src/typeface.ts
var FONT_ROLE_PROSE = "prose";
var FONT_ROLE_UI = "ui";
var FONT_ROLE_CODE = "code";
var FONT_STACK_MAX = 12;
var FONT_NAME_MAX = 64;
var FONT_PREF_KEYS = {
  [FONT_ROLE_PROSE]: "fontProse",
  [FONT_ROLE_UI]: "fontUi",
  [FONT_ROLE_CODE]: "fontCode"
};
var FONT_PRESET_BASE = {
  claude: {
    [FONT_ROLE_PROSE]: "'Anthropic Serif Web Text','Anthropic Serif','Claude Style Noto Serif','Claude Style Symbols','Noto Sans SC','Source Han Sans SC','PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif",
    [FONT_ROLE_UI]: "'Anthropic Sans Web Text','Anthropic Sans','Claude Style Inter','Claude Style Symbols','Noto Sans SC','Source Han Sans SC',-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei','Helvetica Neue',Helvetica,Arial,sans-serif",
    [FONT_ROLE_CODE]: "'Anthropic Mono Web','Anthropic Mono Variable','Anthropic Mono','JetBrains Mono','Noto Sans SC','Source Han Sans SC','PingFang SC','Hiragino Sans GB','Microsoft YaHei',ui-monospace,'SF Mono','Fira Code',Consolas,'Liberation Mono',Menlo,Courier,monospace"
  },
  system: {
    [FONT_ROLE_PROSE]: "ui-sans-serif,system-ui,sans-serif",
    [FONT_ROLE_UI]: "ui-sans-serif,system-ui,sans-serif",
    [FONT_ROLE_CODE]: "'JetBrains Mono',ui-monospace,'SF Mono','Fira Code',Consolas,'Liberation Mono',Menlo,Courier,monospace,'Noto Sans SC','Source Han Sans SC','PingFang SC','Microsoft YaHei'"
  }
};
var FONT_PRESET_PRIMARY_LABEL = {
  claude: {
    [FONT_ROLE_PROSE]: "Anthropic Serif",
    [FONT_ROLE_UI]: "Anthropic Sans",
    [FONT_ROLE_CODE]: "Anthropic Mono"
  },
  system: {
    [FONT_ROLE_PROSE]: "System UI",
    [FONT_ROLE_UI]: "System UI",
    [FONT_ROLE_CODE]: "JetBrains Mono"
  }
};
var FONT_RECOMMENDATIONS = {
  [FONT_ROLE_PROSE]: [
    "Anthropic Serif",
    "Claude Style Noto Serif",
    "Anthropic Sans",
    "Claude Style Inter",
    "LXGW WenKai",
    "Noto Serif SC",
    "Source Han Serif SC",
    "Songti SC",
    "Noto Sans SC",
    "Source Han Sans SC",
    "PingFang SC",
    "Microsoft YaHei",
    "Georgia",
    "serif",
    "sans-serif"
  ],
  [FONT_ROLE_UI]: [
    "Anthropic Sans",
    "Claude Style Inter",
    "Anthropic Serif",
    "Claude Style Noto Serif",
    "PingFang SC",
    "Noto Sans SC",
    "Source Han Sans SC",
    "Microsoft YaHei",
    "SF Pro",
    "Segoe UI",
    "Inter",
    "system-ui",
    "ui-sans-serif",
    "sans-serif"
  ],
  [FONT_ROLE_CODE]: [
    "Anthropic Mono",
    "JetBrains Mono",
    "SF Mono",
    "Fira Code",
    "Cascadia Code",
    "Maple Mono",
    "Consolas",
    "Menlo",
    "Monaco",
    "ui-monospace",
    "monospace"
  ]
};

// packages/contracts/src/prefs.ts
var BILLING_OFF = "off";
var BILLING_CHOICES = [BILLING_OFF, ...CURRENCIES];
var BRAND_CLAUDE = "claude";
var BRAND_DEEPSEEK = "deepseek";
var BRAND_DEEPSEEK_LEGACY = "off";
var BRANDS = [BRAND_CLAUDE, BRAND_DEEPSEEK];
var BRAND_DEFAULT_PRESETS = { [BRAND_CLAUDE]: "claude", [BRAND_DEEPSEEK]: "deepseek" };
var PALETTE_COLORING_BRAND = PALETTE_SCHEME_FOLLOW;
var INLINE_CODE_COLOR_PALETTE = "palette";
var INLINE_CODE_COLOR_CLASSIC = "classic";
var INLINE_CODE_COLORS = [INLINE_CODE_COLOR_PALETTE, INLINE_CODE_COLOR_CLASSIC];
var BRAND_NAME_MAX = 40;
var MOTION_SYSTEM = "system";
var MOTION_REDUCED = "reduced";
var MOTION_FULL = "full";
var MOTION_MODES = [MOTION_SYSTEM, MOTION_REDUCED, MOTION_FULL];
var STATUS_MOTION_SWEEP = "sweep";
var STATUS_MOTION_WASH = "wash";
var STATUS_MOTIONS = [STATUS_MOTION_SWEEP, STATUS_MOTION_WASH];
var CARET_MOTION_OFF = "off";
var CARET_MOTION_TYPING = "typing";
var CARET_MOTIONS = [CARET_MOTION_TYPING, CARET_MOTION_OFF];
var CHAT_REVEAL_OFF = "off";
var CHAT_REVEAL_ON = "on";
var CHAT_REVEAL_MODES = [CHAT_REVEAL_ON, CHAT_REVEAL_OFF];
var REASONING_DISPLAY_CONTINUOUS = "continuous";
var REASONING_DISPLAY_STEPPED = "stepped";
var REASONING_DISPLAY_COLLAPSED = "collapsed";
var REASONING_DISPLAYS = [REASONING_DISPLAY_CONTINUOUS, REASONING_DISPLAY_STEPPED, REASONING_DISPLAY_COLLAPSED];
var MESSAGE_ENTER_FLIGHT = "flight";
var MESSAGE_ENTER_GROW = "grow";
var MESSAGE_ENTER_MODES = [MESSAGE_ENTER_FLIGHT, MESSAGE_ENTER_GROW];
var PROCESS_ROWS_FLAT = "flat";
var PROCESS_ROWS_COLUMN = "column";
var PROCESS_ROWS_LAYOUTS = [PROCESS_ROWS_FLAT, PROCESS_ROWS_COLUMN];
var PALETTE_CLAUDE = "claude";
var PALETTE_HOST = "host";
var PALETTES = [PALETTE_CLAUDE, PALETTE_HOST];
var TYPEFACE_CLAUDE = "claude";
var TYPEFACE_SYSTEM = "system";
var TYPEFACE_HOST = "host";
var TYPEFACES = [TYPEFACE_CLAUDE, TYPEFACE_SYSTEM, TYPEFACE_HOST];
var MASCOT_BRAND = "brand";
var MASCOT_CRAB = "crab";
var MASCOT_DEEPY = "deepy";
var MASCOT_WHALEGIRL = "whalegirl";
var MASCOT_MODEL = "model";
var MASCOT_PACK = "pack";
var MASCOT_OFF = "off";
var MASCOTS = [MASCOT_BRAND, MASCOT_CRAB, MASCOT_DEEPY, MASCOT_WHALEGIRL, MASCOT_MODEL, MASCOT_PACK, MASCOT_OFF];
var MASCOT_SCOPE_HOME = "home";
var MASCOT_SCOPE_ALL = "all";
var MASCOT_SCOPES = [MASCOT_SCOPE_HOME, MASCOT_SCOPE_ALL];
var SEARCH_STYLE_ICON = "icon";
var SEARCH_STYLE_STANDALONE = "standalone";
var SEARCH_STYLES = [SEARCH_STYLE_ICON, SEARCH_STYLE_STANDALONE];
var SIDEBAR_LAYOUT_RELAXED = "relaxed";
var SIDEBAR_LAYOUT_COMPACT = "compact";
var SIDEBAR_LAYOUTS = [SIDEBAR_LAYOUT_RELAXED, SIDEBAR_LAYOUT_COMPACT];
var ONGOING_INDICATOR_BREATHE = "breathe";
var ONGOING_INDICATOR_RING = "ring";
var ONGOING_INDICATOR_SHIMMER = "shimmer";
var ONGOING_INDICATORS = [ONGOING_INDICATOR_BREATHE, ONGOING_INDICATOR_RING, ONGOING_INDICATOR_SHIMMER];
var ONGOING_SIDE_LEFT = "left";
var ONGOING_SIDE_RIGHT = "right";
var ONGOING_SIDES = [ONGOING_SIDE_LEFT, ONGOING_SIDE_RIGHT];
var TURN_NAV_POSITION_LEFT_TOP = "left-top";
var TURN_NAV_POSITION_LEFT_CENTER = "left-center";
var TURN_NAV_POSITION_RIGHT_CENTER = "right-center";
var TURN_NAV_POSITIONS = [TURN_NAV_POSITION_LEFT_TOP, TURN_NAV_POSITION_LEFT_CENTER, TURN_NAV_POSITION_RIGHT_CENTER];
var CHAT_ANIMATIONS_OFF = "off";
var STATS_POSITION_OFF = "off";
var STATS_POSITION_FOOTER = "footer";
var STATS_POSITION_INLINE = "inline";
var STATS_POSITION_CONTEXT_LEGACY = "context";
var STATS_POSITION_RAIL_LEGACY = "rail";
var STATS_POSITIONS = [STATS_POSITION_OFF, STATS_POSITION_FOOTER, STATS_POSITION_INLINE];
var STATS_FOOTER_ALIGNS = ["left", "center", "right"];
var FOOTER_TOKEN_DIGITS = "digits";
var FOOTER_TOKEN_UNITS = "units";
var FOOTER_TOKEN_FORMATS = [FOOTER_TOKEN_DIGITS, FOOTER_TOKEN_UNITS];
var CONTEXT_DISPLAY_PIE = "pie";
var CONTEXT_DISPLAY_RING = "ring";
var CONTEXT_DISPLAY_RING_RAMP_LEGACY = "ring-ramp";
var CONTEXT_DISPLAY_RING_BAND_LEGACY = "ring-band";
var CONTEXT_DISPLAYS = [CONTEXT_DISPLAY_PIE, CONTEXT_DISPLAY_RING];
var COMPOSER_GAP_COMPACT = "compact";
var COMPOSER_GAP_THEME = "theme";
var COMPOSER_GAP_ROOMY = "roomy";
var COMPOSER_GAPS = [COMPOSER_GAP_COMPACT, COMPOSER_GAP_THEME, COMPOSER_GAP_ROOMY];
var BAN_LOCALE_EN = "en";
var BAN_LOCALE_ZH = "zh";
var BAN_LOCALE_OFF = "off";
var BAN_LOCALES = [BAN_LOCALE_EN, BAN_LOCALE_ZH, BAN_LOCALE_OFF];
var HOME_LAYOUT_OFF = "off";
var HOME_LAYOUT_CLASSIC = "classic";
var HOME_LAYOUT_STUDIO = "studio";
var HOME_LAYOUTS = [HOME_LAYOUT_OFF, HOME_LAYOUT_CLASSIC, HOME_LAYOUT_STUDIO];
var HOME_SESSION_SCOPE_ACTIVE = "active";
var HOME_SESSION_SCOPE_WORKSPACE = "workspace";
var HOME_SESSION_SCOPE_ALL = "all";
var HOME_SESSION_SCOPES = [HOME_SESSION_SCOPE_ACTIVE, HOME_SESSION_SCOPE_WORKSPACE, HOME_SESSION_SCOPE_ALL];
var COMPOSER_SCOPE_OFF = "off";
var COMPOSER_SCOPE_HERO = "hero";
var COMPOSER_SCOPE_CONVERSATION = "conversation";
var COMPOSER_SCOPE_ALL = "all";
var COMPOSER_SCOPES = [COMPOSER_SCOPE_OFF, COMPOSER_SCOPE_HERO, COMPOSER_SCOPE_CONVERSATION, COMPOSER_SCOPE_ALL];
var AUTO_POPOVER_OFF = "off";
var AUTO_POPOVER_ACCOUNT = "account";
var AUTO_POPOVER_ALL = "all";
var AUTO_POPOVER_SCOPES = [AUTO_POPOVER_OFF, AUTO_POPOVER_ACCOUNT, AUTO_POPOVER_ALL];
var PAGE_ZOOM_DEFAULT = "100";
var INTERFACE_FONT_SIZE_DEFAULT = "100";
var BACKGROUND_OPACITY_DEFAULT = "100";
var SODIUM_ON = "on";
var SODIUM_OFF = "off";
var SODIUM_UNDECIDED = "undecided";
var SODIUM_MODES = [SODIUM_UNDECIDED, SODIUM_ON, SODIUM_OFF];
var USERNAME_MAX = 64;
var QUICK_PROVIDERS_MAX = 64;
var PROVIDER_ID_MAX = 128;
var PRICE_ROWS_MAX = 32;
var REWIND_STORAGE_LIMIT_256MB = "256mb";
var REWIND_STORAGE_LIMIT_512MB = "512mb";
var REWIND_STORAGE_LIMIT_1GB = "1gb";
var REWIND_STORAGE_LIMIT_2GB = "2gb";
var REWIND_STORAGE_LIMITS = [
  REWIND_STORAGE_LIMIT_256MB,
  REWIND_STORAGE_LIMIT_512MB,
  REWIND_STORAGE_LIMIT_1GB,
  REWIND_STORAGE_LIMIT_2GB
];
var REWIND_STORAGE_DIR_MAX = 512;
function rewindStorageLimitBytes(value) {
  switch (value) {
    case REWIND_STORAGE_LIMIT_256MB:
      return 256 * 1024 * 1024;
    case REWIND_STORAGE_LIMIT_1GB:
      return 1024 * 1024 * 1024;
    case REWIND_STORAGE_LIMIT_2GB:
      return 2 * 1024 * 1024 * 1024;
    default:
      return 512 * 1024 * 1024;
  }
}
var PREFS = {
  brand: { type: "choice", values: BRANDS, default: BRAND_CLAUDE, legacy: { [BRAND_DEEPSEEK_LEGACY]: BRAND_DEEPSEEK } },
  brandName: { type: "text", default: "", max: BRAND_NAME_MAX },
  /** The ink of the brand's own art while the brand marks follow the theme style; a preset carries its own. */
  brandInk: { type: "choice", values: BRAND_INKS, default: BRAND_INK_ORIGINAL },
  /** Empty follows the theme style's own art; a preset id selects one named record or a built-in vendor preset. */
  brandingPreset: { type: "text", default: "", max: BRANDING_PRESET_ID_MAX },
  /** Named logo presets, stored canonically and also accepted as structured YAML records. */
  brandingPresets: { type: "list", default: [], max: BRANDING_PRESET_LIMIT, entryMax: BRANDING_PRESET_ENTRY_MAX, drop: [] },
  /** UI logo records layered over file-defined presets; effective records merge by id. */
  brandingPresetOverrides: { type: "list", default: [], max: BRANDING_PRESET_LIMIT, entryMax: BRANDING_PRESET_ENTRY_MAX, drop: [] },
  /** Base logo ids deleted through the UI, so file reloads do not resurrect them. */
  brandingPresetDeleted: { type: "list", default: [], max: BRANDING_PRESET_LIMIT, entryMax: BRANDING_PRESET_ID_MAX, drop: [] },
  /** Empty keeps the file's logo selection; a UI selection otherwise wins. */
  brandingPresetOverride: { type: "text", default: "", max: BRANDING_PRESET_ID_MAX },
  /** Whether the sidebar draws its brand area; off collapses that area and leaves the sidebar toggle in place. */
  sidebarBrand: { type: "boolean", default: true },
  brandAccent: { type: "color", default: "" },
  /** The selected scheme's id, or `brand` to follow the theme style; an id no scheme carries reads as `brand`. */
  paletteColors: { type: "text", default: PALETTE_COLORING_BRAND, max: PALETTE_SCHEME_ID_MAX },
  /** The schemes' records (palette-schemes.ts): the reader's own and the presets' overrides. */
  paletteSchemes: { type: "list", default: [], max: PALETTE_SCHEME_LIMIT, entryMax: PALETTE_SCHEME_ENTRY_MAX, drop: [] },
  /** UI records layered over file-defined schemes; effective records merge by id. */
  paletteSchemeOverrides: { type: "list", default: [], max: PALETTE_SCHEME_LIMIT, entryMax: PALETTE_SCHEME_ENTRY_MAX, drop: [] },
  /** Base scheme ids deleted through the UI, so file reloads do not resurrect them. */
  paletteSchemeDeleted: { type: "list", default: [], max: PALETTE_SCHEME_LIMIT, entryMax: PALETTE_SCHEME_ID_MAX, drop: [] },
  /** Empty keeps the file's selection; a UI selection otherwise wins. */
  paletteColorsOverride: { type: "text", default: "", max: PALETTE_SCHEME_ID_MAX },
  /** The earlier single custom card's four colours; read once into the scheme `custom` and then left empty. */
  customAccent: { type: "color", default: "" },
  customCanvasLight: { type: "color", default: "" },
  customCanvasDark: { type: "color", default: "" },
  customCode: { type: "color", default: "" },
  /** Read once and left at the default: the choice now lives in the Claude preset's override record. */
  inlineCodeColor: { type: "choice", values: INLINE_CODE_COLORS, default: INLINE_CODE_COLOR_PALETTE },
  motion: { type: "choice", values: MOTION_MODES, default: MOTION_SYSTEM },
  statusMotion: { type: "choice", values: STATUS_MOTIONS, default: STATUS_MOTION_SWEEP },
  /** The legacy word `simple` is off. */
  statusDetail: { type: "boolean", default: true, legacy: { simple: false } },
  collapseFooter: { type: "boolean", default: true },
  /** The legacy boolean `false` maps to no popover. */
  autoPopover: { type: "choice", values: AUTO_POPOVER_SCOPES, default: AUTO_POPOVER_ALL, legacy: { false: AUTO_POPOVER_OFF } },
  composerScope: { type: "choice", values: COMPOSER_SCOPES, default: COMPOSER_SCOPE_ALL },
  /** Whether the host's question card is redrawn and moved to the end of the conversation; off leaves it in the composer as the host draws it. */
  questionCard: { type: "boolean", default: true },
  modelPicker: { type: "boolean", default: true },
  /** Off restores the host model seat so third-party effort controls remain reachable. */
  effortSlider: { type: "boolean", default: true },
  modelDescriptions: { type: "boolean", default: true },
  /** Whether provider groups start folded in the rebuilt model picker. */
  modelGroupsFolded: { type: "boolean", default: false },
  /** Whether the reasoning-effort trigger takes its colour from the rung in force (features/effort/effort-picker.css). */
  effortAccent: { type: "boolean", default: true },
  peakrate: { type: "boolean", default: true },
  /** Store provider ids across catalog renames; the official default is excluded from this list. */
  quickProviders: { type: "list", default: [], max: QUICK_PROVIDERS_MAX, entryMax: PROVIDER_ID_MAX, drop: [OFFICIAL_MODEL_GROUP] },
  username: { type: "text", default: "", max: USERNAME_MAX },
  /** The page's scale as a percentage of its own size, between PAGE_ZOOM_MIN and PAGE_ZOOM_MAX; the empty string is "follow the system". */
  pageZoom: {
    type: "text",
    default: PAGE_ZOOM_DEFAULT,
    max: 8,
    legacy: { system: "", "0.8": "80", "1": "100", "1.25": "125", "1.5": "150" }
  },
  interfaceFontSize: { type: "text", default: INTERFACE_FONT_SIZE_DEFAULT, max: 8 },
  sodium: { type: "choice", values: SODIUM_MODES, default: SODIUM_UNDECIDED },
  banLocale: { type: "choice", values: BAN_LOCALES, default: BAN_LOCALE_EN },
  homeLayout: { type: "choice", values: HOME_LAYOUTS, default: HOME_LAYOUT_STUDIO },
  homeSessionScope: { type: "choice", values: HOME_SESSION_SCOPES, default: HOME_SESSION_SCOPE_ACTIVE },
  homeRipple: { type: "boolean", default: false },
  palette: { type: "choice", values: PALETTES, default: PALETTE_CLAUDE },
  /** The background fill's opacity as a percentage, between BACKGROUND_OPACITY_MIN and BACKGROUND_OPACITY_MAX. */
  backgroundOpacity: { type: "text", default: BACKGROUND_OPACITY_DEFAULT, max: 3 },
  typeface: { type: "choice", values: TYPEFACES, default: TYPEFACE_CLAUDE },
  /** Prioritized custom font families prepended to each typography role; empty follows `typeface`. */
  fontProse: { type: "list", default: [], max: FONT_STACK_MAX, entryMax: FONT_NAME_MAX, drop: [] },
  fontUi: { type: "list", default: [], max: FONT_STACK_MAX, entryMax: FONT_NAME_MAX, drop: [] },
  fontCode: { type: "list", default: [], max: FONT_STACK_MAX, entryMax: FONT_NAME_MAX, drop: [] },
  composerBottomGap: { type: "choice", values: COMPOSER_GAPS, default: COMPOSER_GAP_THEME },
  /** The mascot on the composer; the resolved one rides the document. */
  mascot: { type: "choice", values: MASCOTS, default: MASCOT_BRAND },
  mascotScope: { type: "choice", values: MASCOT_SCOPES, default: MASCOT_SCOPE_ALL },
  permissionsControl: { type: "boolean", default: true },
  statsPosition: {
    type: "choice",
    values: STATS_POSITIONS,
    default: STATS_POSITION_OFF,
    legacy: {
      [STATS_POSITION_CONTEXT_LEGACY]: STATS_POSITION_OFF,
      [STATS_POSITION_RAIL_LEGACY]: STATS_POSITION_INLINE
    }
  },
  /** The face the context meter is drawn with (CONTEXT_DISPLAYS). */
  contextDisplay: {
    type: "choice",
    values: CONTEXT_DISPLAYS,
    default: CONTEXT_DISPLAY_PIE,
    legacy: {
      [CONTEXT_DISPLAY_RING_RAMP_LEGACY]: CONTEXT_DISPLAY_RING,
      [CONTEXT_DISPLAY_RING_BAND_LEGACY]: CONTEXT_DISPLAY_RING
    }
  },
  /** Which colour ramp maps context occupancy: default green-to-red, classic blue-yellow-red, or custom stops. */
  contextRampMode: { type: "choice", values: CONTEXT_RAMP_MODES, default: CONTEXT_RAMP_MODE_DEFAULT },
  /** Custom `percent:#rrggbb` stops used while `contextRampMode` is `custom`. */
  contextRamp: { type: "text", default: "", max: CONTEXT_RAMP_ENTRY_MAX },
  /** Whether the percentage stands beside that face. */
  contextNumbers: { type: "boolean", default: true },
  statsFooterAlign: { type: "choice", values: STATS_FOOTER_ALIGNS, default: "center" },
  /** Session-level figures shown on the composer statistics bar across both placements (D113). */
  statsFooterCounts: { type: "boolean", default: false },
  statsFooterSpeed: { type: "boolean", default: false },
  statsFooterTtft: { type: "boolean", default: false },
  statsFooterCache: { type: "boolean", default: true },
  statsFooterCost: { type: "boolean", default: true },
  statsFooterTotal: { type: "boolean", default: true },
  /** How the statistics bar, context popover and session panel write token figures (D113). */
  statsFooterTokenFormat: { type: "choice", values: FOOTER_TOKEN_FORMATS, default: FOOTER_TOKEN_UNITS },
  /** Which official price table the session's cost follows, or off for no figure at all. */
  billingCurrency: { type: "choice", values: BILLING_CHOICES, default: CURRENCY_CNY },
  /** Custom `model|input|cacheRead|output` rows per million tokens; blank buckets inherit official rates. */
  billingTable: { type: "list", default: [], max: PRICE_ROWS_MAX, entryMax: 256, drop: [] },
  workspaceView: { type: "boolean", default: true },
  sidebarSearch: { type: "boolean", default: true },
  searchStyle: { type: "choice", values: SEARCH_STYLES, default: SEARCH_STYLE_STANDALONE },
  /** Whether resting the pointer on the collapsed sidebar's toggle or the window's left edge opens the sidebar over the page. */
  sidebarPeek: { type: "boolean", default: true },
  /** Whether the panel list carries the More menu's hidden entries and its Edit sidebar dialog. */
  sidebarEntries: { type: "boolean", default: true },
  /** The panel ids that dialog took off the list; they stay reachable from More. */
  sidebarHidden: { type: "list", default: [], max: SIDEBAR_HIDDEN_MAX, entryMax: PANEL_ID_MAX, drop: [PLUGINS_PANEL_ID] },
  sidebarLayout: { type: "choice", values: SIDEBAR_LAYOUTS, default: SIDEBAR_LAYOUT_RELAXED },
  ongoingIndicator: { type: "choice", values: ONGOING_INDICATORS, default: ONGOING_INDICATOR_BREATHE },
  /** Leading uses the host slot; trailing leaves that slot available for third-party marks. */
  ongoingIndicatorSide: { type: "choice", values: ONGOING_SIDES, default: ONGOING_SIDE_LEFT },
  /** Whether a message the reader sent carries edit and retract beside its copy button (features/message-actions); default off. */
  messageActions: { type: "boolean", default: false },
  /** Whether the host records workspace checkpoints for code restoration alongside message rewind. */
  rewindCheckpoints: { type: "boolean", default: true },
  /** Maximum total disk budget kept for workspace rewind objects and file captures. */
  rewindStorageLimit: { type: "choice", values: REWIND_STORAGE_LIMITS, default: REWIND_STORAGE_LIMIT_512MB },
  /** Optional absolute directory for workspace rewind objects and captures; blank uses the plugin home. */
  rewindStorageDir: { type: "text", default: "", max: REWIND_STORAGE_DIR_MAX },
  viewTabs: { type: "boolean", default: true },
  hideToolbarOutsideConversation: { type: "boolean", default: true },
  headerBand: { type: "boolean", default: true },
  /** Whether the skin's sections join the host's session panel (D113). */
  sessionPanel: { type: "boolean", default: true },
  /** The legacy choice `off` means off. */
  chatAnimations: { type: "boolean", default: true, legacy: { [CHAT_ANIMATIONS_OFF]: false } },
  chatWait: { type: "boolean", default: true },
  chatSend: { type: "boolean", default: true },
  chatReveal: { type: "choice", values: CHAT_REVEAL_MODES, default: CHAT_REVEAL_ON },
  reasoningDisplay: { type: "choice", values: REASONING_DISPLAYS, default: REASONING_DISPLAY_STEPPED },
  /** Moves the reading position when an answer starts; default off because this is unsolicited movement. */
  answerAnchor: { type: "boolean", default: false },
  /** Where the conversation navigator's rail stands along the conversation edges. */
  turnNavPosition: { type: "choice", values: TURN_NAV_POSITIONS, default: TURN_NAV_POSITION_LEFT_TOP },
  caretMotion: { type: "choice", values: CARET_MOTIONS, default: CARET_MOTION_TYPING },
  messageEnter: { type: "choice", values: MESSAGE_ENTER_MODES, default: MESSAGE_ENTER_FLIGHT },
  processRows: { type: "choice", values: PROCESS_ROWS_LAYOUTS, default: PROCESS_ROWS_FLAT },
  /** Completion/blocked cue gain; default off to avoid unsolicited interruption (D89). */
  soundCues: { type: "choice", values: SOUND_LEVELS, default: SOUND_LEVEL_OFF },
  /** Background system notifications; the reader grants permission from the settings switch. */
  systemNotifications: { type: "boolean", default: false }
};
var PREF_DEFAULTS = Object.freeze(Object.fromEntries(
  Object.entries(PREFS).map(([key, spec]) => [key, spec.default])
));

// packages/host/src/session-rewind-config.ts
import { pluginPath } from "./paths.js";
function unwrap(value) {
  if (value !== null && typeof value === "object" && typeof value.get === "function") {
    return value.get();
  }
  return value;
}
function configRecord(ctx, config) {
  if (config !== null && config !== void 0 && typeof config === "object") return config;
  const options = ctx.fiber?.entry?.options;
  if (options !== null && options !== void 0 && typeof options === "object") {
    const nested = options.config;
    if (nested !== null && nested !== void 0 && typeof nested === "object") {
      return nested;
    }
  }
  return null;
}
function readField(ctx, config, key) {
  const source = configRecord(ctx, config);
  if (source === null || !(key in source)) return void 0;
  return unwrap(source[key]);
}
function readRewindConfig(ctx, config, fallbackStorage) {
  const defaultStorage = fallbackStorage ?? pluginPath(ctx, "rewind");
  const rawMessageActions = readField(ctx, config, "messageActions");
  const messageActions = typeof rawMessageActions === "boolean" ? rawMessageActions : PREFS.messageActions.default;
  const rawCheckpoints = readField(ctx, config, "rewindCheckpoints");
  const rewindCheckpoints = typeof rawCheckpoints === "boolean" ? rawCheckpoints : PREFS.rewindCheckpoints.default;
  const rawLimit = readField(ctx, config, "rewindStorageLimit");
  const limitValue = typeof rawLimit === "string" ? rawLimit : PREFS.rewindStorageLimit.default;
  const rawDir = readField(ctx, config, "rewindStorageDir");
  const trimmedDir = typeof rawDir === "string" ? rawDir.trim().slice(0, REWIND_STORAGE_DIR_MAX).trim() : "";
  const storageDir = trimmedDir !== "" && isAbsolute(trimmedDir) ? resolve(trimmedDir) : defaultStorage;
  return {
    checkpointsEnabled: messageActions && rewindCheckpoints,
    storageLimitBytes: rewindStorageLimitBytes(limitValue),
    storageDir
  };
}
export {
  readRewindConfig
};
