/**
 * Isolated stylesheet mounted inside the level-2 model picker's shadow root.
 * Keeping the search field, caret layer, and full model catalog inside a shadow
 * boundary prevents external document.body MutationObservers from firing on
 * keystrokes or scrolling, and chunks rows in natural flow inside a single
 * local tree so 10,000+ model catalogs keep only the active window materialized.
 */
export const SUB_MENU_SHADOW_CSS = `
:host {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  font-family: var(--dsw-font-family);
  color: var(--dsw-alias-label-primary, #161616);
}
.dsh-claude-model-sub-shell {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  height: 100%;
  gap: 6px;
}
.dsh-claude-model-search {
  flex: none;
  min-width: 0;
  padding: 6px 0 2px;
  box-sizing: border-box;
}
.dsh-claude-model-search-field {
  position: relative;
  height: 28px;
  border: 1px solid var(--dsw-alias-border-l1, #e9e9e9);
  border-radius: 8px;
  background: var(--dsw-specific-input-major, #ffffff);
  color: var(--dsw-alias-label-primary, #161616);
  font-family: var(--dsw-font-family);
  font-size: 13px;
  line-height: 20px;
  overflow: hidden;
  box-sizing: border-box;
  --dsh-claude-clear-glow-opacity: var(--dsh-claude-sub-glow-strength, 0.42);
}
.dsh-claude-model-search-field:focus-within {
  border-color: var(--dsw-alias-brand-primary, #d97757);
}
.dsh-claude-model-search-input {
  display: block;
  width: 100%;
  height: 100%;
  padding: 0 26px 0 8px;
  border: 0;
  outline: none;
  background: transparent;
  color: inherit;
  font: inherit;
  box-sizing: border-box;
}
.dsh-claude-model-search-input[data-dsh-claude-caret] {
  caret-color: transparent;
}
.dsh-claude-model-search-mirror,
.dsh-claude-model-search-placeholder {
  position: absolute;
  inset: 0;
  padding: 0 26px 0 8px;
  display: flex;
  align-items: center;
  overflow: hidden;
  white-space: pre;
  pointer-events: none;
  z-index: 2;
  box-sizing: border-box;
}
.dsh-claude-model-search-mirror {
  opacity: 0;
}
.dsh-claude-model-search-field[data-dsh-claude-field-clearing] .dsh-claude-model-search-mirror {
  opacity: 1;
}
.dsh-claude-model-search-placeholder {
  color: var(--dsw-alias-label-tertiary, #91888a);
}
.dsh-claude-model-search-field[data-dsh-claude-field-filled] .dsh-claude-model-search-placeholder {
  opacity: 0;
}
.dsh-claude-model-search-glow {
  position: absolute;
  inset: 0;
  opacity: 0;
  pointer-events: none;
  z-index: 3;
  mix-blend-mode: var(--dsh-claude-sub-glow-blend, multiply);
}
.dsh-claude-model-search-travel {
  display: block;
  white-space: pre;
}
.dsh-claude-model-search-clear {
  position: absolute;
  top: 50%;
  right: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  margin-top: -10px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary, #91888a);
  cursor: pointer;
  visibility: hidden;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--dsh-claude-duration-feedback) var(--dsh-claude-ease-standard), visibility 0s linear var(--dsh-claude-duration-feedback);
  z-index: 4;
}
.dsh-claude-model-search-field[data-dsh-claude-field-filled] .dsh-claude-model-search-clear {
  visibility: visible;
  opacity: 1;
  pointer-events: auto;
  transition: opacity var(--dsh-claude-duration-feedback) var(--dsh-claude-ease-standard), visibility 0s;
}
.dsh-claude-model-search-clear:hover {
  color: var(--dsw-alias-label-secondary, #70686a);
  background: var(--dsh-claude-hover-bg, rgba(0, 0, 0, 0.06));
}
.dsh-claude-model-search-clear svg {
  display: block;
}
[data-dsh-claude-caret-layer] {
  position: absolute;
  top: 0;
  left: 0;
  box-sizing: content-box;
  width: 2px;
  margin: 0;
  padding: 0;
  border: 0;
  visibility: hidden;
  pointer-events: none;
  background: var(--dsh-claude-caret-color, var(--dsw-alias-state-business-primary, currentColor));
  transition: transform var(--dsh-claude-duration-instant) var(--dsh-claude-ease-standard);
  will-change: transform;
  animation: dsh-claude-caret-blink var(--dsh-claude-period-blink) step-end infinite var(--dsh-claude-loop-play-state, running);
  z-index: 5;
}
[data-dsh-claude-caret-layer][data-dsh-claude-caret-visible] {
  visibility: visible;
}
@keyframes dsh-claude-caret-blink {
  50% { opacity: 0; }
}
.dsh-claude-model-sub-shell[data-reduced] [data-dsh-claude-caret-layer] {
  transition: none;
  animation: none;
}
.dsh-claude-model-sub-shell[data-reduced] .dsh-claude-model-search-glow {
  opacity: 0;
}
.dsh-claude-popover-body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.dsh-claude-model-sub-body {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  contain: layout style;
  scrollbar-width: thin;
  scrollbar-color: var(--dsh-claude-scrollbar, rgba(128, 128, 128, 0.35)) transparent;
}
.dsh-claude-model-sub-body::-webkit-scrollbar {
  width: var(--dsh-scrollbar-width, 8px);
  height: var(--dsh-scrollbar-width, 8px);
}
.dsh-claude-model-sub-body::-webkit-scrollbar-track {
  background: transparent;
}
.dsh-claude-model-sub-body::-webkit-scrollbar-thumb {
  background: var(--dsh-claude-scrollbar, rgba(128, 128, 128, 0.32));
  border-radius: 9999px;
  border: 2px solid transparent;
  background-clip: padding-box;
}
.dsh-claude-model-sub-body::-webkit-scrollbar-thumb:hover {
  background: var(--dsh-claude-scrollbar-hover, rgba(128, 128, 128, 0.52));
  background-clip: padding-box;
}
.dsh-claude-model-sub-body::-webkit-scrollbar-button {
  display: none;
  width: 0;
  height: 0;
}
.dsh-claude-popover-status {
  color: var(--dsw-alias-label-tertiary, #91888a);
  font-size: 12px;
  line-height: 20px;
  padding: 4px 8px;
}
.dsh-claude-popover-status[hidden] {
  display: none;
}
.dsh-claude-model-group-section {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  contain: layout style;
}
.dsh-claude-model-group-section[hidden] {
  display: none;
}
.dsh-claude-model-group-section + .dsh-claude-model-group-section {
  margin-top: 12px;
}
.dsh-claude-model-rule {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  padding: 4px 4px 3px;
  flex: none;
  background: var(--dsh-claude-sub-bg, var(--dsw-alias-bg-overlay, #ffffff));
}
.dsh-claude-model-rule::after {
  content: "";
  flex: 1;
  height: 0;
  border-top: 0.5px solid var(--dsh-claude-divider, var(--dsw-alias-border-l2, #dedede));
}
.dsh-claude-model-rule-name {
  flex: none;
  font-size: 11px;
  line-height: 14px;
  color: var(--dsh-claude-sub-rule-ink, var(--dsw-alias-label-secondary, #70686a));
  letter-spacing: 0.02em;
}
.dsh-claude-model-group-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  color: var(--dsh-claude-sub-rule-ink, var(--dsw-alias-label-secondary, #70686a));
  font: inherit;
  cursor: pointer;
}
.dsh-claude-model-group-caret {
  display: inline-flex;
  align-items: center;
  color: inherit;
  opacity: 0;
  pointer-events: none;
  transition:
    transform var(--dsh-claude-timing-feedback),
    opacity var(--dsh-claude-duration-feedback) var(--dsh-claude-ease-standard);
}
.dsh-claude-model-group-section:hover .dsh-claude-model-group-caret,
.dsh-claude-model-group-section:focus-within .dsh-claude-model-group-caret {
  opacity: 1;
  pointer-events: auto;
}
.dsh-claude-model-group-toggle[aria-expanded="false"] .dsh-claude-model-group-caret {
  transform: rotate(-90deg);
}
.dsh-claude-model-group-models[hidden] {
  display: none;
}
.dsh-claude-model-chunk {
  display: flex;
  flex-direction: column;
  min-width: 0;
  contain: layout style;
}
.dsh-claude-popover-item,
.dsh-claude-model-option {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  width: 100%;
  min-height: 27px;
  padding: 4px 7px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-primary, #161616);
  font-family: var(--dsw-font-family);
  font-size: 13px;
  font-weight: 400;
  text-align: left;
  cursor: pointer;
  box-sizing: border-box;
  flex: none;
  transition:
    background-color var(--dsh-claude-timing-feedback),
    transform var(--dsh-claude-timing-feedback);
}
.dsh-claude-model-option[hidden] {
  display: none;
}
.dsh-claude-model-option:hover,
.dsh-claude-model-option[data-active="true"] {
  background: var(--dsh-claude-hover-bg, rgba(0, 0, 0, 0.08));
}
.dsh-claude-model-option:active {
  transform: scale(0.992);
}
.dsh-claude-model-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}
.dsh-claude-model-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.dsh-claude-model-name {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  line-height: 16px;
  white-space: normal;
  overflow-wrap: anywhere;
}
.dsh-claude-model-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
  line-height: 16px;
}
.dsh-claude-model-tag {
  flex: none;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--dsw-alias-interactive-bg-hover-solid);
  color: var(--dsw-alias-label-secondary);
  font-family: var(--dsw-font-family);
  font-size: 10px;
  font-weight: 500;
  line-height: 16px;
}
.dsh-claude-model-option[data-brand='claude'] .dsh-claude-model-name {
  font-family: var(--dsh-claude-font-brand);
}
.dsh-claude-model-combine {
  display: inline-block;
  height: 0.72em;
  margin-right: 0.25em;
  vertical-align: baseline;
}
.dsh-claude-model-combine[data-after-head] {
  margin-left: 0.25em;
}
@supports (height: 1cap) {
  .dsh-claude-model-combine {
    height: 1cap;
  }
}
.dsh-claude-model-combine svg {
  display: block;
  height: 100%;
  width: auto;
  overflow: visible;
}
.dsh-claude-model-combine .dsh-combine-mark-color:not(.dsh-combine-mark-mono) {
  display: var(--dsh-claude-sub-color-mark, none);
}
.dsh-claude-model-combine .dsh-combine-mark-mono:not(.dsh-combine-mark-color) {
  display: var(--dsh-claude-sub-mono-mark, block);
}
.dsh-claude-model-combine-alt {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.dsh-claude-popover-check {
  flex: none;
  display: inline-flex;
  align-items: center;
  color: var(--dsw-alias-brand-primary, #d97757);
}
.dsh-claude-popover-check[hidden] {
  display: none;
}
.dsh-claude-peakrate {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px 1px 5px;
  border-radius: 999px;
  background: var(--dsh-claude-hover-bg);
  color: var(--dsw-alias-label-secondary, #70686a);
  font-size: 11px;
  line-height: 15px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dsh-claude-peakrate[data-period='peak'] {
  color: var(--dsh-claude-meter-peak);
}
.dsh-claude-peakrate[data-period='offPeak'],
.dsh-claude-peakrate[data-period='campaign'] {
  color: var(--dsh-claude-meter-valley);
}
.dsh-claude-peakrate-icon {
  display: inline-flex;
  align-items: center;
}
.dsh-claude-peakrate-value {
  font-weight: 600;
  letter-spacing: 0.01em;
}
.dsh-claude-peakrate-countdown {
  color: var(--dsw-alias-label-tertiary, #91888a);
  font-weight: 400;
}
@keyframes dsh-claude-model-list-enter {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
@keyframes dsh-claude-model-group-reveal {
  from {
    opacity: 0;
    transform: translateY(-3px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
.dsh-claude-model-sub-shell:not([data-reduced]) .dsh-claude-model-sub-body[data-entering="true"] {
  animation: dsh-claude-model-list-enter var(--dsh-claude-duration-reveal) var(--dsh-claude-ease-settle);
}
.dsh-claude-model-sub-shell:not([data-reduced]) .dsh-claude-model-group-models[data-expanding="true"] {
  animation: dsh-claude-model-group-reveal var(--dsh-claude-duration-move) var(--dsh-claude-ease-settle);
}
`
