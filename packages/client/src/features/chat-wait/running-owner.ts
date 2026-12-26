const VISIBILITY = { checkOpacity: true, checkVisibilityCSS: true }

/** A sibling owns the wording only when it replaces externally hidden host words. */
export function foreignRunningLineOwns(words: HTMLElement, ownLine: HTMLElement | undefined, wordsAttribute: string) {
  const siblings = words.parentElement?.children
  if (siblings === undefined) return false
  const replacement = [...siblings].some(element =>
    element !== words && element !== ownLine && element instanceof HTMLElement &&
    element.getAttribute('aria-hidden') !== 'true' && element.textContent.trim() !== '' &&
    element.checkVisibility(VISIBILITY) &&
    element.innerText.trim() !== '',
  )
  if (!replacement) return false
  if (!words.hasAttribute(wordsAttribute)) return !words.checkVisibility(VISIBILITY)
  // D74: computed display:none cannot identify which stylesheet hid the words.
  // Only a readable replacement warrants probing the live cascade without our
  // rule. Restore the marker synchronously, even if the visibility read fails.
  words.removeAttribute(wordsAttribute)
  try {
    return !words.checkVisibility(VISIBILITY)
  } finally {
    words.setAttribute(wordsAttribute, '')
  }
}
