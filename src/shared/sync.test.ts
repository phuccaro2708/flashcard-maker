import { describe, expect, it } from 'vitest'
import { newId } from './cards'
import {
  addDays,
  addXp,
  isAcceptedReviewTime,
  isPlausibleLocalDay,
  localDay,
  progressToday,
  reviewBatchSchema,
  sameRow,
  streak,
  timezoneSchema,
  xpSince,
} from './sync'

describe('local day', () => {
  it('follows the time zone across midnight', () => {
    const ts = Date.parse('2026-12-17T23:30:00Z')
    expect(localDay(ts, 'UTC')).toBe('2026-12-17')
    expect(localDay(ts, 'Asia/Ho_Chi_Minh')).toBe('2026-12-18')
    expect(localDay(ts, 'America/Los_Angeles')).toBe('2026-12-17')
    expect(localDay(Date.parse('2026-12-18T07:59:00Z'), 'America/Los_Angeles')).toBe('2026-12-17')
  })

  it('counts a DST day as one day', () => {
    // The US changes its clocks on 2026-03-08.
    const before = Date.parse('2026-03-08T07:59:00Z')
    const after = Date.parse('2026-03-09T06:59:00Z')
    expect(localDay(before, 'America/New_York')).toBe('2026-03-08')
    expect(localDay(after, 'America/New_York')).toBe('2026-03-09')
    expect(addDays('2026-03-08', 1)).toBe('2026-03-09')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })

  it('accepts only days within one day of UTC', () => {
    const ts = Date.parse('2026-12-17T12:00:00Z')
    expect(isPlausibleLocalDay('2026-12-16', ts)).toBe(true)
    expect(isPlausibleLocalDay('2026-12-18', ts)).toBe(true)
    expect(isPlausibleLocalDay('2026-12-19', ts)).toBe(false)
  })

  it('validates time zones', () => {
    expect(timezoneSchema.safeParse({ timezone: 'Asia/Ho_Chi_Minh' }).success).toBe(true)
    expect(timezoneSchema.safeParse({ timezone: 'Mars/Olympus' }).success).toBe(false)
  })
})

describe('XP and streak', () => {
  it('gives 10 XP a review up to 500 a day', () => {
    expect(addXp(0, 3)).toBe(30)
    expect(addXp(480, 3)).toBe(500)
    expect(addXp(500, 1)).toBe(500)
  })

  it('counts consecutive days and keeps the streak until today is over', () => {
    const days = ['2026-12-15', '2026-12-16', '2026-12-13']
    expect(streak(days, '2026-12-16')).toBe(2)
    expect(streak(days, '2026-12-17')).toBe(2)
    expect(streak(days, '2026-12-18')).toBe(0)
    expect(streak([], '2026-12-18')).toBe(0)
    expect(streak(['2026-02-28', '2026-03-01'], '2026-03-01')).toBe(2)
  })
})

describe('progress today', () => {
  const days = [
    { localDay: '2026-12-16', xp: 40, reviewCount: 4 },
    { localDay: '2026-12-17', xp: 480, reviewCount: 48 },
  ]

  it('adds unsent reviews to the server numbers, within the daily cap', () => {
    expect(progressToday(days, 0, '2026-12-17')).toEqual({ xpToday: 480, streak: 2 })
    expect(progressToday(days, 5, '2026-12-17')).toEqual({ xpToday: 500, streak: 2 })
  })

  it('adds up the days of a session that crosses midnight, each with its own cap', () => {
    const unsent = new Map([['2026-12-17', 5], ['2026-12-18', 3]])
    expect(xpSince(days, unsent, '2026-12-17')).toBe(530)
    expect(xpSince(days, unsent, '2026-12-18')).toBe(30)
    expect(xpSince(days, new Map(), '2026-12-18')).toBe(0)
  })

  it('starts today’s streak from unsent reviews alone', () => {
    expect(progressToday(days, 0, '2026-12-18')).toEqual({ xpToday: 0, streak: 2 })
    expect(progressToday(days, 1, '2026-12-18')).toEqual({ xpToday: 10, streak: 3 })
    expect(progressToday([], 0, '2026-12-18')).toEqual({ xpToday: 0, streak: 0 })
  })
})

describe('sameRow', () => {
  it('compares every field, whatever the order', () => {
    expect(sameRow({ id: 'a', n: null }, { n: null, id: 'a' })).toBe(true)
    expect(sameRow({ id: 'a', n: 1 }, { id: 'a', n: 2 })).toBe(false)
    expect(sameRow({ id: 'a' }, { id: 'a', n: 1 })).toBe(false)
    expect(sameRow({ id: 'a', n: undefined }, { id: 'a', m: undefined })).toBe(false)
    expect(sameRow({ id: 'a' }, undefined)).toBe(false)
  })
})

describe('review batch', () => {
  const review = () => ({ id: newId(), cardId: newId(), rating: 'good', mode: 'flip', scheduled: true, reviewedAt: 1 })

  it('takes 1 to 50 reviews with distinct ids', () => {
    const ok = { id: newId(), localDay: '2026-12-17', reviews: [review()], states: [] }
    expect(reviewBatchSchema.safeParse(ok).success).toBe(true)
    expect(reviewBatchSchema.safeParse({ ...ok, reviews: [] }).success).toBe(false)
    expect(reviewBatchSchema.safeParse({ ...ok, reviews: Array.from({ length: 51 }, review) }).success).toBe(false)
    const r = review()
    expect(reviewBatchSchema.safeParse({ ...ok, reviews: [r, r] }).success).toBe(false)
  })

  it('accepts review times from 7 days ago to 5 minutes ahead', () => {
    const now = Date.parse('2026-12-17T12:00:00Z')
    expect(isAcceptedReviewTime(now - 7 * 86_400_000, now)).toBe(true)
    expect(isAcceptedReviewTime(now - 7 * 86_400_000 - 1, now)).toBe(false)
    expect(isAcceptedReviewTime(now + 5 * 60_000, now)).toBe(true)
    expect(isAcceptedReviewTime(now + 5 * 60_000 + 1, now)).toBe(false)
  })
})
