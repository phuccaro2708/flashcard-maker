import { Link } from '@tanstack/react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_BACKUP_BYTES, parseBackup, serializeBackup, type Backup } from '../../shared/backup'
import { useSave } from '../components/hooks'
import { fileInput, panel, primary, quiet } from '../components/styles'
import { Loading, Page, SaveError } from '../components/ui'
import { db, exportData, restoreData } from '../db'

export function BackupPage() {
  const { t } = useTranslation()
  const counts = useLiveQuery(async () => ({ decks: await db.decks.count(), cards: await db.cards.count() }))
  if (!counts) return <Loading />

  return (
    <Page
      back={
        <Link to="/" className={`${quiet} -ml-3`}>
          {t('common.allDecks')}
        </Link>
      }
    >
      <h1 className="text-[28px] font-bold">{t('backup.title')}</h1>
      <p className="mt-2 text-muted">{t('backup.intro')}</p>
      <Download {...counts} />
      <Restore />
    </Page>
  )
}

function Download({ decks, cards }: { decks: number; cards: number }) {
  const { t } = useTranslation()
  const [started, setStarted] = useState(false)
  const { busy, failed, save } = useSave()

  async function download() {
    setStarted(false)
    const now = new Date()
    const url = URL.createObjectURL(
      new Blob([serializeBackup(await exportData(), now.getTime())], { type: 'application/json' }),
    )
    const link = document.createElement('a')
    link.href = url
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0'))
    link.download = `flashcards-backup-${day.join('-')}.json`
    document.body.append(link)
    link.click()
    link.remove()
    setStarted(true)
    // Safari still reads the URL after the click, so do not revoke it right away.
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }

  return (
    <section className={`${panel} mt-6`}>
      <h2 className="text-xl font-bold">{t('backup.saveTitle')}</h2>
      <p className="mt-1 text-muted">
        {decks === 0
          ? t('backup.empty')
          : `${t('backup.decks', { count: decks })} · ${t('deck.cards', { count: cards })}`}
      </p>
      <button className={`${primary} mt-4`} disabled={busy || decks === 0} onClick={() => void save(download)}>
        {t('backup.download')}
      </button>
      <p role="status" className="mt-2">
        {started && t('backup.started')}
      </p>
      <SaveError show={failed} />
    </section>
  )
}

function Restore() {
  const { t, i18n } = useTranslation()
  const [backup, setBackup] = useState<Backup | null>(null)
  const [problem, setProblem] = useState<'invalid' | 'newer' | 'tooLarge' | null>(null)
  const [done, setDone] = useState(false)
  const { busy, failed, save } = useSave()

  async function read(file: File) {
    setBackup(null)
    setProblem(null)
    setDone(false)
    if (file.size > MAX_BACKUP_BYTES) return setProblem('tooLarge')
    try {
      const parsed = parseBackup(await file.text())
      if (parsed.ok) setBackup(parsed.backup)
      else setProblem(parsed.reason)
    } catch {
      setProblem('invalid')
    }
  }

  return (
    <section className={`${panel} mt-4`}>
      <h2 className="text-xl font-bold">{t('backup.restoreTitle')}</h2>
      <p className="mt-1 text-muted">{t('backup.restoreHelp')}</p>
      <label htmlFor="backup-file" className="mt-4 block font-bold">
        {t('backup.file')}
      </label>
      <input
        id="backup-file"
        type="file"
        accept=".json,application/json"
        disabled={busy}
        className={`${fileInput} mt-1`}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void read(file)
          e.target.value = ''
        }}
      />
      <p role="alert" className="mt-2 text-danger">
        {problem && t(`backup.${problem}`)}
      </p>
      {backup && (
        <>
          <p role="status" className="mt-2">
            {t('backup.found', {
              date: new Intl.DateTimeFormat(i18n.language, { dateStyle: 'long', timeStyle: 'short' }).format(
                backup.exportedAt,
              ),
            })}{' '}
            <strong>
              {t('backup.decks', { count: backup.decks.length })} · {t('deck.cards', { count: backup.cards.length })}
            </strong>
          </p>
          <button
            className={`${primary} mt-4`}
            disabled={busy}
            onClick={async () => {
              if (!(await save(() => restoreData(backup)))) return
              setBackup(null)
              setDone(true)
            }}
          >
            {t('backup.restore')}
          </button>
          <SaveError show={failed} />
        </>
      )}
      <p role="status" className="font-bold">
        {done && t('backup.done')}
      </p>
    </section>
  )
}
