import { and, desc, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm'
import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1'
import type { BatchItem } from 'drizzle-orm/batch'
import type { CardSource } from '../../shared/cards'
import type { CardState } from '../../shared/schedule'
import { addXp, MAX_DAILY_XP, type ReviewBatch } from '../../shared/sync'
import { card, cardState, dailyStat, deck, reviewBatch, user } from './schema'

// Data layer. Every function takes the userId of the signed-in user (provided by requireUser) and reads and writes only that user's data.
// UUIDs are created by the client, so they are not trusted: a UUID that belongs to someone else is refused, and their data does not change.

export type Db = DrizzleD1Database
export const openDb = (d1: D1Database): Db => drizzle(d1)

export interface DeckRow {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  deletedAt?: number | null
}

export interface CardRow extends CardSource {
  id: string
  deckId: string
  front: string
  back: string
  createdAt: number
  updatedAt: number
  deletedAt?: number | null
}

export type CardStateRow = Omit<CardState, 'deckId'> & { updatedAt: number }

/** written: ids that were written. rejected: ids that belong to someone else, or point at a deck or card that is not this user's. */
export interface WriteResult {
  written: string[]
  rejected: string[]
}

/** D1 allows at most 100 parameters per statement. */
const MAX_PARAMS = 90

export async function listDecks(db: Db, userId: string) {
  return db
    .select()
    .from(deck)
    .where(and(eq(deck.userId, userId), isNull(deck.deletedAt)))
}

export async function listCards(db: Db, userId: string, deckId: string) {
  return db
    .select()
    .from(card)
    .where(and(eq(card.userId, userId), eq(card.deckId, deckId), isNull(card.deletedAt)))
}

/** All of the user's cards that are not deleted, in all decks that are not deleted. A card without a source has no source fields. */
export async function listAllCards(db: Db, userId: string) {
  const rows = await db
    .select({
      id: card.id,
      deckId: card.deckId,
      front: card.front,
      back: card.back,
      createdAt: card.createdAt,
      updatedAt: card.updatedAt,
      sourceQuote: card.sourceQuote,
      sourceStatus: card.sourceStatus,
    })
    .from(card)
    .innerJoin(deck, and(eq(deck.id, card.deckId), eq(deck.userId, card.userId)))
    .where(and(eq(card.userId, userId), isNull(card.deletedAt), isNull(deck.deletedAt)))
  return rows.map(({ sourceQuote, sourceStatus, ...row }) =>
    sourceQuote === null ? row : { ...row, sourceQuote, sourceStatus },
  )
}

/** Review states of cards that are not deleted, with the deckId the browser needs. */
export async function listCardStates(db: Db, userId: string) {
  return db
    .select({
      cardId: cardState.cardId,
      deckId: card.deckId,
      due: cardState.due,
      stability: cardState.stability,
      difficulty: cardState.difficulty,
      scheduledDays: cardState.scheduledDays,
      learningSteps: cardState.learningSteps,
      reps: cardState.reps,
      lapses: cardState.lapses,
      state: cardState.state,
      lastReview: cardState.lastReview,
      fsrsVersion: cardState.fsrsVersion,
    })
    .from(cardState)
    .innerJoin(card, and(eq(card.id, cardState.cardId), eq(card.userId, cardState.userId)))
    .where(and(eq(cardState.userId, userId), isNull(card.deletedAt)))
}

export async function upsertDecks(db: Db, userId: string, input: DeckRow[]): Promise<WriteResult> {
  const rows = lastById(input, (r) => r.id)
  const queries = rows.map((r) =>
    db
      .insert(deck)
      .values({ ...r, userId, deletedAt: r.deletedAt ?? null })
      .onConflictDoUpdate({
        target: deck.id,
        set: { name: r.name, updatedAt: r.updatedAt, deletedAt: r.deletedAt ?? null },
        // An id that matches another user's deck writes nothing. A copy older than the server's is not written either,
        // so an outdated device cannot overwrite newer data or bring back a deleted deck.
        setWhere: sql`${deck.userId} = excluded.user_id AND excluded.updated_at > ${deck.updatedAt}`,
      })
      .returning({ id: deck.id }),
  )
  return runWrites(db, rows, queries)
}

export function upsertCards(db: Db, userId: string, input: CardRow[]): Promise<WriteResult> {
  return retryOnForeignKey(() => upsertCardsOnce(db, userId, input))
}

async function upsertCardsOnce(db: Db, userId: string, input: CardRow[]): Promise<WriteResult> {
  const rows = lastById(input, (r) => r.id)
  const ownDecks = await ownedIds(db, deck, userId, rows.map((r) => r.deckId))
  const allowed = rows.filter((r) => ownDecks.has(r.deckId))
  const queries = allowed.map((r) =>
    db
      .insert(card)
      // A quote sent without a status was not checked, so it does not count as verified.
      .values({ ...r, userId, deletedAt: r.deletedAt ?? null, sourceStatus: r.sourceQuote ? (r.sourceStatus ?? 'not_found') : null })
      .onConflictDoUpdate({
        target: card.id,
        set: {
          deckId: r.deckId,
          front: r.front,
          back: r.back,
          updatedAt: r.updatedAt,
          deletedAt: r.deletedAt ?? null,
          ...sourceUpdate(r),
        },
        setWhere: sql`${card.userId} = excluded.user_id AND excluded.updated_at > ${card.updatedAt}`,
      })
      .returning({ id: card.id }),
  )
  const result = await runWrites(db, allowed, queries)
  return withRejected(result, rows)
}

/**
 * What a sent card does to the stored source. Without a quote in it the stored one stays. The status is decided here and
 * not taken from the client: an older tab can change the text in the shared local database and leave "verified" on it,
 * so new text always means "edited", and "edited" stays for as long as the quote does.
 */
function sourceUpdate({ sourceQuote }: CardRow) {
  if (sourceQuote === null) return { sourceQuote: null, sourceStatus: null }
  const quote = sourceQuote === undefined ? sql`${card.sourceQuote}` : sql`excluded.source_quote`
  const status = sourceQuote === undefined ? sql`${card.sourceStatus}` : sql`excluded.source_status`
  return {
    sourceQuote: quote,
    sourceStatus: sql`CASE
      WHEN ${quote} IS NULL THEN NULL
      WHEN ${card.front} <> excluded.front OR ${card.back} <> excluded.back THEN 'edited'
      WHEN ${card.sourceStatus} = 'edited' AND ${card.sourceQuote} = ${quote} THEN 'edited'
      ELSE ${status} END`,
  }
}

export function upsertCardStates(db: Db, userId: string, input: CardStateRow[]): Promise<WriteResult> {
  return retryOnForeignKey(() => upsertCardStatesOnce(db, userId, input))
}

async function upsertCardStatesOnce(db: Db, userId: string, input: CardStateRow[]): Promise<WriteResult> {
  const rows = lastById(input, (r) => r.cardId)
  const ownCards = await ownedIds(db, card, userId, rows.map((r) => r.cardId))
  const allowed = rows.filter((r) => ownCards.has(r.cardId))
  const queries = allowed.map((r) => upsertCardStateQuery(db, userId, r).returning({ id: cardState.cardId }))
  const result = await runWrites(
    db,
    allowed.map((r) => ({ id: r.cardId })),
    queries,
  )
  return withRejected(
    result,
    rows.map((r) => ({ id: r.cardId })),
  )
}

/** Writes FSRS state; when two devices review the same card, the one with the later review is kept. */
function upsertCardStateQuery(db: Db, userId: string, row: CardStateRow) {
  return db
    .insert(cardState)
    .values({ ...row, userId })
    .onConflictDoUpdate({
      target: [cardState.userId, cardState.cardId],
      set: {
        due: row.due,
        stability: row.stability,
        difficulty: row.difficulty,
        scheduledDays: row.scheduledDays,
        learningSteps: row.learningSteps,
        reps: row.reps,
        lapses: row.lapses,
        state: row.state,
        lastReview: row.lastReview,
        fsrsVersion: row.fsrsVersion,
        updatedAt: row.updatedAt,
      },
      setWhere: sql`coalesce(excluded.last_review, 0) > coalesce(${cardState.lastReview}, -1)`,
    })
}

/**
 * Soft-deletes a deck and its cards. Returns false if the deck is not this user's, is already deleted,
 * or was edited after the deletion time (the newer copy wins).
 */
export async function deleteDeck(db: Db, userId: string, id: string, at: number): Promise<boolean> {
  const [decks] = await db.batch(deleteDeckQueries(db, userId, id, at))
  return decks.length > 0
}

function deleteDeckQueries(db: Db, userId: string, id: string, at: number) {
  return [
    db
      .update(deck)
      .set({ deletedAt: at, updatedAt: at })
      .where(and(eq(deck.id, id), eq(deck.userId, userId), isNull(deck.deletedAt), lte(deck.updatedAt, at)))
      .returning({ id: deck.id }),
    // Delete the cards only if the statement above has just deleted the deck (deleted_at = at), and never move updated_at backwards.
    db
      .update(card)
      .set({
        deletedAt: sql`max(${card.updatedAt}, ${at})`,
        updatedAt: sql`max(${card.updatedAt}, ${at})`,
      })
      .where(
        and(
          eq(card.deckId, id),
          eq(card.userId, userId),
          isNull(card.deletedAt),
          sql`EXISTS (SELECT 1 FROM deck WHERE deck.id = ${id} AND deck.user_id = ${userId} AND deck.deleted_at = ${at})`,
        ),
      ),
  ] as const
}

/** Soft-deletes a card. Returns false if the card is not this user's, is already deleted, or was edited after the deletion time. */
export async function deleteCard(db: Db, userId: string, id: string, at: number): Promise<boolean> {
  const rows = await deleteCardQuery(db, userId, id, at)
  return rows.length > 0
}

function deleteCardQuery(db: Db, userId: string, id: string, at: number) {
  return db
    .update(card)
    .set({ deletedAt: at, updatedAt: at })
    .where(and(eq(card.id, id), eq(card.userId, userId), isNull(card.deletedAt), lte(card.updatedAt, at)))
    .returning({ id: card.id })
}

/**
 * Many deletions in one batch() (one D1 query, so the Free plan does not hit 50 queries per request).
 * Returns the refused ids, like deleteDeck/deleteCard.
 */
export async function applyDeletions(
  db: Db,
  userId: string,
  deletions: { kind: 'deck' | 'card'; id: string; deletedAt: number }[],
): Promise<string[]> {
  const queries: BatchItem<'sqlite'>[] = []
  const owners: (string | null)[] = []
  for (const d of deletions) {
    if (d.kind === 'deck') {
      queries.push(...deleteDeckQueries(db, userId, d.id, d.deletedAt))
      owners.push(d.id, null)
    } else {
      queries.push(deleteCardQuery(db, userId, d.id, d.deletedAt))
      owners.push(d.id)
    }
  }
  if (queries.length === 0) return []
  const results = (await db.batch(queries as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown[]
  return owners.flatMap((id, i) => (id !== null && (results[i] as unknown[]).length === 0 ? [id] : []))
}

function isConstraintError(error: unknown, pattern: RegExp): boolean {
  for (let e: unknown = error, depth = 0; e && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    if (e instanceof Error && pattern.test(e.message)) return true
  }
  return false
}

const FOREIGN_KEY = /FOREIGN KEY constraint failed/i
const UNIQUE = /UNIQUE constraint failed|SQLITE_CONSTRAINT_PRIMARYKEY/i

async function retryOnForeignKey<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write()
  } catch (error) {
    if (!isConstraintError(error, FOREIGN_KEY)) throw error
    return write()
  }
}

/** When an id appears several times in one batch, the last copy is kept, so each id has exactly one result. */
function lastById<T>(rows: T[], key: (row: T) => string): T[] {
  return [...new Map(rows.map((r) => [key(r), r])).values()]
}

/**
 * The ids in the list that belong to userId and are not deleted.
 * This check runs before the write, so it can be stale if a deck or card is hard-deleted in between. The foreign key
 * then still blocks cross-user data; retryOnForeignKey checks once more so that the row ends up in rejected.
 */
async function ownedIds(db: Db, table: typeof deck | typeof card, userId: string, ids: string[]): Promise<Set<string>> {
  const unique = [...new Set(ids)]
  const owned = new Set<string>()
  for (let i = 0; i < unique.length; i += MAX_PARAMS) {
    const found = await db
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.userId, userId), isNull(table.deletedAt), inArray(table.id, unique.slice(i, i + MAX_PARAMS))))
    for (const row of found) owned.add(row.id)
  }
  return owned
}

