import { expect, test, type Page } from '@playwright/test'
import { addCard, createDeck, expectNoSidewaysScroll, readStore } from './helpers'

async function importCards(page: Page, text: string, count: number) {
  await page.getByRole('link', { name: 'Import cards' }).click()
  await page.getByLabel(/Paste an AI answer/).fill(text)
  await page.getByRole('button', { name: `Add ${count} card` }).click()
  await expect(page.getByText(`${count} to review`)).toBeVisible()
}

async function review(page: Page, mode: string) {
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await page.getByLabel('Question type').selectOption(mode)
}

test('typed answers: right, a typo, wrong, and "I was right"', async ({ page }) => {
  await createDeck(page, 'Biology')
  await importCards(page, 'Energy :: mitochondria\nCapital of Vietnam :: Hà Nội\nBig :: large\nColor :: red', 4)
  await review(page, 'Type the answer')

  const input = page.getByLabel('Your answer')
  await expect(input).toBeFocused()
  await input.fill('mitochondia')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Right, but check the spelling')).toBeVisible()
  await expectNoSidewaysScroll(page)
  await page.keyboard.press('Enter')

  // The next question's input takes focus by itself; number keys type text, they are not rating commands.
  await expect(page.getByText('Capital of Vietnam')).toBeVisible()
  await expect(input).toBeFocused()
  await page.keyboard.type('Ha Noi 4')
  await expect(input).toHaveValue('Ha Noi 4')
  await input.fill('Ha Noi')
  await page.getByRole('button', { name: 'Check' }).click()
  await expect(page.getByText('Not quite')).toBeVisible()
  await expect(page.getByText('Hà Nội')).toBeVisible()
  await page.getByRole('button', { name: 'Continue' }).click()

  await input.fill('huge')
  await page.getByRole('button', { name: 'Check' }).click()
  await page.getByRole('button', { name: 'I was right' }).click()

  await page.getByRole('button', { name: "I don't know" }).click()
  await expect(page.getByRole('button', { name: 'I was right' })).toBeHidden()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText('4 cards left')).toBeVisible()

  const reviews = await readStore(page, 'reviews')
  reviews.sort((a, b) => Number(a.reviewedAt) - Number(b.reviewedAt))
  expect(reviews.map((r) => [r.mode, r.rating])).toEqual([
    ['type', 'good'],
    ['type', 'again'],
    ['type', 'good'],
    ['type', 'again'],
  ])
})

test('multiple choice works by key and by click, and the type is remembered', async ({ page }) => {
  await createDeck(page, 'Capitals')
  await importCards(page, 'France :: Paris\nJapan :: Tokyo\nPeru :: Lima\nKenya :: Nairobi', 4)
  await review(page, 'Multiple choice')

  const options = page.getByRole('list').getByRole('button')
  await expect(options).toHaveCount(4)
  const texts = await options.allInnerTexts()
  await page.getByText('France').click()
  await page.keyboard.press(String(texts.findIndex((x) => x.includes('Paris')) + 1))
  await expect(page.getByText('Correct')).toBeVisible()
  await page.keyboard.press('Enter')

  await expect(page.getByText('Japan')).toBeVisible()
  await options.filter({ hasText: 'Lima' }).click()
  await expect(page.getByText('Not quite')).toBeVisible()
  await expect(page.getByText('Tokyo')).toBeVisible()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText('Peru')).toBeVisible()

  const reviews = await readStore(page, 'reviews')
  expect(reviews.map((r) => `${String(r.mode)} ${String(r.rating)}`).sort()).toEqual(['choice again', 'choice good'])

  await page.reload()
  await expect(page.getByLabel('Question type')).toHaveValue('choice')
})

test('a small deck falls back to flipping and says why', async ({ page }) => {
  await createDeck(page, 'Tiny')
  await addCard(page, 'France', 'Paris')
  await review(page, 'Multiple choice')
  await expect(page.getByText(/needs at least 4 different answers/)).toBeVisible()
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: 'Easy' }).click()
  await expect(page.getByRole('heading', { name: 'Nice work!' })).toBeVisible()
})

test('a near miss can be marked wrong', async ({ page }) => {
  await createDeck(page, 'Chemistry')
  await addCard(page, 'Not typical', 'atypical')
  await review(page, 'Type the answer')
  await page.getByLabel('Your answer').fill('typical')
  await page.getByRole('button', { name: 'Check' }).click()
  await page.getByRole('button', { name: 'I was wrong' }).click()
  await expect.poll(async () => (await readStore(page, 'reviews')).map((r) => r.rating)).toEqual(['again'])
})

test('a fill-in sentence that is too long says so', async ({ page }) => {
  await createDeck(page, 'Long')
  await page.getByRole('button', { name: 'Fill in the blank' }).click()
  const sentence = page.getByLabel('Sentence')
  await sentence.fill(`a ${'x'.repeat(1998)}`)
  await sentence.evaluate((el: HTMLTextAreaElement) => {
    el.focus()
    el.setSelectionRange(0, 1)
  })
  await page.getByRole('button', { name: 'Hide selected words' }).click()
  await expect(page.getByText(/This sentence is too long/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add 1 card' })).toBeDisabled()
})

test('a sentence becomes one fill-in card per hidden word', async ({ page }) => {
  await createDeck(page, 'Heart')
  await page.getByRole('button', { name: 'Fill in the blank' }).click()
  const sentence = page.getByLabel('Sentence')
  await sentence.fill('The heart pumps {{blood}}.')
  await sentence.evaluate((el: HTMLTextAreaElement) => {
    el.focus()
    el.setSelectionRange(4, 9)
  })
  await page.getByRole('button', { name: 'Hide selected words' }).click()
  await expect(sentence).toHaveValue('The {{heart}} pumps {{blood}}.')
  // Selecting text inside an already hidden part adds no nested braces.
  await sentence.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(7, 9))
  await page.getByRole('button', { name: 'Hide selected words' }).click()
  await expect(sentence).toHaveValue('The {{heart}} pumps {{blood}}.')
  await page.getByRole('button', { name: 'Add 2 cards' }).click()
  await expect(page.getByText('The ____ pumps blood.')).toBeVisible()
  await expect(page.getByText('The heart pumps ____.')).toBeVisible()
  await expectNoSidewaysScroll(page)

  await review(page, 'Type the answer')
  await page.getByLabel('Your answer').fill('Heart')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Correct')).toBeVisible()
})
