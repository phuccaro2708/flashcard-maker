import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isQuoteInSource, MAX_AI_CARDS, MAX_AI_TEXT } from '../../shared/aiCards'
import { newId, type CardInput } from '../../shared/cards'
import { buildPrompt, cardKey } from '../../shared/import'
import { fetchAiPercentLeft, requestAiCards, type AiProblem } from '../ai'
import { AiPreview, type PreviewCard } from './AiPreview'
import { ImageReader } from './ImageReader'
import { PdfReader } from './PdfReader'
import { useImageReading } from './useImageReading'
import { field, panel, primary, secondary } from './styles'

/** Make cards with the app's AI (when signed in) or make a prompt to copy into the user's own AI chat. */
export function PromptBuilder({ deckId, existing }: { deckId: string; existing: CardInput[] }) {
  const { t } = useTranslation()
  /** null: the app's AI cannot be used (not signed in), only "Copy prompt" remains. */
  const [aiLeft, setAiLeft] = useState<number | null>(null)
  const [ai, setAi] = useState<'idle' | 'working' | 'empty' | AiProblem>('idle')
  const [made, setMade] = useState<PreviewCard[]>([])
  /** A use whose result is unknown. Pressing again with the same content reuses this id, at no extra use. */
  const pending = useRef<{ requestId: string; text: string; maxCards: number } | null>(null)
  const [notes, setNotes] = useState('')
  const [count, setCount] = useState(20)
  const [status, setStatus] = useState<'copied' | 'manual' | null>(null)
  const output = useRef<HTMLTextAreaElement>(null)
  const pdfText = useRef('')
  /** Notes with text read from images: quotes only compare to the transcript, so cards do not count as verified. */
  const [fromImage, setFromImage] = useState(false)
  const images = useImageReading(addImageText, async () => {
    const left = await fetchAiPercentLeft()
    if (left !== null) setAiLeft(left)
  })
  const prompt = buildPrompt(notes, count)

  useEffect(() => {
    let live = true
    void fetchAiPercentLeft().then((left) => live && setAiLeft(left))
    return () => {
      live = false
    }
  }, [])

  async function makeCards() {
    const text = notes.trim()
    const maxCards = Math.min(count, MAX_AI_CARDS)
    const last = pending.current
    const request = last?.text === text && last.maxCards === maxCards ? last : { requestId: newId(), text, maxCards }
    pending.current = request
    setStatus(null)
    setAi('working')
    const outcome = await requestAiCards(request)
    const unknownResult = 'problem' in outcome && (outcome.problem === 'offline' || outcome.problem === 'busy')
    if (!unknownResult) pending.current = null
    if ('problem' in outcome) {
      setAi(outcome.problem)
    } else {
      const seen = new Set(existing.map(cardKey))
      const fresh = outcome.cards
        .filter((c) => !seen.has(cardKey(c)) && seen.add(cardKey(c)))
        .map(({ front, back, quote }): PreviewCard => {
          const sourceStatus = fromImage ? 'from_image' : isQuoteInSource(quote, text) ? 'verified' : 'not_found'
          return { id: newId(), front, back, sourceQuote: quote, sourceStatus }
        })
      setAi(fresh.length > 0 ? 'idle' : 'empty')
      // Append after the cards being viewed so a later run keeps the edits. addCards skips duplicates itself.
      setMade((old) => [...old, ...fresh])
    }
    const left = await fetchAiPercentLeft()
    if (left !== null) setAiLeft(left)
  }

  /** Replace the text from the previous PDF read, keeping the notes the user wrote. */
  function addPdfText(text: string) {
    const previous = pdfText.current
    pdfText.current = text
    setStatus(null)
    setNotes((old) => {
      if (previous && old.includes(previous)) return old.replace(previous, () => text)
      return old.trim() ? `${old.trimEnd()}\n\n${text}` : text
    })
  }

  function addImageText(text: string) {
    setFromImage(true)
    setStatus(null)
    setNotes((old) => (old.trim() ? `${old.trimEnd()}\n\n${text}` : text))
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt)
      setStatus('copied')
    } catch {
      // The browser denies the clipboard when the app is opened over http: let the user copy by hand.
      setStatus('manual')
      requestAnimationFrame(() => output.current?.select())
    }
  }

  const canUseAi = aiLeft !== null
  /** Above this the app's AI refuses, and many AI chats start to miss content. */
  const isLong = notes.trim().length > MAX_AI_TEXT

  return (
    <>
      <section className={`${panel} mt-6`}>
        <h2 className="text-xl font-bold">{t(canUseAi ? 'ai.title' : 'prompt.title')}</h2>
        <p className="mt-1 text-muted">{t(canUseAi ? 'ai.help' : 'prompt.help')}</p>
        <label htmlFor="prompt-notes" className="mt-3 block text-sm font-bold">
          {t(canUseAi ? 'ai.notes' : 'prompt.notes')}
        </label>
        <textarea
          id="prompt-notes"
          dir="auto"
          rows={3}
          className={`${field} mt-1`}
          value={notes}
          onChange={(e) => {
            setNotes(e.target.value)
            if (!e.target.value.trim()) {
              setFromImage(false)
              images.forget()
            }
            setStatus(null)
          }}
        />
        {isLong && <p className="mt-1 text-sm">{t(canUseAi ? 'ai.long' : 'prompt.long')}</p>}
        <PdfReader
          onText={addPdfText}
          onImages={canUseAi ? (jobs) => void images.read(jobs) : undefined}
          busy={images.status.step === 'reading'}
        />
        {canUseAi && <ImageReader reading={images} />}
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="prompt-count" className="block text-sm font-bold">
              {t('prompt.count')}
            </label>
            <select
              id="prompt-count"
              className={`${field} mt-1 min-h-11`}
              value={count}
              onChange={(e) => {
                setCount(Number(e.target.value))
                setStatus(null)
              }}
            >
              {[10, 20, 30, 50].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </div>
          {canUseAi && (
            <button
              className={primary}
              disabled={ai === 'working' || images.status.step === 'reading' || !notes.trim() || isLong}
              onClick={() => void makeCards()}
            >
              {t('ai.make')}
            </button>
          )}
          <button className={secondary} onClick={() => void copy()}>
            {t('prompt.copy')}
          </button>
        </div>
        {canUseAi && <p className="mt-2 text-sm text-muted">{t('ai.left', { percent: aiLeft, max: MAX_AI_CARDS })}</p>}
        <p role="status" className="mt-2">
          {(ai === 'working' || ai === 'empty') && t(`ai.${ai}`)}
          {status && t(`prompt.${status}`)}
        </p>
        <p role="alert" className="text-danger">
          {ai !== 'idle' && ai !== 'working' && ai !== 'empty' && t(`ai.${ai}`)}
        </p>
        {status === 'manual' && (
          <textarea
            ref={output}
            readOnly
            rows={6}
            aria-label={t('prompt.output')}
            className={`${field} mt-2`}
            value={prompt}
            onFocus={(e) => e.target.select()}
          />
        )}
        <p className="mt-2 text-sm text-muted">{t('prompt.note')}</p>
      </section>
      {made.length > 0 && <AiPreview deckId={deckId} cards={made} onChange={setMade} />}
    </>
  )
}
