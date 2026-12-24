import { expect, type Page } from '@playwright/test'
import { createDeck, expectNoSidewaysScroll, test } from './helpers'

// Making cards with the app's AI. Every /api/ai/* route is intercepted and answered with fakes: e2e never calls real AI.

interface SentRequest {
  requestId: string
  text: string
  maxCards: number
}
type Reply = { status: number; body: unknown } | 'offline'

/** Fakes the AI server. Returns the list of requests sent. */
async function fakeAi(page: Page, reply: (request: SentRequest, call: number) => Reply, percentLeft = 93) {
  const sent: SentRequest[] = []
  await page.route('**/api/ai/status', (route) => route.fulfill({ json: { percentLeft } }))
  await page.route('**/api/ai/cards', (route) => {
    const request = route.request().postDataJSON() as SentRequest
    sent.push(request)
    const r = reply(request, sent.length)
    return r === 'offline' ? route.abort() : route.fulfill({ status: r.status, json: r.body })
  })
  return sent
}

const ok = (...cards: { front: string; back: string; quote: string }[]): Reply => ({ status: 200, body: { cards } })

async function openImport(page: Page) {
  await createDeck(page, 'AI')
  await page.getByRole('link', { name: 'Import cards' }).click()
}

const notes = (page: Page) => page.getByLabel('Your notes')
const make = (page: Page) => page.getByRole('button', { name: 'Make cards', exact: true })
const cardItem = (page: Page, front: string) => page.getByRole('listitem').filter({ hasText: front })

