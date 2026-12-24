import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { quiet } from '../components/styles'
import { Page } from '../components/ui'

const SECTIONS = ['device', 'account', 'ai', 'hosting', 'delete'] as const

export function PrivacyPage() {
  const { t } = useTranslation()
  return (
    <Page
      back={
        <Link to="/" className={`${quiet} -ml-3`}>
          {t('common.allDecks')}
        </Link>
      }
    >
      <h1 className="text-[28px] font-bold">{t('privacy.title')}</h1>
      <p className="mt-2 text-muted">{t('privacy.intro')}</p>
      {SECTIONS.map((section) => (
        <section key={section} className="mt-6">
          <h2 className="text-xl font-bold">{t(`privacy.${section}Title`)}</h2>
          <p className="mt-1">{t(`privacy.${section}`)}</p>
        </section>
      ))}
    </Page>
  )
}
