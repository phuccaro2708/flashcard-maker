import { readFile } from 'node:fs/promises'
import { expect, type Page } from '@playwright/test'
import { addCard, createDeck, expectNoSidewaysScroll, readStore, test } from './helpers'

const SYNC_TIMEOUT = 30_000

async function sendDeck(page: Page) {
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Send this deck' }).click()
  const file = await download
  await expect(page.getByText('Check that the file is in your downloads, then send it')).toBeVisible()
  return { name: file.suggestedFilename(), buffer: await readFile(await file.path()) }
}

async function chooseDeck(page: Page, buffer: Buffer) {
  await page.goto('/')
  await page
    .getByLabel('Or add a deck someone sent you')
    .setInputFiles({ name: 'd.json', mimeType: 'application/json', buffer })
}

async function addDeck(page: Page, buffer: Buffer, name: string, cards: string) {
  await chooseDeck(page, buffer)
  await expect(page.getByRole('status').filter({ hasText: name })).toHaveText(`${name} · ${cards}`)
  await page.getByRole('button', { name: 'Add this deck' }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
}

test('a deck sent as a file arrives with its cards in order and none of the sender’s progress', async ({
  page,
  newContext,
}) => {
  await createDeck(page, 'Capitals: Asia')
  for (const [front, back] of [['Japan', 'Tokyo'], ['Laos', 'Vientiane'], ['Nepal', 'Kathmandu']] as const) {
    await addCard(page, front, back)
  }
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: 'Easy' }).click()
  await expect(page.getByText('2 cards left')).toBeVisible()
  await page.getByRole('link', { name: 'Back to deck' }).click()
  const file = await sendDeck(page)
  expect(file.name).toBe('Capitals Asia.flashcards.json')
  await expectNoSidewaysScroll(page)
  const sent = await readStore(page, 'cards')

  const other = await (await newContext()).newPage()
  await addDeck(other, file.buffer, 'Capitals: Asia', '3 cards')
  await expect(other.getByText('3 cards · 3 to review')).toBeVisible()
  await expect(other.getByRole('listitem')).toHaveText([/^Japan/, /^Laos/, /^Nepal/])
  expect(await readStore(other, 'cardStates')).toEqual([])
  expect(await readStore(other, 'reviews')).toEqual([])
  const received = await readStore(other, 'cards')
  const ids = new Set([...sent, ...received].map((c) => c.id))
  expect(ids.size).toBe(6)

  // The same file again makes a second deck.
  await addDeck(other, file.buffer, 'Capitals: Asia', '3 cards')
  expect(await readStore(other, 'decks')).toHaveLength(2)
  expect(await readStore(other, 'cards')).toHaveLength(6)
})

test('a damaged file and a full backup are refused, and nothing changes', async ({ page }) => {
  await createDeck(page, 'Safe')
  await addCard(page, 'a', 'b')
  const deck = await sendDeck(page)
  await page.goto('/')
  await page.getByRole('link', { name: 'Back up or restore' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download backup' }).click()
  const backup = await readFile(await (await download).path())
  const stores = () => Promise.all(['decks', 'cards', 'changes'].map((s) => readStore(page, s)))
  const before = await stores()

  await chooseDeck(page, deck.buffer.subarray(0, deck.buffer.length - 4))
  await expect(page.getByText("This isn't a complete deck file.")).toBeVisible()
  await chooseDeck(page, backup)
  await expect(page.getByText('This file is a full backup, not a single deck.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add this deck' })).toHaveCount(0)
  await expectNoSidewaysScroll(page)

  // The other way round: the backup screen knows a deck file.
  await page.getByRole('link', { name: 'Back up or restore' }).click()
  await page
    .getByLabel('Backup file')
    .setInputFiles({ name: 'd.json', mimeType: 'application/json', buffer: deck.buffer })
  await expect(page.getByText('This file holds a single deck, not a backup.')).toBeVisible()
  expect(await stores()).toEqual(before)
})

test('sender and receiver on the same server both keep the deck after syncing', async ({ page }) => {
  test.setTimeout(90_000)
  const origin = { origin: 'http://localhost:4173' }
  await page.request.post('/api/auth/dev/sign-in', { data: { email: 'owner@example.com' }, headers: origin })
  const name = `Sent ${Date.now()}-${Math.floor(Math.random() * 1e6)}`
  const onServer = async () => {
    const snap = (await (await page.request.get('/api/sync')).json()) as {
      decks: { id: string; name: string }[]
      cards: { deckId: string }[]
    }
    const decks = snap.decks.filter((d) => d.name === name)
    return { decks, cards: snap.cards.filter((c) => decks.some((d) => d.id === c.deckId)).length }
  }
  const synced = () => expect(page.locator('html')).toHaveAttribute('data-sync', 'synced', { timeout: SYNC_TIMEOUT })
  await page.goto('/')
  await synced()
  await createDeck(page, name)
  await addCard(page, 'one', '1')
  const { buffer } = await sendDeck(page)
  await expect.poll(async () => (await onServer()).cards, { timeout: SYNC_TIMEOUT }).toBe(1)

  await addDeck(page, buffer, name, '1 card')
  await expect.poll(async () => (await onServer()).cards, { timeout: SYNC_TIMEOUT }).toBe(2)
  const { decks } = await onServer()
  expect(decks).toHaveLength(2)
  // Still there after the server's copy replaces the local one.
  await page.goto('/')
  await synced()
  await expect(page.getByRole('link', { name, exact: true })).toHaveCount(2)

  const deletions = decks.map((d) => ({ kind: 'deck', id: d.id, deletedAt: Date.now() + 600_000 }))
  await page.request.post('/api/sync/push', { data: { deletions }, headers: origin })
})