test('signed out: only the prompt is offered', async ({ page }) => {
  await openImport(page)
  await expect(page.getByRole('heading', { name: 'Make cards with your own AI' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copy prompt' })).toBeVisible()
  await expect(make(page)).toHaveCount(0)
})

test('makes cards, then lets you check, edit and remove them before adding', async ({ page }) => {
  const sent = await fakeAi(page, () =>
    ok(
      { front: 'What makes energy?', back: 'Mitochondria', quote: 'Mitochondria make energy.' },
      { front: 'Who found them?', back: 'Nobody knows', quote: 'They were found on the Moon.' },
      { front: '<b>Bold</b> question', back: 'Plain', quote: 'Plants use sunlight.' },
    ),
  )
  await openImport(page)
  await expect(page.getByText('AI left today: 93%')).toBeVisible()
  await expect(make(page)).toBeDisabled()
  await notes(page).fill('Mitochondria make energy. Plants use sunlight.')
  await page.getByLabel('Cards, at most').selectOption('50')
  await make(page).click()

  await expect(page.getByText('3 cards ready · 1 not verified')).toBeVisible()
  expect(sent[0]).toMatchObject({ text: 'Mitochondria make energy. Plants use sunlight.', maxCards: 30 })
  await expect(cardItem(page, 'What makes energy?').getByText('Not verified')).toHaveCount(0)
  const invented = cardItem(page, 'Who found them?')
  await expect(invented.getByText('Not verified')).toBeVisible()
  await invented.getByText('Source').click()
  await expect(invented.getByText('They were found on the Moon.')).toBeVisible()
  await expect(invented.getByText("We couldn't find this passage in your notes")).toBeVisible()
  // HTML in a card is shown as text.
  await expect(page.getByText('<b>Bold</b> question')).toBeVisible()
  await expectNoSidewaysScroll(page)

  await page.getByRole('button', { name: 'Remove Who found them?' }).click()
  // Edit using only the keyboard.
  await page.getByRole('button', { name: 'Edit What makes energy?' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: 'Question', exact: true })).toBeFocused()
  await page.getByRole('textbox', { name: 'Question', exact: true }).fill('What makes energy in a cell?')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Add 2 cards' }).click()

  await expect(page.getByRole('heading', { level: 1, name: 'AI' })).toBeVisible()
  await expect(page.getByText('What makes energy in a cell?')).toBeVisible()
  await expect(page.getByText('Who found them?')).toHaveCount(0)
})

test('a real quote from a Vietnamese PDF is not flagged, an invented one is', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium can make the sample PDF')
  const tab = await page.context().newPage()
  const bodies = [
    'Ti thể tạo ra năng lượng cho tế bào, và quá trình này cần một lượng lớn',
    'oxy từ không khí. Đường phân diễn ra ở bào tương của tế bào.',
    'Lục lạp chỉ có ở tế bào thực vật và một số loài tảo sống dưới nước.',
  ]
  await tab.setContent(
    bodies
      .map((b, i) => `<section style="break-after:page"><p>Sinh học 10 – trang ${i + 1}</p><p style="width:260px">${b}</p></section>`)
      .join(''),
  )
  const buffer = await tab.pdf({ format: 'A4' })
  await tab.close()

  const sent = await fakeAi(page, () =>
    ok(
      { front: 'Cần gì?', back: 'Oxy', quote: 'quá trình này cần một lượng lớn oxy từ không khí.' },
      { front: 'Ở đâu?', back: 'Tế bào thực vật', quote: 'Lục lạp chỉ có ở tế bào thực vật và một số loài tảo' },
      { front: 'Bịa?', back: 'Đúng', quote: 'Ti thể chỉ có ở tế bào thực vật.' },
    ),
  )
  await openImport(page)
  await page.getByLabel('Or read text from a PDF').setInputFiles({ name: 'a.pdf', mimeType: 'application/pdf', buffer })
  await page.getByRole('button', { name: 'Read pages' }).click()
  await expect(notes(page)).toHaveValue(/Đường phân/)
  await make(page).click()

  await expect(page.getByText('3 cards ready · 1 not verified')).toBeVisible()
  await expect(cardItem(page, 'Bịa?').getByText('Not verified')).toBeVisible()
  expect(sent[0]!.text).not.toContain('Sinh học 10')
})

test('after a lost connection, trying again sends the same request', async ({ page }) => {
  const sent = await fakeAi(page, (_, call) =>
    call === 1 ? 'offline' : ok({ front: 'Q1', back: 'A1', quote: 'Cells are alive.' }),
  )
  await openImport(page)
  await notes(page).fill('Cells are alive.')
  await make(page).click()
  await expect(page.getByText('We lost the connection.')).toBeVisible()
  await make(page).click()
  await expect(page.getByText('1 card ready')).toBeVisible()
  expect(sent[1]!.requestId).toBe(sent[0]!.requestId)
})

test('after an AI error, trying again starts a new request', async ({ page }) => {
  const sent = await fakeAi(page, (_, call) =>
    call === 1
      ? { status: 502, body: { error: 'ai_failed' } }
      : ok({ front: 'Q1', back: 'A1', quote: 'Cells are alive.' }),
  )
  await openImport(page)
  await notes(page).fill('Cells are alive.')
  await make(page).click()
  await expect(page.getByText("The AI couldn't make cards this time.")).toBeVisible()
  await make(page).click()
  await expect(page.getByText('1 card ready')).toBeVisible()
  expect(sent[1]!.requestId).not.toBe(sent[0]!.requestId)
})

test('making more cards keeps the ones you already edited', async ({ page }) => {
  await fakeAi(page, (_, call) => ok({ front: `Q${call}`, back: 'A', quote: 'Cells are alive.' }))
  await openImport(page)
  await notes(page).fill('Cells are alive.')
  await make(page).click()
  await page.getByRole('button', { name: 'Edit Q1' }).click()
  await page.getByRole('textbox', { name: 'Question', exact: true }).fill('My own question')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await make(page).click()
  await expect(page.getByText('2 cards ready')).toBeVisible()
  await expect(cardItem(page, 'My own question')).toBeVisible()
  await expect(cardItem(page, 'Q2')).toBeVisible()
})

test('at the limit it says why, and the prompt still works', async ({ page }) => {
  await fakeAi(page, () => ({ status: 429, body: { error: 'ai_limit_day' } }), 0)
  await openImport(page)
  await notes(page).fill('Cells are alive.')
  await make(page).click()
  await expect(page.getByText("There isn't enough AI left today")).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copy prompt' })).toBeEnabled()
  await expectNoSidewaysScroll(page)
})

test('notes over the limit cannot be sent', async ({ page }) => {
  await fakeAi(page, () => ok())
  await openImport(page)
  await notes(page).fill('x'.repeat(40_001))
  await expect(page.getByText('reads up to 40,000 characters')).toBeVisible()
  await expect(make(page)).toBeDisabled()
})