/** Runs all writes in one batch (all succeed or all fail). A statement that returns no row was refused. */
async function runWrites(
  db: Db,
  rows: { id: string }[],
  queries: BatchItem<'sqlite'>[],
): Promise<WriteResult> {
  if (queries.length === 0) return { written: [], rejected: [] }
  const results = (await db.batch(queries as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown[][]
  const written: string[] = []
  const rejected: string[] = []
  results.forEach((returned, i) => (returned.length > 0 ? written : rejected).push(rows[i]!.id))
  return { written, rejected }
}

/** Adds to rejected the rows filtered out before writing. */
function withRejected(result: WriteResult, all: { id: string }[]): WriteResult {
  const done = new Set([...result.written, ...result.rejected])
  return { written: result.written, rejected: [...result.rejected, ...all.filter((r) => !done.has(r.id)).map((r) => r.id)] }
}

export type BatchOutcome =
  | { status: 'recorded'; xp: number }
  | { status: 'duplicate'; xp: number; recordedReviewIds: string[] }
  /** The batch id already belongs to someone else. */
  | { status: 'conflict' }

/**
 * Writes a review batch. In one batch(): review_batch first, then card_state and daily_stat.
 * Resending the same id does not add XP twice. Reviews of cards that are not this user's (or are deleted) are skipped.
 * The time and local day checks are in the route.
 */
export async function recordReviewBatch(db: Db, userId: string, batch: ReviewBatch, now: number): Promise<BatchOutcome> {
  const existing = await storedBatch(db, batch.id)
  if (existing) return duplicateOrConflict(db, userId, existing, batch.localDay)

  try {
    await retryOnForeignKey(() => writeReviewBatch(db, userId, batch, now))
  } catch (error) {
    // Two tabs send the same batch at almost the same time: the second one hits the primary key and the whole batch is aborted.
    if (!isConstraintError(error, UNIQUE)) throw error
    const stored = await storedBatch(db, batch.id)
    if (!stored) throw error
    return duplicateOrConflict(db, userId, stored, batch.localDay)
  }
  return { status: 'recorded', xp: await dayXp(db, userId, batch.localDay) }
}

/** Checks the cards, then writes the batch. Rerun from the start on a foreign key error, so a card that just disappeared is removed from the batch. */
async function writeReviewBatch(db: Db, userId: string, batch: ReviewBatch, now: number): Promise<void> {
  const owned = await ownedIds(db, card, userId, batch.reviews.map((r) => r.cardId))
  const reviews = batch.reviews.filter((r) => owned.has(r.cardId))
  const scheduledCards = new Set(reviews.filter((r) => r.scheduled).map((r) => r.cardId))
  // Free practice does not change the schedule, so states are accepted only for cards with a scheduled review in the batch.
  const states = lastById(batch.states, (s) => s.cardId).filter((s) => scheduledCards.has(s.cardId))
  const n = reviews.length
  const firstXp = addXp(0, n)

  const queries: BatchItem<'sqlite'>[] = [
    db.insert(reviewBatch).values({
      id: batch.id,
      userId,
      localDay: batch.localDay,
      reviewCount: n,
      reviews: JSON.stringify(reviews),
      createdAt: now,
    }),
    ...states.map((s) => upsertCardStateQuery(db, userId, { ...s, updatedAt: now })),
  ]
  if (n > 0) {
    queries.push(
      db
        .insert(dailyStat)
        .values({ userId, localDay: batch.localDay, xp: firstXp, reviewCount: n })
        .onConflictDoUpdate({
          target: [dailyStat.userId, dailyStat.localDay],
          set: {
            // A batch is at most 50 reviews = 500 XP, so adding the capped amount and capping again is still correct.
            xp: sql`min(${MAX_DAILY_XP}, ${dailyStat.xp} + ${firstXp})`,
            reviewCount: sql`${dailyStat.reviewCount} + ${n}`,
          },
        }),
    )
  }

  await db.batch(queries as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])
}

async function storedBatch(db: Db, id: string) {
  const [row] = await db
    .select({ userId: reviewBatch.userId, reviews: reviewBatch.reviews })
    .from(reviewBatch)
    .where(eq(reviewBatch.id, id))
  return row
}

async function duplicateOrConflict(
  db: Db,
  userId: string,
  stored: { userId: string; reviews: string },
  localDay: string,
): Promise<BatchOutcome> {
  if (stored.userId !== userId) return { status: 'conflict' }
  const recordedReviewIds = (JSON.parse(stored.reviews) as { id: string }[]).map((r) => r.id)
  return { status: 'duplicate', xp: await dayXp(db, userId, localDay), recordedReviewIds }
}

async function dayXp(db: Db, userId: string, localDay: string): Promise<number> {
  const [row] = await db
    .select({ xp: dailyStat.xp })
    .from(dailyStat)
    .where(and(eq(dailyStat.userId, userId), eq(dailyStat.localDay, localDay)))
  return row?.xp ?? 0
}

/** Days with reviews, newest first. 400 days is enough for a streak of more than a year. */
export async function listDailyStats(db: Db, userId: string, limit = 400) {
  return db
    .select({ localDay: dailyStat.localDay, xp: dailyStat.xp, reviewCount: dailyStat.reviewCount })
    .from(dailyStat)
    .where(and(eq(dailyStat.userId, userId), gt(dailyStat.reviewCount, 0)))
    .orderBy(desc(dailyStat.localDay))
    .limit(limit)
}

export async function setTimezone(db: Db, userId: string, timezone: string): Promise<void> {
  await db.update(user).set({ timezone }).where(eq(user.id, userId))
}
