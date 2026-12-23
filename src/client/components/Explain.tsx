import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { newId, type Card } from '../../shared/cards'
import { requestExplanation, type AiProblem } from '../ai'
import { syncNow } from '../sync'
import { panel, quiet, secondary } from './styles'

/**
 * The "Explain" button and AI explanation of a card. Shown only when signed in and the AI quota can be asked.
 * Reopening costs no use; "Explain again" costs one use.
 */
export function Explain({ card }: { card: Pick<Card, 'id' | 'front' | 'back'> }) {
  const { t } = useTranslation()
  /** The explanation on screen. Kept while a rewrite runs or if it fails. */
  const [text, setText] = useState<string | null>(null)
  const [loading, setLoading] = useState<false | 'open' | 'again'>(false)
  const [problem, setProblem] = useState<AiProblem | null>(null)
  /** Keeps the requestId when offline or busy, so asking again costs no extra use. */
  const pending = useRef<{ id: string; regenerate: boolean } | null>(null)

  async function load(regenerate: boolean) {
    if (pending.current?.regenerate !== regenerate) pending.current = { id: newId(), regenerate }
    setLoading(regenerate ? 'again' : 'open')
    setProblem(null)
    const outcome = await requestExplanation(card, { requestId: pending.current.id, regenerate }, () =>
      syncNow({ pull: false }),
    )
    setLoading(false)
    if ('text' in outcome) {
      pending.current = null
      setText(outcome.text)
      return
    }
    if (outcome.problem !== 'offline' && outcome.problem !== 'busy') pending.current = null
    setProblem(outcome.problem)
  }

  return (
    <div className="mt-3 text-start">
      {text === null && (
        <button type="button" className={`${secondary} w-full`} disabled={!!loading} onClick={() => void load(false)}>
          {t(loading ? 'explain.working' : 'explain.open')}
        </button>
      )}
      <div role="status">
        {text !== null && (
          <div className={`${panel} mt-2`}>
            <p className="text-sm font-bold text-muted">{t('explain.title')}</p>
            <p dir="auto" className="mt-1 wrap-anywhere whitespace-pre-wrap">
              {text}
            </p>
            <p className="mt-2 text-sm text-muted">{t('explain.mayBeWrong')}</p>
          </div>
        )}
        {problem && <p className="mt-2 text-sm text-danger">{t(`explain.${problem}`)}</p>}
      </div>
      {text !== null && (
        <button type="button" className={`${quiet} -ml-3`} disabled={!!loading} onClick={() => void load(true)}>
          {t(loading ? 'explain.working' : 'explain.again')}
        </button>
      )}
    </div>
  )
}
