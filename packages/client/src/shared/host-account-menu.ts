import { SETTINGS_BUTTON_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { findFootArea, findHostMenuOf } from '@dsh-claude-style/engine/host'
import { hasSkinClass } from '@dsh-claude-style/engine/dom'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { waitForDom } from './wait-for-dom'

const SETTINGS_WAIT_MS = 800

/**
 * The host's account trigger, its settings entry, and its open account menu.
 *
 * The account surface (account/surface.ts) injects the skin's rows into the
 * menu while it is open. The trigger serves as both the entry on a host that
 * has one and the "is there an account area?" probe.
 */
export function createHostAccountMenu(options: { close(): void }) {
  let cancelDrive: (() => void) | null = null
  let hiddenMenu: HTMLElement | null = null
  let previousVisibility = ''

  /** A click the host's React handlers actually see (pointerdown + click). */
  function realClick(el: HTMLElement, rect = el.getBoundingClientRect()) {
    const init = {
      bubbles: true, cancelable: true, composed: true, button: 0, buttons: 1,
      clientX: Math.round(rect.left + rect.width / 2),
      clientY: Math.round(rect.top + rect.height / 2)
    }
    el.dispatchEvent(new PointerEvent('pointerdown', init))
    el.dispatchEvent(new MouseEvent('mousedown', init))
    el.dispatchEvent(new PointerEvent('pointerup', init))
    el.dispatchEvent(new MouseEvent('mouseup', init))
    el.click()
  }

  /**
   * The host's account trigger: the menu anchor the host itself marks with
   * the sign-in state (`data-signed-out`). No other element carries that
   * mark, so no label text is read. The footer scope comes first — that is
   * where the account row lives — and the document is the fallback for a
   * host that seats it elsewhere.
   *
   * No structural fallback beyond the mark: "the first anchor in the footer
   * that the skin does not own" matches the open-in-app menu instead, filling
   * the drawer with Cursor / VS Code / … Returning null leaves the surface to
   * build its own rows.
   */
  function hostAccountTrigger() {
    const foot = findFootArea()
    const scopes: (ParentNode | null)[] = [foot, document]
    for (const scope of scopes) {
      if (scope === null) continue
      const el = scope.querySelector<HTMLElement>('[aria-haspopup="menu"][data-signed-out]')
      if (el !== null && !hasSkinClass(el)) return el
    }
    return null
  }

  /**
   * The host's settings button, a dialog trigger in the footer, or null. The
   * desktop has none: its account menu took that slot and carries 设置
   * itself, and "any button that is not a menu anchor" there is the update
   * pill beside it — the settings row read "Retry update" and clicked it. The
   * account trigger matches the settings area's own shape, so it is turned
   * away here: pressing it opens that menu, never the dialog.
   */
  function hostSettingsTrigger() {
    const foot = findFootArea()
    if (foot === null) return null
    const trigger = foot.querySelector<HTMLElement>(SETTINGS_BUTTON_SELECTOR)
    return trigger !== null && trigger === hostAccountTrigger() ? null : trigger
  }

  /**
   * The host's open account menu, or null while it is closed.
   *
   * Identified through the trigger, never through the menu's text: the
   * account trigger reports `aria-expanded` while its menu is up, and the
   * card is the one the host anchored to that trigger (findHostMenuOf). Other
   * host menus can stand in the document at the same time, so the first menu
   * in the document is not the account menu; the hover keep-alive, the row
   * injection and the Escape that closes the menu all act on this card.
   */
  function findAccountMenu(trigger = hostAccountTrigger()) {
    if (trigger === null || trigger.getAttribute('aria-expanded') !== 'true') return null
    return findHostMenuOf(trigger)
  }

  /**
   * The settings row of an open account menu: the only row the host marks
   * with its keyboard shortcut. The visible label follows the interface
   * language; `aria-keyshortcuts` does not.
   */
  function settingsRowOf(menu: Element) {
    return menu.querySelector<HTMLElement>('[role="menuitem"][aria-keyshortcuts]')
  }

  /**
   * The menu's list element — the host's own keyboard walk and the skin's
   * injected rows both live inside it — or null when the host's list markup
   * differs from the one this skin was built against.
   */
  function menuViewport(menu: Element) {
    return menu.querySelector('[role="presentation"]')
  }

  /**
   * Open the host's settings: its settings button where it has one, or else
   * the settings row of its account menu — the desktop, where that menu is
   * the settings launcher. The row is found by the shortcut mark the host
   * puts on it, never by its label, which follows the interface language.
   * The drive is hidden in place while it runs: the menu is a means to the
   * dialog, never the answer.
   */
  function openHostSettings() {
    if (cancelDrive !== null) return
    options.close()
    const trigger = hostSettingsTrigger()
    if (trigger !== null) {
      trigger.click()
      return
    }
    const account = hostAccountTrigger()
    if (account === null) return
    cancelDrive = waitForDom({
      timeoutMs: SETTINGS_WAIT_MS,
      attributeFilter: ['aria-expanded', 'aria-keyshortcuts', 'role', 'style'],
      beforePaint: true,
      read() {
        const menu = findAccountMenu(account)
        if (menu !== hiddenMenu) {
          restoreMenu()
          if (menu !== null) {
            hiddenMenu = menu
            previousVisibility = menu.style.visibility
            menu.style.visibility = 'hidden'
          }
        }
        return menu === null ? null : settingsRowOf(menu)
      },
      ready(row) {
        // D40: hide even a partial portal before paint. Read pointer coordinates
        // only in the frame pipeline, once the shortcut row has mounted.
        let rect: DOMRect | undefined
        cancelDrive = requestFrame({
          read() { rect = row.getBoundingClientRect() },
          write() {
            try {
              if (row.isConnected && rect !== undefined) realClick(row, rect)
            } finally {
              stopSettingsDrive()
            }
          },
        })
      },
      onTimeout() {
        stopSettingsDrive()
        // A pointerdown outside the card could dismiss it before click toggles it.
        if (findAccountMenu(account) !== null) account.click()
      },
    })
    realClick(account)
  }

  function restoreMenu() {
    if (hiddenMenu !== null) hiddenMenu.style.visibility = previousVisibility
    hiddenMenu = null
  }

  function stopSettingsDrive() {
    cancelDrive?.()
    cancelDrive = null
    restoreMenu()
  }

  /**
   * Open the host's account menu for the hover preference. The trigger opens
   * on its own onClick, so one click is the whole press: the extra
   * pointerdown/mouseup pair realClick adds reaches any host handler that
   * acts on a press, and the click that follows then toggles the just-opened
   * menu shut.
   */
  function openAccountMenu() {
    const trigger = hostAccountTrigger()
    if (trigger === null) return
    trigger.click()
  }

  return {
    trigger: hostAccountTrigger,
    settingsTrigger: hostSettingsTrigger,
    findMenu: findAccountMenu,
    menuViewport,
    openMenu: openAccountMenu,
    openSettings: openHostSettings,
    stopSettingsDrive
  }
}

/** The host account menu accessors (createHostAccountMenu). */
export type HostAccountMenu = ReturnType<typeof createHostAccountMenu>
