import { motionEase, motionMs } from '../../shared/motion'
import { animates } from './level'

/** Glide reordered rows from where they stood to where they stand. */
export function slideRows(rows: readonly HTMLElement[], before: ReadonlyMap<HTMLElement, number>) {
  if (!animates()) return
  for (const row of rows) {
    const shift = (before.get(row) ?? 0) - row.getBoundingClientRect().top
    if (shift !== 0) row.animate([{ transform: `translateY(${shift}px)` }, { transform: 'translateY(0)' }], { duration: motionMs('--dsh-claude-duration-enter'), easing: motionEase('--dsh-claude-ease-spring') })
  }
}
