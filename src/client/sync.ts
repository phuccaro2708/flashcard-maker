import { apiErrorSchema } from '../shared/api'
import {
  CLIENT_BATCH_MAX_AGE_MS,
  localDay,
  MAX_BATCH_REVIEWS,
  MAX_REVIEW_AGE_MS,
  MAX_PUSH_ROWS,
  batchResultSchema,
  pushResultSchema,
  type DayStat,
  sameRow,
  snapshotSchema,
  syncCardStateSchema,
  withoutDeck,
  type Deletion,
  type PushBody,
  type SyncCardState,
} from '../shared/sync'
import { fetchAccount } from './auth'
import { clearPending, readPending } from './journal'
import {
  db,
  OWNER_KEY,
  onLocalChange,
  replayPendingWrites,
  resetOpenBatchState,
  sealOpenBatches,
  takeOpenBatchForUnload,
  type Change,
  type OutboxBatch,
} from './db'
import { newId } from '../shared/cards'

// Sync with the account. Dexie is the copy on this device: the UI still reads Dexie.
// When signed in: changes and review batches are sent; opening the app or returning to the tab pulls the server copy over it.
// The order is always: push decks/cards → send review batches (card_state needs the card to exist) → pull.

const DAYS_KEY = 'days'

export type SyncStatus = 'guest' | 'synced' | 'offline' | 'forbidden' | 'accountMismatch'

export interface SyncOptions {
  /** Seal "open" batches to send them too: this tab's (review session over) or every tab's (before sign-out). */
  seal?: 'tab' | 'all'
  /** Pull the server copy after sending. On by default. */
  pull?: boolean
}

class SyncStop extends Error {}

let reviewing = 0
/** No pull while reviewing, because the review screen keeps its own question list. */
export function setReviewing(active: boolean) {
  reviewing = Math.max(0, reviewing + (active ? 1 : -1))
}

let running: Promise<SyncStatus> | null = null
/** The next run, shared by all calls that arrive while one is running. */
let queued: Promise<SyncStatus> | null = null
let again: SyncOptions | null = null

/** Runs a sync; if one is running, runs exactly one more right after it, however many times it is called. */
export function syncNow(options: SyncOptions = {}): Promise<SyncStatus> {
  if (running) {
    const seal = again?.seal === 'all' || options.seal === 'all' ? 'all' : (again?.seal ?? options.seal)
    again = { seal, pull: (again?.pull ?? false) || (options.pull ?? true) }
    const next = () => {
      const options = again ?? {}
      queued = null
      again = null
      return syncNow(options)
    }
    // The next run must happen even if the current one fails.
    queued ??= running.then(next, next)
    return queued
  }
  running = runSync(options).finally(() => {
    running = null
  })
  return running
}

async function runSync({ seal, pull = true }: SyncOptions): Promise<SyncStatus> {
  const account = await fetchAccount()
  if (account.status === 'signedOut' || account.status === 'notConfigured') return 'guest'
  if (account.status === 'forbidden') return 'forbidden'
  if (account.status === 'unknown') return 'offline'
  const email = account.me.email

  try {
    const owner = (await db.meta.get(OWNER_KEY))?.value
    if (owner !== email) {
      // Someone else's data never goes into this account.
      if (owner) {
        await replayPendingWrites()
        if ((await pendingCount()) > 0) return 'accountMismatch'
        await clearLocalData()
      }
      await firstUpload(email)
      void sendTimezone()
    }
    await pushChanges()
    if (seal) await sealOpenBatches(seal)
    await sendOutbox()
    if (pull && reviewing === 0 && (await db.outbox.where({ status: 'sealed' }).count()) === 0) await pullSnapshot()
    return 'synced'
  } catch (error) {
    if (error instanceof SyncStop) return 'offline'
    throw error
  }
}

async function post(path: string, body: unknown, method = 'POST'): Promise<Response> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    throw new SyncStop()
  }
  // Session lost, rate limited, timed out or server error: stop and keep the queue to retry later.
  if ([401, 403, 408, 429].includes(res.status) || res.status >= 500) throw new SyncStop()
  return res
}

