import { SESSION_ROW_KEY_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { motionReduced } from '../../core/prefs'
import { motionEase, motionMs } from '../../shared/motion'
import { inPagePixels } from '../../shared/page-zoom'
import { QUIET_ATTR } from '../../constants'

interface SeatSnapshot {
  element: HTMLElement
  rect: DOMRect
}

/** A single date-view transition; the snapshot lives only between its read and write phases. */
export function createSessionRerank() {
  /** 按界面：会话 id 到旧位置，跨宿主重建保持身份，排版后立即清空。 */
  let first = new Map<string, SeatSnapshot>()
  let firstExtras: SeatSnapshot[] = []
  /** 按代：本功能安装期间启动的动画，结束、取消或拆卸时移除。 */
  const running = new Set<Animation>()
  const ghosts = new Map<Animation, HTMLElement>()

  function cancelRunning() {
    for (const animation of running) animation.cancel()
    running.clear()
    for (const ghost of ghosts.values()) ghost.remove()
    ghosts.clear()
  }

  /** Read the visible seats before any feature writes in this frame (D40). */
  function measure(rows: readonly HTMLElement[], extras: readonly HTMLElement[] = []) {
    const next = new Map<string, SeatSnapshot>()
    const nextExtras: SeatSnapshot[] = []
    if (!motionReduced()) {
      for (const row of rows) {
        const box = row.parentElement
        const key = row.getAttribute(SESSION_ROW_KEY_ATTRIBUTE)
        if (box === null || key === null || next.has(key)) continue
        const rect = box.getBoundingClientRect()
        if (rect.width > 0 && rect.height > 0) next.set(key, { element: box, rect })
      }
      for (const element of extras) {
        const rect = element.getBoundingClientRect()
        if (rect.width > 0 && rect.height > 0) nextExtras.push({ element, rect })
      }
    }
    // Read the old animation's current visual position before cancelling it.
    cancelRunning()
    first = next
    firstExtras = nextExtras
  }

  /** Measure all final boxes before starting any compositor-only transform animation. */
  function play(rows: readonly HTMLElement[], extras: readonly HTMLElement[] = []) {
    const movements: { element: HTMLElement, deltaY: number }[] = []
    const entering = extras.map(element => element)
    const currentKeys = new Set<string>()
    const started: Animation[] = []
    for (const row of rows) {
      const key = row.getAttribute(SESSION_ROW_KEY_ATTRIBUTE)
      const previous = key === null ? undefined : first.get(key)
      const element = row.parentElement
      if (key !== null) currentKeys.add(key)
      if (element === null) continue
      if (previous === undefined) {
        entering.push(element)
        continue
      }
      const deltaY = inPagePixels(previous.rect.top - element.getBoundingClientRect().top)
      if (Math.abs(deltaY) >= 1) movements.push({ element, deltaY })
    }
    const leaving = [...first.entries()].filter(([key]) => !currentKeys.has(key)).map(([, snapshot]) => snapshot)
    leaving.push(...firstExtras)
    first.clear()
    firstExtras = []
    if (motionReduced()) return started

    const timing = {
      duration: motionMs('--dsh-claude-duration-move'),
      easing: motionEase('--dsh-claude-ease-settle'),
      fill: 'backwards' as const,
    }
    function start(element: HTMLElement, frames: Keyframe[], ghost?: HTMLElement) {
      const animation = element.animate(frames, timing)
      running.add(animation)
      started.push(animation)
      if (ghost !== undefined) ghosts.set(animation, ghost)
      animation.onfinish = () => {
        running.delete(animation)
        ghosts.get(animation)?.remove()
        ghosts.delete(animation)
      }
    }
    for (const { element, deltaY } of movements) {
      start(element, [{ transform: `translateY(${deltaY}px)` }, { transform: 'translateY(0px)' }])
    }
    for (const element of entering) start(element, [{ opacity: 0 }, { opacity: 1 }])
    for (const snapshot of leaving) {
      const ghost = snapshot.element.cloneNode(true) as HTMLElement
      const pending = [ghost]
      for (let element = pending.pop(); element !== undefined; element = pending.pop()) {
        element.removeAttribute('id')
        element.removeAttribute(SESSION_ROW_KEY_ATTRIBUTE)
        for (const child of element.children) if (child instanceof HTMLElement) pending.push(child)
      }
      ghost.setAttribute(QUIET_ATTR, '')
      ghost.setAttribute('aria-hidden', 'true')
      ghost.inert = true
      ghost.classList.add('dsh-claude-date-rerank-ghost')
      Object.assign(ghost.style, {
        position: 'fixed',
        left: inPagePixels(snapshot.rect.left) + 'px',
        top: inPagePixels(snapshot.rect.top) + 'px',
        width: inPagePixels(snapshot.rect.width) + 'px',
        height: inPagePixels(snapshot.rect.height) + 'px',
        boxSizing: 'border-box',
        margin: '0',
        overflow: 'hidden',
        pointerEvents: 'none',
        transform: 'none',
      })
      document.body.appendChild(ghost)
      start(ghost, [{ opacity: 1 }, { opacity: 0 }], ghost)
    }
    return started
  }

  function cancel() {
    first.clear()
    firstExtras = []
    cancelRunning()
  }

  /** The scheduler reports the resolved preference here, including a mid-animation change (D40). */
  function syncMotion() {
    if (motionReduced()) cancel()
  }

  return { measure, play, cancel, syncMotion }
}
