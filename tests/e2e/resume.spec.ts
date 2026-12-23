import { expect, test, type Page } from '@playwright/test'
import { addCard, confirmIn, createDeck, readStore } from './helpers'

// Resuming an unfinished practice round. The unfinished round is in the IndexedDB meta store, key `practice:<deckId>`.

const CARDS: Record<string, string> = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6' }
const BACKS = Object.values(CARDS)

async function makeDeck(page: Page, name = 'Numbers') {
  await createDeck(page, name)
  for (const [front, back] of Object.entries(CARDS)) await addCard(page, front, back)
}

/** The side being asked: the first large text in the card area. */
const asked = async (page: Page) => (await page.locator('section p').first().textContent())!.trim()

const left = (n: number) => (n === 1 ? '1 card left' : `${n} cards left`)

async function practiceProgress(page: Page) {
  const rows = await readStore(page, 'meta')
  return rows.filter((r) => String(r.key).startsWith('practice:'))
}

async function writeProgress(page: Page, change: (value: Record<string, unknown>) => unknown) {
  const [row] = await practiceProgress(page)
  expect(row, 'a saved practice session').toBeDefined()
  await page.evaluate(
    (next) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('flashcards')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const tx = open.result.transaction('meta', 'readwrite')
          tx.objectStore('meta').put(next)
          tx.oncomplete = () => {
            open.result.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
    { key: row!.key, value: change(row!.value as Record<string, unknown>) },
  )
}

/**
 * Flips the card and rates it, then waits until the review is written (the progress bar advances or the round ends). Returns the side just asked.
 * IndexedDB in Playwright's WebKit writes slowly, so without waiting it is easy to read the old card or reload too early.
 */
async function flip(page: Page, rating: 'Got it' | 'Show again') {
  const reveal = page.getByRole('button', { name: 'Show answer' })
  await expect(reveal).toBeVisible()
  // Read once, without waiting: the progress bar disappears when the round ends.
  const progress = () => page.evaluate(() => document.querySelector('progress')?.getAttribute('value') ?? 'done')
  const before = await progress()
  const front = await asked(page)
  await reveal.click()
  await page.getByRole('button', { name: rating }).click()
  await expect.poll(progress, { timeout: 15_000 }).not.toBe(before)
  return front
}

const practiceReviews = async (page: Page) => (await readStore(page, 'reviews')).filter((r) => r.scheduled === false)

test('after 3 answers and a reload, the same session continues with the same cards, count, mistakes and options', async ({
  page,
}) => {
  await makeDeck(page)
  await page.getByRole('link', { name: 'Practice freely' }).click()
  await page.getByLabel('Answer with the front').check()
  await expect(page.getByText(left(6))).toBeVisible()

  const missed = await flip(page, 'Show again')
  await expect(page.getByText(left(6))).toBeVisible()
  const done = [await flip(page, 'Got it')]
  await expect(page.getByText(left(5))).toBeVisible()
  done.push(await flip(page, 'Got it'))
  await expect(page.getByText(left(4))).toBeVisible()
  const next = await asked(page)
  // Swapped sides: the question is the back.
  expect([missed, ...done, next].every((q) => BACKS.includes(q))).toBe(true)

  // Toggle the swap option without grading another question: a reload still keeps the last choice.
  const savedReversed = async () => ((await practiceProgress(page))[0]?.value as { reversed?: boolean })?.reversed
  await page.getByLabel('Answer with the front').uncheck()
  await expect.poll(savedReversed, { timeout: 30_000 }).toBe(false)
  await page.getByLabel('Answer with the front').check()
  await expect.poll(savedReversed, { timeout: 30_000 }).toBe(true)

  await page.reload()
  await expect(page.getByRole('heading', { name: 'Pick up where you left off?' })).toBeFocused()
  await expect(page.getByText('You answered 3 questions. 4 cards left')).toBeVisible()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText(left(4))).toBeVisible()
  await expect(page.getByLabel('Answer with the front')).toBeChecked()
  expect(await asked(page)).toBe(next)

  const rest: string[] = []
  for (let n = 4; n > 0; n--) {
    await expect(page.getByText(left(n))).toBeVisible()
    rest.push(await flip(page, 'Got it'))
  }
  await expect(page.getByRole('heading', { name: 'Nice work!' })).toBeVisible()
  await expect(page.getByText('7 answers recorded.')).toBeVisible()
  // Cards finished before the reload are not asked again; a card answered wrong comes back at the end of the round.
  expect(rest.sort()).toEqual(BACKS.filter((b) => !done.includes(b)).sort())
  expect(rest).toContain(missed)
  const mistakes = page.getByRole('heading', { name: 'Worth another look' }).locator('xpath=..').getByRole('listitem')
  await expect(mistakes).toHaveCount(1)
  await expect(mistakes).toContainText(missed)

  // Each answer records one review (and counts XP only once). Once the round ends there is nothing to resume.
  expect(await practiceReviews(page)).toHaveLength(7)
  expect(await practiceProgress(page)).toHaveLength(0)
  await page.reload()
  await expect(page.getByText(left(6))).toBeVisible()
})

