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
import { expect, test, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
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
function source(effective: string, defaultEffort?: string) {
  return {
    reasoning: { defaultEffort, efforts: [{ id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'high', name: 'High' }] },
    effective,
    label: effective[0].toUpperCase() + effective.slice(1),
  }
}

/** Mount the slider into a fresh caller card and keep the handles the caller would hold. */
function mount(effective: string, onPick: (levelId: string | undefined) => void = () => {}, disabled = false) {
  const card = callerCard()
  let state = source(effective, 'medium')
  let drive: Drive | null = null
  const stop = mountEffortCard({
    card,
    disabled,
    read: () => state,
    onPick,
    onReady: (handles) => { drive = handles },
  })
  stops.push(stop)
  return {
    card,
    stop,
    track: () => card.querySelector(TRACK) as HTMLElement,
    showDefault() {
      state.reasoning.defaultEffort = undefined
      drive?.update()
      return card.querySelector<HTMLButtonElement>('button[aria-pressed]')!
    },
    setEffective(next: string) { state = source(next, state.reasoning.defaultEffort) },
    update() { drive?.update() },
  }
}

test('mounting appends the slider into the card and paints the level the caller reads', () => {
  const m = mount('medium')
  const slider = m.card.querySelector(SLIDER)
  expect(slider).not.toBeNull()
  expect(slider?.parentElement).toBe(m.card)
  const track = m.track()
  expect(track.getAttribute('aria-valuetext')).toBe('Medium')
  expect(track.getAttribute('aria-label')).toBeTruthy()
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

function interactiveCard(disabled = false) {
  const picks: (string | undefined)[] = []
  const m = mount('low', id => picks.push(id), disabled)
  const track = m.track()
  track.style.cssText = 'width:240px;height:24px'
  const knob = track.querySelector<HTMLElement>(surfaceSelector('effort.knob'))!
  knob.style.width = '16px'
  const send = (type: string, pointerId: number, clientX = track.getBoundingClientRect().right) => {
    track.dispatchEvent(new PointerEvent(type, { pointerId, clientX, bubbles: true, cancelable: true }))
  }
  return { m, track, knob, picks, send }
}

test('cancelling a drag drops its queued move and restores the selected stop', async () => {
  const { track, knob, send, picks } = interactiveCard()
  const initial = knob.style.translate
  let preview = ''
  track.addEventListener('pointerdown', event => {
    preview = knob.style.translate
    send('pointermove', event.pointerId)
    send('pointercancel', event.pointerId)
  }, { once: true })
  await userEvent.click(track)
  expect(preview).not.toBe(initial)
  expect(picks).toEqual([])
  expect(knob.style.translate).toBe(initial)
  expect(track.getAttribute('aria-valuetext')).toBe('Low')
})

test('only the pointer that pressed the track may move or release it', async () => {
  const { track, send, picks } = interactiveCard()
  let earlyPicks = -1
  track.addEventListener('pointerdown', event => {
    const other = event.pointerId + 1
    send('pointerdown', other)
    send('pointermove', other)
    send('pointerup', other)
    send('pointercancel', other)
    earlyPicks = picks.length
  }, { once: true })
  await userEvent.click(track)
  expect(earlyPicks).toBe(0)
  expect(picks).toEqual(['medium'])
})

test('a disabled external slider stays disabled across updates and ignores input', () => {
  const { m, track, send, picks } = interactiveCard(true)
  m.update()
  expect(track.getAttribute('aria-disabled')).toBe('true')
  const reset = m.showDefault()
  expect(reset.disabled).toBe(true)
  reset.click()
  track.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }))
  send('pointerdown', 1)
  send('pointerup', 1)
  expect(picks).toEqual([])
  expect(track.getAttribute('aria-valuetext')).toBe('Low')
})

test.each(['high', undefined])('an unconfirmed pick of %s returns to the latest host level without a further refresh', id => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  stops.push(() => vi.useRealTimers())
  const picks: (string | undefined)[] = []
  const m = mount('low', value => picks.push(value))
  const track = m.track()
  const reset = m.showDefault()
  if (id === undefined) reset.click()
  else track.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }))
  m.setEffective('medium')
  m.update()
  if (id === undefined) expect(reset.getAttribute('aria-pressed')).toBe('true')
  else expect(track.getAttribute('aria-valuetext')).toBe('High')
  vi.advanceTimersByTime(12000)
  expect(track.getAttribute('aria-valuetext')).toBe('Medium')
  expect(picks).toEqual([id])
})

test('teardown takes the slider out of the card and disposes it', () => {
  const m = mount('medium')
  const slider = m.card.querySelector(SLIDER)
  expect(slider).not.toBeNull()
  m.stop()
  expect(m.card.querySelector(SLIDER)).toBeNull()
  expect(slider?.isConnected).toBe(false)
  expect(() => m.stop()).not.toThrow()
})
