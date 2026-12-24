import { expect, type Page } from '@playwright/test'
import { createDeck, expectNoSidewaysScroll, readStore, test } from './helpers'

async function add(page: Page, front: string, back: string, label: string) {
  const opener = page.getByRole('button', { name: 'Add a card' })
  if (await opener.isVisible()) await opener.click()
  await page.getByLabel('Question').fill(front)
  await page.getByLabel('Answer').fill(back)
  await page.getByRole('button', { name: 'Add card' }).click()
  await expect(page.getByRole('button', { name: `Edit ${label}`, exact: true })).toBeVisible()
}

test('formatting shows on the deck, review and search screens, and the card keeps its own text', async ({ page }) => {
  await createDeck(page, 'Shell')
  const back = `**Lists** files:\n\`\`\`sh\nls -l ${'long-name'.repeat(20)}\n\`\`\``
  await add(page, 'What does *exactly* `ls` do?', back, 'What does exactly ls do?')
  const row = page.getByRole('listitem').filter({ hasText: 'What does' })
  await expect(row.locator('em')).toHaveText('exactly')
  await expect(row.locator('strong')).toHaveText('Lists')
  await expect(row.locator('code')).toHaveText(['ls', /^ls -l long-name/])
  await expectNoSidewaysScroll(page)
  expect(await readStore(page, 'cards')).toMatchObject([{ front: 'What does *exactly* `ls` do?', back }])

  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await expect(page.locator('section code')).toHaveText('ls')
  await page.getByRole('button', { name: 'Show answer' }).click()
  await expect(page.getByRole('status').locator('strong')).toHaveText('Lists')
  await expectNoSidewaysScroll(page)

  await page.goto('/')
  await page.getByRole('link', { name: 'Search your cards' }).click()
  await page.getByRole('searchbox').fill('exactly ls')
  await expect(page.getByRole('listitem').locator('em')).toHaveText('exactly')
})

test('a formatted answer is right when typed without the marks', async ({ page }) => {
  await createDeck(page, 'Typing')
  await add(page, 'Powerhouse?', '**Mitochondria**', 'Powerhouse?')
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await page.getByLabel('Question type').selectOption('Type the answer')
  await page.getByLabel('Your answer').fill('mitochondria')
  await page.getByRole('button', { name: 'Check' }).click()
  await expect(page.getByText('Correct')).toBeVisible()
})

test('HTML, script links and images in a card stay text', async ({ page }) => {
  await createDeck(page, 'Hostile')
  const front = '<img src=x onerror="window.hacked=1"> [go](javascript:window.hacked=1) ![pic](https://example.com/a.png)'
  await add(page, front, '**<script>window.hacked=1</script>**', front)
  const row = page.getByRole('listitem').filter({ hasText: 'onerror' })
  await expect(row).toContainText(front)
  await expect(row.locator('strong')).toHaveText('<script>window.hacked=1</script>')
  await expect(row.locator('img, a, script')).toHaveCount(0)
  expect(await page.evaluate(() => 'hacked' in window)).toBe(false)
})