async function push(body: PushBody): Promise<void> {
  const res = await post('/sync/push', body)
  if (!res.ok) throw new SyncStop()
  pushResultSchema.parse(await res.json())
}

/**
 * First sign-in on this device: push all guest data, at most 200 rows of each kind per request.
 * Resending creates no duplicates (the device makes the UUIDs). Reviews from the last 6 days become batches for XP;
 * older reviews remain only in backup files.
 */
async function firstUpload(email: string): Promise<void> {
  // Read this before the data: a row edited after this point has another rev, so it stays queued for sending.
  const before = await db.changes.toArray()
  const [decks, cards, states] = await Promise.all([db.decks.toArray(), db.cards.toArray(), db.cardStates.toArray()])
  for (let i = 0; i < decks.length; i += MAX_PUSH_ROWS) await push({ decks: decks.slice(i, i + MAX_PUSH_ROWS) })
  for (let i = 0; i < cards.length; i += MAX_PUSH_ROWS) {
    const slice = cards.slice(i, i + MAX_PUSH_ROWS).map(({ id, deckId, front, back, createdAt, updatedAt }) => ({
      id,
      deckId,
      front,
      back,
      createdAt,
      updatedAt,
    }))
    await push({ cards: slice })
  }
  const validCardStates = validStates(states)
  for (let i = 0; i < validCardStates.length; i += MAX_PUSH_ROWS) {
    await push({ cardStates: validCardStates.slice(i, i + MAX_PUSH_ROWS) })
  }

  await queueInitialReviewBatches(email, before)
}

/** Groups the guest's reviews of the last 6 days into batches for XP, then records the owning account. */
async function queueInitialReviewBatches(email: string, before: Change[]): Promise<void> {
  await db.transaction('rw', [db.reviews, db.cardStates, db.outbox, db.changes, db.meta], async () => {
    const since = Date.now() - CLIENT_BATCH_MAX_AGE_MS
    const recent = (await db.reviews.where('reviewedAt').aboveOrEqual(since).sortBy('reviewedAt')).filter((r) => !r.batchId)
    const byDay = new Map<string, typeof recent>()
    for (const r of recent) {
      const day = localDay(r.reviewedAt)
      byDay.set(day, [...(byDay.get(day) ?? []), r])
    }
    for (const [day, reviews] of byDay) {
      for (let i = 0; i < reviews.length; i += MAX_BATCH_REVIEWS) {
        const chunk = reviews.slice(i, i + MAX_BATCH_REVIEWS)
        const cardIds = [...new Set(chunk.map((r) => r.cardId))]
        const current = (await db.cardStates.bulkGet(cardIds)).filter((s) => s !== undefined)
        const batch: OutboxBatch = {
          id: newId(),
          localDay: day,
          reviews: chunk.map(({ id, cardId, rating, mode, scheduled, reviewedAt }) => ({
            id,
            cardId,
            rating,
            mode,
            scheduled,
            reviewedAt,
          })),
          // A card may have been reviewed during the upload; the server ignores a state that is not newer.
          states: validStates(current),
          status: 'sealed',
          createdAt: Date.now(),
        }
        await db.outbox.put(batch)
        await db.reviews.bulkUpdate(chunk.map((r) => ({ key: r.id, changes: { batchId: batch.id } })))
      }
    }
    // Decks, cards and states were just pushed. Deletes stay queued: an earlier upload may have stopped half way
    // and left that row on the server.
    await forgetSent(before.filter((c) => c.deletedAt === undefined))
    await db.meta.put({ key: OWNER_KEY, value: email })
  })
}

/** A backup file allows larger numbers than the server accepts; drop those first so one row cannot fail a request. */
function validStates(rows: (SyncCardState & { deckId?: string })[]): SyncCardState[] {
  return rows.map(withoutDeck).filter((s) => syncCardStateSchema.safeParse(s).success)
}

