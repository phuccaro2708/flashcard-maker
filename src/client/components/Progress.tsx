import { useLiveQuery } from 'dexie-react-hooks'
import { useTranslation } from 'react-i18next'
import { localDay, progressToday, xpSince } from '../../shared/sync'
import { db, OWNER_KEY } from '../db'
import { storedDays } from '../sync'
import { useNow } from './hooks'

/** Today's XP and streak when signed in; null for a guest or while still loading. */
function useProgress() {
  const now = useNow()
  return useLiveQuery(async () => {
    if (!(await db.meta.get(OWNER_KEY))) return null
    const today = localDay(now)
    const unsent = (await db.outbox.toArray())
      .filter((b) => b.localDay === today)
      .reduce((n, b) => n + b.reviews.length, 0)
    return progressToday(await storedDays(), unsent, today)
  }, [now])
}

/** Total XP from the day `from` until now; null for a guest or while still loading. */
export function useXpSince(from: string) {
  return useLiveQuery(async () => {
    if (!(await db.meta.get(OWNER_KEY))) return null
    const unsent = new Map<string, number>()
    for (const b of await db.outbox.toArray()) unsent.set(b.localDay, (unsent.get(b.localDay) ?? 0) + b.reviews.length)
    return xpSince(await storedDays(), unsent, from)
  }, [from])
}

/** The streak and XP line on the home page (accent color for streak and XP). */
export function ProgressSummary() {
  const { t } = useTranslation()
  const progress = useProgress()
  if (!progress) return null
  return (
    <p className="mt-2 inline-flex flex-wrap gap-2" aria-label={t('progress.label')}>
      <span className="rounded-full bg-accent px-3 py-1 font-bold text-on-accent">
        {t('progress.streak', { count: progress.streak })}
      </span>
      <span className="rounded-full bg-accent px-3 py-1 font-bold text-on-accent">
        {t('progress.xpToday', { xp: progress.xpToday })}
      </span>
    </p>
  )
}
