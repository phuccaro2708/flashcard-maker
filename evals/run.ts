/**
 * Measures AI card quality. Put your own documents in .ai-eval/ (ignored by git); results are written there too.
 *   1. npx wrangler dev -c evals/wrangler.jsonc --port 8799
 *   2. node evals/run.ts <model> [documents folder]
 */
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { neuronCost, NEURON_RATES } from '../src/shared/aiModels.ts'
import { joinItems, joinPages } from '../src/shared/pdfText.ts'

const WORKER = 'http://localhost:8799'
const MAX_TEXT = 40_000
const MAX_IMAGES = 5
const IMAGE_SIDE = 1200

interface Result {
  error?: string
  ms: number
  usage: { prompt_tokens: number; completion_tokens: number }
  finishReason: string | null
  parsed: boolean
  invalid: number
  cards: { front: string; back: string; quote: string; quoteFound: boolean | null }[]
}

/** Resizes the long side to 1,200 px. Small images must be enlarged too: the model gets few tokens for a small image and makes up content. */
async function resizeImage(data: Buffer): Promise<string> {
  const image = await loadImage(data)
  const scale = IMAGE_SIDE / Math.max(image.width, image.height)
  const canvas = createCanvas(Math.round(image.width * scale), Math.round(image.height * scale))
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
  return `data:image/jpeg;base64,${canvas.toBuffer('image/jpeg', 85).toString('base64')}`
}

async function readPdf(data: Buffer): Promise<{ text: string; images: string[] }> {
  const assets = 'node_modules/pdfjs-dist/'
  const task = getDocument({
    data: new Uint8Array(data),
    cMapUrl: `${assets}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assets}standard_fonts/`,
    wasmUrl: `${assets}wasm/`,
  })
  const doc = await task.promise
  const pages: string[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const { items } = await (await doc.getPage(n)).getTextContent()
    pages.push(joinItems(items))
  }
  const { text, pagesWithoutText } = joinPages(pages, 1)
  const images: string[] = []
  // Same as the app: one request is either text or images, never mixed.
  if (!text) {
    for (const n of pagesWithoutText.slice(0, MAX_IMAGES)) {
      const page = await doc.getPage(n)
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: IMAGE_SIDE / Math.max(base.width, base.height) })
      const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height))
      await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise
      images.push(await resizeImage(canvas.toBuffer('image/png')))
    }
  }
  await task.destroy()
  return { text, images }
}

async function readDocument(path: string): Promise<{ text: string; images: string[] } | null> {
  const data = await readFile(path)
  switch (extname(path).toLowerCase()) {
    case '.txt':
    case '.md':
      return { text: data.toString('utf8'), images: [] }
    case '.pdf':
      return readPdf(data)
    case '.jpg':
    case '.jpeg':
    case '.png':
    case '.webp':
      return { text: '', images: [await resizeImage(data)] }
    default:
      return null
  }
}

const [model, docs = '.ai-eval/docs'] = process.argv.slice(2)
if (!model || !NEURON_RATES[model]) {
  console.error(`Usage: node evals/run.ts <model> [docs]\nModels: ${Object.keys(NEURON_RATES).join(', ')}`)
  process.exit(1)
}

const out = join('.ai-eval/results', model.split('/').at(-1)!)
await mkdir(out, { recursive: true })
const rows: Record<string, unknown>[] = []

for (const name of (await readdir(docs)).sort()) {
  const source = await readDocument(join(docs, name)).catch((e: unknown) => {
    console.error(`${name}: cannot read (${String(e)})`)
    return null
  })
  if (!source || (!source.text && !source.images.length)) {
    console.error(`${name}: skipped, unsupported, unreadable or empty`)
    rows.push({ name, status: 'skipped' })
    continue
  }
  const text = source.text.slice(0, MAX_TEXT)
  const res = await fetch(WORKER, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, text, images: source.images }),
  })
  const result = (await res.json()) as Result
  // Save the sent text too, so that grading compares against exactly what the model saw.
  await writeFile(join(out, `${name}.json`), JSON.stringify({ name, text, imageCount: source.images.length, ...result }, null, 2))
  if (result.error) {
    console.error(`${name}: ${result.error.slice(0, 300)}`)
    rows.push({ name, status: 'error' })
    continue
  }
  const { prompt_tokens, completion_tokens } = result.usage
  rows.push({
    name,
    status: result.parsed ? (result.finishReason ?? 'ok') : 'bad JSON',
    cut: source.text.length > MAX_TEXT,
    images: source.images.length,
    cards: result.cards.length,
    invalid: result.invalid,
    quotesFound: source.images.length ? 'n/a' : result.cards.filter((c) => c.quoteFound).length,
    tokensIn: prompt_tokens,
    tokensOut: completion_tokens,
    neurons: Math.round(neuronCost(model, prompt_tokens, completion_tokens)),
    seconds: Math.round(result.ms / 1000),
  })
}

console.table(rows)
await writeFile(join(out, '_summary.json'), JSON.stringify(rows, null, 2))
