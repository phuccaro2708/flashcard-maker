import { useTranslation } from 'react-i18next'
import type { CardSource } from '../../shared/cards'

const HELP = {
  not_found: 'source.notFound',
  from_image: 'source.fromImage',
  edited: 'source.edited',
} as const

/** The passage a card was made from, closed until asked for. Shows nothing for a card without one. */
export function SourceQuote({ sourceQuote, sourceStatus }: CardSource) {
  const { t } = useTranslation()
  if (!sourceQuote) return null
  // A quote whose status is missing was never checked here, so do not vouch for it.
  const problem = sourceStatus === 'verified' ? null : (sourceStatus ?? 'not_found')
  return (
    <div className="mt-2 text-start">
      {problem && (
        <p>
          <strong className="rounded-xl border-2 border-line px-2 py-1 text-sm">{t('source.unverified')}</strong>
        </p>
      )}
      <details className="mt-2">
        <summary className="min-h-11 cursor-pointer content-center text-sm font-bold">{t('source.title')}</summary>
        <blockquote dir="auto" className="border-l-4 border-line pl-3 wrap-anywhere whitespace-pre-wrap">
          {sourceQuote}
        </blockquote>
        {problem && <p className="mt-2 text-sm">{t(HELP[problem])}</p>}
      </details>
    </div>
  )
}
