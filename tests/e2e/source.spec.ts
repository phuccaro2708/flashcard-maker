import { readFile } from 'node:fs/promises'
import { expect, type APIRequestContext, type Page } from '@playwright/test'
import { createDeck, expectNoSidewaysScroll, readStore, test } from './helpers'

// The passage an AI card came from stays with the card. The AI is faked, as in ai.spec.ts.

const SYNC_TIMEOUT = 30_000
const QUOTE = 'Mitochondria make energy.'

async function fakeAi(page: Page) {
  await page.route('**/api/ai/status', (route) => route.fulfill({ json: { percentLeft: 90 } }))
  await page.route('**/api/ai/cards', (route) =>
    route.fulfill({
      json: {
        cards: [
          { front: 'What makes energy?', back: 'Mitochondria', quote: QUOTE },
          { front: 'Who found them?', back: 'Nobody knows', quote: 'They were found on the Moon.' },
        ],
      },
    }),
  )
}

/** Makes two AI cards, one with a real quote and one with an invented quote, and saves them. */
async function addAiCards(page: Page, name: string, beforeAdding?: () => Promise<void>) {
  await fakeAi(page)
  await createDeck(page, name)
  await page.getByRole('link', { name: 'Import cards' }).click()
  await page.getByLabel('Your notes').fill(`${QUOTE} Plants use sunlight.`)
  await page.getByRole('button', { name: 'Make cards', exact: true }).click()
  await expect(page.getByText('2 cards ready · 1 not verified')).toBeVisible()
  await beforeAdding?.()
  await page.getByRole('button', { name: 'Add 2 cards' }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
}

async function sources(page: Page) {
  const cards = await readStore(page, 'cards')
  return Object.fromEntries(cards.map((c) => [c.front, [c.sourceQuote, c.sourceStatus]]))
}

const SAVED = {
  'What makes energy?': [QUOTE, 'verified'],
  'Who found them?': ['They were found on the Moon.', 'not_found'],
}

async function editCard(page: Page, front: string, to: string) {
  await page.getByRole('button', { name: `Edit ${front}` }).click()
  const row = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Save' }) })
  await row.getByLabel('Question').fill(to)
  await row.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('button', { name: `Edit ${to}` })).toBeVisible()
}

async function restore(page: Page, buffer: Buffer) {
  await page.goto('/')
  await page.getByRole('link', { name: 'Back up or restore' }).click()
  await page.getByLabel('Backup file').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer })
  await page.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(page.getByText('Your decks are restored.')).toBeVisible()
}

test('the source shows only after answering, and only on cards that have one', async ({ page }) => {
  await addAiCards(page, 'Cells')
  expect(await sources(page)).toEqual(SAVED)
  await page.getByRole('button', { name: 'Add a card' }).click()
  await page.getByLabel('Question').fill('Typed by hand')
  await page.getByLabel('Answer').fill('No source')
  await page.getByRole('button', { name: 'Add card' }).click()
  await expect(page.getByRole('button', { name: 'Edit Typed by hand' })).toBeVisible()

  await page.getByRole('link', { name: 'Practice freely' }).click()
  const seen: string[] = []
  for (let i = 0; i < 3; i++) {
    const reveal = page.getByRole('button', { name: 'Show answer' })
    await expect(reveal).toBeVisible()
    await expect(page.getByText('Source', { exact: true })).toHaveCount(0)
    await expect(page.getByText('Not verified')).toHaveCount(0)
    await reveal.click()
    const source = page.getByText('Source', { exact: true })
    if (await page.getByText('No source', { exact: true }).isVisible()) {
      seen.push('none')
      await expect(source).toHaveCount(0)
    } else if (await page.getByText('Mitochondria', { exact: true }).isVisible()) {
      seen.push('verified')
      await expect(page.getByText('Not verified')).toHaveCount(0)
      // By keyboard: Space opens the passage and does not touch the question.
      await source.focus()
      await page.keyboard.press('Space')
      await expect(page.getByText(QUOTE)).toBeVisible()
    } else {
      seen.push('invented')
      await expect(page.getByText('Not verified')).toBeVisible()
      await source.click()
      await expect(page.getByText("We couldn't find this passage in your notes")).toBeVisible()
      await expectNoSidewaysScroll(page)
    }
    await page.getByRole('button', { name: 'Got it' }).click()
  }
  expect(seen.sort()).toEqual(['invented', 'none', 'verified'])
})

test('editing a card, before or after adding it, marks its source as not verified', async ({ page }) => {
  await addAiCards(page, 'Edited', async () => {
    await page.getByRole('button', { name: 'Edit Who found them?' }).click()
    await page.getByRole('textbox', { name: 'Question', exact: true }).fill('Who saw them first?')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    const card = page.getByRole('listitem').filter({ hasText: 'Who saw them first?' })
    await card.getByText('Source').click()
    await expect(card.getByText('This card was edited after it was made')).toBeVisible()
  })
  await editCard(page, 'What makes energy?', 'What makes energy in a cell?')
  expect(await sources(page)).toEqual({
    'What makes energy in a cell?': [QUOTE, 'edited'],
    'Who saw them first?': ['They were found on the Moon.', 'edited'],
  })
})

