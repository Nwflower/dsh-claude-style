/**
 * The inline composer in right-to-left flow keeps its slot children through
 * 100/160/240px pressure and restores its layout afterwards.
 *
 * @capability composer-crowding
 * @features composer, model, effort
 * @risk In the inline right-to-left composer, pressure pushes controls outside the
 * card or shrinks the model name to its release tag, and restoring leaves stale widths.
 */
import { pressureLayoutSuite } from './layout-suite'

pressureLayoutSuite('inline', 'rtl')
