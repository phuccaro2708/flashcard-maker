import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CardContent } from './CardContent'
import { dangerButton, panel, primary, secondary } from './styles'

interface ConfirmRequest {
  message: string
  confirmLabel: string
  resolve: (ok: boolean) => void
}

/** Ask before doing something that cannot be undone. Returns the dialog to place in the page and the ask function. */
export function useConfirm() {
  const [request, setRequest] = useState<ConfirmRequest | null>(null)
  // If the page closes while the dialog is open, treat it as Cancel.
  useEffect(() => () => request?.resolve(false), [request])
  const ask = useCallback(
    (message: string, confirmLabel: string) =>
      new Promise<boolean>((resolve) => setRequest({ message, confirmLabel, resolve })),
    [],
  )
  const dialog = request && (
    <ConfirmDialog
      message={request.message}
      confirmLabel={request.confirmLabel}
      onClose={(ok) => {
        request.resolve(ok)
        setRequest(null)
      }}
    />
  )
  return [dialog, ask] as const
}

function ConfirmDialog(props: { message: string; confirmLabel: string; onClose: (ok: boolean) => void }) {
  const { t } = useTranslation()
  const dialog = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const id = useId()

  useEffect(() => {
    dialog.current?.showModal()
    // Focus Cancel by default so Enter or a hasty tap does not delete anything.
    cancel.current?.focus()
  }, [])

  return (
    <dialog
      ref={dialog}
      aria-labelledby={id}
      className={`${panel} m-auto w-[min(24rem,calc(100%-2rem))] text-ink backdrop:bg-black/60`}
      onClose={(e) => props.onClose(e.currentTarget.returnValue === 'confirm')}
    >
      <form method="dialog">
        <p id={id} dir="auto" className="wrap-anywhere">
          {props.message}
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-3">
          <button ref={cancel} value="cancel" className={secondary}>
            {t('common.cancel')}
          </button>
          <button value="confirm" className={dangerButton}>
            {props.confirmLabel}
          </button>
        </div>
      </form>
    </dialog>
  )
}

export function Page({ back, children }: { back?: ReactNode; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-2xl px-4 pt-4 pb-16">
      {back && <nav className="mb-4">{back}</nav>}
      {children}
    </main>
  )
}

export function Loading() {
  const { t } = useTranslation()
  return (
    <Page>
      <p role="status" className="py-16 text-muted">
        {t('common.loading')}
      </p>
    </Page>
  )
}

export function Failure() {
  const { t } = useTranslation()
  return (
    <Page>
      <h1 className="text-[28px] font-bold">{t('common.errorTitle')}</h1>
      <p className="mt-2 text-muted">{t('common.errorBody')}</p>
      <button className={`${primary} mt-6`} onClick={() => window.location.reload()}>
        {t('common.reload')}
      </button>
    </Page>
  )
}

export function DeckMissing() {
  const { t } = useTranslation()
  return (
    <Page>
      <h1 className="text-[28px] font-bold">{t('deck.missing')}</h1>
      <Link to="/" className={`${primary} mt-6`}>
        {t('common.allDecks')}
      </Link>
    </Page>
  )
}

export function SaveError({ show }: { show: boolean }) {
  const { t } = useTranslation()
  return (
    <p role="alert" className="text-danger">
      {show && t('common.saveFailed')}
    </p>
  )
}

/** Both sides of a card. */
export function CardText({ front, back }: { front: string; back: string }) {
  return (
    <>
      <p dir="auto" className="font-bold wrap-anywhere whitespace-pre-wrap">
        <CardContent text={front} />
      </p>
      <p dir="auto" className="mt-1 wrap-anywhere whitespace-pre-wrap text-muted">
        <CardContent text={back} />
      </p>
    </>
  )
}
