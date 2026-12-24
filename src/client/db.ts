import Dexie, { type Table } from 'dexie'
import type { Backup, BackupData, Review } from '../shared/backup'
import {
  cardInputSchema,
  cardSourceSchema,
  deckNameSchema,
  keepSource,
  newId,
  withText,
  type Card,
  type CardInput,
  type CardSource,
  type Deck,
} from '../shared/cards'
import { cardKey } from '../shared/import'
import { isSupersededBy, type ReversedEntry, type ReviewEntry } from '../shared/journal'
import { dropFailed, dropPending, dropPendingAnswers, forgetPendingPractice, keepPending, readPending } from './journal'
import { practiceProgressSchema, type PracticeProgress } from '../shared/practice'
import type { QuestionMode } from '../shared/question'
import { schedule, type CardState, type RatingName } from '../shared/schedule'
import { localDay, MAX_BATCH_REVIEWS, SEND_BATCH_AT, withoutDeck, type SyncCardState, type SyncReview } from '../shared/sync'

/**
 * A deck or card changed on this device and not yet sent to the server. One row per id; rev changes on every edit.
 * cardState (id is cardId) is only used when restoring a backup; a normal review sends its state with the review batch.
 */
export interface Change {
  key: string
  kind: 'deck' | 'card' | 'cardState'
  id: string
  rev: number
  /** Set means deleted on this device at this time. */
  deletedAt?: number
}

/**
 * A review batch waiting to be sent. "open" still takes reviews; once "sealed" its content never
 * changes, so resending the same id is always the same batch.
 */
export interface OutboxBatch {
  id: string
  localDay: string
  reviews: SyncReview[]
  states: SyncCardState[]
  status: 'open' | 'sealed'
  createdAt: number
  /** The tab that opened the batch. A tab only adds to its own batch, so its in-memory copy matches IndexedDB. */
  tab?: string
}

export interface Meta {
  key: string
  value: unknown
}

/** A review with the id of the batch that took it. No batchId: not yet (or never) sent to the server. */
export type LoggedReview = Review & { batchId?: string }

class AppDb extends Dexie {
  decks!: Table<Deck, string>
  cards!: Table<Card, string>
  cardStates!: Table<CardState, string>
  /** One row per answer, removed only with its card or deck or on sign-out; used to send results to the server. */
  reviews!: Table<LoggedReview, string>
  changes!: Table<Change, string>
  outbox!: Table<OutboxBatch, string>
  meta!: Table<Meta, string>

  constructor() {
    super('flashcards')
    this.version(1).stores({
      decks: 'id, createdAt',
      cards: 'id, deckId',
      cardStates: 'cardId, deckId',
      reviews: 'id, cardId, deckId, reviewedAt',
    })
    // Version 2: sync with the account.
    this.version(2).stores({
      changes: 'key',
      outbox: 'id, status',
      meta: 'key',
    })
  }
}

export const db = new AppDb()

/** Email of the account that owns the data on this device. Absent: guest data, not sent anywhere. */
export const OWNER_KEY = 'owner'

let rev = 0
/** Records a deck or card that needs sending. Call inside a transaction that includes `changes`. */
async function markChanged(kind: Change['kind'], id: string, deletedAt?: number): Promise<void> {
  await db.changes.put({ key: `${kind}:${id}`, kind, id, rev: Date.now() * 1000 + (rev++ % 1000), deletedAt })
}

/**
 * Time of an edit or delete of a row. The server only accepts a version newer than its own, so this is always later
 * than the previous edit, even if this device's clock is behind the one that made it.
 */
function editTime(row: { updatedAt: number } | undefined): number {
  return Math.max(Date.now(), (row?.updatedAt ?? 0) + 1)
}

