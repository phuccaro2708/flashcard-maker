import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_AI_IMAGES } from '../../shared/aiCards'
import { formatPages } from '../../shared/pdfText'
import type { ImageJob } from '../images'
import { MAX_PDF_BYTES, openPdf, pdfProblem, type OpenPdf, type PdfProblem } from '../pdf'
import { field, fileInput, quiet, secondary } from './styles'

const DEFAULT_PAGES = 20

type Status =
  | { step: 'idle' | 'opening' | 'ready' }
  | { step: 'reading'; page: number }
  | { step: 'done'; hasText: boolean; pagesWithoutText: number[] }
  | { step: 'failed'; problem: PdfProblem | 'tooLarge' }

/** Pick a PDF and pages, then return the text through onText. onImages (when AI is usable) gets the scanned pages. */
export function PdfReader(props: {
  onText: (text: string) => void
  onImages?: (jobs: ImageJob[]) => void
  busy?: boolean
}) {
  const { onText, onImages, busy } = props
  const { t } = useTranslation()
  const [status, setStatus] = useState<Status>({ step: 'idle' })
  const [pdf, setPdf] = useState<OpenPdf | null>(null)
  /** Name of the open file. The file input may be emptied when the user opens the picker and cancels. */
  const [fileName, setFileName] = useState('')
  const [range, setRange] = useState({ from: '1', to: '1' })
  const job = useRef<AbortController | null>(null)

  // Free memory when the file changes or the page is left.
  useEffect(() => () => pdf?.close(), [pdf])
  useEffect(() => () => job.current?.abort(), [])

  function startJob(): AbortSignal {
    job.current?.abort()
    job.current = new AbortController()
    return job.current.signal
  }

  async function open(file: File) {
    const signal = startJob()
    setPdf(null)
    if (file.size > MAX_PDF_BYTES) return setStatus({ step: 'failed', problem: 'tooLarge' })
    setStatus({ step: 'opening' })
    try {
      const opened = await openPdf(file)
      if (signal.aborted) return opened.close()
      setPdf(opened)
      setFileName(file.name)
      setRange({ from: '1', to: String(Math.min(opened.pageCount, DEFAULT_PAGES)) })
      setStatus({ step: 'ready' })
    } catch (error) {
      if (!signal.aborted) setStatus({ step: 'failed', problem: pdfProblem(error) })
    }
  }

  async function read(from: number, to: number) {
    if (!pdf) return
    const signal = startJob()
    try {
      const { text, pagesWithoutText } = await pdf.readText(
        from,
        to,
        (page) => setStatus({ step: 'reading', page }),
        signal,
      )
      if (text) onText(text)
      setStatus({ step: 'done', hasText: text !== '', pagesWithoutText })
    } catch (error) {
      if (!signal.aborted) setStatus({ step: 'failed', problem: pdfProblem(error) })
    }
  }

  const from = Number(range.from)
  const to = Number(range.to)
  const validRange =
    pdf !== null && Number.isInteger(from) && Number.isInteger(to) && from >= 1 && from <= to && to <= pdf.pageCount
  const reading = status.step === 'reading'
  const scanned = status.step === 'done' ? status.pagesWithoutText.slice(0, MAX_AI_IMAGES) : []

  return (
    <div className="mt-3">
      <label htmlFor="pdf-file" className="block text-sm font-bold">
        {t('pdf.file')}
      </label>
      <input
        id="pdf-file"
        type="file"
        accept=".pdf,application/pdf"
        // Opening another file would close the PDF that is being rendered to images.
        disabled={busy}
        className={`${fileInput} mt-1`}
        // Empty it before the picker opens so re-picking the same file reads it again; it still shows the new name.
        onClick={(e) => (e.currentTarget.value = '')}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void open(file)
        }}
      />

      {pdf && (
        <form
          className="mt-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (validRange && !reading) void read(from, to)
          }}
        >
          <div className="flex flex-wrap items-end gap-3">
            {(['from', 'to'] as const).map((side) => (
              <div key={side}>
                <label htmlFor={`pdf-${side}`} className="block text-sm font-bold">
                  {t(`pdf.${side}`)}
                </label>
                <input
                  id={`pdf-${side}`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={pdf.pageCount}
                  className={`${field} mt-1 min-h-11 max-w-24`}
                  value={range[side]}
                  disabled={reading}
                  onChange={(e) => setRange({ ...range, [side]: e.target.value })}
                />
              </div>
            ))}
            <button className={secondary} disabled={!validRange || reading}>
              {t('pdf.read')}
            </button>
            {reading && (
              <button
                type="button"
                className={quiet}
                onClick={() => {
                  job.current?.abort()
                  setStatus({ step: 'ready' })
                }}
              >
                {t('common.cancel')}
              </button>
            )}
          </div>
          <p className={`mt-1 text-sm wrap-anywhere ${validRange ? 'text-muted' : 'text-danger'}`}>
            {t('pdf.pages', { count: pdf.pageCount, name: fileName })}
          </p>
        </form>
      )}

      <p role="status" className="mt-2">
        {status.step === 'opening' && t('pdf.opening')}
        {status.step === 'reading' && t('pdf.reading', { page: status.page })}
        {status.step === 'done' && status.hasText && t('pdf.done')}{' '}
        {status.step === 'done' &&
          status.hasText &&
          status.pagesWithoutText.length > 0 &&
          t('pdf.somePagesEmpty', { pages: formatPages(status.pagesWithoutText) })}
        {status.step === 'done' && !status.hasText && t(onImages ? 'pdf.scannedAi' : 'pdf.scanned')}
      </p>
      {status.step === 'done' && onImages && status.pagesWithoutText.length > MAX_AI_IMAGES && (
        <p className="mt-2 text-sm">{t('pdf.moreImages', { max: MAX_AI_IMAGES })}</p>
      )}
      {pdf && onImages && scanned.length > 0 && (
        <button
          type="button"
          className={`${secondary} mt-2`}
          disabled={busy}
          onClick={() => onImages(scanned.map((page) => () => pdf.renderPage(page)))}
        >
          {t('pdf.readImages', { count: scanned.length, pages: formatPages(scanned) })}
        </button>
      )}
      <p role="alert" className="text-danger">
        {status.step === 'failed' && t(`pdf.${status.problem}`)}
      </p>
    </div>
  )
}
