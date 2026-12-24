import { expect, test as base, type BrowserContext, type Page } from '@playwright/test'

/** Collects everything the Content-Security-Policy blocks on the pages of a context. */
export async function watchPolicy(context: BrowserContext): Promise<string[]> {
  const violations: string[] = []
  await context.exposeBinding('reportViolation', (_, violation: string) => void violations.push(violation))
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      const { reportViolation } = window as unknown as { reportViolation: (violation: string) => void }
      reportViolation(`${e.effectiveDirective} blocked ${e.blockedURI} in ${e.sourceFile}:${e.lineNumber}`)
    })
  })
  return violations
}

/** Playwright's test, which also fails when a page breaks the Content-Security-Policy. `newContext` opens a second device. */
export const test = base.extend<{ newContext: () => Promise<BrowserContext> }>({
  context: async ({ context }, use) => {
    const violations = await watchPolicy(context)
    await use(context)
    expect(violations).toEqual([])
  },
  newContext: async ({ browser }, use) => {
    const opened: { context: BrowserContext; violations: string[] }[] = []
    await use(async () => {
      const context = await browser.newContext()
      opened.push({ context, violations: await watchPolicy(context) })
      return context
    })
    for (const { context, violations } of opened) {
      await context.close()
      expect(violations).toEqual([])
    }
  },
})

export async function createDeck(page: Page, name: string) {
  await page.goto('/')
  await page.getByLabel('New deck').fill(name)
  await page.getByRole('button', { name: 'Create deck' }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
}

export async function addCard(page: Page, front: string, back: string) {
  // In a deck that already has cards, the add-card form is collapsed when the page opens.
  const opener = page.getByRole('button', { name: 'Add a card' })
  if (await opener.isVisible()) await opener.click()
  await page.getByLabel('Question').fill(front)
  await page.getByLabel('Answer').fill(back)
  await page.getByRole('button', { name: 'Add card' }).click()
  await expect(page.getByRole('button', { name: `Edit ${front}` })).toBeVisible()
  await expect(page.getByLabel('Question')).toHaveValue('')
}

/** Clicks the confirm button in the app's confirmation dialog. */
export async function confirmIn(page: Page, button: string) {
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await dialog.getByRole('button', { name: button, exact: true }).click()
  await expect(dialog).toBeHidden()
}

export function readStore(page: Page, store: string) {
  return page.evaluate(
    (name) =>
      new Promise<Record<string, unknown>[]>((resolve, reject) => {
        const open = indexedDB.open('flashcards')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const all = open.result.transaction(name).objectStore(name).getAll()
          all.onsuccess = () => {
            open.result.close()
            resolve(all.result)
          }
        }
      }),
    store,
  )
}

export async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBe(0)
}
