import { z } from 'zod'
import { cardInputSchema, cardSourceSchema, deckNameSchema, type Card } from './cards'
import { QUESTION_MODES } from './question'

// Sync contract between the browser and the Worker, plus the XP, local day and streak calculations.
// The server does not recompute FSRS: it only checks ownership, value ranges and sizes.

/** Each request uploads at most this many rows of each kind (about 200 cards per request). */
export const MAX_PUSH_ROWS = 200
export const MAX_BATCH_REVIEWS = 50
/** Send the batch once it has this many reviews, even if the session is not over. */
export const SEND_BATCH_AT = 20
const XP_PER_REVIEW = 10
export const MAX_DAILY_XP = 500
const DAY_MS = 86_400_000
/** The server rejects reviews more than 7 days old or more than 5 minutes ahead of server time. */
export const MAX_REVIEW_AGE_MS = 7 * DAY_MS
export const MAX_CLOCK_SKEW_MS = 5 * 60_000
/** The browser only batches reviews younger than this, leaving room for a batch to wait in the queue. */
export const CLIENT_BATCH_MAX_AGE_MS = 6 * DAY_MS

const id = z.uuid()
const time = z.number().int().min(0).max(8.64e15)
const count = z.number().int().min(0).max(1_000_000)
const localDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

const syncDeckSchema = z.object({ id, name: deckNameSchema, createdAt: time, updatedAt: time })
const syncCardSchema = cardInputSchema.extend({ id, deckId: id, createdAt: time, updatedAt: time, ...cardSourceSchema.shape })
export const syncCardStateSchema = z.object({
  cardId: id,
  due: time,
  stability: z.number().min(0).max(1e9),
  difficulty: z.number().min(0).max(10),
  scheduledDays: count,
  learningSteps: count,
  reps: count,
  lapses: count,
  state: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  lastReview: time.nullable(),
  fsrsVersion: count,
})
const deletionSchema = z.object({ kind: z.enum(['deck', 'card']), id, deletedAt: time })

export const pushSchema = z.object({
  decks: z.array(syncDeckSchema).max(MAX_PUSH_ROWS).default([]),
  cards: z.array(syncCardSchema).max(MAX_PUSH_ROWS).default([]),
  cardStates: z.array(syncCardStateSchema).max(MAX_PUSH_ROWS).default([]),
  deletions: z.array(deletionSchema).max(MAX_PUSH_ROWS).default([]),
})

/** Rejected ids: owned by someone else, or pointing to a deck or card that is not this user's or was deleted. */
export const pushResultSchema = z.object({ rejected: z.array(z.string()) })

const syncReviewSchema = z.object({
  id,
  cardId: id,
  rating: z.enum(['again', 'hard', 'good', 'easy']),
  mode: z.enum(QUESTION_MODES),
  scheduled: z.boolean(),
  reviewedAt: time,
})

/** A review batch. All its reviews fall on the same local day. states: the latest FSRS state of the cards in the batch. */
export const reviewBatchSchema = z
  .object({
    id,
    localDay: localDaySchema,
    reviews: z.array(syncReviewSchema).min(1).max(MAX_BATCH_REVIEWS),
    states: z.array(syncCardStateSchema).max(MAX_BATCH_REVIEWS),
  })
  .refine((b) => new Set(b.reviews.map((r) => r.id)).size === b.reviews.length)

/**
 * Result of sending a batch. duplicate: the batch already exists; comes with the review ids the server recorded for it, so the
 * device can resend what is missing (e.g. the copy sent on tab close did not yet have the last review) as a new batch.
 */
export const batchResultSchema = z.object({
  status: z.enum(['recorded', 'duplicate']),
  xp: count,
  recordedReviewIds: z.array(z.string()).max(MAX_BATCH_REVIEWS).optional(),
})

export const snapshotSchema = z.object({
  decks: z.array(syncDeckSchema),
  cards: z.array(syncCardSchema),
  cardStates: z.array(syncCardStateSchema.extend({ deckId: id })),
  days: z.array(z.object({ localDay: localDaySchema, xp: count, reviewCount: count })),
})