/**
 * Keeps a transaction open on the review log, so the app's next write cannot commit before the page closes.
 * This makes "closed right after answering" happen every time, not only on a slow device.
 */
const stallWrites = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('flashcards')
        open.onsuccess = () => {
          const tx = open.result.transaction('reviews', 'readwrite')
          const spin = () => {
            tx.objectStore('reviews').count().onsuccess = spin
          }
          spin()
          resolve()
        }
      }),
  )

test('an answer survives leaving the page before it was saved', async ({ page }) => {
  await makeDeck(page)
  await page.getByRole('link', { name: 'Practice freely' }).click()
  await page.getByRole('button', { name: 'Show answer' }).click()
  await stallWrites(page)
  await page.getByRole('button', { name: 'Got it' }).click()
  await page.reload()

  await expect(page.getByText(/You answered 1 question\b/)).toBeVisible({ timeout: 30_000 })
  expect(await practiceReviews(page)).toHaveLength(1)
  // Loading again does not apply it a second time.
  await page.reload()
  await expect(page.getByText(/You answered 1 question\b/)).toBeVisible({ timeout: 30_000 })
  expect(await practiceReviews(page)).toHaveLength(1)
})

test('a scheduled review survives leaving the page before it was saved', async ({ page }) => {
  await makeDeck(page)
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await page.getByRole('button', { name: 'Show answer' }).click()
  await stallWrites(page)
  await page.getByRole('button', { name: 'Easy' }).click()
  await page.reload()

  await expect(page.getByText(left(5))).toBeVisible({ timeout: 30_000 })
  expect(await readStore(page, 'reviews')).toHaveLength(1)
  expect(await readStore(page, 'cardStates')).toHaveLength(1)
})

test('a card answered again after its replay failed is recorded once', async ({ page }) => {
  // While the flag is set, adding to the review log fails, as a broken or full IndexedDB would.
  await page.addInitScript(() => {
    const add = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (...args: Parameters<typeof add>) {
      if (this.name === 'reviews' && sessionStorage.getItem('fail-reviews')) throw new DOMException('test', 'UnknownError')
      return add.apply(this, args)
    }
  })
  await makeDeck(page)
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await page.getByRole('button', { name: 'Show answer' }).click()
  await stallWrites(page)
  await page.evaluate(() => sessionStorage.setItem('fail-reviews', '1'))
  await page.getByRole('button', { name: 'Easy' }).click()
  await page.reload()

  // The replay failed, so the card is still there to be answered. Reviewing is not blocked.
  await expect(page.getByText(left(6))).toBeVisible({ timeout: 30_000 })
  await page.evaluate(() => sessionStorage.removeItem('fail-reviews'))
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: 'Easy' }).click()
  await expect(page.getByText(left(5))).toBeVisible({ timeout: 30_000 })

  await page.reload()
  await expect(page.getByText(left(5))).toBeVisible({ timeout: 30_000 })
  expect(await readStore(page, 'reviews')).toHaveLength(1)
})

