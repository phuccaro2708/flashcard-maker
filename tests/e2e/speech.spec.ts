import { expect, test, type Page } from '@playwright/test'
import { addCard, createDeck } from './helpers'

// Read aloud with fake voices: Playwright's browsers have no voices that are stable across machines.

interface Spoken {
  text: string
  voice: string | undefined
  lang: string
}

/** Replaces speechSynthesis with a fake that has 2 on-device and 2 online voices; records every sentence read. */
async function fakeVoices(page: Page, withVoices = true) {
  await page.addInitScript((enabled) => {
    const voices = enabled
      ? [
          { name: 'Online English', lang: 'en-US', localService: false, default: true, voiceURI: 'online-en' },
          { name: 'Local English', lang: 'en-US', localService: true, default: false, voiceURI: 'local-en' },
          { name: 'Local Vietnamese', lang: 'vi_VN', localService: true, default: false, voiceURI: 'local-vi' },
          { name: 'Online Japanese', lang: 'ja-JP', localService: false, default: false, voiceURI: 'online-ja' },
        ]
      : []
    const state = { spoken: [] as unknown[], speaking: false }
    Object.assign(window, { __speech: state })
    class FakeUtterance {
      text: string
      voice: { name: string } | null = null
      lang = ''
      constructor(text: string) {
        this.text = text
      }
    }
    const synth = {
      getVoices: () => voices,
      speak(u: FakeUtterance) {
        state.spoken.push({ text: u.text, voice: u.voice?.name, lang: u.lang })
        state.speaking = true
      },
      cancel() {
        state.speaking = false
      },
      pause() {},
      resume() {},
      addEventListener() {},
      removeEventListener() {},
    }
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true })
  }, withVoices)
}

const speech = (page: Page) =>
  page.evaluate(() => (window as unknown as { __speech: { spoken: Spoken[]; speaking: boolean } }).__speech)

const readQuestion = (page: Page) => page.getByRole('button', { name: 'Read the question aloud' })
const readAnswer = (page: Page) => page.getByRole('button', { name: 'Read the answer aloud' })

async function chooseLanguages(page: Page, front: string, back: string) {
  await page.getByLabel('Front language').selectOption(front)
  await page.getByLabel('Back language').selectOption(back)
}

test('each side is read with an on-device voice of its language, and reading stops on the next card or when leaving', async ({
  page,
}) => {
  await fakeVoices(page)
  await createDeck(page, 'Words')
  await addCard(page, 'table', 'cái bàn')
  await addCard(page, 'chair', 'cái ghế')

  // Only languages with an on-device voice; the online voice (Japanese) is not in the list.
  const options = page.getByLabel('Front language').locator('option')
  expect(await options.evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value))).toEqual(['', 'en-US', 'vi-VN'])
  await expect(options.nth(2)).toHaveText(/Vietnamese/)
  // No button until a language is chosen.
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Show answer' })).toBeVisible()
  await expect(readQuestion(page)).toHaveCount(0)
  await page.getByRole('link', { name: 'Back to deck' }).click()

  await chooseLanguages(page, 'en-US', 'vi-VN')
  await page.reload()
  await expect(page.getByLabel('Front language')).toHaveValue('en-US')
  await expect(page.getByLabel('Back language')).toHaveValue('vi-VN')

  await page.getByRole('link', { name: 'Review', exact: true }).click()
  const front = (await page.locator('section p').first().textContent())!.trim()
  const back = front === 'table' ? 'cái bàn' : 'cái ghế'
  // The back cannot be read before flipping.
  await expect(readAnswer(page)).toHaveCount(0)
  await readQuestion(page).click()
  expect((await speech(page)).spoken.at(-1)).toEqual({ text: front, voice: 'Local English', lang: 'en-US' })

  await page.getByRole('button', { name: 'Show answer' }).click()
  await readAnswer(page).click()
  expect((await speech(page)).spoken.at(-1)).toEqual({ text: back, voice: 'Local Vietnamese', lang: 'vi_VN' })
  expect((await speech(page)).speaking).toBe(true)

  // Moving to another question stops reading.
  await page.getByRole('button', { name: 'Good' }).click()
  await expect(page.getByRole('button', { name: 'Show answer' })).toBeVisible()
  await expect.poll(async () => (await speech(page)).speaking).toBe(false)
  await expect(readAnswer(page)).toHaveCount(0)

  // Leaving the page (pagehide) and changing the question type also stop reading.
  await readQuestion(page).click()
  expect((await speech(page)).speaking).toBe(true)
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')))
  await expect.poll(async () => (await speech(page)).speaking).toBe(false)
  await readQuestion(page).click()
  await page.getByLabel('Question type').selectOption('Type the answer')
  await expect.poll(async () => (await speech(page)).speaking).toBe(false)
  await page.getByLabel('Question type').selectOption('Flip the card')

  // Leaving the page stops reading.
  await readQuestion(page).click()
  expect((await speech(page)).speaking).toBe(true)
  await page.getByRole('link', { name: 'Back to deck' }).click()
  await expect(page.getByLabel('Front language')).toBeVisible()
  await expect.poll(async () => (await speech(page)).speaking).toBe(false)

  // None of the voices used is an online voice.
  expect((await speech(page)).spoken.every((s) => s.voice?.startsWith('Local'))).toBe(true)
})

