import { describe, expect, it } from 'vitest'
import { checkAnswer } from './answer'
import {
  countHardCards,
  isHardCard,
  orientCard,
  pickPracticeCards,
  RESUME_MAX_AGE,
  resumePractice,
  type PracticeProgress,
} from './practice'
import { buildQuestion, seededRandom } from './question'
import type { CardState } from './schedule'

const card = (id: string, front: string, back: string) => ({ id, front, back })
const capitals = [
  card('fr', 'France', 'Paris'),
  card('jp', 'Japan', 'Tokyo'),
  card('vn', 'Vietnam', 'Hà Nội'),
  card('pe', 'Peru', 'Lima'),
  card('ke', 'Kenya', 'Nairobi'),
]
const cloze = card('cz', 'Water boils at ____ °C.', '100')

const state = (cardId: string, lapses: number): CardState => ({
  cardId,
  deckId: 'd',
  due: 1,
  stability: 1,
  difficulty: 5,
  scheduledDays: 1,
  learningSteps: 0,
  reps: 3,
  lapses,
  state: 2,
  lastReview: 1,
  fsrsVersion: 6,
})

describe('orientCard', () => {
  it('swaps the sides and keeps the id', () => {
    expect(orientCard(capitals[0]!, true)).toEqual({ id: 'fr', front: 'Paris', back: 'France' })
    expect(orientCard(capitals[0]!, false)).toBe(capitals[0])
  })

  it('keeps fill-in cards the right way round', () => {
    expect(orientCard(cloze, true)).toBe(cloze)
  })

  it('does not turn a card with a blank on the back into a fake fill-in card', () => {
    const blankBack = card('bb', 'Write the gap', 'Fill ____ here')
    expect(orientCard(blankBack, true)).toBe(blankBack)
  })

  it('does not change the card it was given', () => {
    const original = { ...capitals[1]! }
    orientCard(capitals[1]!, true)
    expect(capitals[1]).toEqual(original)
  })
})

describe('reversed questions', () => {
  const deck = [...capitals, cloze].map((c) => orientCard(c, true))

  it('multiple choice offers fronts as wrong answers, never a fill-in answer', () => {
    for (let seed = 0; seed < 30; seed++) {
      const q = buildQuestion(deck[0]!, deck, 'choice', seededRandom(seed))
      if (q.mode !== 'choice') throw new Error('expected multiple choice')
      expect(q.options).toContain('France')
      for (const option of q.options) expect(['France', 'Japan', 'Vietnam', 'Peru', 'Kenya']).toContain(option)
    }
  })

  it('typing is checked against the front', () => {
    expect(checkAnswer('france', deck[0]!.back)).toBe('correct')
    expect(checkAnswer('Paris', deck[0]!.back)).toBe('wrong')
  })

  it('a fill-in card still asks for the hidden word', () => {
    const q = buildQuestion(orientCard(cloze, true), deck, 'type', seededRandom(1))
    expect(q.mode).toBe('type')
    expect(checkAnswer('100', orientCard(cloze, true).back)).toBe('correct')
  })
})

describe('often forgotten cards', () => {
  const states = new Map([
    ['fr', state('fr', 2)],
    ['jp', state('jp', 1)],
    ['vn', state('vn', 5)],
  ])

  it('are the ones forgotten at least twice', () => {
    expect(isHardCard(states.get('fr'))).toBe(true)
    expect(isHardCard(states.get('jp'))).toBe(false)
    expect(isHardCard(undefined)).toBe(false)
    expect(countHardCards(capitals, states)).toBe(2)
  })

  it('only those are asked when chosen', () => {
    const picked = pickPracticeCards(capitals, states, { hardOnly: true }, seededRandom(3))
    expect(picked.map((c) => c.id).sort()).toEqual(['fr', 'vn'])
  })

  it('every card is asked otherwise, or when none is often forgotten', () => {
    expect(pickPracticeCards(capitals, states, { hardOnly: false }, seededRandom(3))).toHaveLength(5)
    expect(pickPracticeCards(capitals, new Map(), { hardOnly: true }, seededRandom(3))).toHaveLength(5)
  })

  it('choosing them leaves the review schedule as it was', () => {
    const before = structuredClone([...states])
    pickPracticeCards(capitals, states, { hardOnly: true })
    capitals.forEach((c) => orientCard(c, true))
    expect([...states]).toEqual(before)
  })
})

describe('resumePractice', () => {
  const now = 1_800_000_000_000
  const saved = (over: Partial<PracticeProgress> = {}): PracticeProgress => ({
    v: 1,
    deckId: 'd',
    savedAt: now - 60_000,
    queue: ['vn', 'pe', 'fr'],
    answers: 3,
    missed: ['fr'],
    reversed: true,
    hardOnly: false,
    ...over,
  })

  it('gives back the same cards, count, missed list and options', () => {
    const resumed = resumePractice(saved(), 'd', capitals, now)
    expect(resumed).toEqual({
      cards: [capitals[2], capitals[3], capitals[0]],
      missed: [capitals[0]],
      answers: 3,
      reversed: true,
      hardOnly: false,
    })
  })

  it('skips deleted cards and shows edited cards as they are now', () => {
    const edited = capitals.map((c) => (c.id === 'pe' ? { ...c, back: 'Lima (edited)' } : c)).filter((c) => c.id !== 'vn')
    const resumed = resumePractice(saved({ missed: ['vn', 'fr', 'fr'] }), 'd', edited, now)!
    expect(resumed.cards.map((c) => c.back)).toEqual(['Lima (edited)', 'Paris'])
    expect(resumed.missed.map((c) => c.id)).toEqual(['fr'])
  })

  it('starts over after 24 hours, with a clock far ahead, or when every remaining card is gone', () => {
    expect(resumePractice(saved({ savedAt: now - RESUME_MAX_AGE }), 'd', capitals, now)).not.toBeNull()
    expect(resumePractice(saved({ savedAt: now - RESUME_MAX_AGE - 1 }), 'd', capitals, now)).toBeNull()
    expect(resumePractice(saved({ savedAt: now + 60 * 60_000 }), 'd', capitals, now)).toBeNull()
    expect(resumePractice(saved({ queue: ['gone'] }), 'd', capitals, now)).toBeNull()
    expect(resumePractice(saved({ queue: [] }), 'd', capitals, now)).toBeNull()
  })

  it('ignores another deck, a session with no answers and broken data', () => {
    expect(resumePractice(saved({ deckId: 'other' }), 'd', capitals, now)).toBeNull()
    expect(resumePractice(saved({ answers: 0 }), 'd', capitals, now)).toBeNull()
    for (const bad of [undefined, null, 'x', 42, {}, { ...saved(), v: 2 }, { ...saved(), queue: 'vn' }, { ...saved(), answers: -1 }]) {
      expect(resumePractice(bad, 'd', capitals, now)).toBeNull()
    }
  })
})
