import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { addCard, confirmIn, createDeck, readStore } from './helpers'

// Sync with an account. Needs the fake sign-in, as auth.spec.ts does. The local D1 keeps data between runs,
// so each test only checks decks with its own names, and deletes those decks afterwards so the data does not grow.
// IndexedDB in Playwright's WebKit on Windows writes very slowly (600 rows in about 9 seconds), so waits for sync are longer.
const SYNC_TIMEOUT = 30_000
test.setTimeout(90_000)

const OWNER = 'owner@example.com'

async function signIn(request: APIRequestContext) {
  const res = await request.post('/api/auth/dev/sign-in', {
    data: { email: OWNER },
    headers: { origin: 'http://localhost:4173' },
  })
  expect(res.status()).toBe(200)
}

interface Snapshot {
  decks: { id: string; name: string }[]
  cards: { id: string; deckId: string; front: string }[]
  cardStates: { cardId: string; deckId: string; reps: number }[]
  days: { localDay: string; xp: number; reviewCount: number }[]
}

async function snapshot(request: APIRequestContext): Promise<Snapshot> {
  const res = await request.get('/api/sync')
  expect(res.status()).toBe(200)
  return (await res.json()) as Snapshot
}

async function serverDeck(request: APIRequestContext, name: string) {
  const snap = await snapshot(request)
  const deck = snap.decks.find((d) => d.name === name)
  return {
    deck,
    cards: snap.cards.filter((c) => c.deckId === deck?.id),
    states: snap.cardStates.filter((s) => s.deckId === deck?.id),
  }
}

/** Opens the home page while signed in and waits for the first sync, so the page does not re-render while typing. */
async function openSignedIn(page: Page) {
  await page.goto('/')
  await expect(page.getByText(`Signed in as ${OWNER}`)).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-sync', 'synced', { timeout: SYNC_TIMEOUT })
  // React re-renders after IndexedDB finishes writing; wait for the deck list to show if the device has any deck.
  if ((await readStore(page, 'decks')).length > 0) {
    await expect(page.getByRole('heading', { level: 1, name: 'Your decks' })).toBeVisible({ timeout: SYNC_TIMEOUT })
  }
}

