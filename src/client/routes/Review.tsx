import { getRouteApi, Link } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { checkAnswer, type AnswerResult } from '../../shared/answer'
import type { Card } from '../../shared/cards'
import { buildQuestion, PREFERRED_MODES, seededRandom, type PreferredMode } from '../../shared/question'
import {
  countHardCards,
  orientCard,
  pickPracticeCards,
  resumePractice,
  type PracticeProgress,
  type ResumedPractice,
} from '../../shared/practice'
import {
  pickDueCards,
  previewIntervals,
  shouldRepeatInSession,
  type CardState,
  type RatingName,
} from '../../shared/schedule'
import { fetchAiPercentLeft } from '../ai'
import { CardContent } from '../components/CardContent'
import { Explain } from '../components/Explain'
import { SourceQuote } from '../components/SourceQuote'
import { SpeakButton } from '../components/SpeakButton'
import { stopSpeaking, useDeckVoice, useStopSpeakingWhenHidden, useVoice } from '../speech'
import { useSave } from '../components/hooks'
import { field, panel, primary, quiet, secondary } from '../components/styles'
import { CardText, DeckMissing, Failure, Loading, Page, SaveError } from '../components/ui'
import { localDay } from '../../shared/sync'
import { useXpSince } from '../components/Progress'
import {
  db,
  loadDeckCards,
  readPracticeProgress,
  recordReview,
  replayPendingWrites,
  savePracticeProgress,
  setPracticeReversed,
} from '../db'
import { setReviewing, syncNow } from '../sync'

interface Session {
  round: number
  cards: Card[]
  /** The whole deck, used to draw wrong answer options. */
  deck: Card[]
  states: Map<string, CardState>
  /** Number of often-forgotten cards in the deck; at 0 that option is not shown. */
  hardCount: number
  /** Present when this session resumes an unfinished practice session. */
  resumed?: { answers: number; missed: Card[]; reversed: boolean }
}

/** Practice: on page open, find an unfinished session and let the user choose to resume or start over. */
type Start =
  | { kind: 'checking' }
  | { kind: 'offer'; resumed: ResumedPractice<Card> }
  | { kind: 'resume'; resumed: ResumedPractice<Card> }
  | { kind: 'fresh' }

/** Result of the current question. at is also the review time, so the schedule matches the intervals on the buttons. */
type Outcome = { at: number; result: 'revealed' } | { at: number; result: AnswerResult; given: string }

const SCHEDULED_RATINGS: RatingName[] = ['again', 'hard', 'good', 'easy']
const PRACTICE_RATINGS: RatingName[] = ['again', 'good']
const MODE_KEY = 'question-mode'

const reviewRoute = getRouteApi('/decks/$deckId/review')
const practiceRoute = getRouteApi('/decks/$deckId/practice')

export function ReviewPage() {
  const { deckId } = reviewRoute.useParams()
  return <SessionLoader key={deckId} deckId={deckId} scheduled />
}

export function PracticePage() {
  const { deckId } = practiceRoute.useParams()
  return <SessionLoader key={deckId} deckId={deckId} scheduled={false} />
}

