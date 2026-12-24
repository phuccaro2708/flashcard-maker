import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { useDeferredValue, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { plainText } from '../../shared/cardText'
import { cardKey, MAX_IMPORT_LENGTH, parseCards } from '../../shared/import'
import { PromptBuilder } from '../components/PromptBuilder'
import { useSave } from '../components/hooks'
import { field, fileInput, panel, primary, quiet } from '../components/styles'
import { CardText, DeckMissing, Loading, Page, SaveError } from '../components/ui'
import { addCards, db } from '../db'

const PREVIEW_LIMIT = 100
const route = getRouteApi('/decks/$deckId/import')

export function ImportPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { deckId } = route.useParams()
  const data = useLiveQuery(
    async () => ({
      deck: await db.decks.get(deckId),
      cards: await db.cards.where({ deckId }).toArray(),
    }),
    [deckId],
  )
  const [text, setText] = useState('')
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set())
  const [fileProblem, setFileProblem] = useState<'tooLarge' | 'unreadable' | null>(null)
  const { busy, failed, save } = useSave()

  const deferredText = useDeferredValue(text)
  const tooLong = deferredText.length > MAX_IMPORT_LENGTH
  const result = useMemo(
    () => (tooLong ? { cards: [], skipped: [], rowsWithExtraColumns: 0 } : parseCards(deferredText, data?.cards)),
    [deferredText, tooLong, data?.cards],
  )
  if (!data) return <Loading />
  if (!data.deck) return <DeckMissing />

  const cards = result.cards.filter((c) => !removed.has(cardKey(c)))
  const problem = tooLong ? 'tooLarge' : fileProblem

  function changeText(value: string) {
    setText(value)
    // Keep the removed cards when the user only edits the text.
    if (!value.trim()) setRemoved(new Set())
    setFileProblem(null)
  }

  async function readFile(file: File) {
    // A UTF-8 character is at most 4 bytes long.
    if (file.size > MAX_IMPORT_LENGTH * 4) return setFileProblem('tooLarge')
    try {
      changeText(decodeText(await file.arrayBuffer()))
    } catch {
      setFileProblem('unreadable')
    }
  }

  return (
    <Page
      back={
        <Link to="/decks/$deckId" params={{ deckId }} className={`${quiet} -ml-3`}>
          {t('import.back')}
        </Link>
      }
    >
      <h1 className="text-[28px] font-bold">{t('import.title')}</h1>
      <p dir="auto" className="text-muted wrap-anywhere">
        {data.deck.name}
      </p>

      <PromptBuilder deckId={deckId} existing={data.cards} />

      <section className="mt-8">
        <h2 className="text-xl font-bold">{t('import.pasteTitle')}</h2>
        <label htmlFor="import-text" className="mt-1 block text-muted">
          {t('import.pasteHelp')}
        </label>
        <textarea
          id="import-text"
          dir="auto"
          rows={8}
          className={`${field} mt-2`}
          value={text}
          onChange={(e) => changeText(e.target.value)}
        />
        <label htmlFor="import-file" className="mt-3 block font-bold">
          {t('import.file')}
        </label>
        <input
          id="import-file"
          type="file"
          accept=".txt,.csv,.tsv,text/plain,text/csv"
          className={`${fileInput} mt-1`}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void readFile(file)
            e.target.value = ''
          }}
        />
        <p role="alert" className="text-danger">
          {problem && t(`import.${problem}`)}
        </p>
      </section>

      {(result.cards.length > 0 || result.skipped.length > 0) && (
        <section className="mt-8">
          <h2 className="text-xl font-bold">{t('import.preview')}</h2>
          <p role="status" className="mt-1 text-muted">
            {t('import.ready', { count: cards.length })}
            {result.skipped.length > 0 && ` · ${t('import.skipped', { count: result.skipped.length })}`}
          </p>

          {result.rowsWithExtraColumns > 0 && (
            <p className="mt-1">{t('import.extraColumns', { count: result.rowsWithExtraColumns })}</p>
          )}

          {result.skipped.length > 0 && (
            <details className={`${panel} mt-3`} open={result.skipped.length <= 5}>
              <summary className="min-h-11 cursor-pointer content-center font-bold">
                {t('import.skippedTitle')}
              </summary>
              <ul className="mt-1 grid gap-2">
                {result.skipped.slice(0, PREVIEW_LIMIT).map((s, i) => (
                  <li key={i} className="wrap-anywhere">
                    <span dir="auto" className="block font-bold">
                      {s.text}
                    </span>
                    {t(`import.reason.${s.reason}`)}
                  </li>
                ))}
              </ul>
            </details>
          )}

          <button
            className={`${primary} mt-4`}
            disabled={busy || cards.length === 0 || text !== deferredText}
            onClick={async () => {
              if (await save(() => addCards(deckId, cards))) {
                await navigate({ to: '/decks/$deckId', params: { deckId } })
              }
            }}
          >
            {t('import.add', { count: cards.length })}
          </button>
          <SaveError show={failed} />

          <ul className="mt-4 grid grid-cols-1 gap-2">
            {cards.slice(0, PREVIEW_LIMIT).map((c) => (
              <li key={cardKey(c)} className={`${panel} flex items-start justify-between gap-2`}>
                <div className="min-w-0">
                  <CardText front={c.front} back={c.back} />
                </div>
                <button
                  className={quiet}
                  aria-label={t('import.removeLabel', { front: plainText(c.front) })}
                  onClick={() => setRemoved(new Set(removed).add(cardKey(c)))}
                >
                  {t('import.remove')}
                </button>
              </li>
            ))}
          </ul>
          {cards.length > PREVIEW_LIMIT && (
            <p className="mt-3 text-muted">{t('import.more', { count: cards.length - PREVIEW_LIMIT })}</p>
          )}
        </section>
      )}
    </Page>
  )
}

/** Reads UTF-8, or UTF-16 when the file has a BOM (Excel). Other encodings raise an error, not garbled text. */
function decodeText(buffer: ArrayBuffer): string {
  const [a, b] = new Uint8Array(buffer)
  const encoding = a === 0xff && b === 0xfe ? 'utf-16le' : a === 0xfe && b === 0xff ? 'utf-16be' : 'utf-8'
  return new TextDecoder(encoding, { fatal: true }).decode(buffer)
}
