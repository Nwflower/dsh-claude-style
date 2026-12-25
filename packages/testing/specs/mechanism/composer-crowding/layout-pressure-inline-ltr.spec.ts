/**
 * The inline composer in left-to-right flow keeps its slot children through
 * 100/160/240px pressure and restores its layout afterwards.
 *
 * @capability composer-crowding
 * @features composer, model, effort
 * @risk In the inline left-to-right composer, pressure pushes controls outside the
 * card or shrinks the model name to its release tag, and restoring leaves stale widths.
 */
import { pressureLayoutSuite } from './layout-suite'

pressureLayoutSuite('inline', 'ltr')
