import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

export function NotFound() {
  const { t } = useTranslation()
  return (
    <main className="mx-auto max-w-2xl px-4 py-16">
      <h1 className="text-4xl font-bold text-balance">{t('notFound.title')}</h1>
      <Link
        to="/"
        className="mt-8 inline-flex min-h-11 items-center rounded-xl bg-primary px-5 font-bold text-on-primary"
      >
        {t('notFound.back')}
      </Link>
    </main>
  )
}
