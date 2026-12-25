/**
 * Hovering the middle-left days of the heat grid leaves the panel's own height and scroll height unchanged.
 * This range covers weeks 7–12; the whole grid is still mounted so every box is the full size.
 *
 * @capability heat-grid
 * @features home
 * @risk While the pointer crosses the middle-left days, the panel's own height or scroll height moves, so the card the reader looks at resizes under the pointer.
 */
import { tipHeightSuite } from './tip-height-suite'

tipHeightSuite(7, 13, 'the middle-left days')
