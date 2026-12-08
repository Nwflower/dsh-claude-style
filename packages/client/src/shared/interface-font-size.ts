import { INTERFACE_FONT_SIZE_ATTR, INTERFACE_FONT_SIZE_MAX, INTERFACE_FONT_SIZE_MIN, INTERFACE_FONT_SIZE_VAR } from '../constants'
import { clampedPercentFactor, projectPercentAttribute } from './percent-projection'

/** The ordinary interface text's scale, clamped to the setting's range. */
export const interfaceFontSizeOf = (stored: string) => clampedPercentFactor(stored, INTERFACE_FONT_SIZE_MIN, INTERFACE_FONT_SIZE_MAX, true)

/** The stored percentage as the settings control shows it. */
export const interfaceFontSizePercent = (stored: string) => Math.round(interfaceFontSizeOf(stored) * 100)

/** Project the preference mirror into the custom property ordinary interface text reads. */
export const projectInterfaceFontSize = () => projectPercentAttribute(INTERFACE_FONT_SIZE_ATTR, INTERFACE_FONT_SIZE_VAR, interfaceFontSizeOf)
