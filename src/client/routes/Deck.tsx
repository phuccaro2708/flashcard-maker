import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_DECK_NAME_LENGTH, MAX_SIDE_LENGTH, type Card, type CardInput, type Deck } from '../../shared/cards'
import { plainText } from '../../shared/cardText'
import { clozeCards,isInsideHidden } from '../../shared/cloze'
import { deckFileName, serializeDeck } from '../../shared/deckFile'
import { isDue } from '../../shared/schedule'
import { localLanguages } from '../../shared/speech'
import { CardEditorForm } from '../components/CardEditorForm'
import { useDeckVoice, useVoices } from '../speech'
import { useNow, useSave } from '../components/hooks'
import { danger, field, panel, primary, quiet, secondary } from '../components/styles'
import { CardText, DeckMissing, Loading, Page, SaveError, useConfirm } from '../components/ui'
import { downloadJson } from '../download'
import { addCards, db, deleteCard, deleteDeck, loadDeckCards, renameDeck, updateCard } from '../db'

const PAGE_SIZE = 100
const route = getRouteApi('/decks/$deckId')

export function DeckPage() {
  const { t } = useTranslation()
  const { deckId } = route.useParams()
  const now = useNow()
  const [shown, setShown] = useState(PAGE_SIZE)
  const [editing, setEditing] = useState<string | null>(null)
  const data = useLiveQuery(
    async () => ({ deck: await db.decks.get(deckId), ...(await loadDeckCards(deckId)) }),
    [deckId],
  )
  if (!data) return <Loading />
  if (!data.deck) return <DeckMissing />

  const { deck, cards, states } = data
  const due = cards.filter((c) => isDue(states.get(c.id), now)).length
  const params = { deckId }

  return (
    <Page
      back={
        <Link to="/" className={`${quiet} -ml-3`}>
          {t('common.allDecks')}
        </Link>
      }
    >
      <DeckHeader deck={deck} cardCount={cards.length} />
      <p className="mt-1 text-muted">
        {t('deck.cards', { count: cards.length })} · {t('deck.due', { count: due })}
      </p>

      <div className="mt-4 flex flex-wrap gap-2">
        {due > 0 && (
          <Link to="/decks/$deckId/review" params={params} className={primary}>
            {t('review.start')}
          </Link>
        )}
        {cards.length > 0 && (
          <Link to="/decks/$deckId/practice" params={params} className={secondary}>
            {t('review.practice')}
          </Link>
        )}
        <Link to="/decks/$deckId/import" params={params} className={cards.length > 0 ? secondary : primary}>
          {t('import.open')}
        </Link>
      </div>

      {cards.length > 0 && <SendDeck deck={deck} cards={cards} />}

      <ReadAloudSettings key={`voice-${deckId}`} deckId={deckId} />

      <AddCardSection key={deckId} deckId={deckId} startOpen={cards.length === 0} />

      <section className="mt-8">
        <h2 className="text-xl font-bold">{t('card.list')}</h2>
        {cards.length === 0 && <p className="mt-2 text-muted">{t('card.none')}</p>}
        <ul className="mt-3 grid grid-cols-1 gap-3">
          {cards.slice(0, shown).map((card) => (
            <li key={card.id} className={panel}>
              {editing === card.id ? (
                <EditCard card={card} onDone={() => setEditing(null)} />
              ) : (
                <CardRow card={card} onEdit={() => setEditing(card.id)} />
              )}
            </li>
          ))}
        </ul>
        {cards.length > shown && (
          <button className={`${secondary} mt-3`} onClick={() => setShown(shown + PAGE_SIZE)}>
            {t('card.showMore', { count: cards.length - shown })}
          </button>
        )}
      </section>
    </Page>
  )
}

/**
 * Read-aloud language for each side, kept on this device. Lists only languages with an on-device voice.
 * A chosen language whose voice is gone is still shown so the user can see and change it.
 */