async function createDeckSignedIn(page: Page, name: string) {
  await openSignedIn(page)
  await page.getByLabel('New deck').fill(name)
  await page.getByRole('button', { name: 'Create deck' }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
}

const created: string[] = []
const unique = (label: string) => {
  const name = `${label} ${Date.now()}-${Math.floor(Math.random() * 1e6)}`
  created.push(name)
  return name
}

test.afterEach(async ({ request }) => {
  const names = created.splice(0)
  if (names.length === 0) return
  await signIn(request)
  const snap = await snapshot(request)
  const deletions = snap.decks
    .filter((d) => names.includes(d.name))
    .map((d) => ({ kind: 'deck', id: d.id, deletedAt: Date.now() + 600_000 }))
  if (deletions.length) await request.post('/api/sync/push', { data: { deletions }, headers: { origin: 'http://localhost:4173' } })
})

async function reviewEasy(page: Page, times: number) {
  for (let i = 0; i < times; i++) {
    await page.getByRole('button', { name: 'Show answer' }).click()
    await page.getByRole('button', { name: 'Easy' }).click()
  }
}

test('a guest’s decks move into the account on first sign-in', async ({ page }) => {
  const name = unique('Guest deck')
  await createDeck(page, name)
  await addCard(page, 'one', '1')
  await addCard(page, 'two', '2')
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await reviewEasy(page, 1)
  await expect.poll(async () => (await readStore(page, 'reviews')).length, { timeout: SYNC_TIMEOUT }).toBe(1)

  await signIn(page.request)
  await page.goto('/')
  await expect(page.getByText(`Signed in as ${OWNER}`)).toBeVisible()
  await expect.poll(async () => (await serverDeck(page.request, name)).cards.length).toBe(2)
  // Cards are uploaded before review states.
  await expect.poll(async () => (await serverDeck(page.request, name)).states.length, { timeout: SYNC_TIMEOUT }).toBe(1)
  // The streak and XP from the review just done as a guest are there.
  await expect(page.getByLabel('Your progress')).toContainText('XP today')

  // Sign out: send what is left, then delete the local copy. Signing in again downloads it.
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible({ timeout: SYNC_TIMEOUT })
  await expect(page.getByText(name)).toBeHidden()
  await signIn(page.request)
  await page.reload()
  await expect(page.getByRole('link', { name, exact: true })).toBeVisible({ timeout: SYNC_TIMEOUT })
})

test('three reviews are saved even when the tab closes mid-session', async ({ page }) => {
  await signIn(page.request)
  const name = unique('Closing tab')
  await createDeckSignedIn(page, name)
  for (const word of ['a', 'b', 'c', 'd']) await addCard(page, word, word.toUpperCase())
  await expect.poll(async () => (await serverDeck(page.request, name)).cards.length).toBe(4)

  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await reviewEasy(page, 3)
  await expect(page.getByText('1 card left')).toBeVisible()
  // Leave the page mid-session. Check the server without reopening the app, because the next launch also sends.
  await page.goto('about:blank')
  await expect.poll(async () => (await serverDeck(page.request, name)).states.length, { timeout: 10_000 }).toBe(3)
})

test('importing more than 200 cards into a new deck uploads them all', async ({ page }) => {
  await signIn(page.request)
  const name = unique('Big import')
  await createDeckSignedIn(page, name)
  await page.getByRole('link', { name: 'Import cards' }).click()
  const lines = Array.from({ length: 250 }, (_, i) => `term ${i}\tmeaning ${i}`).join('\n')
  await page.getByLabel(/Paste an AI answer/).fill(lines)
  await page.getByRole('button', { name: 'Add 250 cards' }).click()
  await expect(page.getByText('250 to review')).toBeVisible({ timeout: SYNC_TIMEOUT })
  await expect.poll(async () => (await serverDeck(page.request, name)).cards.length, { timeout: 15_000 }).toBe(250)
  // The following download deletes no card on the device.
  await page.reload()
  await expect(page.getByText('250 to review')).toBeVisible({ timeout: SYNC_TIMEOUT })
})

test('an open batch left by a page that could not send is sent on the next load', async ({ page }) => {
  await signIn(page.request)
  const name = unique('Leftover batch')
  await createDeckSignedIn(page, name)
  for (const word of ['x', 'y', 'z']) await addCard(page, word, word.toUpperCase())
  await expect.poll(async () => (await serverDeck(page.request, name)).cards.length).toBe(3)

  // Offline when leaving the page: the open batch cannot be sent.
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await reviewEasy(page, 2)
  // The screen moves to the next question only after the review is written to IndexedDB.
  await expect(page.getByText('1 card left')).toBeVisible()
  await page.context().setOffline(true)
  await page.goto('about:blank').catch(() => undefined)
  // Chromium may still send the keepalive while offline, and that copy may lack the last review.
  // Even so, after reopening, every review must be on the server.
  expect((await serverDeck(page.request, name)).states.length).toBeLessThanOrEqual(2)

  await page.context().setOffline(false)
  await openSignedIn(page)
  await expect.poll(async () => (await serverDeck(page.request, name)).states.length, { timeout: SYNC_TIMEOUT }).toBe(2)
})

test('a refused batch still saves the schedule, so the next download does not undo it', async ({ page }) => {
  await signIn(page.request)
  const name = unique('Refused batch')
  await createDeckSignedIn(page, name)
  await addCard(page, 'only', 'card')
  await expect.poll(async () => (await serverDeck(page.request, name)).cards.length).toBe(1)

  await page.route('**/api/reviews', (route) =>
    route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"bad_request"}' }),
  )
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await reviewEasy(page, 1)
  await expect(page.getByRole('heading', { name: 'Nice work!' })).toBeVisible()
  await expect.poll(async () => (await serverDeck(page.request, name)).states.length).toBe(1)

  await page.goto('/')
  const row = page.getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) })
  await expect(row).toContainText('1 card · 0 to review')
})

test('a second device sees decks and reviews after opening the app', async ({ page, browser }) => {
  await signIn(page.request)
  const name = unique('Two devices')
  await createDeckSignedIn(page, name)
  await addCard(page, 'hello', 'xin chào')
  // Changes are collected and sent after about 1 second.
  await expect.poll(async () => (await serverDeck(page.request, name)).cards.length).toBe(1)

  const other = await browser.newContext()
  const second = await other.newPage()
  await signIn(second.request)
  await openSignedIn(second)
  await expect(second.getByRole('link', { name, exact: true })).toBeVisible()

  // Device one finishes a session; device two reloads and sees the card is no longer due.
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await reviewEasy(page, 1)
  await expect(page.getByRole('heading', { name: 'Nice work!' })).toBeVisible()
  await expect(page.getByText(/^\+\d+ XP$/)).toBeVisible()
  await expect.poll(async () => (await serverDeck(page.request, name)).states.length).toBe(1)

  await second.reload()
  const row = second.getByRole('listitem').filter({ has: second.getByRole('link', { name, exact: true }) })
  await expect(row).toContainText('1 card · 0 to review', { timeout: SYNC_TIMEOUT })
  await other.close()
})

async function pushToServer(request: APIRequestContext, data: object) {
  const res = await request.post('/api/sync/push', { data, headers: { origin: 'http://localhost:4173' } })
  expect(res.status()).toBe(200)
}

