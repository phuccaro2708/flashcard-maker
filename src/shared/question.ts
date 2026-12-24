import { normalizeAnswer } from './answer'
import type { CardInput } from './cards'
import { hasMath, plainText } from './cardText'
import { isCloze } from './cloze'
import { shuffle } from './schedule'

export const QUESTION_MODES = ['flip', 'choice', 'type'] as const
export type QuestionMode = (typeof QUESTION_MODES)[number]
export const PREFERRED_MODES = [...QUESTION_MODES, 'mixed'] as const
export type PreferredMode = (typeof PREFERRED_MODES)[number]

export type Question = { mode: 'flip' | 'type' } | { mode: 'choice'; options: string[] }

const OPTION_COUNT = 4
const MAX_TYPED_LENGTH = 100

/** Picks the question type for a card. A type that does not suit the card falls back to another, without an error. */
export function buildQuestion(
  card: CardInput,
  deck: CardInput[],
  preferred: PreferredMode,
  random: () => number,
): Question {
  const back = plainText(card.back)
  // Nobody should have to type LaTeX to be right.
  const canType = back.length <= MAX_TYPED_LENGTH && !back.includes('\n') && !hasMath(card.back)
  const options = preferred === 'choice' || preferred === 'mixed' ? buildOptions(card, deck, random) : null

  const available: QuestionMode[] = ['flip']
  if (options) available.push('choice')
  if (canType) available.push('type')

  let mode: QuestionMode = 'flip'
  if (preferred === 'mixed') mode = available[Math.floor(random() * available.length)]!
  else if (available.includes(preferred)) mode = preferred
  else if (preferred === 'choice' && isCloze(card) && canType) mode = 'type'

  return mode === 'choice' && options ? { mode, options } : { mode: mode === 'type' ? 'type' : 'flip' }
}

/** The correct answer and 3 other distinct answers from cards in the same deck; null when there are not enough. */
function buildOptions(card: CardInput, deck: CardInput[], random: () => number): string[] | null {
  if (isCloze(card)) return null
  const front = normalizeAnswer(card.front)
  const seen = new Set([normalizeAnswer(card.back)])
  // If another card has the same question, its answer is correct too, so it is not used as a distractor.
  for (const c of deck) if (normalizeAnswer(c.front) === front) seen.add(normalizeAnswer(c.back))

  const wrong: string[] = []
  for (const c of shuffle(deck, random)) {
    if (wrong.length === OPTION_COUNT - 1) break
    const key = normalizeAnswer(c.back)
    if (isCloze(c) || seen.has(key)) continue
    seen.add(key)
    wrong.push(c.back)
  }
  return wrong.length === OPTION_COUNT - 1 ? shuffle([card.back, ...wrong], random) : null
}

/** Repeatable random numbers (mulberry32), so the question does not change on every re-render. */
export function seededRandom(seed: number): () => number {
  let a = seed | 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}
