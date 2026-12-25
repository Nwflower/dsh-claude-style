/**
 * Model name round trips keep their release tag and one-line height; a short
 * model name takes its own width beside a right-hand control.
 *
 * @capability composer-crowding
 * @features composer, model, effort
 * @risk Swapping the model name leaves the label wrapped at the old height, loses
 * the release tag, changes its identity, or a short name fails to take its own width.
 */
import { namesLayoutSuite } from './layout-suite'

namesLayoutSuite()