type Listener = (reason: 'change' | 'batch') => void
const listeners = new Set<Listener>()
/** Notifies the syncer of local changes. Returns the unsubscribe function. */
export function onLocalChange(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
function notify(reason: 'change' | 'batch') {
  for (const l of listeners) l(reason)
}

/** Id of this tab (a new one on every page load). */
const TAB = newId()
/** "open" batches already sent when the tab went away. They take no more reviews: the server ignores a resent id. */
const sentOpenBatches = new Set<string>()
/** In-memory copy of this tab's "open" batch, so it can be sent when the tab goes away without waiting for IndexedDB. */
let openBatchCopy: OutboxBatch | undefined

export function takeOpenBatchForUnload(): OutboxBatch | undefined {
  const batch = openBatchCopy
  if (!batch || batch.reviews.length === 0) return undefined
  sentOpenBatches.add(batch.id)
  openBatchCopy = undefined
  return batch
}

/** Clears the in-memory open batch state (call when wiping local data so nothing goes to another account). */
export function resetOpenBatchState(): void {
  openBatchCopy = undefined
  sentOpenBatches.clear()
}

/**
 * Seals "open" batches so they can be sent. "tab": only this tab's (review session over). "all": also those of other
 * tabs or earlier page loads (at startup, before sign-out). Other tabs then open a new batch as the old one is sealed.
 */
export async function sealOpenBatches(scope: 'tab' | 'all'): Promise<void> {
  await db.transaction('rw', db.outbox, async () => {
    await db.outbox
      .where({ status: 'open' })
      .filter((b) => scope === 'all' || b.tab === TAB)
      .modify({ status: 'sealed' })
  })
  openBatchCopy = undefined
}

/** Adds a review to this tab's "open" batch. Call inside recordReview's transaction. Returns the updated batch. */
async function addToBatch(review: SyncReview, state: CardState | undefined): Promise<OutboxBatch> {
  const day = localDay(review.reviewedAt)
  let open = await db.outbox
    .where({ status: 'open' })
    .filter((b) => b.tab === TAB)
    .first()
  if (open && (open.localDay !== day || open.reviews.length >= MAX_BATCH_REVIEWS || sentOpenBatches.has(open.id))) {
    await db.outbox.update(open.id, { status: 'sealed' })
    open = undefined
  }
  const batch: OutboxBatch = open ?? {
    id: newId(),
    localDay: day,
    reviews: [],
    states: [],
    status: 'open',
    createdAt: Date.now(),
    tab: TAB,
  }
  batch.reviews.push(review)
  if (state) {
    batch.states = [...batch.states.filter((s) => s.cardId !== state.cardId), withoutDeck(state)]
  }
  if (batch.reviews.length >= SEND_BATCH_AT) batch.status = 'sealed'
  await db.outbox.put(batch)
  await db.reviews.update(review.id, { batchId: batch.id })
  return batch
}

/**
 * Creates a deck, with its cards if any, all or nothing. Every id is new: the server refuses an id that belongs to
 * another user, so a deck that came from elsewhere must not bring its own.
 */
export async function createDeck(name: string, inputs: CardInput[] = []): Promise<string> {
  // Ask the browser not to evict data when space is low. The app still works if refused.
  void navigator.storage?.persist?.().catch(() => false)
  const now = Date.now()
  const id = newId()
  // Add the index to createdAt to keep the order.
  const cards: Card[] = inputs.map((input, i) => ({
    ...cardInputSchema.parse(input),
    id: newId(),
    deckId: id,
    createdAt: now + i,
    updatedAt: now,
  }))
  await db.transaction('rw', db.decks, db.cards, db.changes, async () => {
    await db.decks.add({ id, name: deckNameSchema.parse(name), createdAt: now, updatedAt: now })
    await markChanged('deck', id)
    await db.cards.bulkAdd(cards)
    for (const card of cards) await markChanged('card', card.id)
  })
  notify('change')
  return id
}

export async function renameDeck(id: string, name: string): Promise<void> {
  await db.transaction('rw', db.decks, db.changes, async () => {
    const deck = await db.decks.get(id)
    if (!deck) return
    await db.decks.update(id, { name: deckNameSchema.parse(name), updatedAt: editTime(deck) })
    await markChanged('deck', id)
  })
  notify('change')
}

export async function deleteDeck(id: string): Promise<void> {
  await db.transaction('rw', [db.decks, db.cards, db.cardStates, db.reviews, db.changes], async () => {
    const at = editTime(await db.decks.get(id))
    const cardIds = await db.cards.where({ deckId: id }).primaryKeys()
    await db.cards.where({ deckId: id }).delete()
    await db.cardStates.where({ deckId: id }).delete()
    await db.reviews.where({ deckId: id }).delete()
    await db.decks.delete(id)
    // The server deletes cards with the deck, so no per-card delete is sent; drop unsent card changes.
    await db.changes.bulkDelete(cardIds.flatMap((c) => [`card:${c}`, `cardState:${c}`]))
    await markChanged('deck', id, at)
  })
  notify('change')
}

const newCardSchema = cardInputSchema.extend(cardSourceSchema.shape)

/** Returns the number of cards added. Skips cards that duplicate one already in the deck. */
export async function addCards(deckId: string, inputs: (CardInput & CardSource)[]): Promise<number> {
  const added = await db.transaction('rw', db.decks, db.cards, db.changes, async () => {
    if (!(await db.decks.get(deckId))) throw new Error('Deck not found')
    const seen = new Set((await db.cards.where({ deckId }).toArray()).map(cardKey))
    const now = Date.now()
    const cards: Card[] = []
    for (const input of inputs) {
      const card = newCardSchema.parse(input)
      if (seen.has(cardKey(card))) continue
      seen.add(cardKey(card))
      // Add the index to createdAt to keep the order when many cards are added at once.
      cards.push({ ...card, id: newId(), deckId, createdAt: now + cards.length, updatedAt: now })
    }
    await db.cards.bulkAdd(cards)
    for (const card of cards) await markChanged('card', card.id)
    return cards.length
  })
  if (added > 0) notify('change')
  return added
}

export async function updateCard(id: string, input: CardInput): Promise<void> {
  await db.transaction('rw', db.cards, db.changes, async () => {
    const card = await db.cards.get(id)
    if (!card) return
    await db.cards.put({ ...withText(card, cardInputSchema.parse(input)), updatedAt: editTime(card) })
    await markChanged('card', id)
  })
  notify('change')
}

export async function deleteCard(id: string): Promise<void> {
  await db.transaction('rw', [db.cards, db.cardStates, db.reviews, db.changes], async () => {
    const at = editTime(await db.cards.get(id))
    await db.cardStates.delete(id)
    await db.reviews.where({ cardId: id }).delete()
    await db.cards.delete(id)
    await db.changes.delete(`cardState:${id}`)
    await markChanged('card', id, at)
  })
  notify('change')
}

export async function loadDeckCards(deckId: string) {
  const [cards, states] = await Promise.all([
    db.cards.where({ deckId }).sortBy('createdAt'),
    db.cardStates.where({ deckId }).toArray(),
  ])
  return { cards, states: new Map(states.map((s) => [s.cardId, s])) }
}

const practiceKey = (deckId: string) => `practice:${deckId}`

/** A deck's unfinished practice session, not validated. A read error counts as none. */
export async function readPracticeProgress(deckId: string): Promise<unknown> {
  try {
    return (await db.meta.get(practiceKey(deckId)))?.value
  } catch {
    return undefined
  }
}

/** Saves or deletes (null) the unfinished practice session. A write error only loses resuming, never stops reviewing. */
export async function savePracticeProgress(deckId: string, progress: PracticeProgress | null): Promise<void> {
  // A dropped session must not come back when an unfinished answer is replayed.
  if (!progress) forgetPendingPractice(deckId)
  try {
    if (progress) await db.meta.put({ key: practiceKey(deckId), value: progress })
    else await db.meta.delete(practiceKey(deckId))
  } catch {
    // Ignore.
  }
}

/**
 * Changes the swap-sides choice of the saved session. Edits only this field on the latest IndexedDB copy, so that
 * progress a review has just written is not overwritten (the copy in React may not be updated yet).
 */
export async function setPracticeReversed(deckId: string, reversed: boolean): Promise<void> {
  const entry: ReversedEntry = { v: 1, kind: 'reversed', id: newId(), recordedAt: Date.now(), deckId, reversed }
  keepPending(entry)
  try {
    await writeReversed(entry, false)
    dropPending(entry)
  } catch {
    // Only remembering the choice on resume is lost.
    dropFailed(entry)
  }
}

async function writeReversed({ deckId, reversed, recordedAt }: ReversedEntry, replaying: boolean): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    const current: unknown = (await db.meta.get(practiceKey(deckId)))?.value
    if (replaying && isSupersededBy(current, recordedAt)) return
    const saved = practiceProgressSchema.safeParse(current)
    if (saved.success) await db.meta.put({ key: practiceKey(deckId), value: { ...saved.data, reversed } })
  })
}