function ReadAloudSettings({ deckId }: { deckId: string }) {
  const { t, i18n } = useTranslation()
  const voices = useVoices()
  const [choice, setChoice] = useDeckVoice(deckId)
  const languages = localLanguages(voices)
  const names = useMemo(() => {
    try {
      return new Intl.DisplayNames([i18n.language], { type: 'language' })
    } catch {
      return undefined
    }
  }, [i18n.language])
  const label = (lang: string) => {
    let name: string | undefined
    try {
      name = names?.of(lang)
    } catch {
      name = undefined
    }
    // The name includes the region ("Vietnamese (Vietnam)"); without a name, show the code.
    return name && name !== lang ? name : lang
  }

  if (languages.length === 0 && !choice.front && !choice.back) {
    return <p className="mt-4 text-sm text-muted">{t('speech.noVoices')}</p>
  }
  return (
    <fieldset className="mt-4 grid gap-2 sm:grid-cols-2">
      <legend className="text-sm font-bold">{t('speech.title')}</legend>
      {(['front', 'back'] as const).map((side) => {
        const value = choice[side] ?? ''
        const options = value && !languages.includes(value) ? [...languages, value] : languages
        return (
          <label key={side} className="grid gap-1 text-sm">
            {t(side === 'front' ? 'speech.front' : 'speech.back')}
            <select
              className="min-h-11 rounded-xl border-2 border-line bg-surface px-2 text-base text-ink"
              value={value}
              onChange={(e) => setChoice({ ...choice, [side]: e.target.value || undefined })}
            >
              <option value="">{t('speech.off')}</option>
              {options.map((lang) => (
                <option key={lang} value={lang}>
                  {languages.includes(lang) ? label(lang) : t('speech.missing', { language: label(lang) })}
                </option>
              ))}
            </select>
          </label>
        )
      })}
    </fieldset>
  )
}

/** Saves the deck as a file for someone else. */
function SendDeck({ deck, cards }: { deck: Deck; cards: Card[] }) {
  const { t } = useTranslation()
  const [started, setStarted] = useState(false)
  return (
    <div className="mt-2">
      <button
        className={`${quiet} -ml-3`}
        onClick={() => {
          downloadJson(serializeDeck({ name: deck.name, cards }), deckFileName(deck.name))
          setStarted(true)
        }}
      >
        {t('deckFile.send')}
      </button>
      <p role="status" className="text-sm">
        {started && t('deckFile.started')}
      </p>
    </div>
  )
}

function DeckHeader({ deck, cardCount }: { deck: Deck; cardCount: number }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [name, setName] = useState<string | null>(null)
  const { busy, failed, save } = useSave()
  const [confirmDialog, confirm] = useConfirm()

  if (name !== null) {
    return (
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy || !name.trim()) return
          if (await save(() => renameDeck(deck.id, name))) setName(null)
        }}
      >
        <label htmlFor="rename" className="font-bold">
          {t('deck.name')}
        </label>
        <input
          id="rename"
          dir="auto"
          autoFocus
          className={`${field} mt-2 min-h-11`}
          maxLength={MAX_DECK_NAME_LENGTH}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <div className="mt-2 flex gap-2">
          <button className={primary} disabled={busy || !name.trim()}>
            {t('common.save')}
          </button>
          <button type="button" className={quiet} onClick={() => setName(null)}>
            {t('common.cancel')}
          </button>
        </div>
        <SaveError show={failed} />
      </form>
    )
  }

  return (
    <div>
      <h1 dir="auto" className="text-[28px] font-bold wrap-anywhere">
        {deck.name}
      </h1>
      {/* Spacing so that tapping Rename on a phone does not hit Delete deck. */}
      <div className="-ml-3 flex flex-wrap gap-4">
        <button className={quiet} onClick={() => setName(deck.name)}>
          {t('deck.rename')}
        </button>
        <button
          className={danger}
          disabled={busy}
          onClick={async () => {
            if (!(await confirm(t('deck.confirmDelete', { name: deck.name, count: cardCount }), t('deck.delete')))) return
            if (await save(() => deleteDeck(deck.id))) await navigate({ to: '/' })
          }}
        >
          {t('deck.delete')}
        </button>
      </div>
      {confirmDialog}
      <SaveError show={failed} />
    </div>
  )
}

function CardRow({ card, onEdit }: { card: Card; onEdit: () => void }) {
  const { t } = useTranslation()
  const { busy, failed, save } = useSave()
  const [confirmDialog, confirm] = useConfirm()
  return (
    <>
      <CardText front={card.front} back={card.back} />
      <div className="mt-1 -ml-3 flex gap-4">
        <button className={quiet} aria-label={t('card.editLabel', { front: plainText(card.front) })} onClick={onEdit}>
          {t('card.edit')}
        </button>
        <button
          className={danger}
          disabled={busy}
          aria-label={t('card.deleteLabel', { front: plainText(card.front) })}
          onClick={async () => {
            if (await confirm(t('card.confirmDelete'), t('card.delete'))) void save(() => deleteCard(card.id))
          }}
        >
          {t('card.delete')}
        </button>
      </div>
      {confirmDialog}
      <SaveError show={failed} />
    </>
  )
}