function SessionLoader({ deckId, scheduled }: { deckId: string; scheduled: boolean }) {
  const [round, setRound] = useState(0)
  const [session, setSession] = useState<Session | 'missing' | 'failed'>()
  // Practice only. Changing this choice starts a new session with a different card list.
  const [hardOnly, setHardOnly] = useState(false)
  const [hardOnlyToggled, setHardOnlyToggled] = useState(false)
  const [start, setStart] = useState<Start>(scheduled ? { kind: 'fresh' } : { kind: 'checking' })

  // A saved session that is broken, too old or has no cards left is silently deleted and a new one starts.
  useEffect(() => {
    if (start.kind !== 'checking') return
    let active = true
    async function check() {
      await replayPendingWrites()
      const raw = await readPracticeProgress(deckId)
      const resumed = raw === undefined ? null : resumePractice(raw, deckId, (await loadDeckCards(deckId)).cards, Date.now())
      if (!active) return
      if (resumed) return setStart({ kind: 'offer', resumed })
      if (raw !== undefined) void savePracticeProgress(deckId, null)
      setStart({ kind: 'fresh' })
    }
    check().catch(() => {
      if (active) setStart({ kind: 'fresh' })
    })
    return () => {
      active = false
    }
  }, [deckId, start.kind])

  // Load only once per session: the question list must not change during review.
  const ready = start.kind === 'resume' || start.kind === 'fresh'
  const resumeFrom = start.kind === 'resume' ? start.resumed : undefined
  useEffect(() => {
    if (!ready) return
    let active = true
    async function load() {
      await replayPendingWrites()
      const found = await db.decks.get(deckId)
      const { cards: deck, states } = await loadDeckCards(deckId)
      if (!active) return
      if (!found) return setSession('missing')
      const resumed = round === 0 ? resumeFrom : undefined
      const cards = scheduled
        ? pickDueCards(deck, states, Date.now())
        : (resumed?.cards ?? pickPracticeCards(deck, states, { hardOnly }))
      setSession({ round, cards, deck, states, hardCount: countHardCards(deck, states), resumed })
    }
    load().catch(() => {
      if (active) setSession('failed')
    })
    return () => {
      active = false
    }
  }, [deckId, scheduled, round, hardOnly, ready, resumeFrom])

  /** New session: the old unfinished one (if any) can no longer be used. */
  function newRound() {
    if (!scheduled) void savePracticeProgress(deckId, null)
    setStart({ kind: 'fresh' })
    setRound(round + 1)
  }

  if (start.kind === 'offer') {
    return (
      <ResumePrompt
        deckId={deckId}
        resumed={start.resumed}
        onResume={() => {
          setHardOnly(start.resumed.hardOnly)
          setStart({ kind: 'resume', resumed: start.resumed })
        }}
        onStartOver={() => {
          void savePracticeProgress(deckId, null)
          setStart({ kind: 'fresh' })
        }}
      />
    )
  }
  if (session === 'missing') return <DeckMissing />
  if (session === 'failed') return <Failure />
  if (!session || session.round !== round || start.kind === 'checking') return <Loading />
  return (
    <SessionView
      key={round}
      deckId={deckId}
      scheduled={scheduled}
      session={session}
      onRestart={() => {
        setHardOnlyToggled(false)
        newRound()
      }}
      hardOnly={hardOnly && session.hardCount > 0}
      focusHardOnly={hardOnlyToggled}
      onHardOnly={(on) => {
        setHardOnly(on)
        setHardOnlyToggled(true)
        newRound()
      }}
    />
  )
}

function ResumePrompt(props: {
  deckId: string
  resumed: ResumedPractice<Card>
  onResume: () => void
  onStartOver: () => void
}) {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  return (
    <Page
      back={
        <Link to="/decks/$deckId" params={{ deckId: props.deckId }} className={`${quiet} -ml-3`}>
          {t('review.exit')}
        </Link>
      }
    >
      <h1 ref={heading} tabIndex={-1} className="mt-8 text-4xl font-bold text-balance outline-none">
        {t('practice.resumeTitle')}
      </h1>
      <p className="mt-3 text-xl text-muted">
        {t('practice.resumeAnswered', { count: props.resumed.answers })}{' '}
        {t('review.left', { count: props.resumed.cards.length })}
      </p>
      <div className="mt-8 flex flex-wrap gap-2">
        <button className={primary} onClick={props.onResume}>
          {t('practice.resume')}
        </button>
        <button className={secondary} onClick={props.onStartOver}>
          {t('practice.startOver')}
        </button>
      </div>
    </Page>
  )
}