/**
 * Writes one review. Practice (scheduled = false) never touches the schedule.
 * practice: practice progress after this answer, same transaction so a reload does not ask (and give XP for) it again.
 * null deletes it (session over).
 */
export async function recordReview(
  card: Card,
  rating: RatingName,
  mode: QuestionMode,
  scheduled: boolean,
  reviewedAt: number,
  practice?: PracticeProgress | null,
): Promise<CardState | undefined> {
  const entry: ReviewEntry = {
    v: 1,
    kind: 'review',
    recordedAt: Date.now(),
    review: { id: newId(), cardId: card.id, deckId: card.deckId, rating, mode, scheduled, reviewedAt },
    practice,
  }
  // Before any await: the page may close before IndexedDB commits.
  keepPending(entry)
  try {
    const next = await writeReview(entry, false)
    dropPending(entry)
    // An older answer for this card that is still waiting (its replay failed) has been answered again.
    dropPendingAnswers(card.id, entry.recordedAt, scheduled)
    return next
  } catch (error) {
    dropFailed(entry)
    throw error
  }
}

let replay: Promise<void> | undefined
/**
 * Applies the writes that an earlier page did not finish. Runs once per page load, or again on the next call if
 * something failed. Never rejects, so it cannot block reviewing.
 */
export function replayPendingWrites(): Promise<void> {
  replay ??= (async () => {
    let failed = false
    for (const entry of readPending()) {
      try {
        if (entry.kind === 'review') await writeReview(entry, true)
        else await writeReversed(entry, true)
        dropPending(entry)
      } catch {
        failed = true
      }
    }
    if (failed) replay = undefined
  })()
  return replay
}

