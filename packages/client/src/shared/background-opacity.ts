import { BACKGROUND_OPACITY_ATTR, BACKGROUND_OPACITY_MAX, BACKGROUND_OPACITY_MIN, BACKGROUND_OPACITY_VAR } from '../constants'
import { clampedPercentFactor, projectPercentAttribute } from './percent-projection'

/** The body attribute is projected into the canvas custom property; the opaque default writes neither. */
export const backgroundOpacityOf = (stored: string) => clampedPercentFactor(stored, BACKGROUND_OPACITY_MIN, BACKGROUND_OPACITY_MAX, false)

/** The stored percentage as the row's box shows it: a whole number inside the row's range. */
export const backgroundOpacityPercent = (stored: string) => Math.round(backgroundOpacityOf(stored) * 100)

/** Call after the mirror writes the attribute; factor one restores stylesheet fallbacks. */
export const projectBackgroundOpacity = () => projectPercentAttribute(BACKGROUND_OPACITY_ATTR, BACKGROUND_OPACITY_VAR, backgroundOpacityOf)
