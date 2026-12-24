import { expect, type Page } from '@playwright/test'
import { createDeck, expectNoSidewaysScroll, test } from './helpers'

async function importCards(page: Page, text: string, count: number) {
  await page.getByRole('link', { name: 'Import cards' }).click()
  await page.getByLabel(/Paste an AI answer/).fill(text)
  await expect(page.getByRole('button', { name: `Add ${count} card` })).toBeEnabled()
}

const HALF = '\\(\\frac{1}{2}\\)'

test('math shows on every screen that shows cards', async ({ page }) => {
  await createDeck(page, 'Fractions')
  await importCards(page, `Half of one? :: ${HALF}\nThird? :: \\(\\frac{1}{3}\\)\nFifth? :: \\(\\frac{1}{5}\\)\nSixth? :: \\(\\frac{1}{6}\\)`, 4)
  await expect(page.locator('li math mfrac')).toHaveCount(4)
  await page.getByRole('button', { name: 'Add 4 cards' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Fractions' })).toBeVisible()
  await expect(page.locator('li math mfrac')).toHaveCount(4)

  await page.getByRole('link', { name: 'Practice freely' }).click()
  // The answer is math, so typing falls back to flipping.
  await page.getByLabel('Question type').selectOption('Type the answer')
  await expect(page.getByRole('button', { name: 'Show answer' })).toBeVisible()
  await expect(page.getByLabel('Your answer')).toBeHidden()
  await page.getByLabel('Question type').selectOption('Multiple choice')
  await expect(page.locator('ol button math mfrac')).toHaveCount(4)
  await page.getByLabel('Question type').selectOption('Flip the card')
  await page.getByRole('button', { name: 'Show answer' }).click()
  await expect(page.getByRole('status').locator('math mfrac')).toBeVisible()

  await page.goto('/')
  await page.getByRole('link', { name: 'Search your cards' }).click()
  await page.getByRole('searchbox').fill('half')
  await expect(page.locator('li math mfrac')).toHaveCount(1)
})

test('a formula that fits a wide screen scrolls after the screen gets narrow', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 })
  await createDeck(page, 'Rotate')
  const sum = Array.from({ length: 12 }, (_, i) => `x_{${i}}`).join('+')
  await importCards(page, `Block :: $$${sum}$$\nInline :: \\(${sum}\\)`, 2)
  await page.getByRole('button', { name: 'Add 2 cards' }).click()
  await expect(page.locator('li math')).toHaveCount(2)
  await expect(page.locator('li [tabindex="0"]')).toHaveCount(0)
  await page.setViewportSize({ width: 320, height: 700 })
  await expect(page.locator('li [tabindex="0"]')).toHaveCount(2)
  await expectNoSidewaysScroll(page)
  await page.setViewportSize({ width: 900, height: 700 })
  await expect(page.locator('li [tabindex="0"]')).toHaveCount(0)
})

test('a blank inside a formula,a wide formula and wrong LaTeX', async ({ page }) => {
  await createDeck(page, 'Formulas')
  const wide = `$$${Array.from({ length: 40 }, (_, i) => `x_{${i}}`).join('+')}$$`
  await importCards(page, `$$\\sqrt{ {{c1::x^{2}}} }$$\nWide :: ${wide}\nBroken :: \\(\\frac{1\\)\nLink :: \\(\\href{javascript:alert(1)}{x}\\)`, 4)
  await page.getByRole('button', { name: 'Add 4 cards' }).click()
  const row = (text: string) => page.getByRole('listitem').filter({ hasText: text })

  // Both sides are formulas, and the blank is still four underscores.
  await expect(page.locator('li').first().locator('math')).toHaveCount(2)
  await expect(page.locator('li').first().locator('msqrt')).toContainText('____')
  await expect(page.locator('li').first().locator('msup')).toBeVisible()
  await expect(row('Wide').locator('math')).toBeAttached()
  await expectNoSidewaysScroll(page)
  await expect(row('Broken')).toContainText('\\(\\frac{1\\)')
  await expect(row('Broken').locator('math')).toHaveCount(0)
  await expect(row('Link').locator('math')).toBeAttached()
  await expect(row('Link').locator('a, [href]')).toHaveCount(0)

  // The wide formula also stays inside the review screen.
  await page.getByRole('link', { name: 'Practice freely' }).click()
  for (let i = 0; i < 4; i++) {
    await page.getByRole('button', { name: 'Show answer' }).click()
    await expect(page.getByRole('status')).not.toBeEmpty()
    await expectNoSidewaysScroll(page)
    await page.getByRole('button', { name: 'Got it' }).click()
  }
})