/** Pushes edited or deleted decks and cards, and restored review states. Changes made while sending stay for next time. */
async function pushChanges(): Promise<void> {
  // Decks, then cards, then review states: the server rejects a row pointing to a missing deck or card. Deletes last.
  const rank = { deck: 0, card: 1, cardState: 2 }
  const order = (c: Change) => (c.deletedAt !== undefined ? 3 : rank[c.kind])
  const changes = (await db.changes.toArray()).sort((a, b) => order(a) - order(b))
  for (let i = 0; i < changes.length; i += MAX_PUSH_ROWS) {
    const slice = changes.slice(i, i + MAX_PUSH_ROWS)
    const deletions: Deletion[] = slice.flatMap((c) =>
      c.deletedAt !== undefined && c.kind !== 'cardState' ? [{ kind: c.kind, id: c.id, deletedAt: c.deletedAt }] : [],
    )
    const deckIds = slice.filter((c) => c.kind === 'deck' && c.deletedAt === undefined).map((c) => c.id)
    const cardIds = slice.filter((c) => c.kind === 'card' && c.deletedAt === undefined).map((c) => c.id)
    const stateIds = slice.filter((c) => c.kind === 'cardState').map((c) => c.id)
    const decks = (await db.decks.bulkGet(deckIds)).filter((d) => d !== undefined)
    const cards = (await db.cards.bulkGet(cardIds))
      .filter((c) => c !== undefined)
      .map(({ id, deckId, front, back, createdAt, updatedAt }) => ({ id, deckId, front, back, createdAt, updatedAt }))
    const cardStates = validStates((await db.cardStates.bulkGet(stateIds)).filter((s) => s !== undefined))
    await push({ decks, cards, cardStates, deletions })
    await forgetSent(slice)
  }
}

/** Removes sent changes, unless they were edited again meanwhile (different rev). */
async function forgetSent(sent: Change[]): Promise<void> {
  await db.transaction('rw', db.changes, async () => {
    const now = await db.changes.bulkGet(sent.map((c) => c.key))
    await db.changes.bulkDelete(sent.filter((c, i) => now[i]?.rev === c.rev).map((c) => c.key))
  })
}

/** Sends sealed batches, oldest first. A refused batch (most 4xx) is dropped to avoid looping; see post() and sendBatch() for those kept and retried. */
async function sendOutbox(): Promise<void> {
  // Batches for missing reviews are queued while sending, so loop until none are left (with a limit).
  for (let round = 0; round < 5; round++) {
    const sealed = (await db.outbox.where({ status: 'sealed' }).toArray()).sort((a, b) => a.createdAt - b.createdAt)
    if (sealed.length === 0) return
    for (const batch of sealed) await sendBatch(batch)
  }
}

async function sendBatch(batch: OutboxBatch): Promise<void> {
  // The server rejects a whole batch for a too-old review; drop only those (1 minute of margin for clock skew).
  const oldest = Date.now() - MAX_REVIEW_AGE_MS + 60_000
  const reviews = batch.reviews.filter((r) => r.reviewedAt >= oldest)
  const states = validStates(batch.states)
  const res = reviews.length
    ? await post('/reviews', { id: batch.id, localDay: batch.localDay, reviews, states })
    : null
  let xp: number | undefined
  let count = 0
  let missing: OutboxBatch | undefined
  if (res?.ok) {
    const result = batchResultSchema.parse(await res.json())
    xp = result.xp
    count = result.status === 'recorded' ? reviews.length : 0
    // The server has the batch but lacks some reviews (the tab-close copy predates the last one): send a new batch.
    const recorded = new Set(result.recordedReviewIds ?? reviews.map((r) => r.id))
    const rest = reviews.filter((r) => !recorded.has(r.id))
    if (result.status === 'duplicate' && rest.length > 0) {
      missing = { ...batch, id: newId(), reviews: rest, status: 'sealed', createdAt: Date.now(), tab: undefined }
    }
    // If reviews over 7 days old were cut, the server skips that card's state: push it to keep its FSRS schedule.
    if (reviews.length < batch.reviews.length) {
      const keptScheduled = new Set(reviews.filter((r) => r.scheduled).map((r) => r.cardId))
      const droppedStates = states.filter((s) => !keptScheduled.has(s.cardId))
      if (droppedStates.length) await push({ cardStates: droppedStates })
    }
  } else {
    if (res) {
      const parsed = apiErrorSchema.safeParse(await res.json().catch(() => null))
      // Device clock over 5 minutes ahead of the server: keep the batch to retry once clocks agree, so XP is not lost.
      if (parsed.success && parsed.data.error === 'future_timestamp') throw new SyncStop()
      console.warn('A review batch was refused:', res.status, parsed.success ? parsed.data.error : '')
    }
    // If the batch cannot be sent, still push the review states so the next pull does not restore old schedules.
    if (states.length) await push({ cardStates: states })
  }
  await db.transaction('rw', db.outbox, db.meta, async () => {
    await recordDay(batch, xp, count)
    await db.outbox.delete(batch.id)
    if (missing) await db.outbox.put(missing)
  })
}

