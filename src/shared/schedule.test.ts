import { describe, expect, it } from 'vitest'
import type { Card } from './cards'
import { isDue, pickDueCards, previewIntervals, schedule, shouldRepeatInSession, shuffle } from './schedule'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const now = Date.UTC(2026, 11, 16, 10)

const card = (id: string, createdAt = 0): Card => ({
  id,
  deckId: 'd',
  front: id,
  back: id,
  createdAt,
  updatedAt: createdAt,
})

describe('schedule', () => {
  it('repeats a new card in the same session, then spaces it out by days', () => {
    const first = schedule(card('a'), undefined, 'good', now)
    expect(shouldRepeatInSession(first, now)).toBe(true)

    const later = first.due
    const second = schedule(card('a'), first, 'good', later)
    expect(second.due - later).toBeGreaterThanOrEqual(DAY)
    expect(shouldRepeatInSession(second, later)).toBe(false)
    expect(isDue(second, later)).toBe(false)
    expect(isDue(second, second.due)).toBe(true)
  })

  it('brings a forgotten card back within minutes and counts the lapse', () => {
    let state = schedule(card('a'), undefined, 'easy', now)
    const when = state.due
    state = schedule(card('a'), state, 'again', when)
    expect(state.due - when).toBeLessThanOrEqual(20 * MINUTE)
    expect(state.lapses).toBe(1)
  })

  it('survives storage as JSON without changing the next result', () => {
    const state = schedule(card('a'), undefined, 'good', now)
    const restored = JSON.parse(JSON.stringify(state)) as typeof state
    expect(schedule(card('a'), restored, 'good', state.due)).toEqual(
      schedule(card('a'), state, 'good', state.due),
    )
  })

  it('still grades a card when the device clock moved back', () => {
    const state = schedule(card('a'), undefined, 'good', now)
    expect(schedule(card('a'), state, 'good', now - DAY).due).toBeGreaterThan(now)
    expect(previewIntervals(state, now - DAY).good).toBeGreaterThan(0)
  })

  it('shows on the button the same gap that grading applies', () => {
    const state = { ...schedule(card('a'), undefined, 'easy', now), stability: 40 }
    const when = state.due
    expect(schedule(card('a'), state, 'good', when).due - when).toBe(previewIntervals(state, when).good)
  })

  it('previews longer gaps for better ratings', () => {
    const p = previewIntervals(undefined, now)
    expect(p.again).toBeLessThan(p.hard)
    expect(p.hard).toBeLessThan(p.good)
    expect(p.good).toBeLessThan(p.easy)
  })
})

describe('pickDueCards', () => {
  it('puts the most overdue first, then new cards, and leaves out cards not due', () => {
    const base = schedule(card('x'), undefined, 'good', now)
    const states = new Map([
      ['late', { ...base, cardId: 'late', due: now - DAY }],
      ['later', { ...base, cardId: 'later', due: now - 3 * DAY }],
      ['future', { ...base, cardId: 'future', due: now + DAY }],
    ])
    const cards = [card('new2', 2), card('late'), card('future'), card('new1', 1), card('later')]
    expect(pickDueCards(cards, states, now).map((c) => c.id)).toEqual(['later', 'late', 'new1', 'new2'])
  })

  it('limits one session to 20 cards', () => {
    const cards = Array.from({ length: 50 }, (_, i) => card(`c${i}`, i))
    expect(pickDueCards(cards, new Map(), now)).toHaveLength(20)
  })
})

it('shuffle keeps every item and does not change the input', () => {
  const input = [1, 2, 3, 4, 5]
  expect(shuffle(input, () => 0)).not.toEqual(input)
  expect(shuffle(input).sort()).toEqual([1, 2, 3, 4, 5])
  expect(input).toEqual([1, 2, 3, 4, 5])
})
