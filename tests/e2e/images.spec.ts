import { expect, type Page } from '@playwright/test'
import { jpegSize } from '../../src/shared/aiImages'
import { createDeck, expectNoSidewaysScroll, test } from './helpers'

// Reading text from images and scanned PDF pages. Every /api/ai/* route is intercepted and answered with fakes.

interface Sent {
  requestId: string
  image: string
}
type Reply = { status: number; body: unknown } | 'offline'
const textReply = (text: string): Reply => ({ status: 200, body: { text } })

async function fakeAi(page: Page, read: (call: number) => Reply) {
  const sent: Sent[] = []
  await page.route('**/api/ai/status', (route) => route.fulfill({ json: { percentLeft: 90 } }))
  await page.route('**/api/ai/transcribe', (route) => {
    sent.push(route.request().postDataJSON() as Sent)
    const r = read(sent.length)
    return r === 'offline' ? route.abort() : route.fulfill({ status: r.status, json: r.body })
  })
  await page.route('**/api/ai/cards', (route) =>
    route.fulfill({ json: { cards: [{ front: 'Are cells alive?', back: 'Yes', quote: 'Cells are alive.' }] } }),
  )
  return sent
}

async function openImport(page: Page) {
  await createDeck(page, 'Photos')
  await page.getByRole('link', { name: 'Import cards' }).click()
}

async function png(page: Page, width: number, height: number, name = 'a.png') {
  const url = await page.evaluate(
    ([w, h]) => {
      const canvas = document.createElement('canvas')
      canvas.width = w!
      canvas.height = h!
      return canvas.toDataURL('image/png')
    },
    [width, height],
  )
  return { name, mimeType: 'image/png', buffer: Buffer.from(url.split(',')[1]!, 'base64') }
}

/** A one-page PDF with only a rectangle and no text: like a scanned page. */
const scannedPdf = () =>
  onePagePdf('', ['<< /Length 20 >>\nstream\n50 50 200 300 re f\n\nendstream'])

/** A 16 x 16 dark red image in JPEG 2000, a format many scanners use. pdf.js decodes it with WebAssembly. */
const RED_JPEG_2000 =
  'AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAAAtanAyaAAAABZpaGRyAAAAEAAAABAAAwcHAAAAAAAPY29scgEAAAAAABAAAACranAyY/9P/1EALwAAAAAAEAAAABAAAAAAAAAAAAAAABAAAAAQAAAAAAAAAAAAAwcBAQcBAQcBAf9SAAwAAAABAAQEBAAB/1wAEEBASEhQSEhQSEhQSEhQ/2QAJQABQ3JlYXRlZCBieSBPcGVuSlBFRyB2ZXJzaW9uIDIuNS40/5AACgAAAAAAJwAB/5PPtAgET9+ACAffgAgHgICAgICAgICAgICA/9k='

/** A one-page PDF filled by that image. */
function jpeg2000Pdf(): Buffer {
  const image = `${Buffer.from(RED_JPEG_2000, 'base64').toString('hex')}>`
  const draw = '300 0 0 400 0 0 cm /Im Do'
  return onePagePdf('/Resources << /XObject << /Im 5 0 R >> >>', [
    `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`,
    `<< /Type /XObject /Subtype /Image /Width 16 /Height 16 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/ASCIIHexDecode /JPXDecode] /Length ${image.length} >>\nstream\n${image}\nendstream`,
  ])
}

/** Red, green, blue and alpha in the middle of an image. */
function middlePixel(page: Page, url: string) {
  return page.evaluate(async (src) => {
    const image = new Image()
    image.src = src
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    return [...context.getImageData(image.width / 2, image.height / 2, 1, 1).data]
  }, url)
}

/** contents: object 4 is what the page draws; the objects after it are whatever pageExtras refers to. */
function onePagePdf(pageExtras: string, contents: string[]): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Contents 4 0 R ${pageExtras} >>`,
    ...contents,
  ]
  const size = objects.length + 1
  let body = '%PDF-1.4\n'
  const offsets = objects.map((object, i) => {
    const offset = body.length
    body += `${i + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  const xref = body.length
  body += `xref\n0 ${size}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  body += `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(body)
}

const photos = (page: Page) => page.getByLabel('Or read text from photos')
const notes = (page: Page) => page.getByLabel('Your notes')

test('signed out: photos are not offered', async ({ page }) => {
  await openImport(page)
  await expect(page.getByRole('button', { name: 'Copy prompt' })).toBeVisible()
  await expect(photos(page)).toHaveCount(0)
})