/** Holds back the matching requests until release is called. */
async function hold(page: Page, url: string, matches: (body: string | null) => boolean = () => true) {
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  let seen = () => {}
  const reached = new Promise<void>((resolve) => (seen = resolve))
  await page.route(url, async (route) => {
    if (!matches(route.request().postData())) return route.continue()
    // Fetch the response first, then hold it, so the content is as of the time of sending.
    const response = await route.fetch()
    seen()
    await released
    await route.fulfill({ response })
  })
  return { reached, release }
}

test('a restored schedule reaches the account and survives the next download', async ({ page }) => {
  await signIn(page.request)
  await openSignedIn(page)
  const name = unique('Restored')
  const now = Date.now()
  const deckId = crypto.randomUUID()
  const cardId = crypto.randomUUID()
  const backup = {
    format: 'flashcards-backup',
    version: 1,
    exportedAt: now,
    decks: [{ id: deckId, name, createdAt: now, updatedAt: now }],
    cards: [{ id: cardId, deckId, front: 'bàn', back: 'table', createdAt: now, updatedAt: now }],
    cardStates: [
      {
        cardId,
        deckId,
        due: now + 5 * 86_400_000,
        stability: 5,
        difficulty: 5,
        scheduledDays: 5,
        learningSteps: 0,
        reps: 7,
        lapses: 0,
        state: 2,
        lastReview: now - 1000,
        fsrsVersion: 6,
      },
    ],
    reviews: [],
  }
  await page.getByRole('link', { name: 'Back up or restore' }).click()
  await page
    .getByLabel('Backup file')
    .setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) })
  await page.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(page.getByText('Your decks are restored.')).toBeVisible()

  await expect.poll(async () => (await serverDeck(page.request, name)).states, { timeout: SYNC_TIMEOUT }).toMatchObject([{ reps: 7 }])
  await openSignedIn(page)
  const states = await readStore(page, 'cardStates')
  expect(states.find((s) => s.cardId === cardId)).toMatchObject({ reps: 7 })
})

test('deleting a deck while a download is running does not bring its cards back', async ({ page }) => {
  await signIn(page.request)
  const name = unique('Deleted midway')
  await createDeckSignedIn(page, name)
  await addCard(page, 'ghost', 'card')
  await expect.poll(async () => (await serverDeck(page.request, name)).cards.length).toBe(1)
  const deckId = (await serverDeck(page.request, name)).deck!.id

  const download = await hold(page, '**/api/sync')
  await page.reload()
  await download.reached
  await page.getByRole('button', { name: 'Delete deck' }).click()
  await confirmIn(page, 'Delete deck')
  await expect(page).toHaveURL('/')
  download.release()
  await expect(page.locator('html')).toHaveAttribute('data-sync', 'synced', { timeout: SYNC_TIMEOUT })
  expect((await readStore(page, 'cards')).filter((c) => c.deckId === deckId)).toEqual([])
})

test('several triggers during one sync cause a single follow-up', async ({ page }) => {
  await signIn(page.request)
  await openSignedIn(page)
  let downloads = 0
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/api/sync') downloads++
  })
  const download = await hold(page, '**/api/sync')
  const trigger = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await trigger()
  await download.reached
  for (let i = 0; i < 5; i++) await trigger()
  download.release()
  await expect.poll(() => downloads, { timeout: SYNC_TIMEOUT }).toBe(2)
  // Extra runs, if any, would follow right after.
  await page.waitForTimeout(3_000)
  expect(downloads).toBe(2)
})

test('cards added and reviewed during the first upload are kept', async ({ page }) => {
  const name = unique('Busy upload')
  await createDeck(page, name)
  await addCard(page, 'early', '1')
  await signIn(page.request)
  // Hold the first state/card push, that is, after the data has been read.
  const upload = await hold(page, '**/api/sync/push', (body) => body?.includes('"front":"early"') ?? false)
  await page.reload()
  await upload.reached
  await addCard(page, 'late', '2')
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await reviewEasy(page, 2)
  await expect(page.getByRole('heading', { name: 'Nice work!' })).toBeVisible()
  upload.release()

  await expect.poll(async () => (await serverDeck(page.request, name)).cards.length, { timeout: SYNC_TIMEOUT }).toBe(2)
  await expect.poll(async () => (await serverDeck(page.request, name)).states.length, { timeout: SYNC_TIMEOUT }).toBe(2)
})

