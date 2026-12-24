import { expect } from '@playwright/test'
import { addCard, createDeck, test } from './helpers'

// Regression tests for small interface bugs.

test('a deck name of only spaces is not submitted with Enter', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('New deck').fill('   ')
  await expect(page.getByRole('button', { name: 'Create deck' })).toBeDisabled()
  await page.getByLabel('New deck').press('Enter')
  await expect(page.getByText(/free space/)).toBeHidden()
  await expect(page).toHaveURL('/')
})

test('tab lines and :: lines pasted together all become cards', async ({ page }) => {
  await createDeck(page, 'Mixed')
  await page.getByRole('link', { name: 'Import cards' }).click()
  await page
    .getByLabel(/Paste an AI answer/)
    .fill('Mitochondria\tTi thể\nHepatitis B::Bloodborne liver virus\n<b>ATP</b><br>Adenosine triphosphate')
  await page.getByRole('button', { name: 'Add 3 cards' }).click()
  await expect(page.getByText('3 to review')).toBeVisible()
})

test('after picking a question type with the mouse, Space flips the card', async ({ page }) => {
  await createDeck(page, 'Keys')
  await addCard(page, 'France', 'Paris')
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  const select = page.getByLabel('Question type')
  await select.selectOption('Type the answer')
  await select.dispatchEvent('pointerdown')
  await select.selectOption('Flip the card')
  await expect(select).not.toBeFocused()
  await page.keyboard.press('Space')
  await expect(page.getByText('Paris')).toBeVisible()
})

test('deck page: Edit and Delete are apart, and the add form folds once there are cards', async ({ page }) => {
  await createDeck(page, 'Spacing')
  await addCard(page, 'cat', 'con mèo')
  const edit = (await page.getByRole('button', { name: 'Edit cat' }).boundingBox())!
  const remove = (await page.getByRole('button', { name: 'Delete cat' }).boundingBox())!
  expect(remove.x - (edit.x + edit.width)).toBeGreaterThanOrEqual(8)

  await page.reload()
  const opener = page.getByRole('button', { name: 'Add a card' })
  await expect(opener).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByLabel('Question')).toBeHidden()
  await opener.click()
  await expect(page.getByLabel('Question')).toBeFocused()
})

test('on a phone, the rating buttons stay on screen for a long card', async ({ page }) => {
  const width = page.viewportSize()?.width ?? 0
  test.skip(width >= 640, 'Buttons are pinned only on small screens')
  await createDeck(page, 'Long')
  await addCard(page, 'Hô hấp tế bào', 'Ti thể tạo ra năng lượng cho tế bào qua đường phân và chu trình Krebs. '.repeat(12))
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await page.getByRole('button', { name: 'Show answer' }).click()
  await expect(page.getByRole('button', { name: /^Good/ })).toBeInViewport({ ratio: 1 })
})
