import { expect, type Page } from '@playwright/test'
import { test } from './helpers'

// playwright.config.ts supplies fake secrets and applies the local D1 migrations. A `.dev.vars` file, if there is
// one, is used instead: it then needs AUTH_DEV_LOGIN=1 and owner@example.com in ALLOWED_EMAILS.

function devSignIn(page: Page, email: string) {
  return page.request.post('/api/auth/dev/sign-in', {
    data: { email },
    headers: { origin: 'http://localhost:4173' },
  })
}

test('a server with no sign-in secrets says so and offers no button', async ({ page }) => {
  // The test server always has secrets, so its answer is replaced with the one a server without them gives.
  await page.route('**/api/me', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"sign_in_not_configured"}' }),
  )
  await page.goto('/')
  await expect(page.getByText("Sign-in isn't set up on this server.")).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeHidden()
  await expect(page.getByLabel('New deck')).toBeVisible()
})

test('signing in is optional and starts at Google', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByLabel('New deck')).toBeVisible()
  const signIn = page.getByRole('button', { name: 'Sign in with Google' })
  await expect(signIn).toBeVisible()

  // Do not go to the real Google: intercept and check the address.
  let googleUrl: URL | null = null
  await page.route('https://accounts.google.com/**', (route) => {
    googleUrl = new URL(route.request().url())
    return route.fulfill({ body: 'google' })
  })
  await signIn.click()
  await expect.poll(() => googleUrl?.hostname).toBe('accounts.google.com')
  expect(googleUrl!.searchParams.get('redirect_uri')).toBe('http://localhost:4173/api/auth/callback/google')
})

test('an allowed email signs in and out', async ({ page }) => {
  expect((await devSignIn(page, 'owner@example.com')).status()).toBe(200)
  await page.goto('/')
  await expect(page.getByText('Signed in as owner@example.com')).toBeVisible()

  await page.getByRole('button', { name: 'Sign out' }).click()
  // Signing out sends the remaining changes, then deletes the local copy; IndexedDB in Playwright's WebKit on Windows is very slow.
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible({ timeout: 30_000 })
  expect((await page.request.get('/api/me')).status()).toBe(401)
})

test('another account is refused by the server', async ({ page }) => {
  const res = await devSignIn(page, 'stranger@example.com')
  expect(res.status()).toBe(403)
  expect((await page.request.get('/api/me')).status()).toBe(401)
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
})

test('a refused Google sign-in says so on the home page', async ({ page }) => {
  await page.goto('/?error=unable_to_create_user')
  await expect(page.getByRole('alert').filter({ hasText: "This Google account can't sign in to this app." })).toBeVisible()
  await expect(page).toHaveURL('/')
})