/** Daily figures stored on this device (from the latest pull), validated again. */
export async function storedDays(): Promise<DayStat[]> {
  const parsed = snapshotSchema.shape.days.safeParse((await db.meta.get(DAYS_KEY))?.value)
  return parsed.success ? parsed.data : []
}

/** Updates the day's XP as soon as the server takes a batch, without waiting for the next pull. */
async function recordDay(batch: OutboxBatch, xp: number | undefined, count: number): Promise<void> {
  if (xp === undefined) return
  const days = await storedDays()
  const day = days.find((d) => d.localDay === batch.localDay)
  const next = day
    ? days.map((d) => (d === day ? { ...d, xp: Math.max(d.xp, xp), reviewCount: d.reviewCount + count } : d))
    : [{ localDay: batch.localDay, xp, reviewCount: Math.max(count, xp > 0 ? 1 : 0) }, ...days]
  await db.meta.put({ key: DAYS_KEY, value: next })
}

/** Replaces local decks, cards and review states with the server's. Keeps the review log and unsent changes. */
async function pullSnapshot(): Promise<void> {
  let res: Response
  try {
    res = await fetch('/api/sync')
  } catch {
    throw new SyncStop()
  }
  if (!res.ok) throw new SyncStop()
  const snap = snapshotSchema.parse(await res.json())

  await db.transaction('rw', [db.decks, db.cards, db.cardStates, db.reviews, db.changes, db.outbox, db.meta], async () => {
    // New local changes may have appeared meanwhile; those rows keep the local version.
    const changes = await db.changes.toArray()
    const pending = new Set(changes.map((c) => c.key))
    const inBatch = new Set((await db.outbox.toArray()).flatMap((b) => b.reviews.map((r) => r.cardId)))
    await replace(db.decks, snap.decks, (d) => d.id, (id) => pending.has(`deck:${id}`))
    // A deck or card may have been deleted during the download: do not bring in orphan cards or review states.
    const deckIds = new Set(await db.decks.toCollection().primaryKeys())
    const cards = snap.cards.filter((c) => deckIds.has(c.deckId))
    await replace(db.cards, cards, (c) => c.id, (id) => pending.has(`card:${id}`))
    // Cards kept because they await sending also need a deck; the server rejects one whose deck was deleted elsewhere.
    const kept = (await db.cards.bulkGet(changes.filter((c) => c.kind === 'card').map((c) => c.id))).filter((c) => c !== undefined)
    await db.cards.bulkDelete(kept.filter((c) => !deckIds.has(c.deckId)).map((c) => c.id))
    const currentCards = await db.cards.toArray()
    const deckOfCard = new Map(currentCards.map((c) => [c.id, c.deckId]))
    const cardIds = new Set(deckOfCard.keys())
    const states = snap.cardStates.filter((s) => cardIds.has(s.cardId))
    await replace(
      db.cardStates,
      states,
      (s) => s.cardId,
      (id) => cardIds.has(id) && (pending.has(`card:${id}`) || pending.has(`cardState:${id}`) || inBatch.has(id)),
    )
    // Delete the review log of cards deleted on another device so backup files stay valid.
    const orphanReviews = (await db.reviews.toArray())
      .filter((r) => deckOfCard.get(r.cardId) !== r.deckId)
      .map((r) => r.id)
    if (orphanReviews.length) await db.reviews.bulkDelete(orphanReviews)
    await db.meta.put({ key: DAYS_KEY, value: snap.days })
  })
}