async function writeReview({ review, practice, recordedAt }: ReviewEntry, replaying: boolean): Promise<CardState | undefined> {
  const { cardId, deckId, rating, scheduled, reviewedAt } = review
  let batch: OutboxBatch | undefined
  const result = await db.transaction('rw', [db.cards, db.cardStates, db.reviews, db.outbox, db.meta], async () => {
    // Already written: the page closed after the commit, or another tab replayed it first.
    if (await db.reviews.get(review.id)) return scheduled ? db.cardStates.get(cardId) : undefined
    const card = await db.cards.get(cardId)
    // A replay for a card that is gone (deleted, or signed out meanwhile) must leave nothing behind.
    if (!card && replaying) return undefined
    if (practice !== undefined) {
      const newer = replaying && isSupersededBy((await db.meta.get(practiceKey(deckId)))?.value, recordedAt)
      if (!newer) {
        if (practice) await db.meta.put({ key: practiceKey(deckId), value: practice })
        else await db.meta.delete(practiceKey(deckId))
      }
    }
    // The card may have just been deleted in another tab.
    if (!card) return undefined
    await db.reviews.add(review)
    const state = scheduled ? await db.cardStates.get(cardId) : undefined
    // A replayed answer must not move a schedule that a later review has already set.
    const outdated = replaying && (state?.lastReview ?? 0) > reviewedAt
    const next = scheduled && !outdated ? schedule(card, state, rating, reviewedAt) : undefined
    if (next) await db.cardStates.put(next)
    // Guests are not batched; at first sign-in the recent reviews are batched once.
    if (await db.meta.get(OWNER_KEY)) {
      batch = await addToBatch(withoutDeck(review), next)
    }
    return next
  })
  // Update the copy only after the transaction has committed and if the batch was not sent when the tab went away.
  if (batch) {
    openBatchCopy = batch.status === 'open' && !sentOpenBatches.has(batch.id) ? structuredClone(batch) : undefined
    if (batch.status === 'sealed') notify('batch')
  }
  return result
}

