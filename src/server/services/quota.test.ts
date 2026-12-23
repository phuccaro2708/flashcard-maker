import { env } from 'cloudflare:test'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { newId } from '../../shared/cards'
import { openDb } from '../db/repo'
import { aiUsage, user } from '../db/schema'
import { createTestUser } from '../test/users'
import { AI_LIMITS, aiPercentLeft, deleteOldResults, reserveAi, settleAi } from './quota'

const db = openDb(env.DB)
const NOON = Date.UTC(2026, 11, 19, 12)
const HOUR = 3_600_000
const LIMITS = { dailyNeurons: 1_000, monthlyNeurons: 2_000 }

let me: string
beforeEach(async () => {
  // The cap is shared by the whole app, so each test starts with an empty ledger.
  await db.delete(aiUsage)
  me = await createTestUser()
})

const reserve = (neurons: number, now = NOON, requestId = newId(), userId = me) =>
  reserveAi(db, userId, requestId, neurons, now, LIMITS)

async function reserved(neurons: number, now = NOON) {
  const r = await reserve(neurons, now)
  if (r.status !== 'reserved') throw new Error(`expected a reservation, got ${r.status}`)
  return r.id
}

describe('AI spending cap', () => {
  it('lets exactly one of 20 parallel requests through when one slot is left', async () => {
    await reserved(900)
    const results = await Promise.all(Array.from({ length: 20 }, () => reserve(100)))
    expect(results.filter((r) => r.status === 'reserved')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'limit')).toHaveLength(19)
    expect(await db.select().from(aiUsage)).toHaveLength(2)
  })

  it('counts the day in UTC and frees it at midnight', async () => {
    const midnight = Date.UTC(2026, 11, 20)
    await reserved(1_000)
    expect(await reserve(1, midnight - 1)).toEqual({ status: 'limit', period: 'day' })
    expect((await reserve(1, midnight)).status).toBe('reserved')
  })

  it('keeps the monthly cap across days and frees it next month', async () => {
    await reserved(1_000, NOON - 48 * HOUR)
    await reserved(1_000, NOON - 24 * HOUR)
    expect(await reserve(1)).toEqual({ status: 'limit', period: 'month' })
    expect((await reserve(1, Date.UTC(2027, 0, 1))).status).toBe('reserved')
  })

  it('refuses one request larger than the cap', async () => {
    expect(await reserve(1_001)).toEqual({ status: 'limit', period: 'day' })
  })

  it('is shared by all users', async () => {
    await reserved(1_000)
    expect((await reserve(1, NOON, newId(), await createTestUser())).status).toBe('limit')
  })

  it('uses the approved limits by default', async () => {
    expect(AI_LIMITS).toEqual({ dailyNeurons: 9_000, monthlyNeurons: 150_000 })
    expect((await reserveAi(db, me, newId(), 9_000, NOON)).status).toBe('reserved')
    expect((await reserveAi(db, me, newId(), 1, NOON)).status).toBe('limit')
  })

  it('rejects a cost that would not count', async () => {
    for (const cost of [0, -5, Number.NaN]) await expect(reserve(cost)).rejects.toThrow()
    expect(await db.select().from(aiUsage)).toHaveLength(0)
  })
})

describe('repeated request', () => {
  it('costs nothing and reports the earlier state, even at the cap', async () => {
    const requestId = newId()
    const first = await reserve(1_000, NOON, requestId)
    expect(await reserve(1_000, NOON, requestId)).toMatchObject({ status: 'duplicate', state: 'reserved' })
    if (first.status === 'reserved') await settleAi(db, first.id, { status: 'done', neurons: 10 })
    expect(await reserve(500, NOON, requestId)).toMatchObject({ status: 'duplicate', state: 'done' })
    expect(await db.select().from(aiUsage)).toHaveLength(1)
  })

  it('sent 20 times in parallel reserves once', async () => {
    const requestId = newId()
    const results = await Promise.all(Array.from({ length: 20 }, () => reserve(10, NOON, requestId)))
    expect(results.filter((r) => r.status === 'reserved')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'duplicate')).toHaveLength(19)
  })

  it('from another user with the same id is a separate request', async () => {
    const requestId = newId()
    await reserve(10, NOON, requestId)
    expect((await reserve(10, NOON, requestId, await createTestUser())).status).toBe('reserved')
  })
})

describe('settling', () => {
  it('replaces the reserved cost with the real one', async () => {
    const id = await reserved(1_000)
    expect(await settleAi(db, id, { status: 'done', neurons: 99.2 })).toBe(true)
    expect((await reserve(901)).status).toBe('limit')
    expect((await reserve(900)).status).toBe('reserved')
  })

  it('keeps the reserved cost when the real one is unknown', async () => {
    const id = await reserved(1_000)
    await settleAi(db, id, { status: 'failed' })
    expect((await reserve(1)).status).toBe('limit')
  })

  it('works only once', async () => {
    const id = await reserved(1_000)
    await settleAi(db, id, { status: 'done', neurons: 500 })
    expect(await settleAi(db, id, { status: 'failed', neurons: 0 })).toBe(false)
    expect((await db.select().from(aiUsage))[0]).toMatchObject({ status: 'done', actualNeurons: 500 })
  })
})

it('deleting the user keeps the cost but not the owner', async () => {
  await reserved(1_000)
  await db.delete(user).where(eq(user.id, me))
  expect((await db.select().from(aiUsage))[0]?.userId).toBeNull()
  expect((await reserve(1, NOON, newId(), await createTestUser())).status).toBe('limit')
})

describe('kept results', () => {
  const stored = async () => (await db.select().from(aiUsage)).map((r) => r.result)

  it('come back for the same request and are deleted after 24 hours, keeping the cost', async () => {
    const requestId = newId()
    const first = await reserve(1_000, NOON, requestId)
    if (first.status === 'reserved') await settleAi(db, first.id, { status: 'done', result: 'kept' })
    await deleteOldResults(db, NOON + 24 * HOUR)
    expect(await reserve(1, NOON, requestId)).toMatchObject({ status: 'duplicate', state: 'done', result: 'kept' })
    await deleteOldResults(db, NOON + 24 * HOUR + 1)
    expect(await stored()).toEqual([null])
    expect((await reserve(1)).status).toBe('limit')
  })

  it('of a deleted user are removed', async () => {
    await settleAi(db, await reserved(10), { status: 'done', result: 'kept' })
    await db.delete(user).where(eq(user.id, me))
    await deleteOldResults(db, NOON)
    expect(await stored()).toEqual([null])
  })
})

it('reports the percentage left from whichever cap is closer', async () => {
  const left = () => aiPercentLeft(db, NOON, LIMITS)
  await reserved(500, NOON - 48 * HOUR)
  expect(await left()).toBe(100)
  await reserved(1_000, NOON - 24 * HOUR)
  expect(await left()).toBe(50)
  await reserved(250)
  expect(await left()).toBe(25)
  // The real number can be higher than the reserved one; never report a negative number.
  await settleAi(db, await reserved(250), { status: 'done', neurons: 900 })
  expect(await left()).toBe(0)
})
