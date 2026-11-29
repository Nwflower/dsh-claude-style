/**
 * An external control mounts the skin's own reasoning-effort slider into
 * another plugin's card and drives it from that plugin's state: the mount
 * appends the slider and paints the level the caller reads, the caller's drive
 * handles repaint it, a keyboard commit sends the level id back, and teardown
 * takes the element out and disposes the slider.
 *
 * @capability effort-card
 * @features effort
 * @risk A consumer plugin mounts the slider and it reaches into the composer, paints the wrong level, sends no pick back, or keeps its frame and listener waits alive after the card is dropped.
 */
import { expect, test } from 'vitest'
import { mountEffortCard } from '@dsh-claude-style/client/mechanisms'
import { surfaceSelector } from '../../fixtures/surface'
import { moduleStops } from '../../fixtures/module-stops'

const stops = moduleStops()
/** The slider root's address, read from the surface table rather than spelled (D92). */
const SLIDER = surfaceSelector('effort.card')
/** The track: the element carrying the slider role, a plain ARIA mark. */
const TRACK = '[role="slider"]'

/** The drive handles the module hands back, kept structural so the spec names no skin type. */
type Drive = { update(): void; wake(): void; measure(): void }

/** A caller's card, already in the document at zero width, so the unstyled slider measures nothing. */
function callerCard() {
  const card = document.createElement('div')
  card.style.cssText = 'width:0;height:0'
  document.body.appendChild(card)
  return card
}

/** The catalog descriptor the caller's state reports: three named levels, one in force. */
function source(effective: string) {
  return {
    reasoning: { defaultEffort: 'medium', efforts: [{ id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'high', name: 'High' }] },
    effective,
    label: effective[0].toUpperCase() + effective.slice(1),
  }
}

/** Mount the slider into a fresh caller card and keep the handles the caller would hold. */
function mount(effective: string, onPick: (levelId: string | undefined) => void = () => {}) {
  const card = callerCard()
  let state = source(effective)
  let drive: Drive | null = null
  const stop = mountEffortCard({
    card,
    read: () => state,
    onPick,
    onReady: (handles) => { drive = handles },
  })
  stops.push(stop)
  return {
    card,
    stop,
    track: () => card.querySelector(TRACK) as HTMLElement,
    setEffective(next: string) { state = source(next) },
    update() { drive?.update() },
  }
}

test('mounting appends the slider into the card and paints the level the caller reads', () => {
  const m = mount('medium')
  const slider = m.card.querySelector(SLIDER)
  expect(slider).not.toBeNull()
  expect(slider?.parentElement).toBe(m.card)
  const track = m.track()
  // The level name paints from the effective level; the label is the control's own.
  expect(track.getAttribute('aria-valuetext')).toBe('Medium')
  expect(track.getAttribute('aria-label')).toBeTruthy()
  // The caller's drive handles repaint the slider from a changed read.
  m.setEffective('low')
  m.update()
  expect(track.getAttribute('aria-valuetext')).toBe('Low')
})

test('a keyboard commit at the track end sends the last level id to the caller', () => {
  const picked: (string | undefined)[] = []
  const m = mount('low', (levelId) => { picked.push(levelId) })
  const track = m.track()
  track.focus()
  track.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }))
  expect(picked).toEqual(['high'])
})

test('teardown takes the slider out of the card and disposes it', () => {
  const m = mount('medium')
  const slider = m.card.querySelector(SLIDER)
  expect(slider).not.toBeNull()
  m.stop()
  expect(m.card.querySelector(SLIDER)).toBeNull()
  expect(slider?.isConnected).toBe(false)
  // Idempotent: a second teardown is a no-op, not a double dispose.
  expect(() => m.stop()).not.toThrow()
})
