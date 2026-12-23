import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReviewEntry } from '../shared/journal'
import { dropPendingAnswers, forgetPendingPractice, keepPending, readPending } from './journal'

// Just enough of localStorage: the journal lists its keys with Object.keys.
function fakeStorage() {
  const store: Record<string, string> = {}
  const hidden = {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => void (store[key] = value),
    removeItem: (key: string) => void delete store[key],
  }
  for (const [name, value] of Object.entries(hidden)) Object.defineProperty(store, name, { value })
  return store
}

const entry = (id: string, cardId: string, recordedAt: number): ReviewEntry => ({
  v: 1,
  kind: 'review',
  recordedAt,
  review: { id, cardId, deckId: 'd1', rating: 'good', mode: 'flip', scheduled: false, reviewedAt: recordedAt },
  practice: { v: 1, deckId: 'd1', savedAt: recordedAt, queue: ['c2'], answers: 1, missed: [], reversed: false, hardOnly: false },
})

beforeEach(() => vi.stubGlobal('localStorage', fakeStorage()))

describe('pending writes in the browser', () => {
  it('drops only older answers for the card that was answered again', () => {
    for (const e of [entry('old', 'c1', 1), entry('other', 'c2', 2), entry('new', 'c1', 5)]) keepPending(e)
    dropPendingAnswers('c1', 4, false)
    expect(readPending().map((e) => (e.kind === 'review' ? e.review.id : ''))).toEqual(['other', 'new'])
  })

  it('keeps a waiting scheduled answer when the card is only practised', () => {
    const waiting = entry('due', 'c1', 1)
    keepPending({ ...waiting, review: { ...waiting.review, scheduled: true } })
    dropPendingAnswers('c1', 4, false)
    expect(readPending()).toHaveLength(1)
    dropPendingAnswers('c1', 4, true)
    expect(readPending()).toHaveLength(0)
  })

  it('keeps the answers but forgets the practice session that was dropped', () => {
    keepPending(entry('a', 'c1', 1))
    forgetPendingPractice('d1')
    expect(readPending()).toEqual([{ ...entry('a', 'c1', 1), practice: undefined }])
  })
})
