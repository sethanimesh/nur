import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
const base = 'http://127.0.0.1:18123'
const credentials = JSON.parse(
  readFileSync(new URL('../../.local/lab-owner.json', import.meta.url), 'utf8'),
)
async function login(page: Page) {
  await page.goto('/local/nur/index.html')
  await page.getByRole('button', { name: 'Sign in to Nur' }).click()
  await page.locator('input[name="username"]').waitFor({ timeout: 10000 })
  expect(new URL(page.url()).origin).toBe(base)
  await page.locator('input[name="username"]').fill(credentials.username)
  await page.locator('input[name="password"]').fill(credentials.password)
  await page.locator('input[name="password"]').press('Enter')
  await expect(page.getByRole('heading', { name: 'My home' })).toBeVisible({ timeout: 15000 })
}
test('login, onboard a test light, control, automate, remove and sign out', async ({ page }) => {
  let rejectPower = false
  const pending: Array<() => void> = []
  await page.routeWebSocket('**/api/websocket', (ws) => {
    const server = ws.connectToServer()
    ws.onMessage((raw) => {
      const msg = JSON.parse(raw.toString())
      if (
        msg.type === 'nur/command' &&
        (msg.body.values.brightness !== undefined ||
          (rejectPower && msg.body.values.power !== undefined))
      ) {
        pending.push(() =>
          ws.send(
            JSON.stringify({
              id: msg.id,
              type: 'result',
              success: true,
              result: { lamp: 'failed' },
            }),
          ),
        )
      } else server.send(raw)
    })
  })
  await login(page)
  const button = page.getByRole('button', { name: 'Power Test lamp', exact: true })
  if (!(await button.count())) {
    await page.getByRole('button', { name: 'Add device', exact: true }).click()
    const select = page.getByLabel('Discovered device')
    // Never choose the first device by position. Labs can include physical devices.
    await select.selectOption({ label: 'Lab lamp · template' })
    await page.getByLabel('Device name').fill('Test lamp')
    await page.getByLabel('Room', { exact: true }).fill('Sandbox')
    await page.getByRole('button', { name: 'Add to home' }).click()
  }
  await expect(button).toBeVisible()
  if ((await button.getAttribute('aria-pressed')) === 'true') {
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'false')
  }
  await button.click()
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  const slider = page.getByRole('slider', { name: 'Brightness', exact: true })
  await expect(button).toBeEnabled()
  await expect(slider).not.toHaveAttribute('data-unreported', '')
  const initial = await slider.inputValue()
  for (const level of [33, 68]) {
    await slider.fill(String(level))
    await slider.blur()
    await expect(slider).toHaveValue(String(level))
  }
  await expect.poll(() => pending.length).toBe(2)
  pending[0]()
  await expect(page.getByText(/Command rejected/)).toBeVisible()
  await expect(slider).toHaveValue('68')
  pending[1]()
  await expect(slider).toHaveValue(initial)
  await expect(button).toBeEnabled()
  rejectPower = true
  await button.click()
  await expect(button).toHaveAttribute('aria-pressed', 'false')
  await expect(slider).toHaveCount(0)
  await expect(page.getByText(/0 lights on/)).toBeVisible()
  await expect.poll(() => pending.length).toBe(3)
  pending[2]()
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  await expect(button).toBeEnabled()
  await expect(slider).toHaveValue(initial)
  rejectPower = false
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390)
  await page.getByRole('button', { name: 'Automations', exact: true }).click()
  await page.getByRole('button', { name: 'Automation', exact: true }).click()
  const modal = page.getByRole('dialog')
  const name = 'Sandbox off ' + Date.now()
  await modal.getByPlaceholder('Good night').fill(name)
  await modal.getByRole('button', { name: '+ Action', exact: true }).click()
  await modal.getByLabel('Test lamp · Sandbox').check()
  await modal.getByLabel('value', { exact: true }).selectOption('false')
  await modal.getByRole('button', { name: 'Save automation' }).click()
  const card = page.getByRole('article').filter({ hasText: name })
  await card.getByRole('button', { name: 'Run' }).click()
  await page.getByRole('button', { name: 'Home', exact: true }).click()
  await expect(button).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: 'Activity', exact: true }).click()
  await expect(page.getByText(name + ' · Test lamp')).toBeVisible()
  await page.getByRole('button', { name: 'Automations', exact: true }).click()
  await card.getByText(name).click()
  page.once('dialog', (dialog) => dialog.accept())
  await modal.getByRole('button', { name: 'Delete' }).click()
  await expect(card).toHaveCount(0)
  await page.getByRole('button', { name: 'Home', exact: true }).click()
  await page.getByRole('button', { name: 'Edit Test lamp' }).click()
  await modal.getByRole('button', { name: 'Remove…' }).click()
  await modal.getByRole('button', { name: 'Remove from Nur' }).click()
  await expect(button).toHaveCount(0)
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in to Nur' })).toBeVisible()
})