test('no button without a fitting voice; answering with the front reads the question in the back language', async ({
  page,
}) => {
  await fakeVoices(page)
  await createDeck(page, 'Mixed')
  await addCard(page, 'dog', 'con chó')
  // One side had Japanese chosen on another device: this device has no on-device Japanese voice.
  const deckId = page.url().split('/').at(-1)!
  await page.evaluate((id) => localStorage.setItem(`speech-lang:${id}`, JSON.stringify({ front: 'ja-JP', back: 'vi-VN' })), deckId)
  await page.reload()
  await expect(page.getByLabel('Front language')).toHaveValue('ja-JP')
  await expect(page.getByLabel('Front language').locator('option:checked')).toHaveText(/no voice on this device/)

  await page.getByRole('link', { name: 'Practice freely' }).click()
  await expect(page.getByRole('button', { name: 'Show answer' })).toBeVisible()
  await expect(readQuestion(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'Show answer' }).click()
  await expect(readAnswer(page)).toBeVisible()

  // Swapped sides: the question is the back (Vietnamese), the answer is the front (no voice).
  await page.getByRole('button', { name: 'Got it' }).click()
  await page.getByRole('button', { name: 'Keep going' }).click()
  await page.getByLabel('Answer with the front').check()
  await expect(page.locator('section p').first()).toHaveText('con chó')
  await readQuestion(page).click()
  expect((await speech(page)).spoken.at(-1)).toMatchObject({ text: 'con chó', voice: 'Local Vietnamese' })
  await page.getByRole('button', { name: 'Show answer' }).click()
  await expect(readAnswer(page)).toHaveCount(0)
})

test('a fill-in card never reads the hidden answer before it is shown', async ({ page }) => {
  await fakeVoices(page)
  await createDeck(page, 'Science')
  await addCard(page, 'Water boils at ____ °C.', '100')
  await chooseLanguages(page, 'en-US', 'en-US')

  await page.getByRole('link', { name: 'Practice freely' }).click()
  await page.getByLabel('Answer with the front').check()
  for (const mode of ['Flip the card', 'Type the answer']) {
    await page.getByLabel('Question type').selectOption(mode)
    await readQuestion(page).click()
    const said = (await speech(page)).spoken.at(-1)!
    expect(said.text).toBe('Water boils at … °C.')
    expect(said.text).not.toContain('100')
    await expect(readAnswer(page)).toHaveCount(0)
  }
})

test('a device without on-device voices shows no buttons and says why', async ({ page }) => {
  await fakeVoices(page, false)
  await createDeck(page, 'Quiet')
  await addCard(page, 'one', '1')
  await expect(page.getByText('This device has no built-in voices')).toBeVisible()
  await expect(page.getByLabel('Front language')).toHaveCount(0)
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await page.getByRole('button', { name: 'Show answer' }).click()
  await expect(readQuestion(page)).toHaveCount(0)
  await expect(readAnswer(page)).toHaveCount(0)
})