test('an edit and a delete win even when this device’s clock is behind', async ({ page }) => {
  await signIn(page.request)
  const name = unique('Slow clock')
  const ahead = Date.now() + 120_000
  const deckId = crypto.randomUUID()
  const card = (front: string) => ({ id: crypto.randomUUID(), deckId, front, back: 'x', createdAt: ahead, updatedAt: ahead })
  await pushToServer(page.request, {
    decks: [{ id: deckId, name, createdAt: ahead, updatedAt: ahead }],
    cards: [card('edit me'), card('delete me')],
  })
  await openSignedIn(page)
  await page.getByRole('link', { name, exact: true }).click()
  await page.getByRole('button', { name: 'Edit edit me' }).click()
  const row = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Save' }) })
  await row.getByLabel('Question').fill('edited')
  await row.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('button', { name: 'Delete delete me' }).click()
  await confirmIn(page, 'Delete')
  await expect
    .poll(async () => (await serverDeck(page.request, name)).cards.map((c) => c.front), { timeout: SYNC_TIMEOUT })
    .toEqual(['edited'])
})

test('restoring a backup brings back a deleted deck and a deleted card for good', async ({ page }) => {
  await signIn(page.request)
  const gone = unique('Deleted deck')
  const kept = unique('Kept deck')
  await createDeckSignedIn(page, gone)
  await addCard(page, 'one', '1')
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await reviewEasy(page, 1)
  await expect(page.getByRole('heading', { name: 'Nice work!' })).toBeVisible()
  await expect.poll(async () => (await serverDeck(page.request, gone)).states.length, { timeout: SYNC_TIMEOUT }).toBe(1)
  await createDeckSignedIn(page, kept)
  await addCard(page, 'stays', '1')
  await addCard(page, 'goes', '2')
  await expect.poll(async () => (await serverDeck(page.request, kept)).cards.length, { timeout: SYNC_TIMEOUT }).toBe(2)

  await openSignedIn(page)
  await page.getByRole('link', { name: 'Back up or restore' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download backup' }).click()
  const file = await (await download).path()

  await openSignedIn(page)
  await page.getByRole('link', { name: kept, exact: true }).click()
  await page.getByRole('button', { name: 'Delete goes' }).click()
  await confirmIn(page, 'Delete')
  // Wait for the delete to be written to IndexedDB before leaving the page.
  await expect(page.getByRole('button', { name: 'Delete goes' })).toBeHidden()
  await openSignedIn(page)
  await page.getByRole('link', { name: gone, exact: true }).click()
  await page.getByRole('button', { name: 'Delete deck' }).click()
  await confirmIn(page, 'Delete deck')
  await expect.poll(async () => (await serverDeck(page.request, gone)).deck, { timeout: SYNC_TIMEOUT }).toBeUndefined()
  expect((await serverDeck(page.request, kept)).cards).toHaveLength(1)

  await openSignedIn(page)
  await page.getByRole('link', { name: 'Back up or restore' }).click()
  await page.getByLabel('Backup file').setInputFiles(file)
  await page.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(page.getByText('Your decks are restored.')).toBeVisible()

  await expect.poll(async () => (await serverDeck(page.request, gone)).cards.length, { timeout: SYNC_TIMEOUT }).toBe(1)
  expect((await serverDeck(page.request, gone)).states).toMatchObject([{ reps: 1 }])
  expect((await serverDeck(page.request, kept)).cards).toHaveLength(2)
  await openSignedIn(page)
  const row = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: gone, exact: true }) })
  await expect(row).toContainText('1 card · 0 to review')
})

test('a download writes only the rows that changed', async ({ page }) => {
  await signIn(page.request)
  const name = unique('Few writes')
  const now = Date.now()
  const deckId = crypto.randomUUID()
  const cards = Array.from({ length: 150 }, (_, i) => ({
    id: crypto.randomUUID(),
    deckId,
    front: `front ${i}`,
    back: 'x',
    createdAt: now + i,
    updatedAt: now,
  }))
  await pushToServer(page.request, { decks: [{ id: deckId, name, createdAt: now, updatedAt: now }], cards })
  await openSignedIn(page)

  // Another device edits a card. Count writes to the cards store on the next page load.
  await pushToServer(page.request, { cards: [{ ...cards[0]!, front: 'changed', updatedAt: now + 1 }] })
  await page.addInitScript(() => {
    const counts = window as unknown as { cardWrites: string[] }
    counts.cardWrites = []
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: { id: string }, key?: IDBValidKey) {
      if (this.name === 'cards') counts.cardWrites.push(value.id)
      return key === undefined ? put.call(this, value) : put.call(this, value, key)
    }
  })
  await openSignedIn(page)
  const writes = await page.evaluate(() => (window as unknown as { cardWrites: string[] }).cardWrites)
  const mine = new Set<string>(cards.map((c) => c.id))
  expect(writes.filter((id) => mine.has(id))).toEqual([cards[0]!.id])
  expect((await readStore(page, 'cards')).find((c) => c.id === cards[0]!.id)).toMatchObject({ front: 'changed' })
})
