import { expect } from '@playwright/test'
import { test } from './helpers'

test('home page shows the promise and fits the screen', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Turn your notes into flashcards in minutes.',
  )
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBe(0)
  expect(errors).toEqual([])
})

test('an unknown page leads back home', async ({ page }) => {
  await page.goto('/no-such-page')
  await page.getByRole('link', { name: 'Go to the home page' }).click()
  await expect(page).toHaveURL('/')
})

test('the build serves the licenses of the packages it ships', async ({ request }) => {
  const res = await request.get('/third-party-licenses.txt')
  expect(res.status()).toBe(200)
  const text = await res.text()
  for (const part of ['react-dom ', 'pdfjs-dist ', 'tailwindcss ', 'core-js ','MIT License', 'Apache License']) expect(text).toContain(part)
})

test('the API reaches the database', async ({ request }) => {
  const res = await request.get('/api/health')
  expect(res.status()).toBe(200)
  expect(await res.json()).toEqual({ status: 'ok' })
})
