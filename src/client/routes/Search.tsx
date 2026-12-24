import { Link } from '@tanstack/react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { useDeferredValue, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { indexCards, searchCards } from '../../shared/search'
import { field, panel, quiet, secondary } from '../components/styles'
import { CardText, Loading, Page } from '../components/ui'
import { db } from '../db'

const PAGE_SIZE = 100

/** Kept until the page reloads, so coming back from a deck shows the same results. */
let lastQuery = ''

export function SearchPage() {
  const { t } = useTranslation()
  const [query, setQuery] = useState(lastQuery)
  const [shown, setShown] = useState(PAGE_SIZE)
  // Typing stays quick while the results of a large collection catch up.
  const deferred = useDeferredValue(query)
  const data = useLiveQuery(async () => {
    const [decks, cards] = await Promise.all([db.decks.orderBy('createdAt').toArray(), db.cards.toArray()])
    const names = new Map(decks.map((d) => [d.id, d.name]))
    const order = new Map(decks.map((d, i) => [d.id, i]))
    const sorted = cards
      .filter((c) => names.has(c.deckId))
      .sort((a, b) => order.get(a.deckId)! - order.get(b.deckId)! || a.createdAt - b.createdAt)
    return { names, index: indexCards(sorted) }
  })
  const found = useMemo(() => (data ? searchCards(data.index, deferred) : []), [data, deferred])
  if (!data) return <Loading />

  return (
    <Page
      back={
        <Link to="/" className={`${quiet} -ml-3`}>
          {t('common.allDecks')}
        </Link>
      }
    >
      <h1 className="text-[28px] font-bold">
        <label htmlFor="search">{t('search.title')}</label>
      </h1>
      <input
        id="search"
        type="search"
        dir="auto"
        autoFocus
        autoComplete="off"
        className={`${field} mt-2 min-h-11`}
        value={query}
        onChange={(e) => {
          lastQuery = e.target.value
          setQuery(e.target.value)
          setShown(PAGE_SIZE)
        }}
      />
      <p role="status" className="mt-2 text-muted">
        {deferred.trim() && (found.length > 0 ? t('search.found', { count: found.length }) : t('search.none'))}
      </p>
      <ul className="mt-3 grid grid-cols-1 gap-3">
        {found.slice(0, shown).map((card) => (
          <li key={card.id} className={panel}>
            <CardText front={card.front} back={card.back} />
            <Link
              to="/decks/$deckId"
              params={{ deckId: card.deckId }}
              dir="auto"
              className={`${quiet} -ml-3 wrap-anywhere`}
            >
              {data.names.get(card.deckId)}
            </Link>
          </li>
        ))}
      </ul>
      {found.length > shown && (
        <button className={`${secondary} mt-3`} onClick={() => setShown(shown + PAGE_SIZE)}>
          {t('card.showMore', { count: found.length - shown })}
        </button>
      )}
    </Page>
  )
}