test('start over drops the saved session, and the often forgotten option comes back on resume', async ({ page }) => {
  await makeDeck(page)
  await page.getByRole('link', { name: 'Practice freely' }).click()
  await flip(page, 'Got it')
  await page.reload()
  await page.getByRole('button', { name: 'Start over' }).click()
  await expect(page.getByText(left(6))).toBeVisible()
  expect(await practiceProgress(page)).toHaveLength(0)
  await page.reload()
  await expect(page.getByText(left(6))).toBeVisible()

  // Three often-forgotten cards (forgotten 2 times), made by editing the review states in IndexedDB.
  const cards = await readStore(page, 'cards')
  await page.evaluate(
    (rows) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('flashcards')
        open.onsuccess = () => {
          const tx = open.result.transaction('cardStates', 'readwrite')
          for (const row of rows) tx.objectStore('cardStates').put(row)
          tx.oncomplete = () => {
            open.result.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
    cards.slice(0, 3).map((c) => ({
      cardId: c.id,
      deckId: c.deckId,
      due: Date.now() + 5 * 86_400_000,
      stability: 3,
      difficulty: 6,
      scheduledDays: 5,
      learningSteps: 0,
      reps: 6,
      lapses: 2,
      state: 2,
      lastReview: Date.now() - 86_400_000,
      fsrsVersion: 6,
    })),
  )
  await page.reload()
  await page.getByLabel('Only cards I often forget (3)').check()
  await expect(page.getByText(left(3))).toBeVisible()
  await flip(page, 'Got it')
  await page.reload()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText(left(2))).toBeVisible()
  await expect(page.getByLabel('Only cards I often forget (3)')).toBeChecked()
})

test('deleted cards are skipped and edited cards show their new content', async ({ page }) => {
  await makeDeck(page)
  await page.getByRole('link', { name: 'Practice freely' }).click()
  await flip(page, 'Got it')
  await flip(page, 'Got it')
  await expect(page.getByText(left(4))).toBeVisible()

  const [saved] = await practiceProgress(page)
  const cards = await readStore(page, 'cards')
  const frontOf = (id: unknown) => String(cards.find((c) => c.id === id)!.front)
  const queue = (saved!.value as { queue: string[] }).queue.map(frontOf)
  const [removed, edited] = [queue[0]!, queue[1]!]

  await page.getByRole('link', { name: 'Back to deck' }).click()
  await page.getByRole('button', { name: `Delete ${removed}` }).click()
  await confirmIn(page, 'Delete')
  await page.getByRole('button', { name: `Edit ${edited}` }).click()
  const row = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Save' }) })
  await row.getByLabel('Answer').fill('edited answer')
  await row.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('edited answer')).toBeVisible()

  await page.getByRole('link', { name: 'Practice freely' }).click()
  await expect(page.getByText('You answered 2 questions. 3 cards left')).toBeVisible()
  await page.getByRole('button', { name: 'Continue' }).click()
  expect(await asked(page)).toBe(edited)
  await page.getByRole('button', { name: 'Show answer' }).click()
  await expect(page.getByRole('status').getByText('edited answer', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Got it' }).click()
  const rest = [edited, await flip(page, 'Got it'), await flip(page, 'Got it')]
  await expect(page.getByRole('heading', { name: 'Nice work!' })).toBeVisible()
  expect(rest).not.toContain(removed)
  expect(rest.sort()).toEqual(queue.slice(1).sort())
})

test('a session older than 24 hours or broken saved data starts a new session without an error', async ({ page }) => {
  await makeDeck(page)
  await page.getByRole('link', { name: 'Practice freely' }).click()
  await flip(page, 'Got it')
  await writeProgress(page, (v) => ({ ...v, savedAt: Date.now() - 25 * 60 * 60 * 1000 }))
  await page.reload()
  await expect(page.getByText(left(6))).toBeVisible()
  await expect(page.getByRole('button', { name: 'Continue' })).toHaveCount(0)
  await expect.poll(async () => (await practiceProgress(page)).length).toBe(0)

  for (const broken of [() => 'garbage', (v: Record<string, unknown>) => ({ ...v, queue: 'one', answers: -1 })]) {
    await flip(page, 'Got it')
    await writeProgress(page, broken)
    await page.reload()
    await expect(page.getByText(left(6))).toBeVisible()
    await expect(page.getByRole('button', { name: 'Continue' })).toHaveCount(0)
    await expect(page.getByText('Something went wrong')).toHaveCount(0)
  }
})

test('signing out removes the saved session', async ({ page }) => {
  test.setTimeout(90_000)
  const name = `Resume ${Date.now()}-${Math.floor(Math.random() * 1e6)}`
  const res = await page.request.post('/api/auth/dev/sign-in', {
    data: { email: 'owner@example.com' },
    headers: { origin: 'http://localhost:4173' },
  })
  expect(res.status()).toBe(200)
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-sync', 'synced', { timeout: 30_000 })
  await makeDeck(page, name)
  await page.getByRole('link', { name: 'Practice freely' }).click()
  await flip(page, 'Got it')
  await expect.poll(async () => (await practiceProgress(page)).length).toBe(1)

  await page.getByRole('link', { name: 'Back to deck' }).click()
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible({ timeout: 30_000 })
  expect(await practiceProgress(page)).toHaveLength(0)

  // Clean up the deck on the server so the local D1 does not grow.
  await page.request.post('/api/auth/dev/sign-in', {
    data: { email: 'owner@example.com' },
    headers: { origin: 'http://localhost:4173' },
  })
  const snap = (await (await page.request.get('/api/sync')).json()) as { decks: { id: string; name: string }[] }
  const deletions = snap.decks.filter((d) => d.name === name).map((d) => ({ kind: 'deck', id: d.id, deletedAt: Date.now() + 600_000 }))
  if (deletions.length) {
    await page.request.post('/api/sync/push', { data: { deletions }, headers: { origin: 'http://localhost:4173' } })
  }
})
