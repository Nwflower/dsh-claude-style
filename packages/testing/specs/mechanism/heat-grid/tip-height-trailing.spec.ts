/**
 * Hovering the trailing days of the heat grid leaves the panel's own height and scroll height unchanged.
 * This range covers weeks 20–25; the whole grid is still mounted so every box is the full size.
 *
 * @capability heat-grid
 * @features home
 * @risk While the pointer crosses the trailing days, the panel's own height or scroll height moves, so the card the reader looks at resizes under the pointer.
 */
import { tipHeightSuite } from './tip-height-suite'

tipHeightSuite(20, 26, 'the trailing days')
