import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { addCard, confirmIn, createDeck, expectNoSidewaysScroll, readStore } from './helpers'

const STORES = ['decks', 'cards', 'cardStates', 'reviews']

async function readAll(page: Page) {
  return Promise.all(STORES.map((store) => readStore(page, store)))
}

async function openBackup(page: Page) {
  await page.goto('/')
  await page.getByRole('link', { name: 'Back up or restore' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Backup' })).toBeVisible()
}

async function downloadBackup(page: Page): Promise<Buffer> {
  await openBackup(page)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download backup' }).click()
  const file = await download
  await expect(page.getByText('Check that the file is in your downloads.')).toBeVisible()
  expect(file.suggestedFilename()).toMatch(/^flashcards-backup-\d{4}-\d{2}-\d{2}\.json$/)
  return readFile(await file.path())
}

async function chooseFile(page: Page, buffer: Buffer) {
  await page.getByLabel('Backup file').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer })
}

async function studyOneCard(page: Page) {
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: 'Easy' }).click()
  await expect(page.getByRole('heading', { name: 'Nice work!' })).toBeVisible()
}

test('a backup restores the same cards and schedule in another browser', async ({ page, browser }) => {
  await createDeck(page, 'Tiếng Việt')
  await addCard(page, 'bàn', 'table')
  await studyOneCard(page)
  const original = await readAll(page)
  expect(original.map((rows) => rows.length)).toEqual([1, 1, 1, 1])
  const file = await downloadBackup(page)

  const context = await browser.newContext()
  const other = await context.newPage()
  await openBackup(other)
  await chooseFile(other, file)
  await expect(other.getByText('1 deck · 1 card')).toBeVisible()
  expect(await readStore(other, 'decks')).toEqual([])
  await expectNoSidewaysScroll(other)
  await other.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(other.getByText('Your decks are restored.')).toBeVisible()
  expect(await readAll(other)).toEqual(original)

  // Restoring again creates no duplicates.
  await chooseFile(other, file)
  await other.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(other.getByText('Your decks are restored.')).toBeVisible()
  expect(await readAll(other)).toEqual(original)
  await context.close()
})

test('an old backup brings back deleted cards but keeps newer work', async ({ page }) => {
  await createDeck(page, 'Capitals')
  await addCard(page, 'France', 'Pari')
  await addCard(page, 'Japan', 'Tokyo')
  const file = await downloadBackup(page)

  await page.goto('/')
  await page.getByRole('link', { name: 'Capitals', exact: true }).click()
  await page.getByRole('button', { name: 'Delete Japan' }).click()
  await confirmIn(page, 'Delete')
  await expect(page.getByText('Tokyo')).toBeHidden()
  await page.getByRole('button', { name: 'Edit France' }).click()
  const row = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Save' }) })
  await row.getByLabel('Answer').fill('Paris')
  await row.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Paris', { exact: true })).toBeVisible()
  await studyOneCard(page)
  const states = await readStore(page, 'cardStates')

  await openBackup(page)
  await chooseFile(page, file)
  await page.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(page.getByText('Your decks are restored.')).toBeVisible()

  const cards = await readStore(page, 'cards')
  expect(cards.map((c) => c.back).sort()).toEqual(['Paris', 'Tokyo'])
  expect(await readStore(page, 'cardStates')).toEqual(states)
})

test('a damaged backup is refused and nothing changes', async ({ page }) => {
  await createDeck(page, 'Safe')
  await addCard(page, 'a', 'b')
  const file = await downloadBackup(page)
  const before = await readAll(page)

  await chooseFile(page, file.subarray(0, file.length - 10))
  await expect(page.getByText(/isn't a complete backup/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Restore', exact: true })).toBeHidden()
  expect(await readAll(page)).toEqual(before)
})
