import { Link, useNavigate } from '@tanstack/react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_DECK_NAME_LENGTH } from '../../shared/cards'
import { isDue } from '../../shared/schedule'
import { AccountSection } from '../components/Account'
import { DeckFileImport } from '../components/DeckFileImport'
import { useNow, useSave } from '../components/hooks'
import { ProgressSummary } from '../components/Progress'
import { field, panel, primary, quiet } from '../components/styles'
import { Loading, Page, SaveError } from '../components/ui'
import { createDeck, db } from '../db'
import { SAMPLE_DECK } from '../sampleDeck'

export function Home() {
  const { t } = useTranslation()
  const now = useNow()
  const data = useLiveQuery(async () => {
    const [decks, cards, states] = await Promise.all([
      db.decks.orderBy('createdAt').toArray(),
      db.cards.toArray(),
      db.cardStates.toArray(),
    ])
    return { decks, cards, states: new Map(states.map((s) => [s.cardId, s])) }
  })
  if (!data) return <Loading />

  if (data.decks.length === 0) {
    return (
      <Page>
        <h1 className="mt-12 text-4xl font-bold text-balance">{t('home.title')}</h1>
        <p className="mt-4 text-xl text-muted">{t('home.subtitle')}</p>
        <SampleDeck />
        {/* The same key in both layouts keeps a name being typed when the first decks arrive from a sync. */}
        <NewDeck key="new-deck" />
        <DeckFileImport key="deck-file" />
        <p className="mt-8 text-muted">{t('home.storage')}</p>
        <FooterLinks />
        <AccountSection />
      </Page>
    )
  }

  const counts = new Map<string, { total: number; due: number }>()
  for (const card of data.cards) {
    const c = counts.get(card.deckId) ?? { total: 0, due: 0 }
    c.total++
    if (isDue(data.states.get(card.id), now)) c.due++
    counts.set(card.deckId, c)
  }

  return (
    <Page>
      <h1 className="mt-4 text-[28px] font-bold">{t('home.yourDecks')}</h1>
      <ProgressSummary />
      {data.cards.length > 0 && (
        <Link to="/search" className={`${quiet} -ml-3`}>
          {t('search.title')}
        </Link>
      )}
      <ul className="mt-4 grid gap-3">
        {data.decks.map((deck) => {
          const { total, due } = counts.get(deck.id) ?? { total: 0, due: 0 }
          return (
            <li key={deck.id} className={`${panel} flex flex-wrap items-center justify-between gap-3`}>
              <div className="min-w-0 flex-1 basis-40">
                <Link
                  to="/decks/$deckId"
                  params={{ deckId: deck.id }}
                  dir="auto"
                  className="flex min-h-11 items-center text-xl font-bold wrap-anywhere"
                >
                  {deck.name}
                </Link>
                <p className="text-sm text-muted">
                  {t('deck.cards', { count: total })} · {t('deck.due', { count: due })}
                </p>
              </div>
              {due > 0 && (
                <Link
                  to="/decks/$deckId/review"
                  params={{ deckId: deck.id }}
                  aria-label={t('home.reviewDeck', { name: deck.name })}
                  className={primary}
                >
                  {t('review.start')}
                </Link>
              )}
            </li>
          )
        })}
      </ul>
      <NewDeck key="new-deck" />
      <DeckFileImport key="deck-file" />
      <FooterLinks />
      <AccountSection />
    </Page>
  )
}

function FooterLinks() {
  const { t } = useTranslation()
  return (
    <p className="mt-8 -ml-3 flex flex-wrap gap-x-4">
      <Link to="/backup" className={quiet}>
        {t('backup.open')}
      </Link>
      <Link to="/privacy" className={quiet}>
        {t('privacy.title')}
      </Link>
    </p>
  )
}

/** Lets a visitor start studying without typing anything. */
function SampleDeck() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { busy, failed, save } = useSave()
  return (
    <div className="mt-8">
      <button
        className={primary}
        disabled={busy}
        onClick={() =>
          void save(async () => {
            const deckId = await createDeck(SAMPLE_DECK.name, SAMPLE_DECK.cards)
            await navigate({ to: '/decks/$deckId', params: { deckId } })
          })
        }
      >
        {t('home.sample')}
      </button>
      <SaveError show={failed} />
    </div>
  )
}

function NewDeck() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const { busy, failed, save } = useSave()

  return (
    <form
      className="mt-8"
      onSubmit={(e) => {
        e.preventDefault()
        // Enter can still submit the form in some browsers even though the button is disabled.
        if (busy || !name.trim()) return
        void save(async () => {
          const deckId = await createDeck(name)
          await navigate({ to: '/decks/$deckId', params: { deckId } })
        })
      }}
    >
      <label htmlFor="deck-name" className="font-bold">
        {t('home.newDeck')}
      </label>
      <div className="mt-2 flex flex-wrap gap-2">
        <input
          id="deck-name"
          dir="auto"
          className={`${field} min-h-11 flex-1 basis-48`}
          placeholder={t('home.deckPlaceholder')}
          maxLength={MAX_DECK_NAME_LENGTH}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button className={primary} disabled={busy || !name.trim()}>
          {t('home.create')}
        </button>
      </div>
      <SaveError show={failed} />
    </form>
  )
}