test('a backup carries the source, and an old backup never erases it', async ({ page, newContext }) => {
  await addAiCards(page, 'Backed up')
  await page.goto('/')
  await page.getByRole('link', { name: 'Back up or restore' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download backup' }).click()
  const file = await readFile(await (await download).path())

  const other = await (await newContext()).newPage()
  await restore(other, file)
  expect(await sources(other)).toEqual(SAVED)

  // The same cards as a version 1 file, edited later: newer, but knowing nothing about sources.
  const old = JSON.parse(file.toString()) as { version: number; cards: Record<string, unknown>[] }
  old.version = 1
  for (const card of old.cards) {
    delete card.sourceQuote
    delete card.sourceStatus
    card.updatedAt = Number(card.updatedAt) + 60_000
    if (card.front === 'What makes energy?') card.back = 'Mitochondria do'
  }
  await restore(other, Buffer.from(JSON.stringify(old)))
  expect((await readStore(other, 'cards')).map((c) => c.back)).toContain('Mitochondria do')
  expect(await sources(other)).toEqual({ ...SAVED, 'What makes energy?': [QUOTE, 'edited'] })
})

test('a version 1 backup from before sources still restores', async ({ page }) => {
  const file = await readFile('src/shared/fixtures/backup-v1.json')
  const { decks, cards, cardStates, reviews } = JSON.parse(file.toString()) as Record<string, unknown[]>
  await restore(page, file)
  expect(await readStore(page, 'decks')).toEqual(decks)
  expect(await readStore(page, 'cards')).toEqual(cards)
  expect(await readStore(page, 'cardStates')).toEqual(cardStates)
  expect(await readStore(page, 'reviews')).toEqual(reviews)
})

const ORIGIN = { origin: 'http://localhost:4173' }

async function signIn(request: APIRequestContext) {
  const res = await request.post('/api/auth/dev/sign-in', { data: { email: 'owner@example.com' }, headers: ORIGIN })
  expect(res.status()).toBe(200)
}

interface ServerCard {
  id: string
  deckId: string
  front: string
  sourceStatus?: string
}

async function serverDeck(request: APIRequestContext, name: string) {
  const snap = (await (await request.get('/api/sync')).json()) as {
    decks: { id: string; name: string }[]
    cards: ServerCard[]
  }
  const deck = snap.decks.find((d) => d.name === name)
  return { deck, cards: snap.cards.filter((c) => c.deckId === deck?.id) }
}

test('the source reaches the account at first sign-in and a second device, whatever an older tab does', async ({
  page,
  newContext,
}) => {
  test.setTimeout(90_000)
  const name = `Source ${Date.now()}-${Math.floor(Math.random() * 1e6)}`
  await addAiCards(page, name)
  await signIn(page.request)
  await page.goto('/')
  await expect.poll(async () => (await serverDeck(page.request, name)).cards.length, { timeout: SYNC_TIMEOUT }).toBe(2)

  const second = await (await newContext()).newPage()
  await signIn(second.request)
  await second.goto('/')
  await expect(second.getByRole('link', { name, exact: true })).toBeVisible({ timeout: SYNC_TIMEOUT })
  const { deck, cards } = await serverDeck(page.request, name)
  const mine = async (p: Page) => {
    const all = (await readStore(p, 'cards')).filter((c) => c.deckId === deck!.id)
    return Object.fromEntries(all.map((c) => [c.front, [c.sourceQuote, c.sourceStatus]]))
  }
  expect(await mine(second)).toEqual(SAVED)

  // An older tab changes the text in the shared local database and leaves "verified" on the card; this tab sends it.
  const card = cards.find((c) => c.front === 'What makes energy?')!
  await expect(page.locator('html')).toHaveAttribute('data-sync', 'synced', { timeout: SYNC_TIMEOUT })
  await page.evaluate(
    ({ id }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('flashcards')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const tx = open.result.transaction(['cards', 'changes'], 'readwrite')
          const get = tx.objectStore('cards').get(id)
          get.onsuccess = () => {
            const row = get.result as { updatedAt: number }
            tx.objectStore('cards').put({ ...row, front: 'Changed by an old tab', updatedAt: row.updatedAt + 60_000 })
            tx.objectStore('changes').put({ key: `card:${id}`, kind: 'card', id, rev: 1 })
          }
          tx.oncomplete = () => {
            open.result.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
    { id: card.id },
  )
  await page.reload()
  await expect
    .poll(async () => (await serverDeck(page.request, name)).cards.find((c) => c.id === card.id), { timeout: SYNC_TIMEOUT })
    .toMatchObject({ front: 'Changed by an old tab', sourceStatus: 'edited' })
  // The following download corrects this device too.
  await expect
    .poll(() => mine(page), { timeout: SYNC_TIMEOUT })
    .toEqual({ 'Changed by an old tab': [QUOTE, 'edited'], 'Who found them?': SAVED['Who found them?'] })

  // Clean up, so the local D1 does not grow.
  const deletions = [{ kind: 'deck', id: deck!.id, deletedAt: Date.now() + 600_000 }]
  await page.request.post('/api/sync/push', { data: { deletions }, headers: ORIGIN })
})
