import { expect } from '@playwright/test'
import { createDeck, test, watchPolicy } from './helpers'

const PAGE_POLICY =
  "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
const API_POLICY = "default-src 'none'; frame-ancestors 'none'"

test('every kind of response has the security headers', async ({ page, request }) => {
  await createDeck(page, 'Headers')
  const deck = new URL(page.url()).pathname
  const script = await page.locator('script[src]').first().getAttribute('src')
  for (const [path, status, policy] of [
    ['/', 200, PAGE_POLICY],
    [deck, 200, PAGE_POLICY],
    [script!, 200, PAGE_POLICY],
    ['/pdfjs/wasm/openjpeg.wasm', 200, PAGE_POLICY],
    ['/api/health', 200, API_POLICY],
    ['/api/me', 401, API_POLICY],
    ['/api/nope', 404, API_POLICY],
  ] as const) {
    const res = await request.get(path)
    expect(res.status(), path).toBe(status)
    expect(res.headers()['content-security-policy'], path).toBe(policy)
    expect(res.headers()['x-content-type-options'], path).toBe('nosniff')
  }
})

test('inline scripts and other sites are blocked, and the tests notice', async ({ browser }) => {
  // A context of its own: the shared fixture would fail this test for the violations it makes on purpose.
  const context = await browser.newContext()
  const violations = await watchPolicy(context)
  const page = await context.newPage()
  await page.goto('/')
  const injected = await page.evaluate(async () => {
    const script = document.createElement('script')
    script.textContent = 'window.injected = true'
    document.body.append(script)
    new Image().src = 'https://example.com/a.png'
    await fetch('https://example.com/').catch(() => undefined)
    return 'injected' in window
  })
  expect(injected).toBe(false)
  await expect
    .poll(() => violations.map((v) => v.split(' ')[0]).sort())
    .toEqual(['connect-src', 'img-src', 'script-src-elem'])
  await context.close()
})
