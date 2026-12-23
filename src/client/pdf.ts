import { fitImage } from '../shared/aiImages'
import { joinItems, joinPages, type PdfText } from '../shared/pdfText'
import { toJpeg } from './images'

export const MAX_PDF_BYTES = 100_000_000

export interface OpenPdf {
  pageCount: number
  readText: (from: number, to: number, onPage: (page: number) => void, signal: AbortSignal) => Promise<PdfText>
  /** One page as a JPEG image, long side 1,200 px, for scanned pages. */
  renderPage: (page: number) => Promise<string>
  close: () => void
}

export type PdfProblem = 'locked' | 'unreadable' | 'notLoaded'

/** The PDF library could not be loaded: network down, or the app has a new version. */
class PdfNotLoadedError extends Error {}

export function pdfProblem(error: unknown): PdfProblem {
  if (!(error instanceof Error)) return 'unreadable'
  if (error.name === 'PasswordException') return 'locked'
  // pdf.js loads its worker separately and reports a load failure with this message.
  if (error instanceof PdfNotLoadedError || error.message.includes('fake worker failed')) return 'notLoaded'
  return 'unreadable'
}

/** Opens the PDF in the browser itself; the file is not sent anywhere. */
export async function openPdf(file: File): Promise<OpenPdf> {
  // Loaded only when needed because the library is heavy. The legacy build runs on older phones.
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]).catch(() => {
    throw new PdfNotLoadedError()
  })
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default

  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    // Needed for Chinese, Japanese and Korean PDFs that do not embed their character maps.
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    // Decoders for JBIG2 and JPEG 2000, which many scanners use.
    wasmUrl: '/pdfjs/wasm/',
  })
  const close = () => void task.destroy()

  try {
    const doc = await task.promise
    return {
      pageCount: doc.numPages,
      close,
      async renderPage(n) {
        const page = await doc.getPage(n)
        const base = page.getViewport({ scale: 1 })
        const { width, height } = fitImage(base.width, base.height)
        const viewport = page.getViewport({ scale: width / base.width })
        const url = await toJpeg(width, height, async (canvas) => {
          await page.render({ canvas, viewport }).promise
        })
        page.cleanup()
        return url
      },
      async readText(from, to, onPage, signal) {
        const pages: string[] = []
        // One page at a time so a phone does not run out of memory.
        for (let n = from; n <= to; n++) {
          signal.throwIfAborted()
          onPage(n)
          const page = await doc.getPage(n)
          const { items } = await page.getTextContent()
          pages.push(joinItems(items))
          page.cleanup()
        }
        signal.throwIfAborted()
        return joinPages(pages, from)
      },
    }
  } catch (error) {
    close()
    throw error
  }
}