test('photos become notes, then cards that are not marked as verified', async ({ page }) => {
  const sent = await fakeAi(page, (call) => textReply(call === 1 ? 'Cells are alive.' : ''))
  await openImport(page)
  await photos(page).setInputFiles([await png(page, 3000, 1500), await png(page, 300, 400, 'b.png')])

  await expect(page.getByText('We found no text in some images.')).toBeVisible()
  await expect(notes(page)).toHaveValue('Cells are alive.')
  // A large image is shrunk, a small one is enlarged.
  expect(sent.map((s) => jpegSize(s.image))).toEqual([
    { width: 1200, height: 600 },
    { width: 900, height: 1200 },
  ])
  await expectNoSidewaysScroll(page)

  await page.getByRole('button', { name: 'Make cards', exact: true }).click()
  await expect(page.getByText('1 card ready · 1 not verified')).toBeVisible()
  const card = page.getByRole('listitem').filter({ hasText: 'Are cells alive?' })
  await card.getByText('Source').click()
  await expect(card.getByText('Your notes include text read from images')).toBeVisible()
})

test('reads at most five photos', async ({ page }) => {
  const sent = await fakeAi(page, (call) => textReply(`Line ${call}.`))
  await openImport(page)
  // Different sizes: identical images are read only once.
  const files = []
  for (let i = 0; i < 6; i++) files.push(await png(page, 20 + i * 4, 20, `${i}.png`))
  await photos(page).setInputFiles(files)
  await expect(notes(page)).toHaveValue(/Line 5\./)
  await expect(page.getByText('Only the first 5 photos are read.')).toBeVisible()
  expect(sent).toHaveLength(5)
})

test('after a lost connection, the same photo is sent with the same request', async ({ page }) => {
  const sent = await fakeAi(page, (call) => (call === 1 ? 'offline' : textReply('Cells are alive.')))
  await openImport(page)
  const file = await png(page, 40, 30)
  await photos(page).setInputFiles(file)
  await expect(page.getByText('We lost the connection.')).toBeVisible()
  await photos(page).setInputFiles(file)
  await expect(notes(page)).toHaveValue('Cells are alive.')
  expect(sent[1]!.requestId).toBe(sent[0]!.requestId)
})

test('reading a failed batch again skips the photos already in the notes', async ({ page }) => {
  const sent = await fakeAi(page, (call) =>
    call === 2 ? { status: 502, body: { error: 'ai_failed' } } : textReply(`Line ${call}.`),
  )
  await openImport(page)
  const files = [await png(page, 40, 30), await png(page, 30, 40, 'b.png')]
  await photos(page).setInputFiles(files)
  await expect(page.getByText("The AI couldn't read that image this time.")).toBeVisible()
  await photos(page).setInputFiles(files)
  await expect(notes(page)).toHaveValue('Line 1.\n\nLine 3.')
  expect(sent).toHaveLength(3)
})

test('a photo read before is added again after the notes were replaced', async ({ page }) => {
  await fakeAi(page, () => textReply('Cells are alive.'))
  await openImport(page)
  const file = await png(page, 40, 30)
  await photos(page).setInputFiles(file)
  await expect(notes(page)).toHaveValue('Cells are alive.')
  await notes(page).fill('My own words.')
  await photos(page).setInputFiles(file)
  await expect(notes(page)).toHaveValue('My own words.\n\nCells are alive.')
})

test('a file that is not an image says so and sends nothing', async ({ page }) => {
  const sent = await fakeAi(page, () => textReply('x'))
  await openImport(page)
  await photos(page).setInputFiles({ name: 'a.heic', mimeType: 'image/heic', buffer: Buffer.from('not an image') })
  await expect(page.getByText("We couldn't open that image.")).toBeVisible()
  expect(sent).toHaveLength(0)
})

test('a scanned PDF page is sent as an image', async ({ page }) => {
  const sent = await fakeAi(page, () => textReply('Cells are alive.'))
  await openImport(page)
  await page
    .getByLabel('Or read text from a PDF')
    .setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: scannedPdf() })
  await page.getByRole('button', { name: 'Read pages' }).click()
  await page.getByRole('button', { name: 'Read page 1 as an image' }).click()
  await expect(notes(page)).toHaveValue('Cells are alive.')
  expect(jpegSize(sent[0]!.image)).toEqual({ width: 900, height: 1200 })
})

test('a page scanned as JPEG 2000 is decoded with WebAssembly', async ({ page, context }) => {
  const decoders: string[] = []
  context.on('requestfinished', (request) => {
    const file = request.url().split('/pdfjs/wasm/')[1]
    if (file) decoders.push(file)
  })
  const sent = await fakeAi(page, () => textReply('Cells are alive.'))
  await openImport(page)
  await page
    .getByLabel('Or read text from a PDF')
    .setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: jpeg2000Pdf() })
  await page.getByRole('button', { name: 'Read pages' }).click()
  await page.getByRole('button', { name: 'Read page 1 as an image' }).click()
  await expect(notes(page)).toHaveValue('Cells are alive.')

  const [red, green, blue] = await middlePixel(page, sent[0]!.image)
  expect(red).toBeGreaterThan(150)
  expect(green).toBeLessThan(60)
  expect(blue).toBeLessThan(60)
  // Without openjpeg_nowasm_fallback.js, the slow script pdf.js turns to when WebAssembly is blocked.
  expect(decoders).toEqual(['openjpeg.wasm'])
})