function SessionView(props: {
  deckId: string
  scheduled: boolean
  session: Session
  onRestart: () => void
  hardOnly: boolean
  onHardOnly: (on: boolean) => void
  /** This session started because "only cards I often forget" was just switched on or off. */
  focusHardOnly: boolean
}) {
  const { t, i18n } = useTranslation()
  const { scheduled, session } = props
  const [queue, setQueue] = useState(session.cards)
  const [states, setStates] = useState(session.states)
  const [answers, setAnswers] = useState(session.resumed?.answers ?? 0)
  const [missed, setMissed] = useState<Card[]>(session.resumed?.missed ?? [])
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [preferred, setPreferred] = useState(readPreferredMode)
  const [seed] = useState(() => Math.floor(Math.random() * 2 ** 31))
  const { busy, failed, save } = useSave()
  /** The graded turn. Stops a double key press from recording one question twice before React re-renders. */
  const gradedTurn = useRef(-1)
  const region = useRef<HTMLElement>(null)
  /** The latest question type change came from mouse or touch, not the arrow keys. */
  const pickedByPointer = useRef(false)

  const card = queue[0]
  const active = card !== undefined

  // Swapping sides is practice only. The original card is still used for recording, the missed list and Explain.
  const [reversedChoice, setReversed] = useState(() => session.resumed?.reversed ?? readReversed())
  const reversed = !scheduled && reversedChoice

  /** Practice progress for resuming after a reload; null when the session is over. */
  const { deckId, hardOnly } = props
  const progress = useCallback(
    (left: Card[], count: number, wrong: Card[], rev: boolean): PracticeProgress | null =>
      left.length === 0
        ? null
        : {
            v: 1,
            deckId,
            savedAt: Date.now(),
            queue: left.map((c) => c.id),
            answers: count,
            missed: wrong.map((c) => c.id),
            reversed: rev,
            hardOnly,
          },
    [deckId, hardOnly],
  )
  const shown = useMemo(() => (card ? orientCard(card, reversed) : undefined), [card, reversed])
  const shownDeck = useMemo(() => session.deck.map((c) => orientCard(c, reversed)), [session.deck, reversed])

  // Read aloud. When swapped, the side asked is the deck's back, so read it in the back's language.
  // Fill-in-the-blank cards are never swapped (orientCard).
  const [deckVoice] = useDeckVoice(props.deckId)
  const swapped = shown !== card // orientCard returns the original card itself when not swapping.
  const frontVoice = useVoice(swapped ? deckVoice.back : deckVoice.front)
  const backVoice = useVoice(swapped ? deckVoice.front : deckVoice.back)
  // Stop reading on the next question, a side swap, a question type change or leaving the page.
  useEffect(() => stopSpeaking, [answers, reversed, preferred])
  useStopSpeakingWhenHidden()

  // The Explain button shows only when signed in and the AI quota can be asked, like on the Import page.
  const [canExplain, setCanExplain] = useState(false)
  useEffect(() => {
    let live = true
    void fetchAiPercentLeft().then((left) => live && setCanExplain(left !== null))
    return () => {
      live = false
    }
  }, [])

  // No server pull while reviewing (the question list must stay as is). Send the batch once the session is over.
  useEffect(() => {
    if (!active) return
    setReviewing(true)
    return () => {
      setReviewing(false)
      // With no open batch this sync sends no reviews; a guest sends nothing.
      void syncNow({ seal: 'tab' }).catch(() => undefined)
    }
  }, [active])

  // Session XP: the gain since the start (the 500 XP/day cap applied, even when the session passes midnight).
  const [startDay] = useState(() => localDay(Date.now()))
  const xp = useXpSince(startDay)
  const [startXp, setStartXp] = useState<number | null>(null)
  if (typeof xp === 'number' && startXp === null) setStartXp(xp)
  const earnedXp = typeof xp === 'number' && startXp !== null ? Math.max(0, xp - startXp) : null

  const question = useMemo(
    () => (shown ? buildQuestion(shown, shownDeck, preferred, seededRandom(seed + answers)) : null),
    [shown, shownDeck, preferred, seed, answers],
  )
  const ratings = scheduled ? SCHEDULED_RATINGS : PRACTICE_RATINGS
  const intervals = useMemo(
    () =>
      card && scheduled && outcome?.result === 'revealed' ? previewIntervals(states.get(card.id), outcome.at) : null,
    [card, scheduled, outcome, states],
  )

  const reveal = useCallback(() => setOutcome((o) => o ?? { at: Date.now(), result: 'revealed' }), [])

  const answer = useCallback((given: string, result: AnswerResult) => {
    setOutcome((o) => o ?? { at: Date.now(), result, given })
  }, [])

  const grade = useCallback(
    async (rating: RatingName) => {
      if (!card || !question || !outcome || gradedTurn.current === answers) return
      gradedTurn.current = answers
      // Practice has no schedule, so whether the card returns is known now; save progress with the review.
      const wrong = rating === 'again' && !missed.some((c) => c.id === card.id) ? [...missed, card] : missed
      const practice = scheduled
        ? undefined
        : progress(rating === 'again' ? [...queue.slice(1), card] : queue.slice(1), answers + 1, wrong, reversedChoice)
      const saved = await save(async () => {
        const next = await recordReview(card, rating, question.mode, scheduled, outcome.at, practice)
        const repeat = next ? shouldRepeatInSession(next, outcome.at) : !scheduled && rating === 'again'
        if (next) setStates((old) => new Map(old).set(card.id, next))
        setQueue(([, ...rest]) => (repeat ? [...rest, card] : rest))
        setAnswers((n) => n + 1)
        setMissed(wrong)
        setOutcome(null)
      })
      if (!saved) gradedTurn.current = -1
    },
    [answers, card, missed, outcome, progress, queue, question, reversedChoice, save, scheduled],
  )

  /** Multiple choice and typing: correct is Good, wrong is Again. */
  const autoRating: RatingName = outcome?.result === 'wrong' ? 'again' : 'good'

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || !question) return
      const target = e.target instanceof Element ? e.target : null
      // Practice checkboxes: Space toggles them, while number keys and Enter still act on the question.
      const checkbox = target instanceof HTMLInputElement && target.type === 'checkbox'
      if (checkbox ? e.key === ' ' : target?.closest('input, select, textarea')) return

      if ((e.key === ' ' || e.key === 'Enter') && !target?.closest('a, button, summary')) {
        e.preventDefault()
        if (question.mode === 'flip') reveal()
        else if (outcome) void grade(autoRating)
      }
      const index = Number(e.key) - 1
      if (question.mode === 'flip') {
        const rating = ratings[index]
        if (rating) void grade(rating)
      } else if (question.mode === 'choice' && shown) {
        const option = question.options[index]
        if (option !== undefined) answer(option, option === shown.back ? 'correct' : 'wrong')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [answer, autoRating, grade, outcome, question, ratings, reveal, shown])

  // Focus the card so screen readers announce the new question and answer. A typing question's input takes focus.
  const answered = outcome !== null
  useEffect(() => {
    if (!(document.activeElement instanceof HTMLInputElement)) region.current?.focus()
  }, [answers, answered])

  const back = (
    <Link to="/decks/$deckId" params={{ deckId: props.deckId }} className={`${quiet} -ml-3`}>
      {t('review.exit')}
    </Link>
  )

  if (!card || !shown || !question) {
    return (
      <SessionSummary
        back={back}
        deckId={props.deckId}
        scheduled={scheduled}
        isEmpty={session.deck.length === 0}
        answers={answers}
        earnedXp={earnedXp}
        missed={missed}
        canExplain={canExplain}
        ref={region}
        onRestart={props.onRestart}
      />
    )
  }

  return (
    <Page back={back}>
      <h1 className="sr-only">{t(scheduled ? 'review.start' : 'review.practice')}</h1>
      <progress
        className="block h-2 w-full appearance-none overflow-hidden rounded-full bg-line [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:bg-primary"
        aria-label={t('review.progress')}
        value={answers}
        max={answers + queue.length}
      />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">
          {t('review.left', { count: queue.length })}
          {!scheduled && ` · ${t('review.practiceNote')}`}
        </p>
        <select
          aria-label={t('question.label')}
          className="min-h-11 rounded-xl border-2 border-line bg-surface px-2 text-ink disabled:opacity-50"
          value={preferred}
          disabled={answered}
          onPointerDown={() => (pickedByPointer.current = true)}
          onKeyDown={() => (pickedByPointer.current = false)}
          onChange={(e) => {
            const mode = e.target.value as PreferredMode
            setPreferred(mode)
            savePreferredMode(mode)
            // After a mouse pick, focus the card again so Space flips it. With arrow keys, stay here to keep choosing.
            if (pickedByPointer.current) region.current?.focus()
          }}
        >
          {PREFERRED_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {t(`question.${mode}`)}
            </option>
          ))}
        </select>
      </div>
      {!scheduled && (
        <fieldset className="mt-2 flex flex-wrap gap-x-4">
          <legend className="sr-only">{t('practice.options')}</legend>
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              className="size-5"
              checked={reversedChoice}
              disabled={answered}
              onChange={(e) => {
                setReversed(e.target.checked)
                saveReversed(e.target.checked)
                // Changed mid-session, before the next answer is graded: a reload must still keep the new choice.
                if (answers > 0) void setPracticeReversed(props.deckId, e.target.checked)
              }}
            />
            {t('practice.reversed')}
          </label>
          {session.hardCount > 0 && (
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                className="size-5"
                checked={props.hardOnly}
                // A new session redraws the whole screen; focus this checkbox so keyboard users do not get lost.
                autoFocus={props.focusHardOnly}
                onChange={(e) => props.onHardOnly(e.target.checked)}
              />
              {t('practice.hardOnly', { count: session.hardCount })}
            </label>
          )}
        </fieldset>
      )}
      {preferred !== 'mixed' && question.mode !== preferred && (
        <p className="mt-2 text-sm text-muted">{t(preferred === 'choice' ? 'question.noChoice' : 'question.noType')}</p>
      )}

      <section
        ref={region}
        tabIndex={-1}
        className={`${panel} mt-4 flex min-h-40 flex-col sm:min-h-56 justify-center gap-6 text-center outline-none`}
      >
        <p dir="auto" className="text-[28px] font-bold wrap-anywhere whitespace-pre-wrap">
          <CardContent text={shown.front} />
        </p>
        <SpeakButton text={shown.front} voice={frontVoice} side="front" />
        {/* This region is always present so screen readers announce the result as soon as it appears. */}
        <div role="status" className={outcome ? 'flex flex-col border-t-2 border-line pt-6' : 'sr-only'}>
          {outcome && (
            <>
              {outcome.result !== 'revealed' && <Feedback outcome={outcome} showGiven={question.mode === 'type'} />}
              <p dir="auto" className="text-xl wrap-anywhere whitespace-pre-wrap">
                <CardContent text={shown.back} />
              </p>
            </>
          )}
        </div>
        {/* The back can be read aloud only after flipping or answering. */}
        {outcome && <SpeakButton text={shown.back} voice={backVoice} side="back" />}
        {/* Never before the answer: the passage gives it away. */}
        {outcome && <SourceQuote key={answers} {...card} />}
      </section>
      {/* Flip cards have no wrong answer here; their explanations are in the missed list at the session end. */}
      {canExplain && outcome?.result === 'wrong' && <Explain key={answers} card={card} />}

      <div
        key={`${answers}-${question.mode}-${reversed}`}
        className={
          // On a phone, the flip and grade buttons always stay on screen even for a long card.
          question.mode === 'flip' || outcome
            ? 'sticky bottom-0 -mx-4 mt-4 bg-page px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:static sm:mx-0 sm:p-0'
            : 'mt-4'
        }
      >
        {question.mode === 'flip' &&
          (outcome ? (
            <div key="ratings" className={`grid grid-cols-2 gap-2 ${scheduled ? 'sm:grid-cols-4' : ''}`}>
              {ratings.map((r) => (
                <button
                  key={r}
                  className={`${r === 'good' ? primary : secondary} flex-col`}
                  disabled={busy}
                  onClick={() => void grade(r)}
                >
                  {t(scheduled ? `review.${r}` : `review.practice_${r}`)}
                  {intervals && (
                    <span className="text-sm font-normal">{formatInterval(intervals[r], i18n.language)}</span>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <button key="reveal" className={`${primary} w-full`} onClick={reveal}>
              {t('review.showAnswer')}
            </button>
          ))}

        {question.mode === 'choice' && !outcome && (
          <ol className="grid grid-cols-1 gap-2">
            {question.options.map((option, i) => (
              <li key={option}>
                <button
                  className={`${secondary} w-full justify-start gap-3 text-start`}
                  onClick={() => answer(option, option === shown.back ? 'correct' : 'wrong')}
                >
                  <span aria-hidden className="text-muted">
                    {i + 1}
                  </span>
                  <span dir="auto" className="min-w-0 flex-1 wrap-anywhere whitespace-pre-wrap">
                    <CardContent text={option} />
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}

        {question.mode === 'type' && !outcome && (
          <TypeAnswer onAnswer={(given) => answer(given, checkAnswer(given, shown.back))} />
        )}

        {question.mode !== 'flip' && outcome && (
          <div className="grid gap-2">
            <button className={`${primary} w-full`} disabled={busy} onClick={() => void grade(autoRating)}>
              {t('question.continue')}
            </button>
            {question.mode === 'type' && outcome.result === 'wrong' && outcome.given !== '' && (
              <button className={`${secondary} w-full`} disabled={busy} onClick={() => void grade('good')}>
                {t('question.wasRight')}
              </button>
            )}
            {outcome.result === 'close' && (
              <button className={`${secondary} w-full`} disabled={busy} onClick={() => void grade('again')}>
                {t('question.wasWrong')}
              </button>
            )}
          </div>
        )}
      </div>
      <SaveError show={failed} />
      <p className="mt-4 hidden text-sm text-muted sm:block">
        {question.mode === 'flip'
          ? t(scheduled ? 'review.keys' : 'review.practiceKeys')
          : t(question.mode === 'choice' ? 'question.choiceKeys' : 'question.typeKeys')}
      </p>
    </Page>
  )
}

function Feedback({ outcome, showGiven }: { outcome: Extract<Outcome, { given: string }>; showGiven: boolean }) {
  const { t } = useTranslation()
  const { result, given } = outcome
  const wrong = result === 'wrong'
  return (
    <div className="mb-3">
      <p className={`text-xl font-bold ${wrong ? 'text-danger' : 'text-primary'}`}>
        <span aria-hidden>{wrong ? '✗' : '✓'}</span> {t(`question.${result}`)}
      </p>
      {(wrong || (showGiven && result === 'close')) && given !== '' && (
        <p className="mt-1 text-muted">
          {t('question.youAnswered')}{' '}
          {/* A choice is the text of a card; a typed answer is shown exactly as typed. */}
          <bdi className="wrap-anywhere whitespace-pre-wrap">{showGiven ? given : <CardContent text={given} />}</bdi>
        </p>
      )}
      {wrong && <p className="mt-3 text-sm text-muted">{t('question.rightAnswer')}</p>}
    </div>
  )
}

function TypeAnswer({ onAnswer }: { onAnswer: (given: string) => void }) {
  const { t } = useTranslation()
  const [given, setGiven] = useState('')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (given.trim()) onAnswer(given.trim())
      }}
    >
      <label htmlFor="typed-answer" className="text-sm font-bold">
        {t('question.yourAnswer')}
      </label>
      <input
        id="typed-answer"
        dir="auto"
        autoFocus
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        maxLength={200}
        className={`${field} mt-1 min-h-11`}
        value={given}
        onChange={(e) => setGiven(e.target.value)}
      />
      <div className="mt-2 flex flex-wrap gap-2">
        <button className={`${primary} flex-1`} disabled={!given.trim()}>
          {t('question.check')}
        </button>
        <button type="button" className={secondary} onClick={() => onAnswer('')}>
          {t('question.dontKnow')}
        </button>
      </div>
    </form>
  )
}

// The browser may deny localStorage; then only remembering the choice is lost.
function readPreferredMode(): PreferredMode {
  try {
    const saved = localStorage.getItem(MODE_KEY)
    return PREFERRED_MODES.find((m) => m === saved) ?? 'flip'
  } catch {
    return 'flip'
  }
}

const REVERSED_KEY = 'practice-reversed'

function readReversed(): boolean {
  try {
    return localStorage.getItem(REVERSED_KEY) === '1'
  } catch {
    return false
  }
}

function saveReversed(on: boolean) {
  try {
    localStorage.setItem(REVERSED_KEY, on ? '1' : '0')
  } catch {
    // Ignore, like savePreferredMode.
  }
}

function savePreferredMode(mode: PreferredMode) {
  try {
    localStorage.setItem(MODE_KEY, mode)
  } catch {
    // Ignore, see above.
  }
}

function formatInterval(ms: number, language: string): string {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  const format = (value: number, unit: 'minute' | 'hour' | 'day') =>
    new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'short' }).format(Math.round(value))
  if (minutes < 60) return format(minutes, 'minute')
  if (minutes < 24 * 60) return format(minutes / 60, 'hour')
  return format(minutes / (24 * 60), 'day')
}

function SessionSummary({
  back,
  deckId,
  scheduled,
  isEmpty,
  answers,
  earnedXp,
  missed,
  canExplain,
  ref,
  onRestart,
}: {
  back: ReactNode
  deckId: string
  scheduled: boolean
  isEmpty: boolean
  answers: number
  earnedXp: number | null
  missed: Card[]
  canExplain: boolean
  ref: RefObject<HTMLElement | null>
  onRestart: () => void
}) {
  const { t } = useTranslation()
  const heading = answers > 0 ? 'review.doneTitle' : isEmpty ? 'card.none' : 'review.nothingDue'
  return (
    <Page back={back}>
      <section ref={ref} tabIndex={-1} className="outline-none">
        <h1 className="mt-8 text-4xl font-bold text-balance">{t(heading)}</h1>
        {answers > 0 && <p className="mt-3 text-xl text-muted">{t('review.doneCount', { count: answers })}</p>}
        {answers > 0 && earnedXp !== null && (
          <p className="mt-3 inline-block rounded-full bg-accent px-3 py-1 font-bold text-on-accent">
            {t('review.xpEarned', { xp: earnedXp })}
          </p>
        )}
      </section>
      {missed.length > 0 && (
        <section className="mt-8">
          <h2 className="text-xl font-bold">{t('review.missed')}</h2>
          <ul className="mt-3 grid grid-cols-1 gap-2">
            {missed.map((c) => (
              <li key={c.id} className={panel}>
                <CardText front={c.front} back={c.back} />
                <SourceQuote {...c} />
                {canExplain && <Explain card={c} />}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="mt-8 flex flex-wrap gap-2">
        {answers > 0 && (
          <button className={primary} onClick={onRestart}>
            {t('review.keepGoing')}
          </button>
        )}
        {scheduled && !isEmpty && (
          <Link to="/decks/$deckId/practice" params={{ deckId }} className={secondary}>
            {t('review.practice')}
          </Link>
        )}
      </div>
    </Page>
  )
}