/** Writes only rows that differ: IndexedDB writes are slow in some browsers, and most pulls bring nothing new. */
async function replace<T extends object>(
  table: { toArray(): Promise<T[]>; bulkPut(rows: T[]): Promise<unknown>; bulkDelete(keys: string[]): Promise<void> },
  rows: T[],
  key: (row: T) => string,
  keepLocal: (id: string) => boolean,
): Promise<void> {
  const server = new Set(rows.map(key))
  const local = new Map((await table.toArray()).map((row) => [key(row), row]))
  await table.bulkDelete([...local.keys()].filter((id) => !server.has(id) && !keepLocal(id)))
  await table.bulkPut(rows.filter((r) => !keepLocal(key(r)) && !sameRow(r, local.get(key(r)))))
}

async function sendTimezone(): Promise<void> {
  try {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (timezone) await post('/me/timezone', { timezone }, 'PUT')
  } catch {
    // Not important: sent again at the next sign-in.
  }
}

/** Count of local changes or batches not yet sent, including reviews not yet written to IndexedDB. */
export async function pendingCount(): Promise<number> {
  return (await db.changes.count()) + (await db.outbox.count()) + readPending().length
}

/** Deletes all study data on this device (sign-out, or the device holds someone else's data). */
export async function clearLocalData(): Promise<void> {
  resetOpenBatchState()
  clearPending()
  await db.transaction('rw', [db.decks, db.cards, db.cardStates, db.reviews, db.changes, db.outbox, db.meta], async () => {
    await Promise.all([
      db.decks.clear(),
      db.cards.clear(),
      db.cardStates.clear(),
      db.reviews.clear(),
      db.changes.clear(),
      db.outbox.clear(),
      db.meta.clear(),
    ])
  })
}

/** The user confirms discarding the previous account's unsynced data on this device and syncing the new account. */
export async function confirmAccountSwitch(): Promise<SyncStatus> {
  await clearLocalData()
  return syncNow()
}

/**
 * Before sign-out: send everything, then return the sync status and the number of pending items.
 * Call clearLocalData only when pending === 0 so unsent data is not lost.
 */
export async function flushBeforeSignOut(): Promise<{ status: SyncStatus; pending: number }> {
  await replayPendingWrites()
  const status = await syncNow({ seal: 'all', pull: false })
  return { status, pending: await pendingCount() }
}

/** Tab goes to the background or closes: send the open batch with keepalive, without waiting for IndexedDB. */
function sendOnHide() {
  const batch = takeOpenBatchForUnload()
  if (batch) {
    void fetch('/api/reviews', {
      method: 'POST',
      keepalive: true,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: batch.id, localDay: batch.localDay, reviews: batch.reviews, states: batch.states }),
    }).catch(() => undefined)
    // Seal the batch locally; if the page dies before that commits, the next open resends it and the server ignores it.
    void sealOpenBatches('tab').catch(() => undefined)
  }
}

let started = false
/** Hooks sync into the page lifecycle. Call once when the app starts. */
export function startSync(onDone?: (status: SyncStatus) => void): void {
  if (started) return
  started = true
  const run = (options?: SyncOptions) =>
    void syncNow(options)
      .then((status) => {
        // Tells e2e tests that a sync has finished; no effect on the UI.
        document.documentElement.dataset.sync = status
        onDone?.(status)
      })
      .catch((error: unknown) => console.warn('Sync failed:', error instanceof Error ? error.name : error))

  let timer: ReturnType<typeof setTimeout> | undefined
  onLocalChange((reason) => {
    if (reason === 'batch') return run({ pull: false })
    // Combine consecutive changes (entering many cards) into one send.
    clearTimeout(timer)
    timer = setTimeout(() => run({ pull: false }), 1_000)
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') sendOnHide()
    else run()
  })
  window.addEventListener('pagehide', sendOnHide)
  // A batch left open by an earlier page load (maybe already sent with keepalive) takes no more reviews; seal and send.
  // Answers that the last page did not finish saving join a batch first, so they are sent too.
  void replayPendingWrites()
    .then(() => sealOpenBatches('all'))
    .catch(() => undefined)
    .then(() => run())
}
