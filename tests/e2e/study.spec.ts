import { expect } from '@playwright/test'
import { addCard, confirmIn, createDeck, expectNoSidewaysScroll, readStore, test } from './helpers'

test('decks and cards can be created, edited and deleted, and survive a reload', async ({ page }) => {
  await createDeck(page, 'Tiếng Việt')
  await addCard(page, 'bàn', 'table')
  await addCard(page, 'bán', 'sell')

  await page.reload()
  await expect(page.getByText('2 cards · 2 to review')).toBeVisible()

  await page.getByRole('button', { name: 'Edit bán' }).click()
  const row = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Save' }) })
  await row.getByLabel('Answer').fill('to sell')
  await row.getByRole('button', { name: 'Save' }).click()
  // Esc closes the dialog without deleting.
  await page.getByRole('button', { name: 'Delete bàn' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.getByText('bàn', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Delete bàn' }).click()
  await confirmIn(page, 'Delete')
  await expect(page.getByText('bàn', { exact: true })).toBeHidden()

  await page.reload()
  await expect(page.getByText('to sell')).toBeVisible()
  await expect(page.getByText('1 card · 1 to review')).toBeVisible()
  await expectNoSidewaysScroll(page)

  await page.getByRole('button', { name: 'Delete deck' }).click()
  await confirmIn(page, 'Delete deck')
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Turn your notes into flashcards in minutes.')
  expect(await readStore(page, 'cards')).toEqual([])
})

test('a review saves the schedule, and free practice leaves it unchanged', async ({ page }) => {
  await createDeck(page, 'Capitals')
  await addCard(page, 'France', 'Paris')
  await addCard(page, 'Japan', 'Tokyo')

  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await expect(page.getByText('France')).toBeVisible()
  await expect(page.getByText('Paris')).toBeHidden()
  // The card having focus means the shortcuts are ready.
  await expect(page.getByRole('main').locator('section')).toBeFocused()
  await page.keyboard.press('Space')
  await expect(page.getByText('Paris')).toBeVisible()
  // Pressing a rating key twice must record only one review.
  await page.evaluate(() => {
    for (let i = 0; i < 2; i++) window.dispatchEvent(new KeyboardEvent('keydown', { key: '4' }))
  })
  await expect(page.getByText('Japan')).toBeVisible()
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: 'Again' }).click()
  // A forgotten card is asked again in the same session.
  await expect(page.getByText('1 card left')).toBeVisible()
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: 'Easy' }).click()
  await expect(page.getByRole('heading', { name: 'Nice work!' })).toBeVisible()
  await expect(page.getByText('3 answers recorded.')).toBeVisible()
  await expect(page.getByText('Worth another look')).toBeVisible()

  const before = await readStore(page, 'cardStates')
  expect(before).toHaveLength(2)

  await page.getByRole('link', { name: 'Practice freely' }).click()
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: 'Show again' }).click()
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Show answer' }).click()
    await page.getByRole('button', { name: 'Got it' }).click()
  }
  await expect(page.getByRole('heading', { name: 'Nice work!' })).toBeVisible()

  expect(await readStore(page, 'cardStates')).toEqual(before)
  const reviews = await readStore(page, 'reviews')
  expect(reviews.filter((r) => r.scheduled)).toHaveLength(3)
  expect(reviews.filter((r) => !r.scheduled)).toHaveLength(3)

  await page.getByRole('link', { name: 'Back to deck' }).click()
  await expect(page.getByText('2 cards · 0 to review')).toBeVisible()
})

test('an AI answer is previewed, reports bad rows and is added without duplicates', async ({ page }) => {
  await createDeck(page, 'Cells')
  await addCard(page, 'Powerhouse of the cell?', 'Mitochondria')
  await page.getByRole('link', { name: 'Import cards' }).click()
  await page
    .getByLabel(/Paste an AI answer/)
    .fill(
      [
        'Here are your cards!',
        '```',
        'Powerhouse of the cell? :: Mitochondria',
        'Makes protein? :: Ribosome',
        'no answer here',
        'Holds DNA? :: Nucleus',
        '```',
      ].join('\n'),
    )
  // The lead-in text outside the code block is reported too, it does not vanish.
  await expect(page.getByText('2 cards ready · 3 rows skipped')).toBeVisible()
  await expect(page.getByText('No answer found.')).toHaveCount(2)
  await expectNoSidewaysScroll(page)
  await page.getByRole('button', { name: 'Remove Holds DNA?' }).click()
  await page.getByRole('button', { name: 'Add 1 card' }).click()
  await expect(page.getByText('2 cards · 2 to review')).toBeVisible()
})

test('cards can be imported from a file', async ({ page }) => {
  await createDeck(page, 'Anki')
  await page.getByRole('link', { name: 'Import cards' }).click()
  await page.getByLabel(/Or choose a text file/).setInputFiles({
    name: 'anki.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('#separator:tab\n#html:true\n<b>uno</b>\tone\ndos\ttwo\n'),
  })
  await page.getByRole('button', { name: 'Add 2 cards' }).click()
  await expect(page.getByText('uno', { exact: true })).toBeVisible()
})

test('a file that is not UTF-8 is refused instead of importing broken text', async ({ page }) => {
  await createDeck(page, 'Old file')
  await page.getByRole('link', { name: 'Import cards' }).click()
  await page.getByLabel(/Or choose a text file/).setInputFiles({
    name: 'old.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from([0x62, 0xe0, 0x6e, 0x09, 0x74]),
  })
  await expect(page.getByText(/Save it as UTF-8 text/)).toBeVisible()
})

test('the prompt can be copied, with a fallback when the browser blocks it', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: (text: string) => {
          if (text.includes('BLOCK')) return Promise.reject(new Error('blocked'))
          document.documentElement.dataset.copied = text
          return Promise.resolve()
        },
      },
    })
  })
  await createDeck(page, 'Notes')
  await page.getByRole('link', { name: 'Import cards' }).click()
  await page.getByLabel(/Your notes/).fill('Cells divide.')
  await page.getByRole('button', { name: 'Copy prompt' }).click()
  await expect(page.getByText('Copied.')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-copied', /Cells divide\./)

  await page.getByLabel(/Your notes/).fill('BLOCK')
  await page.getByRole('button', { name: 'Copy prompt' }).click()
  await expect(page.getByLabel('Prompt text')).toHaveValue(/BLOCK/)
})

test('a deck that does not exist leads back to the library', async ({ page }) => {
  await page.goto('/decks/nope')
  await page.getByRole('link', { name: 'All decks' }).click()
  await expect(page).toHaveURL('/')
})