/** A deck that has cards folds up the form, so the card list is not pushed far down on a phone. */
function AddCardSection({ deckId, startOpen }: { deckId: string; startOpen: boolean }) {
  const { t } = useTranslation()
  // Decided only when the page opens: adding the first card does not close the form.
  const [open, setOpen] = useState(startOpen)
  if (!open) {
    return (
      <button className={`${secondary} mt-8`} aria-expanded={false} onClick={() => setOpen(true)}>
        {t('card.add')}
      </button>
    )
  }
  return (
    <section className="mt-8">
      <h2 className="text-xl font-bold">{t('card.add')}</h2>
      <NewCard deckId={deckId} focusFirst={!startOpen} />
    </section>
  )
}

function NewCard({ deckId, focusFirst }: { deckId: string; focusFirst: boolean }) {
  const { t } = useTranslation()
  const [duplicate, setDuplicate] = useState(false)
  // Change the key to empty the form after adding.
  const [round, setRound] = useState(0)
  const [kind, setKind] = useState<'basic' | 'cloze'>('basic')

  async function add(inputs: CardInput[]) {
    const added = await addCards(deckId, inputs)
    setDuplicate(added === 0)
    if (added > 0) setRound((r) => r + 1)
  }

  return (
    <>
      <div className="mt-2 flex flex-wrap gap-2">
        {(['basic', 'cloze'] as const).map((k) => (
          <button
            key={k}
            aria-pressed={kind === k}
            className={`${secondary} px-4 ${kind === k ? 'border-primary' : 'font-normal'}`}
            onClick={() => {
              setKind(k)
              setDuplicate(false)
            }}
          >
            {t(`card.${k}`)}
          </button>
        ))}
      </div>
      {kind === 'basic' ? (
        <CardEditorForm
          key={round}
          id="new"
          focus={round > 0 || focusFirst}
          initial={{ front: '', back: '' }}
          submitLabel={t('card.addButton')}
          onSubmit={(input) => add([input])}
        />
      ) : (
        <ClozeForm key={round} focus={round > 0} onSubmit={add} />
      )}
      <p role="status" className="mt-2 text-muted">
        {duplicate && t('card.duplicate')}
      </p>
    </>
  )
}

function ClozeForm({ focus, onSubmit }: { focus: boolean; onSubmit: (cards: CardInput[]) => Promise<void> }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const { busy, failed, save } = useSave()
  const input = useRef<HTMLTextAreaElement>(null)
  const cards = clozeCards(text)
  // The hide-word button adds braces without maxLength applying, so a card can exceed the limit.
  const tooLong = cards.some((c) => c.front.length > MAX_SIDE_LENGTH || c.back.length > MAX_SIDE_LENGTH)

  function hideSelection() {
    const el = input.current
    if (!el) return
    const selected = text.slice(el.selectionStart, el.selectionEnd)
    const words = selected.trim()
    const start = el.selectionStart + selected.indexOf(words)
    if (words && !/[{}]/.test(words) && !isInsideHidden(text, start)) {
      setText(`${text.slice(0, start)}{{${words}}}${text.slice(start + words.length)}`)
    }
    el.focus()
  }

  return (
    <form
      className="mt-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy && cards.length > 0 && !tooLong) void save(() => onSubmit(cards))
      }}
    >
      <label htmlFor="cloze-text" className="text-sm font-bold">
        {t('card.sentence')}
      </label>
      <textarea
        ref={input}
        id="cloze-text"
        aria-describedby="cloze-help"
        dir="auto"
        rows={3}
        autoFocus={focus}
        className={`${field} mt-1`}
        maxLength={MAX_SIDE_LENGTH}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <p id="cloze-help" className="mt-1 text-sm text-muted">
        {t('card.clozeHelp', { example: 'The {{heart}} pumps {{blood}}.' })}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={secondary} disabled={!text.trim()} onClick={hideSelection}>
          {t('card.hideWords')}
        </button>
        <button className={secondary} disabled={busy || cards.length === 0 || tooLong}>
          {cards.length === 0 ? t('card.addButton') : t('import.add', { count: cards.length })}
        </button>
      </div>
      <p role="alert" className="text-danger">
        {tooLong && t('card.tooLong')}
      </p>
      <SaveError show={failed} />
    </form>
  )
}

function EditCard({ card, onDone }: { card: Card; onDone: () => void }) {
  const { t } = useTranslation()
  return (
    <CardEditorForm
      id={card.id}
      focus
      reveal
      initial={card}
      submitLabel={t('common.save')}
      onCancel={onDone}
      onSubmit={async (input) => {
        await updateCard(card.id, input)
        onDone()
      }}
    />
  )
}
