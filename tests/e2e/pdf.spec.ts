import { expect, test, type Page } from '@playwright/test'
import { createDeck, expectNoSidewaysScroll } from './helpers'

/** Makes the PDF with the test browser itself, so no sample file needs to be kept in the repo. */
async function makePdf(page: Page, html: string): Promise<Buffer> {
  const tab = await page.context().newPage()
  await tab.setContent(html)
  const pdf = await tab.pdf({ format: 'A4' })
  await tab.close()
  return pdf
}

async function makeScan(page: Page, pages: number): Promise<Buffer> {
  const tab = await page.context().newPage()
  await tab.setViewportSize({ width: 1240, height: 1754 })
  await tab.setContent('<h1 style="font-size:80px">Scanned page about cells and energy</h1>')
  const image = (await tab.screenshot({ type: 'jpeg' })).toString('base64')
  await tab.close()
  const sheet = `<img style="width:100%;break-after:page" src="data:image/jpeg;base64,${image}">`
  return makePdf(page, sheet.repeat(pages))
}

/** A Chinese PDF with no embedded font or encoding table: readable only if the app can load the CMap. */
function makeChinesePdf(): Buffer {
  const text = [...'细胞是生命活动的基本单位线粒体产生能量'].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('')
  const stream = `BT /F1 20 Tf 50 700 Td <${text}> Tj ET`
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${stream.length}>>stream\n${stream}\nendstream`,
    '<</Type/Font/Subtype/Type0/BaseFont/STSong-Light/Encoding/UniGB-UCS2-H/DescendantFonts[6 0 R]>>',
    '<</Type/Font/Subtype/CIDFontType0/BaseFont/STSong-Light/CIDSystemInfo<</Registry(Adobe)/Ordering(GB1)/Supplement 2>>/FontDescriptor 7 0 R>>',
    '<</Type/FontDescriptor/FontName/STSong-Light/Flags 6/FontBBox[-25 -254 1000 880]/ItalicAngle 0/Ascent 880/Descent -120/CapHeight 880/StemV 93>>',
  ]
  const body = objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join('')
  return Buffer.from(`%PDF-1.4\n${body}trailer<</Root 1 0 R/Size 8>>\n%%EOF`)
}

async function openImport(page: Page) {
  await createDeck(page, 'PDF')
  await page.getByRole('link', { name: 'Import cards' }).click()
}

async function choosePdf(page: Page, buffer: Buffer) {
  await page.getByLabel('Or read text from a PDF').setInputFiles({ name: 'a.pdf', mimeType: 'application/pdf', buffer })
}

const notes = (page: Page) => page.getByLabel(/Your notes/)

test('reads the chosen pages of a 20-page PDF, keeping Vietnamese accents', async ({ page }) => {
  const sheets = Array.from(
    { length: 20 },
    (_, i) =>
      `<section style="break-after:page"><h1>Chương ${String.fromCharCode(65 + i)}</h1>${'<p>Ti thể tạo ra năng lượng cho tế bào, đường phố rộng.</p>'.repeat(25)}</section>`,
  )
  const pdf = await makePdf(page, sheets.join(''))
  await openImport(page)
  await notes(page).fill('My own notes')
  await choosePdf(page, pdf)
  await expect(page.getByText('a.pdf has 20 pages')).toBeVisible()
  // The file input keeps the chosen file and does not go back to "No file chosen".
  expect(await page.getByLabel('Or read text from a PDF').evaluate((el: HTMLInputElement) => el.files?.[0]?.name)).toBe(
    'a.pdf',
  )
  await page.getByRole('button', { name: 'Read pages' }).click()
  await expect(page.getByText('The text is in your notes above.')).toBeVisible()
  await expect(notes(page)).toHaveValue(/My own notes[\s\S]*Chương A\n[\s\S]*Ti thể tạo ra năng lượng[\s\S]*Chương T\n/)

  // Reading other pages replaces the earlier PDF text and keeps the hand-written notes.
  await page.getByLabel('From page').fill('3')
  await page.getByLabel('To page').fill('4')
  await page.getByRole('button', { name: 'Read pages' }).click()
  await expect(notes(page)).not.toHaveValue(/Chương T/)
  await expect(notes(page)).toHaveValue(/My own notes[\s\S]*Chương C\n[\s\S]*Chương D\n/)

  await page.getByLabel('To page').fill('21')
  await expect(page.getByRole('button', { name: 'Read pages' })).toBeDisabled()
  await expectNoSidewaysScroll(page)
})

test('explains what to do with a scanned PDF', async ({ page }) => {
  const pdf = await makeScan(page, 5)
  await openImport(page)
  await choosePdf(page, pdf)
  await page.getByRole('button', { name: 'Read pages' }).click()
  await expect(page.getByText(/These pages are images/)).toBeVisible()
  await expect(notes(page)).toHaveValue('')
})

test('reads a Chinese PDF that has no embedded encoding', async ({ page }) => {
  await openImport(page)
  await choosePdf(page, makeChinesePdf())
  await page.getByRole('button', { name: 'Read pages' }).click()
  await expect(notes(page)).toHaveValue(/线粒体产生能量/)
})

for (const [part, url] of [
  ['library', /\/assets\/pdf-[^/]*\.js$/],
  ['worker', /\/assets\/pdf\.worker[^/]*\.mjs$/],
] as const) {
  test(`does not blame the file when the PDF ${part} cannot be downloaded`, async ({ page }) => {
    await page.route(url, (route) => route.abort())
    await openImport(page)
    await choosePdf(page, makeChinesePdf())
    await expect(page.getByText(/We couldn't load the PDF reader/)).toBeVisible()
  })
}

test('refuses a file that is not a PDF', async ({ page }) => {
  await openImport(page)
  await choosePdf(page, Buffer.from('hello'))
  await expect(page.getByText(/We couldn't read that PDF/)).toBeVisible()
})
