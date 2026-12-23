import { Link } from '@tanstack/react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fetchAccount, signInWithGoogle, signOut, type Account } from '../auth'
import { db, OWNER_KEY } from '../db'
import { clearLocalData, confirmAccountSwitch, flushBeforeSignOut, pendingCount } from '../sync'
import { secondary, quiet } from './styles'

/** Error better-auth sends to the home page after the Google flow (?error=…). Read once, then removed from the URL. */
function takeAuthError(): boolean {
  const url = new URL(window.location.href)
  if (!url.searchParams.has('error')) return false
  url.searchParams.delete('error')
  window.history.replaceState(window.history.state, '', url)
  return true
}

/** Sign-in is optional: without it the app still works for study on this device as before. */
export function AccountSection() {
  const { t } = useTranslation()
  const [account, setAccount] = useState<Account | null>(null)
  const [denied] = useState(takeAuthError)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  /** Why unsent data remains: sign-out not possible yet, or signed out but the data is kept on this device. */
  const [unsynced, setUnsynced] = useState<'stillSignedIn' | 'keptOnDevice' | null>(null)

  useEffect(() => {
    let live = true
    void fetchAccount().then((a) => live && setAccount(a))
    return () => {
      live = false
    }
  }, [])

  const localState = useLiveQuery(async () => {
    const owner = (await db.meta.get(OWNER_KEY))?.value
    const pending = await pendingCount()
    return { owner: typeof owner === 'string' ? owner : null, pending }
  }, [])

  const mismatch =
    account?.status === 'signedIn' &&
    localState !== undefined &&
    localState.owner !== null &&
    localState.owner !== account.me.email &&
    localState.pending > 0

  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true)
    setFailed(false)
    try {
      await action()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }, [])

  const leave = () =>
    run(async () => {
      setUnsynced(null)
      if (account?.status === 'signedIn') {
        // Send everything before deleting the local copy; if it cannot be sent, do not sign out, so no data is lost.
        const { status, pending } = await flushBeforeSignOut()
        const canClear = (status === 'synced' || status === 'guest' || status === 'forbidden') && pending === 0
        if (!canClear) {
          setUnsynced('stillSignedIn')
          setAccount(await fetchAccount())
          return
        }
        await signOut()
        await clearLocalData()
      } else {
        const pending = await pendingCount()
        await signOut()
        if (pending === 0) await clearLocalData()
        // Signed out with unsent changes: keep them on this device, and do not report "still signed in".
        else setUnsynced('keptOnDevice')
      }
      setAccount(await fetchAccount())
    })

  // Not known yet or no answer from the server: show nothing rather than something wrong.
  if (!account || account.status === 'unknown') return null

  return (
    <section aria-labelledby="account-title" className="mt-8">
      <h2 id="account-title" className="font-bold">
        {t('account.title')}
      </h2>
      {account.status === 'notConfigured' && <p className="mt-2 text-muted">{t('account.notConfigured')}</p>}
      {account.status === 'signedIn' && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <p className="wrap-anywhere text-muted">{t('account.signedInAs', { email: account.me.email })}</p>
          <button className={`${quiet} -ml-3`} disabled={busy} onClick={() => void leave()}>
            {t('account.signOut')}
          </button>
        </div>
      )}
      {mismatch && (
        <div role="alert" className="mt-3 rounded-lg border border-danger p-3 text-sm">
          <p className="text-danger">{t('account.switchUnsynced')}</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <Link to="/backup" className={secondary}>
              {t('backup.open')}
            </Link>
            <button
              className={quiet}
              disabled={busy}
              onClick={() => void run(async () => { await confirmAccountSwitch() })}
            >
              {t('account.discardAndSwitch')}
            </button>
          </div>
        </div>
      )}
      {account.status === 'forbidden' && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <p role="alert">{t('account.notAllowed')}</p>
          <button className={`${quiet} -ml-3`} disabled={busy} onClick={() => void leave()}>
            {t('account.signOut')}
          </button>
        </div>
      )}
      {account.status === 'signedOut' && (
        <>
          {denied && (
            <p role="alert" className="mt-2">
              {t('account.notAllowed')}
            </p>
          )}
          <p className="mt-2 text-muted">{t('account.optional')}</p>
          <button className={`${secondary} mt-2`} disabled={busy} onClick={() => void run(signInWithGoogle)}>
            {t('account.signIn')}
          </button>
        </>
      )}
      {unsynced && (
        <p role="alert" className="mt-2 text-danger">
          {t(unsynced === 'stillSignedIn' ? 'account.unsynced' : 'account.keptOnDevice')}
        </p>
      )}
      {failed && (
        <p role="alert" className="mt-2 text-danger">
          {t('account.failed')}
        </p>
      )}
    </section>
  )
}
