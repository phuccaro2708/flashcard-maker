import { expect, type Page } from '@playwright/test'
import { addCard, createDeck, expectNoSidewaysScroll, readStore, test } from './helpers'

// Free practice options: swapped sides and only often-forgotten cards. The review schedule must not change.

const COUNTRIES: Record<string, string> = { Paris: 'France', Tokyo: 'Japan', Lima: 'Peru', Nairobi: 'Kenya' }
const CLOZE = 'Water boils at ____ °C.'

async function makeDeck(page: Page) {
  await createDeck(page, 'Capitals')
  for (const [city, country] of Object.entries(COUNTRIES)) await addCard(page, country, city)
  await addCard(page, CLOZE, '100')
}

/** The side being asked: the first large text in the card area. */
const asked = (page: Page) => page.locator('section p').first()

/** Writes a review state for every card; those whose front is in the list were forgotten `lapses` times. */
async function seedStates(page: Page, lapsesByFront: Record<string, number>) {
  const cards = await readStore(page, 'cards')
  const states = cards.map((c) => ({
    cardId: c.id,
    deckId: c.deckId,
    due: Date.now() + 5 * 86_400_000,
    stability: 3,
    difficulty: 6,
    scheduledDays: 5,
    learningSteps: 0,
    reps: 6,
    lapses: lapsesByFront[String(c.front)] ?? 0,
    state: 2,
    lastReview: Date.now() - 86_400_000,
    fsrsVersion: 6,
  }))
  await page.evaluate(
    (rows) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('flashcards')
        open.onerror = () => reject(open.error)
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
    states,
  )
}

const left = (n: number) => (n === 1 ? '1 card left' : `${n} cards left`)

const sortedStates = async (page: Page) =>
  (await readStore(page, 'cardStates')).sort((a, b) => String(a.cardId).localeCompare(String(b.cardId)))

test('answering with the front works by keyboard in every question type, and the schedule stays the same', async ({
  page,
}) => {
  await makeDeck(page)
  await seedStates(page, {})
  const before = await sortedStates(page)
  await page.getByRole('link', { name: 'Practice freely' }).click()
  await expect(page.getByLabel(/Only cards? I often forget/)).toHaveCount(0)

  const reversed = page.getByLabel('Answer with the front')
  await reversed.focus()
  await page.keyboard.press('Space')
  await expect(reversed).toBeChecked()
  await expectNoSidewaysScroll(page)

  // Answer all 5 cards, one question type per card; the fill-in-the-blank card always keeps its direction.
  const modes = ['Flip the card', 'Multiple choice', 'Type the answer', 'Mixed', 'Type the answer']
  for (const [i, mode] of modes.entries()) {
    await expect(page.getByText(left(5 - i))).toBeVisible()
    await page.getByLabel('Question type').selectOption(mode)
    const front = (await asked(page).textContent())!.trim()
    if (front === '100') throw new Error('fill-in card was reversed')
    const answer = front === CLOZE ? '100' : COUNTRIES[front]
    expect(answer, `asked "${front}"`).toBeDefined()

    const reveal = page.getByRole('button', { name: 'Show answer' })
    const input = page.getByLabel('Your answer')
    const choices = page.getByRole('list').getByRole('button')
    await expect(reveal.or(input).or(choices.first())).toBeVisible()

    if (await reveal.isVisible()) {
      // Keyboard only: focus the button, Enter flips, key 2 rates "Got it".
      await reveal.focus()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('status').getByText(answer!, { exact: true })).toBeVisible()
      await page.keyboard.press('2')
    } else if (await input.isVisible()) {
      await input.fill(answer!)
      await page.keyboard.press('Enter')
      await expect(page.getByText('Correct')).toBeVisible()
      await page.keyboard.press('Enter')
    } else {
      // The distractors are the fronts of other cards.
      const options = (await choices.allTextContents()).map((o) => o.replace(/^\d/, '').trim())
      expect(options.every((o) => Object.values(COUNTRIES).includes(o))).toBe(true)
      await page.keyboard.press(String(options.indexOf(answer!) + 1))
      await expect(page.getByText('Correct')).toBeVisible()
      await page.keyboard.press('Enter')
    }
  }
  await expect(page.getByRole('heading', { name: 'Nice work!' })).toBeVisible()
  expect(await sortedStates(page)).toEqual(before)

  // The option is remembered on the device.
  await page.reload()
  await expect(page.getByLabel('Answer with the front')).toBeChecked()
})

test('only the often forgotten cards are asked when chosen, and the option hides without them', async ({ page }) => {
  await makeDeck(page)
  await seedStates(page, { France: 2, Peru: 3, Japan: 1 })
  const before = await sortedStates(page)
  await page.getByRole('link', { name: 'Practice freely' }).click()
  await expect(page.getByText('5 cards left')).toBeVisible()

  const hardOnly = page.getByLabel('Only cards I often forget (2)')
  await hardOnly.focus()
  await page.keyboard.press('Space')
  await expect(page.getByText('2 cards left')).toBeVisible()
  // The new round keeps focus on the checkbox just ticked, and the question's shortcuts still work from there.
  await expect(page.getByLabel('Only cards I often forget (2)')).toBeChecked()
  await expect(page.getByLabel('Only cards I often forget (2)')).toBeFocused()

  const seen: string[] = [(await asked(page).textContent())!.trim()]
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Got it' })).toBeVisible()
  await page.keyboard.press('2')
  await expect(page.getByText(left(1))).toBeVisible()
  seen.push((await asked(page).textContent())!.trim())
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: 'Got it' }).click()
  await expect(page.getByRole('heading', { name: 'Nice work!' })).toBeVisible()
  expect(seen.sort()).toEqual(['France', 'Peru'])
  expect(await sortedStates(page)).toEqual(before)
})
