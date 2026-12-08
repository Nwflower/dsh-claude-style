#!/usr/bin/env node
/**
 * Enter skin settings through the host shortcut. The shell can offer its
 * account menu or open the settings dialog directly (D92).
 */
import { bound } from '../bounds.mjs'

const SETTINGS_PAGE = '.dsh-claude-settings'
const SETTINGS_WAIT_MS = bound('settingsRouteDialogWaitMs')

async function openSkinSettings(page) {
  const settings = page.locator(SETTINGS_PAGE)
  if (await settings.isVisible()) return
  const dialog = page.getByRole('dialog')
  const name = { name: 'Claude Style', exact: true }
  const entry = dialog.getByRole('button', name).or(dialog.getByRole('tab', name)).or(dialog.getByRole('link', name))
  const menuItem = page.getByRole('menu').getByRole('menuitem')
  // The host marks the account menu's Settings entry with its effective shortcut.
  const launcher = menuItem.and(page.locator('[aria-keyshortcuts]'))
    .or(menuItem.filter({ hasText: /^(Settings|设置)$/ }))
  const answer = entry.or(launcher).or(settings).filter({ visible: true }).first()
  // On a cold page the shortcut listener may not be registered yet. Retry only
  // while the shell has offered no visible route to the settings page.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (await answer.isVisible()) break
    await page.keyboard.press('Control+Alt+Comma')
    try {
      await answer.waitFor({ timeout: Math.min(8000, SETTINGS_WAIT_MS) })
      break
    } catch (error) {
      if (error.name !== 'TimeoutError' || attempt === 2) throw error
    }
  }
  if (!await entry.isVisible() && !await settings.isVisible() && await launcher.isVisible()) {
    const clicked = launcher.click({ timeout: SETTINGS_WAIT_MS })
    const opened = entry.or(settings).filter({ visible: true }).first().waitFor({ timeout: SETTINGS_WAIT_MS })
    // Whichever race branch loses is superseded; the waitFor below enforces that settings actually opened (D12).
    clicked.catch(() => {})
    opened.catch(() => {})
    await Promise.race([clicked, opened])
  }
  await entry.or(settings).filter({ visible: true }).first().waitFor({ timeout: SETTINGS_WAIT_MS })
  if (!await settings.isVisible()) await entry.click({ timeout: SETTINGS_WAIT_MS })
  await settings.waitFor({ timeout: SETTINGS_WAIT_MS })
}

export { openSkinSettings, SETTINGS_PAGE }