export const timezoneSchema = z.object({ timezone: z.string().min(1).max(64).refine(isTimeZone) })

export type SyncCardState = z.infer<typeof syncCardStateSchema>
export type Deletion = z.infer<typeof deletionSchema>
export type PushBody = z.input<typeof pushSchema>
export type SyncReview = z.infer<typeof syncReviewSchema>
export type ReviewBatch = z.infer<typeof reviewBatchSchema>
export type BatchResult = z.infer<typeof batchResultSchema>
export type Snapshot = z.infer<typeof snapshotSchema>
export type DayStat = Snapshot['days'][number]

/** The fields of a stored card that are sent to the server. An absent source stays absent, so the server keeps its own. */
export function toSyncCard(card: Card): Card {
  const { id, deckId, front, back, createdAt, updatedAt, sourceQuote, sourceStatus } = card
  return { id, deckId, front, back, createdAt, updatedAt, sourceQuote, sourceStatus }
}

/** Removes deckId (used only for the local IndexedDB index) before sending to the server. */
export function withoutDeck<T extends { deckId?: string }>(row: T): Omit<T, 'deckId'> {
  const { deckId: _deck, ...rest } = row
  void _deck
  return rest
}

/** Whether two rows have the same fields and values. Rows hold only scalar values (string, number, null). */
export function sameRow(a: object, b: object | undefined): boolean {
  if (!b) return false
  const other = new Map(Object.entries(b))
  const mine = Object.entries(a)
  return mine.length === other.size && mine.every(([key, value]) => other.has(key) && other.get(key) === value)
}

function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** Local day as YYYY-MM-DD in an IANA time zone (default: the device time zone). */
export function localDay(ts: number, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ts))
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
}

/** Time zones on Earth are at most 14 hours from UTC, so a local day is at most 1 day from the UTC day. */
export function isPlausibleLocalDay(day: string, ts: number): boolean {
  const utc = new Date(ts).toISOString().slice(0, 10)
  return day === utc || day === addDays(utc, 1) || day === addDays(utc, -1)
}

/** Whether a review is within the window the server accepts. */
export function isAcceptedReviewTime(reviewedAt: number, now: number): boolean {
  return reviewedAt >= now - MAX_REVIEW_AGE_MS && reviewedAt <= now + MAX_CLOCK_SKEW_MS
}

/** XP after adding n reviews: 10 XP per answer, capped at 500 XP per day. */
export function addXp(current: number, reviews: number): number {
  return Math.min(MAX_DAILY_XP, current + XP_PER_REVIEW * reviews)
}

/**
 * Consecutive study days up to today. With no study today yet, the streak still stands if there was study yesterday.
 * activeDays: the days with at least one review, in any order.
 */
export function streak(activeDays: Iterable<string>, today: string): number {
  const days = new Set(activeDays)
  let day = days.has(today) ? today : addDays(today, -1)
  let n = 0
  while (days.has(day)) {
    n++
    day = addDays(day, -1)
  }
  return n
}

/**
 * Total XP from day `from` until now, with the cap applied per day. Used for a session's XP, since a session can cross midnight.
 * unsent: the number of unsent reviews for each day.
 */
export function xpSince(days: DayStat[], unsent: ReadonlyMap<string, number>, from: string): number {
  const server = new Map(days.map((d) => [d.localDay, d.xp]))
  return [...new Set([...server.keys(), ...unsent.keys()])]
    .filter((day) => day >= from)
    .reduce((sum, day) => sum + addXp(server.get(day) ?? 0, unsent.get(day) ?? 0), 0)
}

/**
 * Today's XP and the streak, combining server figures (days) with today's reviews not yet sent from the device.
 * The 500 XP cap still applies, so the number never exceeds what the server will record.
 */
export function progressToday(days: DayStat[], unsentToday: number, today: string) {
  const server = days.find((d) => d.localDay === today)
  const active = days.filter((d) => d.reviewCount > 0).map((d) => d.localDay)
  if (unsentToday > 0) active.push(today)
  return { xpToday: addXp(server?.xp ?? 0, unsentToday), streak: streak(active, today) }
}
