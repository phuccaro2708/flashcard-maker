import { describe, expect, it } from 'vitest'
import { parseBackup, serializeBackup, type BackupData } from './backup'
import { newId } from './cards'
import v1 from './fixtures/backup-v1.json'
import { schedule } from './schedule'

const now = Date.UTC(2026, 11, 16, 10)

function sample(): BackupData {
  const deckId = newId()
  const card = { id: newId(), deckId, front: 'bàn', back: 'table', createdAt: now, updatedAt: now }
  return {
    decks: [{ id: deckId, name: 'Tiếng Việt', createdAt: now, updatedAt: now }],
    cards: [card],
    cardStates: [schedule(card, undefined, 'good', now)],
    reviews: [
      { id: newId(), cardId: card.id, deckId, rating: 'good', mode: 'flip', scheduled: true, reviewedAt: now },
    ],
  }
}

describe('backup', () => {
  it('returns exactly what was saved, including the schedule', () => {
    const data = sample()
    const parsed = parseBackup(serializeBackup(data, now))
    expect(parsed).toMatchObject({ ok: true, backup: { ...data, exportedAt: now } })
  })

  // The file is frozen: it stands for every backup people made before version 2. Never regenerate it.
  it('still reads a version 1 file', () => {
    const { decks, cards, cardStates, reviews } = v1
    expect(parseBackup(JSON.stringify(v1))).toMatchObject({ ok: true, backup: { decks, cards, cardStates, reviews } })
  })

  it('accepts the schedule after every kind of rating', () => {
    const data = sample()
    const card = data.cards[0]!
    let state = data.cardStates[0]!
    for (const rating of ['good', 'again', 'hard', 'easy', 'again', 'good'] as const) {
      state = schedule(card, state, rating, state.due)
      expect(parseBackup(serializeBackup({ ...data, cardStates: [state] }, now)).ok).toBe(true)
    }
  })

  it.each<[string, (d: BackupData) => void]>([
    ['a card without its deck', (d) => (d.decks = [])],
    ['a schedule without its card', (d) => (d.cardStates[0]!.cardId = newId())],
    ['a review filed under another deck', (d) => (d.reviews[0]!.deckId = newId())],
    ['an empty answer', (d) => (d.cards[0]!.back = ' ')],
    ['a missing due date', (d) => (d.cardStates[0]!.due = NaN)],
    ['the same card twice', (d) => d.cards.push(d.cards[0]!)],
  ])('refuses %s', (_, damage) => {
    const data = sample()
    damage(data)
    expect(parseBackup(serializeBackup(data, now))).toEqual({ ok: false, reason: 'invalid' })
  })

  it('refuses a cut-off file and other JSON files', () => {
    const text = serializeBackup(sample(), now)
    expect(parseBackup(text.slice(0, -20))).toEqual({ ok: false, reason: 'invalid' })
    expect(parseBackup('{"a":1}')).toEqual({ ok: false, reason: 'invalid' })
  })

  it('explains when the file comes from a newer version', () => {
    const text = serializeBackup(sample(), now).replace('"version":2', '"version":3')
    expect(parseBackup(text)).toEqual({ ok: false, reason: 'newer' })
  })

  it('keeps the source of a card', () => {
    const data = sample()
    Object.assign(data.cards[0]!, { sourceQuote: 'The passage.', sourceStatus: 'edited' })
    expect(parseBackup(serializeBackup(data, now))).toMatchObject({ ok: true, backup: { version: 2, cards: data.cards } })
  })
})
