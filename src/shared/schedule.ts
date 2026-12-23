import { createEmptyCard, fsrs, type Card as FsrsCard, type Grade, type State } from 'ts-fsrs'
import type { Card } from './cards'

export const RATINGS = { again: 1, hard: 2, good: 3, easy: 4 } as const satisfies Record<string, Grade>
export type RatingName = keyof typeof RATINGS

/** Saved with the state to know which FSRS version computed the data. */
const FSRS_VERSION = 6
const SESSION_SIZE = 20
/** A card due again within this window is reviewed again in the same session. */
const LEARN_AHEAD_MS = 20 * 60_000

export interface CardState {
  cardId: string
  deckId: string
  due: number
  stability: number
  difficulty: number
  scheduledDays: number
  learningSteps: number
  reps: number
  lapses: number
  state: State
  lastReview: number | null
  fsrsVersion: number
}

const scheduler = fsrs({ enable_fuzz: true })

function toFsrs(state: CardState | undefined, now: number): FsrsCard {
  if (!state) return createEmptyCard(new Date(now))
  return {
    due: new Date(state.due),
    stability: state.stability,
    difficulty: state.difficulty,
    scheduled_days: state.scheduledDays,
    learning_steps: state.learningSteps,
    reps: state.reps,
    lapses: state.lapses,
    state: state.state,
    last_review: state.lastReview === null ? undefined : new Date(state.lastReview),
  }
}

export function schedule(
  card: Pick<Card, 'id' | 'deckId'>,
  state: CardState | undefined,
  rating: RatingName,
  reviewedAt: number,
): CardState {
  // The device clock may be set back; the card must still be gradable.
  const now = Math.max(reviewedAt, state?.lastReview ?? 0)
  const { card: next } = scheduler.next(toFsrs(state, now), new Date(now), RATINGS[rating])
  return {
    cardId: card.id,
    deckId: card.deckId,
    due: next.due.getTime(),
    stability: next.stability,
    difficulty: next.difficulty,
    scheduledDays: next.scheduled_days,
    learningSteps: next.learning_steps,
    reps: next.reps,
    lapses: next.lapses,
    state: next.state,
    lastReview: now,
    fsrsVersion: FSRS_VERSION,
  }
}

/** Time until the next review for each button, in milliseconds. */
export function previewIntervals(
  state: CardState | undefined,
  reviewedAt: number,
): Record<RatingName, number> {
  const now = Math.max(reviewedAt, state?.lastReview ?? 0)
  const gap = (rating: RatingName) =>
    scheduler.next(toFsrs(state, now), new Date(now), RATINGS[rating]).card.due.getTime() - now
  return { again: gap('again'), hard: gap('hard'), good: gap('good'), easy: gap('easy') }
}

export function isDue(state: CardState | undefined, now: number): boolean {
  return !state || state.due <= now
}

export function shouldRepeatInSession(state: CardState, now: number): boolean {
  return state.due - now <= LEARN_AHEAD_MS
}

/** The longest overdue cards first, then new cards in the order they were added. */
export function pickDueCards(cards: Card[], states: Map<string, CardState>, now: number): Card[] {
  const due = cards.filter((c) => isDue(states.get(c.id), now))
  const dueAt = (c: Card) => states.get(c.id)?.due ?? Infinity
  return due
    .sort((a, b) => {
      const [x, y] = [dueAt(a), dueAt(b)]
      return x === y ? a.createdAt - b.createdAt : x - y
    })
    .slice(0, SESSION_SIZE)
}

export function shuffle<T>(items: T[], random: () => number = Math.random): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}
