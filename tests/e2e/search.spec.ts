import { expect } from '@playwright/test'
import { addCard, createDeck, expectNoSidewaysScroll, test } from './helpers'

test('search finds cards of every deck with no network, and a result opens its deck by keyboard', async ({
  page,
  context,
}) => {
  await createDeck(page, 'Cooking')
  await addCard(page, 'jalapeño', 'a hot pepper')
  await createDeck(page, 'Travel')
  await addCard(page, 'Capital of Peru', 'Lima')
  await addCard(page, 'A very long word', 'pneumonoultramicroscopicsilicovolcanoconiosis'.repeat(4))
  await page.goto('/')
  await context.setOffline(true)

  await page.getByRole('link', { name: 'Search your cards' }).press('Enter')
  const box = page.getByRole('searchbox', { name: 'Search your cards' })
  await expect(box).toBeFocused()
  const results = page.getByRole('listitem')
  await expect(results).toHaveCount(0)

  await page.keyboard.type('PEPPER')
  await expect(page.getByRole('status')).toHaveText('1 card found')
  await expect(results).toContainText('jalapeño')
  await box.fill('jalapeno')
  await expect(results).toContainText('Cooking')
  await box.fill('jalapéno')
  await expect(page.getByText('No cards match.')).toBeVisible()

  await box.fill('a')
  await expect(results).toHaveText([/^jalapeño/, /^Capital of Peru/, /^A very long word/])
  await expectNoSidewaysScroll(page)

  await box.fill('lima capital')
  await expect(results).toHaveCount(1)
  const deck = results.getByRole('link', { name: 'Travel' })
  await deck.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Travel' })).toBeVisible()

  await page.goBack()
  await expect(box).toHaveValue('lima capital')
  await expect(results).toHaveCount(1)
})

test('search stays quick with 5,000 cards', async ({ page, browserName }) => {
  test.skip(
    browserName === 'webkit' && process.platform === 'win32',
    'The Windows test build of WebKit takes 15 ms for each IndexedDB write, so adding the cards takes over a minute',
  )
  test.setTimeout(60_000)
  const cards = Array.from({ length: 5000 }, (_, i) => ({
    front: `Question ${i} about chapter ${i % 40} ${'filler words '.repeat(10)}`,
    back: `Answer ${i}`,
  }))
  const file = JSON.stringify({ format: 'flashcards-deck', version: 1, name: 'Large', cards })
  await page.goto('/')
  await page
    .getByLabel('Or add a deck someone sent you')
    .setInputFiles({ name: 'd.json', mimeType: 'application/json', buffer: Buffer.from(file) })
  await page.getByRole('button', { name: 'Add this deck' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Large' })).toBeVisible({ timeout: 20_000 })
  await page.goto('/')
  await page.getByRole('link', { name: 'Search your cards' }).click()
  const box = page.getByRole('searchbox')
  await box.fill('answer')
  await expect(page.getByRole('status')).toHaveText('5000 cards found')
  await expect(page.getByRole('listitem')).toHaveCount(100)

  // Measured inside the page, from the change of the text to the frame that shows the new result.
  const elapsed = await box.evaluate(async (input: HTMLInputElement) => {
    const started = performance.now()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'answer 4999')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    while (document.querySelector('[role=status]')?.textContent !== '1 card found') {
      if (performance.now() - started > 5000) break
      await new Promise(requestAnimationFrame)
    }
    return performance.now() - started
  })
  // Generous, for a busy test machine.
  expect(elapsed).toBeLessThan(1000)
})
