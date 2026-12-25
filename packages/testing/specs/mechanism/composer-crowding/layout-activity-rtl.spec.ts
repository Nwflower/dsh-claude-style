/**
 * An active right-to-left composer with its microphone visible settles and
 * restores after pressure, including the selector fallback without CSS Typed OM.
 *
 * @capability composer-crowding
 * @features composer, model, effort
 * @risk The microphone button covers the row or fails to restore the RTL composer;
 * the CSS Typed OM fallback counts the auto margin twice and drifts the controls.
 */
import { activityLayoutSuite } from './layout-suite'

activityLayoutSuite('rtl')
