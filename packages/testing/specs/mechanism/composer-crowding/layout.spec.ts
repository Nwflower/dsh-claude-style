/**
 * At 480px and 150% RTL the actual label, High and original handlers stay in place
 * through the activity and sync round trips; a foreign right-slot root keeps its
 * contents anchor while pressure changes.
 *
 * @capability composer-crowding
 * @features composer, model, effort
 * @risk The model label or the High control drops out, the primary button loses
 * its handlers, or a foreign right-slot root leaves its contents anchor when pressure changes.
 */
import { staticLayoutSuite } from './layout-suite'

staticLayoutSuite()