export async function exportData(): Promise<BackupData> {
  return db.transaction('r', db.decks, db.cards, db.cardStates, db.reviews, async () => {
    const [decks, cards, cardStates, allReviews] = await Promise.all([
      db.decks.toArray(),
      db.cards.toArray(),
      db.cardStates.toArray(),
      db.reviews.toArray(),
    ])
    const deckOfCard = new Map(cards.map((c) => [c.id, c.deckId]))
    const reviews = allReviews.filter((r) => deckOfCard.get(r.cardId) === r.deckId)
    return { decks, cards, cardStates, reviews }
  })
}

/** Merges a backup into the current data: adds what is missing, keeps the newer version, deletes nothing. */
export async function restoreData(backup: Backup): Promise<void> {
  void navigator.storage?.persist?.().catch(() => false)
  await db.transaction('rw', [db.decks, db.cards, db.cardStates, db.reviews, db.changes, db.meta], async () => {
    const edited = (row: { updatedAt: number }) => row.updatedAt
    const signedIn = (await db.meta.get(OWNER_KEY)) !== undefined
    const backupDecks = signedIn ? await reviveMissing(db.decks, backup.decks) : backup.decks
    const currentCards = await db.cards.bulkGet(backup.cards.map((c) => c.id))
    const cardsWithSource = backup.cards.map((c, i) => keepSource(c, currentCards[i]))
    const backupCards = signedIn ? await reviveMissing(db.cards, cardsWithSource) : cardsWithSource
    const decks = await putNewer(db.decks, backupDecks, (d) => d.id, edited)
    const cards = await putNewer(db.cards, backupCards, (c) => c.id, edited)
    const states = await putNewer(db.cardStates, backup.cardStates, (s) => s.cardId, (s) => s.lastReview ?? 0)
    // Reviews already on this device keep their batchId so they are not sent again.
    const incoming = [...new Map(backup.reviews.map((r) => [r.id, r])).values()]
    const current = await db.reviews.bulkGet(incoming.map((r) => r.id))
    await db.reviews.bulkPut(incoming.filter((_, i) => current[i] === undefined))
    for (const d of decks) await markChanged('deck', d.id)
    for (const c of cards) await markChanged('card', c.id)
    for (const s of states) await markChanged('cardState', s.cardId)
  })
  notify('change')
}

/**
 * A deck or card no longer on this device was usually deleted, and the server only restores it if the sent version
 * is newer than the delete, so give it a new edit time. Only when signed in: a guest device does not know what the
 * account holds, and a new time could let an old backup overwrite a newer server version at first sign-in.
 */
async function reviveMissing<T extends { id: string; updatedAt: number }>(table: Table<T, string>, rows: T[]): Promise<T[]> {
  const current = await table.bulkGet(rows.map((r) => r.id))
  return rows.map((r, i) => (current[i] === undefined ? { ...r, updatedAt: editTime(r) } : r))
}

/** Writes the rows newer than the current ones. Returns the rows written. */
async function putNewer<T>(
  table: Table<T, string>,
  rows: T[],
  key: (row: T) => string,
  changedAt: (row: T) => number,
): Promise<T[]> {
  const current = await table.bulkGet(rows.map(key))
  const newer = rows.filter((row, i) => {
    const mine = current[i]
    return mine === undefined || changedAt(row) > changedAt(mine)
  })
  await table.bulkPut(newer)
  return newer
}
