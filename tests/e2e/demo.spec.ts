import { AxeBuilder } from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'
import { expectNoSidewaysScroll, readStore, test } from './helpers'

// What a visitor without an account sees.

async function addSampleDeck(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Try a sample deck' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Sample deck: space' })).toBeVisible()
}

test('a visitor studies the sample deck without signing in', async ({ page }) => {
  await addSampleDeck(page)
  await expect(page.getByText('12 cards · 12 to review')).toBeVisible()
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await page.getByRole('button', { name: 'Show answer' }).click()
  await page.getByRole('button', { name: 'Easy' }).click()
  await expect(page.getByText('11 cards left')).toBeVisible()
  expect(await readStore(page, 'reviews')).toHaveLength(1)

  // The sample is only offered while there are no decks.
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Sample deck: space', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Try a sample deck' })).toHaveCount(0)
})

test('the sample deck gets new ids each time', async ({ page, newContext }) => {
  const ids = async (visitor: Page) => {
    await addSampleDeck(visitor)
    const rows = [...(await readStore(visitor, 'decks')), ...(await readStore(visitor, 'cards'))]
    expect(rows).toHaveLength(13)
    return rows.map((row) => row.id)
  }
  const first = await ids(page)
  const second = await ids(await (await newContext()).newPage())
  expect(new Set([...first, ...second]).size).toBe(26)
})

test('a deck name being typed stays when the first deck arrives', async ({ page, context }) => {
  await page.goto('/')
  await page.getByLabel('New deck').fill('Biology')
  // Another tab here; for someone who signed in, the first sync does the same.
  await addSampleDeck(await context.newPage())
  await expect(page.getByRole('heading', { level: 1, name: 'Your decks' })).toBeVisible()
  await expect(page.getByLabel('New deck')).toHaveValue('Biology')
})

test('the home page says where the data is and who can sign in', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText(/your cards stay only in this browser.*Safari.*7 days.*Download a backup/)).toBeVisible()
  await expect(page.getByText(/only for people the owner of this copy of the app has allowed/)).toBeVisible()
  await expectNoSidewaysScroll(page)
  await page.getByRole('link', { name: 'Privacy' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
  await expect(page.getByText(/Cloudflare runs the servers.*IP address/)).toBeVisible()
  await expectNoSidewaysScroll(page)
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the main screens have no serious accessibility problem in ${colorScheme} colors`, async ({ page }) => {
    await page.emulateMedia({ colorScheme })
    const check = async (screen: string) => {
      const { violations } = await new AxeBuilder({ page }).analyze()
      const serious = violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
      expect.soft(serious, screen).toEqual([])
    }

    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
    await check('home without decks')
    await page.getByRole('link', { name: 'Privacy' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
    await check('privacy')

    await addSampleDeck(page)
    await check('deck')
    const deck = page.url()
    await page.getByRole('link', { name: 'Import cards' }).click()
    await page.getByLabel(/Paste an AI answer/).fill('hello\txin')
    await expect(page.getByText('1 card ready')).toBeVisible()
    await check('import')

    await page.goto(`${deck}/review`)
    await expect(page.getByRole('button', { name: 'Show answer' })).toBeVisible()
    await check('review, question')
    await page.getByRole('button', { name: 'Show answer' }).click()
    await check('review, answer')
    await page.getByRole('button', { name: 'Again' }).click()
    await page.getByLabel('Question type').selectOption('type')
    await page.getByRole('button', { name: "I don't know" }).click()
    await check('review, wrong answer')

    await page.goto('/')
    await expect(page.getByRole('link', { name: 'Sample deck: space', exact: true })).toBeVisible()
    await check('home with a deck')
  })
}
