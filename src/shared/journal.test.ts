import { describe, expect, it } from 'vitest'
import { entryId, isSupersededBy, parseEntry, type PendingEntry } from './journal'

const review: PendingEntry = {
  v: 1,
  kind: 'review',
  recordedAt: 2_000,
  review: { id: 'r1', cardId: 'c1', deckId: 'd1', rating: 'good', mode: 'flip', scheduled: true, reviewedAt: 1_900 },
}
const reversed: PendingEntry = { v: 1, kind: 'reversed', id: 't1', recordedAt: 3_000, deckId: 'd1', reversed: true }
const progress = { v: 1, deckId: 'd1', savedAt: 5_000, queue: ['c1'], answers: 1, missed: [], reversed: false, hardOnly: false }

describe('pending writes', () => {
  it('reads back what was stored', () => {
    expect(parseEntry(JSON.stringify(review))).toEqual(review)
    expect(parseEntry(JSON.stringify(reversed))).toEqual(reversed)
    expect([entryId(review), entryId(reversed)]).toEqual(['r1', 't1'])
  })

  it('refuses damaged or unknown entries', () => {
    expect(parseEntry('not json')).toBeNull()
    expect(parseEntry('{"v":2,"kind":"review"}')).toBeNull()
    expect(parseEntry(JSON.stringify({ ...review, review: { id: 'r1' } }))).toBeNull()
  })

  it('does not let an older action overwrite a newer saved practice session', () => {
    expect(isSupersededBy(progress, 4_000)).toBe(true)
    expect(isSupersededBy(progress, 5_000)).toBe(false)
    expect(isSupersededBy(undefined, 4_000)).toBe(false)
  })
})
