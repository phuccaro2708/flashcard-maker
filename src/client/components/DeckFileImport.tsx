import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_DECK_FILE_BYTES, parseDeckFile, type SharedDeck } from '../../shared/deckFile'
import { createDeck } from '../db'
import { useSave } from './hooks'
import { fileInput, primary } from './styles'
import { SaveError } from './ui'

/** Adds a deck that someone sent as a file. It always becomes a new deck. */
export function DeckFileImport() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [deck, setDeck] = useState<SharedDeck | null>(null)
  const [problem, setProblem] = useState<'invalid' | 'newer' | 'backup' | 'tooLarge' | null>(null)
  const { busy, failed, save } = useSave()

  async function read(file: File) {
    setDeck(null)
    setProblem(null)
    if (file.size > MAX_DECK_FILE_BYTES) return setProblem('tooLarge')
    try {
      const parsed = parseDeckFile(await file.text())
      if (parsed.ok) setDeck(parsed.deck)
      else setProblem(parsed.reason)
    } catch {
      setProblem('invalid')
    }
  }

  return (
    <div className="mt-6">
      <label htmlFor="deck-file" className="font-bold">
        {t('deckFile.choose')}
      </label>
      <input
        id="deck-file"
        type="file"
        accept=".json,application/json"
        disabled={busy}
        className={`${fileInput} mt-2`}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void read(file)
          e.target.value = ''
        }}
      />
      <p role="alert" className="text-danger">
        {problem && t(`deckFile.${problem}`)}
      </p>
      <p role="status" className="mt-2">
        {deck && (
          <>
            <strong dir="auto" className="wrap-anywhere">
              {deck.name}
            </strong>{' '}
            · {t('deck.cards', { count: deck.cards.length })}
          </>
        )}
      </p>
      {deck && (
        <button
          className={`${primary} mt-2`}
          disabled={busy}
          onClick={() =>
            void save(async () => {
              const deckId = await createDeck(deck.name, deck.cards)
              await navigate({ to: '/decks/$deckId', params: { deckId } })
            })
          }
        >
          {t('deckFile.add')}
        </button>
      )}
      <SaveError show={failed} />
    </div>
  )
}
