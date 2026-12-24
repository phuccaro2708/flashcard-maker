import { useNavigate } from '@tanstack/react-router'
import { useState, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { withText, type CardInput, type SourceStatus } from '../../shared/cards'
import { plainText } from '../../shared/cardText'
import { addCards } from '../db'
import { CardEditorForm } from './CardEditorForm'
import { useSave } from './hooks'
import { SourceQuote } from './SourceQuote'
import { panel, primary, quiet } from './styles'
import { CardText, SaveError } from './ui'

export interface PreviewCard extends CardInput {
  id: string
  sourceQuote: string
  sourceStatus: SourceStatus
}

/** Edit, remove, see source quotes before adding AI cards to the deck. Quotes are saved with the cards. */
export function AiPreview(props: {
  deckId: string
  cards: PreviewCard[]
  onChange: Dispatch<SetStateAction<PreviewCard[]>>
}) {
  const { deckId, cards, onChange } = props
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [editing, setEditing] = useState<string | null>(null)
  const { busy, failed, save } = useSave()
  const unverified = cards.filter((c) => c.sourceStatus !== 'verified').length

  async function addAll() {
    if (await save(() => addCards(deckId, cards))) {
      await navigate({ to: '/decks/$deckId', params: { deckId } })
    }
  }

  return (
    <section className="mt-8">
      <h2 className="text-xl font-bold">{t('ai.preview')}</h2>
      <p role="status" className="mt-1 text-muted">
        {t('import.ready', { count: cards.length })}
        {unverified > 0 && ` · ${t('ai.unverifiedCount', { count: unverified })}`}
      </p>
      <p className="mt-1 text-muted">{t('ai.check')}</p>
      <button
        className={`${primary} mt-4`}
        disabled={busy || cards.length === 0 || editing !== null}
        onClick={() => void addAll()}
      >
        {t('import.add', { count: cards.length })}
      </button>
      <SaveError show={failed} />

      <ul className="mt-4 grid grid-cols-1 gap-2">
        {cards.map((card) => (
          <li key={card.id} className={panel}>
            {editing === card.id ? (
              <CardEditorForm
                focus
                initial={card}
                submitLabel={t('common.save')}
                onCancel={() => setEditing(null)}
                onSubmit={(input) => {
                  onChange((all) => all.map((c) => (c.id === card.id ? withText(c, input) : c)))
                  setEditing(null)
                }}
              />
            ) : (
              <>
                <CardText front={card.front} back={card.back} />
                <SourceQuote {...card} />
                <div className="-ml-3 flex flex-wrap">
                  <button
                    className={quiet}
                    disabled={editing !== null}
                    aria-label={t('card.editLabel', { front: plainText(card.front) })}
                    onClick={() => setEditing(card.id)}
                  >
                    {t('card.edit')}
                  </button>
                  <button
                    className={quiet}
                    aria-label={t('import.removeLabel', { front: plainText(card.front) })}
                    onClick={() => onChange((all) => all.filter((c) => c.id !== card.id))}
                  >
                    {t('import.remove')}
                  </button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
