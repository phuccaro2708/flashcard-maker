import { z } from 'zod'
import type { CardInput } from './cards'
import { isCloze } from './cloze'
import { shuffle, type CardState } from './schedule'

// Free practice options. They only change how and which cards are asked; the review schedule never changes
// because free practice does not count towards scheduling.

/** A card forgotten this many times or more is "often forgotten". */
export const HARD_LAPSES = 2

export interface PracticeOptions {
  /** Ask the back, answer with the front. */
  reversed: boolean
  /** Ask only often-forgotten cards. */
  hardOnly: boolean
}

export const isHardCard = (state: CardState | undefined) => (state?.lapses ?? 0) >= HARD_LAPSES

/**
 * The card as the learner sees it. Swapping sides skips fill-in-the-blank cards, since asking the hidden word and expecting the whole sentence makes no sense.
 * All other fields (id, deckId) are kept, so use this copy only to ask and grade, never to save.
 */
export function orientCard<T extends CardInput>(card: T, reversed: boolean): T {
  // A back with a blank would turn into a fake fill-in-the-blank card once swapped, so it is kept as is too.
  const swapped = { ...card, front: card.back, back: card.front }
  return reversed && !isCloze(card) && !isCloze(swapped) ? swapped : card
}

/** The shuffled cards of one practice round. With no often-forgotten cards, that option is ignored. */
export function pickPracticeCards<T extends { id: string }>(
  deck: T[],
  states: Map<string, CardState>,
  { hardOnly }: Pick<PracticeOptions, 'hardOnly'>,
  random: () => number = Math.random,
): T[] {
  const hard = deck.filter((c) => isHardCard(states.get(c.id)))
  return shuffle(hardOnly && hard.length > 0 ? hard : deck, random)
}

export const countHardCards = (deck: { id: string }[], states: Map<string, CardState>) =>
  deck.filter((c) => isHardCard(states.get(c.id))).length

// Resuming an unfinished practice round. Only card ids are saved, so on resume an edited card shows its new content
// and a deleted card is skipped.

/** An unfinished round older than this is replaced by a new one. */
export const RESUME_MAX_AGE = 24 * 60 * 60 * 1000
/** The device clock can be slightly off; anything further is treated as corrupt data. */
const CLOCK_SKEW = 5 * 60 * 1000

export const practiceProgressSchema = z.object({
  v: z.literal(1),
  deckId: z.string().min(1),
  savedAt: z.number().int().nonnegative(),
  /** Cards still to ask; the first is the current question. */
  queue: z.array(z.string().min(1)).max(100_000),
  /** Number of answers graded in the round. */
  answers: z.number().int().nonnegative(),
  /** Cards answered wrong, in order. */
  missed: z.array(z.string().min(1)).max(100_000),
  reversed: z.boolean(),
  hardOnly: z.boolean(),
})

export type PracticeProgress = z.infer<typeof practiceProgressSchema>

export interface ResumedPractice<T> {
  cards: T[]
  missed: T[]
  answers: number
  reversed: boolean
  hardOnly: boolean
}

/**
 * The unfinished round to resume, or null when there is nothing to resume: corrupt data, another deck, older than 24 hours,
 * no question answered yet, or every remaining card deleted.
 */
export function resumePractice<T extends { id: string }>(
  raw: unknown,
  deckId: string,
  deck: T[],
  now: number,
): ResumedPractice<T> | null {
  const parsed = practiceProgressSchema.safeParse(raw)
  if (!parsed.success) return null
  const saved = parsed.data
  if (saved.deckId !== deckId || saved.answers === 0) return null
  if (saved.savedAt > now + CLOCK_SKEW || now - saved.savedAt > RESUME_MAX_AGE) return null
  const byId = new Map(deck.map((c) => [c.id, c]))
  const pick = (ids: string[]) => ids.flatMap((id) => byId.get(id) ?? [])
  const cards = pick(saved.queue)
  if (cards.length === 0) return null
  return { cards, missed: pick([...new Set(saved.missed)]), answers: saved.answers, reversed: saved.reversed, hardOnly: saved.hardOnly }
}
