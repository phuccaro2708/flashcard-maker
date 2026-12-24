import { Hono } from 'hono'
import type { ApiError } from '../../shared/api'
import {
  isAcceptedReviewTime,
  isPlausibleLocalDay,
  MAX_CLOCK_SKEW_MS,
  pushSchema,
  reviewBatchSchema,
  timezoneSchema,
  type BatchResult,
  type Snapshot,
} from '../../shared/sync'
import { requireUser, type AppEnv } from '../auth/require-user'
import {
  applyDeletions,
  listAllCards,
  listCardStates,
  listDailyStats,
  listDecks,
  openDb,
  recordReviewBatch,
  setTimezone,
  upsertCards,
  upsertCardStates,
  upsertDecks,
} from '../db/repo'
import { readBody } from './body'

// Sync. Every route needs sign-in and touches only the signed-in user's data.

/**
 * 200 cards of at most 2,000 characters per side and 1,000 in the quote, up to 6 bytes per character in JSON, plus
 * metadata. A push over the limit would be retried forever, so the largest one has to fit.
 */
const MAX_BODY_BYTES = 6_500_000
const MAX_TIMEZONE_BODY_BYTES = 256

// requireUser is attached to each route: use('*') on a sub-app would apply to every /api/* path once mounted on the main app.
export const sync = new Hono<AppEnv>()

/** All of the user's data that is not deleted. The browser replaces its local copy with this one. */
sync.get('/sync', requireUser, async (c) => {
  const db = openDb(c.env.DB)
  const { id } = c.get('user')
  const [decks, cards, cardStates, days] = await Promise.all([
    listDecks(db, id),
    listAllCards(db, id),
    listCardStates(db, id),
    listDailyStats(db, id),
  ])
  return c.json<Snapshot>({
    decks: decks.map(({ id, name, createdAt, updatedAt }) => ({ id, name, createdAt, updatedAt })),
    cards,
    // The state column only holds 0–3 (New, Learning, Review, Relearning) because it is only written through zod.
    cardStates: cardStates.map((s) => ({ ...s, state: s.state as 0 | 1 | 2 | 3 })),
    days,
  })
})

/** Pushes changes: decks, cards, review states (first upload of device data) and deletions. Resending creates no duplicates. */
sync.post('/sync/push', requireUser, async (c) => {
  const body = await readBody(c, pushSchema, MAX_BODY_BYTES)
  if ('error' in body) return body.error
  const { decks, cards, cardStates, deletions } = body.data
  const db = openDb(c.env.DB)
  const { id: userId } = c.get('user')
  const now = Date.now()

  const rejected: string[] = []
  rejected.push(...(await upsertDecks(db, userId, decks)).rejected)
  rejected.push(...(await upsertCards(db, userId, cards)).rejected)
  rejected.push(...(await upsertCardStates(db, userId, cardStates.map((s) => ({ ...s, updatedAt: now })))).rejected)
  rejected.push(...(await applyDeletions(db, userId, deletions)))
  return c.json({ rejected })
})

/** A batch of 1–50 reviews. Resending the same id does not change XP. */
sync.post('/reviews', requireUser, async (c) => {
  const body = await readBody(c, reviewBatchSchema, MAX_BODY_BYTES)
  if ('error' in body) return body.error
  const batch = body.data
  const now = Date.now()
  if (batch.reviews.some((r) => r.reviewedAt > now + MAX_CLOCK_SKEW_MS)) {
    return c.json<ApiError>({ error: 'future_timestamp' }, 400)
  }
  const valid = batch.reviews.every(
    (r) => isAcceptedReviewTime(r.reviewedAt, now) && isPlausibleLocalDay(batch.localDay, r.reviewedAt),
  )
  if (!valid) return c.json<ApiError>({ error: 'bad_request' }, 400)

  const outcome = await recordReviewBatch(openDb(c.env.DB), c.get('user').id, batch, now)
  if (outcome.status === 'conflict') return c.json<ApiError>({ error: 'conflict' }, 409)
  return c.json<BatchResult>(outcome)
})

/** The user's IANA time zone, for working out the local day on the server later. */
sync.put('/me/timezone', requireUser, async (c) => {
  const body = await readBody(c, timezoneSchema, MAX_TIMEZONE_BODY_BYTES)
  if ('error' in body) return body.error
  await setTimezone(openDb(c.env.DB), c.get('user').id, body.data.timezone)
  return c.body(null, 204)
})
