import { LIVELINESS_CALM, LIVELINESS_PARTY } from '../../constants'
import { motionReduced, readPrefs } from '../../core/prefs'

/** Whether decorative motion runs: never under reduced motion, never at Calm. */
export function animates() {
  return !motionReduced() && readPrefs().liveliness !== LIVELINESS_CALM
}

export function partying() {
  return animates() && readPrefs().liveliness === LIVELINESS_PARTY
}
