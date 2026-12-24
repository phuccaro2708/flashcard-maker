import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cardInputSchema, MAX_SIDE_LENGTH, type CardInput } from '../../shared/cards'
import { useSave } from './hooks'
import { field, quiet, secondary } from './styles'
import { SaveError } from './ui'

export interface CardEditorFormProps {
  id?: string
  focus?: boolean
  initial: CardInput
  submitLabel: string
  onSubmit: (input: CardInput) => void | Promise<void>
  onCancel?: () => void
  /** Scroll the whole form, Save and Cancel buttons included, into view when it opens. */
  reveal?: boolean
}

/** Form to enter or edit both sides of a card, shared by the deck page and the AI card preview. */
export function CardEditorForm(props: CardEditorFormProps) {
  const { t } = useTranslation()
  const fallbackId = useId()
  const id = props.id ?? fallbackId
  const [values, setValues] = useState<CardInput>({ front: props.initial.front, back: props.initial.back })
  const { busy, failed, save } = useSave()
  const form = useRef<HTMLFormElement>(null)
  const reveal = props.reveal

  useEffect(() => {
    if (reveal) form.current?.scrollIntoView({ block: 'nearest' })
  }, [reveal])

  const parsed = cardInputSchema.safeParse(values)

  return (
    <form
      ref={form}
      className="mt-2 grid gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy && parsed.success) void save(async () => props.onSubmit(parsed.data))
      }}
    >
      {(['front', 'back'] as const).map((side) => (
        <div key={side}>
          <label htmlFor={`${id}-${side}`} className="text-sm font-bold">
            {t(`card.${side}`)}
          </label>
          <textarea
            id={`${id}-${side}`}
            dir="auto"
            rows={2}
            autoFocus={props.focus && side === 'front'}
            className={`${field} mt-1`}
            maxLength={MAX_SIDE_LENGTH}
            value={values[side]}
            onChange={(e) => setValues({ ...values, [side]: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) form.current?.requestSubmit()
            }}
          />
        </div>
      ))}
      <p className="text-sm text-muted">{t('card.formatHelp')}</p>
      <div className="flex flex-wrap gap-2">
        <button className={secondary} disabled={busy || !parsed.success}>
          {props.submitLabel}
        </button>
        {props.onCancel && (
          <button type="button" className={quiet} onClick={props.onCancel}>
            {t('common.cancel')}
          </button>
        )}
      </div>
      <SaveError show={failed} />
    </form>
  )
}
