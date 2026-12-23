import { expect, test, type Page } from '@playwright/test'
import { addCard, createDeck, expectNoSidewaysScroll } from './helpers'

// AI explanation after a wrong answer. The /api/ai/* routes are intercepted and answered with fakes: e2e never calls real AI.

interface SentRequest {
  requestId: string
  cardId: string
  front: string
  back: string
  regenerate: boolean
}
type Reply = { status: number; body: unknown } | 'offline'

async function fakeAi(page: Page, reply: (request: SentRequest, call: number) => Reply) {
  const sent: SentRequest[] = []
  await page.route('**/api/ai/status', (route) => route.fulfill({ json: { percentLeft: 90 } }))
  await page.route('**/api/ai/explain', (route) => {
    const request = route.request().postDataJSON() as SentRequest
    sent.push(request)
    const r = reply(request, sent.length)
    return r === 'offline' ? route.abort() : route.fulfill({ status: r.status, json: r.body })
  })
  return sent
}

async function answerWrong(page: Page) {
  await createDeck(page, 'Biology')
  await addCard(page, 'Energy of the cell', 'mitochondria')
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await page.getByLabel('Question type').selectOption('Type the answer')
  await page.getByLabel('Your answer').fill('nucleus')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Not quite')).toBeVisible()
}

const explainButton = (page: Page) => page.getByRole('button', { name: 'Explain', exact: true })

test('signed out: no Explain button', async ({ page }) => {
  await answerWrong(page)
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible()
  await expect(explainButton(page)).toHaveCount(0)
})

test('explains a wrong answer by keyboard, then explains again on request', async ({ page }) => {
  const sent = await fakeAi(page, (_, call) => ({ status: 200, body: { text: `Mitochondria make ATP. <b>${call}</b>` } }))
  await answerWrong(page)

  // Enter on the Explain button opens the explanation and does not grade this answer.
  await explainButton(page).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Mitochondria make ATP. <b>1</b>')).toBeVisible()
  await expect(page.getByText('AI can make mistakes.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible()
  expect(sent[0]).toMatchObject({ front: 'Energy of the cell', back: 'mitochondria', regenerate: false })
  await expectNoSidewaysScroll(page)

  await page.getByRole('button', { name: 'Explain again (uses AI)' }).click()
  await expect(page.getByText('Mitochondria make ATP. <b>2</b>')).toBeVisible()
  expect(sent[1]!.regenerate).toBe(true)
  expect(sent[1]!.requestId).not.toBe(sent[0]!.requestId)

  await page.getByRole('button', { name: 'Continue' }).click()
  // A wrong answer is asked again in the session; the previous question's explanation is no longer shown.
  await expect(page.getByLabel('Your answer')).toBeFocused()
  await expect(page.getByText('Mitochondria make ATP.')).toHaveCount(0)
})

test('after a lost connection, trying again reuses the same request so no AI is spent twice', async ({ page }) => {
  const sent = await fakeAi(page, (_, call) => (call === 1 ? 'offline' : { status: 200, body: { text: 'Because.' } }))
  await answerWrong(page)
  await explainButton(page).click()
  await expect(page.getByText("We lost the connection. Press Explain again; it won't use more AI.")).toBeVisible()
  await explainButton(page).click()
  await expect(page.getByText('Because.')).toBeVisible()
  expect(sent[1]!.requestId).toBe(sent[0]!.requestId)
})

test('explaining again offline keeps the old text, and retrying still makes a new one', async ({ page }) => {
  const sent = await fakeAi(page, (_, call) => (call === 2 ? 'offline' : { status: 200, body: { text: `Version ${call}` } }))
  await answerWrong(page)
  await explainButton(page).click()
  await expect(page.getByText('Version 1')).toBeVisible()
  const again = page.getByRole('button', { name: 'Explain again (uses AI)' })
  await again.click()
  await expect(page.getByText("We lost the connection. Press Explain again; it won't use more AI.")).toBeVisible()
  await expect(page.getByText('Version 1')).toBeVisible()
  await again.click()
  await expect(page.getByText('Version 3')).toBeVisible()
  expect(sent[2]).toMatchObject({ requestId: sent[1]!.requestId, regenerate: true })
})

test('shows the daily limit without blocking the review', async ({ page }) => {
  await fakeAi(page, () => ({ status: 429, body: { error: 'ai_limit_day' } }))
  await answerWrong(page)
  await explainButton(page).click()
  await expect(page.getByText("There's no AI left today.")).toBeVisible()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByLabel('Your answer')).toBeFocused()
})

test('flip cards rated Again can be explained from the missed list', async ({ page }) => {
  await fakeAi(page, () => ({ status: 200, body: { text: 'Paris is the capital.' } }))
  await createDeck(page, 'Geo')
  await addCard(page, 'Capital of France', 'Paris')
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: /Again/ }).click()
  // An Again card is asked again in the session; answer Easy until the session ends.
  const heading = page.getByRole('heading', { name: 'Worth another look' })
  const showAnswer = page.getByRole('button', { name: 'Show answer' })
  for (let i = 0; i < 5; i++) {
    await expect(showAnswer.or(heading)).toBeVisible()
    if (await heading.isVisible()) break
    await showAnswer.click()
    await page.getByRole('button', { name: /Easy/ }).click()
  }
  const missed = page.getByRole('listitem').filter({ hasText: 'Capital of France' })
  await missed.getByRole('button', { name: 'Explain', exact: true }).click()
  await expect(missed.getByText('Paris is the capital.')).toBeVisible()
})
