import { env } from 'cloudflare:test'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { newId } from '../../shared/cards'
import {
  deleteCard,
  deleteDeck,
  listCardStates,
  listCards,
  listDecks,
  openDb,
  recordReviewBatch,
  upsertCardStates,
  upsertCards,
  upsertDecks,
  type CardStateRow,
} from './repo'
import { card, cardState, deck } from './schema'
import { createTestUser } from '../test/users'

const db = openDb(env.DB)
const T = 1_700_000_000_000

/** Two new users for each test, so tests do not depend on each other. A has one deck, one card and a review state. */
async function setup() {
  const a = await createTestUser()
  const b = await createTestUser()
  const aDeck = newId()
  const aCard = newId()
  const bDeck = newId()
  await upsertDecks(db, a, [{ id: aDeck, name: 'A deck', createdAt: T, updatedAt: T }])
  await upsertCards(db, a, [{ id: aCard, deckId: aDeck, front: 'A front', back: 'A back', createdAt: T, updatedAt: T }])
  await upsertCardStates(db, a, [state(aCard)])
  await upsertDecks(db, b, [{ id: bDeck, name: 'B deck', createdAt: T, updatedAt: T }])
  const snapshot = () => readRaw(aDeck, aCard, a)
  return { a, b, aDeck, aCard, bDeck, before: await snapshot(), snapshot }
}

function state(cardId: string, reps = 1): CardStateRow {
  return {
    cardId,
    due: T + 86_400_000,
    stability: 2.5,
    difficulty: 5,
    scheduledDays: 1,
    learningSteps: 0,
    reps,
    lapses: 0,
    state: 2,
    lastReview: T,
    fsrsVersion: 6,
    updatedAt: T,
  }
}

/** Drizzle errors wrap the D1 error in cause. */
function foreignKeyFailure(error: unknown): boolean {
  const messages = [error, (error as { cause?: unknown } | undefined)?.cause].map((e) =>
    e instanceof Error ? e.message : '',
  )
  return messages.some((m) => /FOREIGN KEY constraint failed/i.test(m))
}

async function readRaw(deckId: string, cardId: string, userId: string) {
  return {
    deck: await db.select().from(deck).where(eq(deck.id, deckId)),
    card: await db.select().from(card).where(eq(card.id, cardId)),
    states: await db.select().from(cardState).where(eq(cardState.cardId, cardId)),
    owner: userId,
  }
}

describe('owner checks: B cannot read or change A’s data', () => {
  it('stores and reads back A’s own data', async () => {
    const { a, aDeck, aCard, before } = await setup()
    expect((await listDecks(db, a)).map((d) => d.id)).toEqual([aDeck])
    expect((await listCards(db, a, aDeck)).map((c) => c.id)).toEqual([aCard])
    expect(await listCardStates(db, a)).toHaveLength(1)
    expect(before.deck[0]).toMatchObject({ userId: a, name: 'A deck', createdAt: T, deletedAt: null })
    expect(before.states[0]).toMatchObject({ userId: a, reps: 1, stability: 2.5, lastReview: T })
  })

  it('B lists nothing of A’s, even with A’s deck id', async () => {
    const { b, aDeck } = await setup()
    expect((await listDecks(db, b)).map((d) => d.name)).toEqual(['B deck'])
    expect(await listCards(db, b, aDeck)).toEqual([])
    expect(await listCardStates(db, b)).toEqual([])
  })

  it('B sending A’s deck id is rejected and A’s deck is unchanged', async () => {
    const { b, aDeck, before, snapshot } = await setup()
    const result = await upsertDecks(db, b, [
      { id: aDeck, name: 'hijacked', createdAt: T, updatedAt: T + 1, deletedAt: T + 1 },
    ])
    expect(result).toEqual({ written: [], rejected: [aDeck] })
    expect(await snapshot()).toEqual(before)
  })

  it('B sending A’s card id is rejected, even inside B’s own deck', async () => {
    const { b, aCard, bDeck, before, snapshot } = await setup()
    const ok = newId()
    const result = await upsertCards(db, b, [
      { id: aCard, deckId: bDeck, front: 'x', back: 'y', createdAt: T, updatedAt: T + 1 },
      { id: ok, deckId: bDeck, front: 'B front', back: 'B back', createdAt: T, updatedAt: T },
    ])
    expect(result).toEqual({ written: [ok], rejected: [aCard] })
    expect(await snapshot()).toEqual(before)
  })

  it('B cannot add a card to A’s deck, or move B’s card into it', async () => {
    const { b, aDeck, bDeck, before, snapshot } = await setup()
    const bCard = newId()
    await upsertCards(db, b, [{ id: bCard, deckId: bDeck, front: 'B', back: 'b', createdAt: T, updatedAt: T }])
    const fresh = newId()
    const result = await upsertCards(db, b, [
      { id: fresh, deckId: aDeck, front: 'x', back: 'y', createdAt: T, updatedAt: T },
      { id: bCard, deckId: aDeck, front: 'B', back: 'b', createdAt: T, updatedAt: T + 1 },
    ])
    expect(result).toEqual({ written: [], rejected: [fresh, bCard] })
    expect(await listCards(db, b, bDeck)).toHaveLength(1)
    expect(await db.select().from(card).where(eq(card.id, fresh))).toEqual([])
    expect(await snapshot()).toEqual(before)
  })

  it('B cannot write a review state for A’s card', async () => {
    const { b, aCard, before, snapshot } = await setup()
    const result = await upsertCardStates(db, b, [state(aCard, 99)])
    expect(result).toEqual({ written: [], rejected: [aCard] })
    expect(await snapshot()).toEqual(before)
  })

  it('B cannot delete A’s deck or card', async () => {
    const { b, aDeck, aCard, before, snapshot } = await setup()
    expect(await deleteDeck(db, b, aDeck, T + 5)).toBe(false)
    expect(await deleteCard(db, b, aCard, T + 5)).toBe(false)
    expect(await snapshot()).toEqual(before)
  })

  it('the database itself refuses a card or a review state that points at another user’s data', async () => {
    const { b, aDeck, aCard } = await setup()
    // Bypassing the repo layer: the composite foreign key still blocks.
    const cardError = await db
      .insert(card)
      .values({ id: newId(), userId: b, deckId: aDeck, front: 'x', back: 'y', createdAt: T, updatedAt: T })
      .catch((e: unknown) => e)
    expect(foreignKeyFailure(cardError)).toBe(true)

    const stateError = await db
      .insert(cardState)
      .values({ ...state(aCard), userId: b })
      .catch((e: unknown) => e)
    expect(foreignKeyFailure(stateError)).toBe(true)
  })
})

describe('user foreign key (migration 0003)', () => {
  it('refuses learning data for a user that does not exist', async () => {
    const error = await upsertDecks(db, newId(), [{ id: newId(), name: 'x', createdAt: T, updatedAt: T }]).catch(
      (e: unknown) => e,
    )
    expect(foreignKeyFailure(error)).toBe(true)
  })

  it('removes all of a user’s learning data when the user is deleted, and nobody else’s', async () => {
    const { a, b, aDeck, aCard, bDeck } = await setup()
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO review_batch (id, user_id, local_day, review_count, reviews, created_at) VALUES (?, ?, '2026-12-17', 1, '[]', ?)",
      ).bind(newId(), a, T),
      env.DB.prepare("INSERT INTO daily_stat (user_id, local_day, xp, review_count) VALUES (?, '2026-12-17', 10, 1)").bind(a),
    ])
    await env.DB.prepare('DELETE FROM "user" WHERE id = ?').bind(a).run()

    const left = await readRaw(aDeck, aCard, a)
    expect([left.deck, left.card, left.states]).toEqual([[], [], []])
    for (const table of ['review_batch', 'daily_stat']) {
      const row = await env.DB.prepare(`SELECT count(*) AS n FROM ${table} WHERE user_id = ?`).bind(a).first<{ n: number }>()
      expect(row?.n).toBe(0)
    }
    expect((await listDecks(db, b)).map((d) => d.id)).toEqual([bDeck])
  })
})

describe('A’s own writes', () => {
  it('updates, then soft-deletes a deck together with its cards', async () => {
    const { a, aDeck, aCard } = await setup()
    expect(await upsertDecks(db, a, [{ id: aDeck, name: 'Renamed', createdAt: T, updatedAt: T + 1 }])).toEqual({
      written: [aDeck],
      rejected: [],
    })
    // The same review does not overwrite (the copy with the later review wins).
    expect(await upsertCardStates(db, a, [state(aCard, 2)])).toEqual({ written: [], rejected: [aCard] })
    expect(await upsertCardStates(db, a, [{ ...state(aCard, 2), lastReview: T + 1 }])).toEqual({
      written: [aCard],
      rejected: [],
    })
    expect((await listCardStates(db, a))[0]?.reps).toBe(2)

    expect(await deleteDeck(db, a, aDeck, T + 2)).toBe(true)
    expect(await listDecks(db, a)).toEqual([])
    expect(await listCards(db, a, aDeck)).toEqual([])
    // A card in a deleted deck accepts no more review states.
    expect((await upsertCardStates(db, a, [state(aCard, 3)])).rejected).toEqual([aCard])
    expect(await deleteDeck(db, a, aDeck, T + 3)).toBe(false)
  })

  it('gives each id one result when a batch repeats it, keeping the last copy', async () => {
    const { a, b, aDeck, bDeck } = await setup()
    const id = newId()
    const row = { id, front: 'q', back: 'a', createdAt: T, updatedAt: T }
    expect(await upsertCards(db, a, [{ ...row, deckId: aDeck }, { ...row, deckId: bDeck, back: 'last' }])).toEqual({
      written: [],
      rejected: [id],
    })
    expect(await upsertCards(db, a, [{ ...row, deckId: bDeck }, { ...row, deckId: aDeck, back: 'last' }])).toEqual({
      written: [id],
      rejected: [],
    })
    expect((await listCards(db, a, aDeck)).find((c) => c.id === id)?.back).toBe('last')
    expect(await listCards(db, b, bDeck)).toEqual([])
  })

  it('does not add cards to a deleted deck', async () => {
    const { a, aDeck } = await setup()
    await deleteDeck(db, a, aDeck, T + 1)
    const id = newId()
    expect(
      await upsertCards(db, a, [{ id, deckId: aDeck, front: 'q', back: 'a', createdAt: T, updatedAt: T }]),
    ).toEqual({ written: [], rejected: [id] })
  })

  it('preserves monotonic card updatedAt when deleting a deck with a newer card edit', async () => {
    const { a, aDeck, aCard } = await setup()
    await upsertCards(db, a, [{ id: aCard, deckId: aDeck, front: 'q', back: 'newer', createdAt: T, updatedAt: T + 500 }])
    expect(await deleteDeck(db, a, aDeck, T + 100)).toBe(true)
    const [row] = await db.select({ updatedAt: card.updatedAt, deletedAt: card.deletedAt }).from(card).where(eq(card.id, aCard))
    expect(row).toEqual({ updatedAt: T + 500, deletedAt: T + 500 })
    // An edit older than T + 500 cannot overwrite or restore the card.
    expect(
      (await upsertCards(db, a, [{ id: aCard, deckId: aDeck, front: 'q', back: 'stale', createdAt: T, updatedAt: T + 200 }]))
        .rejected,
    ).toEqual([aCard])
  })

  it('handles more ids than D1 allows in one statement', async () => {
    const { a, aDeck } = await setup()
    const rows = Array.from({ length: 150 }, (_, i) => ({
      id: newId(),
      deckId: aDeck,
      front: `q${i}`,
      back: `a${i}`,
      createdAt: T,
      updatedAt: T,
    }))
    expect((await upsertCards(db, a, rows)).written).toHaveLength(150)
    expect((await upsertCardStates(db, a, rows.map((r) => state(r.id)))).written).toHaveLength(150)
  })
})

describe('review batches', () => {
  it('checks the cards again when one disappears just before the write', async () => {
    const { a, aDeck, aCard } = await setup()
    const gone = newId()
    await upsertCards(db, a, [{ id: gone, deckId: aDeck, front: 'x', back: 'y', createdAt: T, updatedAt: T }])
    let calls = 0
    // Hard-delete the card between the check and the write, so the first write hits a real foreign key.
    const racing = new Proxy(db, {
      get(target, key) {
        const value = Reflect.get(target, key) as unknown
        if (key !== 'batch') return typeof value === 'function' ? value.bind(target) : value
        return async (queries: Parameters<typeof db.batch>[0]) => {
          if (calls++ === 0) await db.delete(card).where(eq(card.id, gone))
          return target.batch(queries)
        }
      },
    })
    const review = (cardId: string) =>
      ({ id: newId(), cardId, rating: 'good', mode: 'flip', scheduled: true, reviewedAt: T + 1 }) as const
    const { updatedAt: _a, ...first } = { ...state(aCard, 2), lastReview: T + 1 }
    const { updatedAt: _b, ...second } = { ...state(gone, 2), lastReview: T + 1 }
    void [_a, _b]
    const batch = {
      id: newId(),
      localDay: '2023-11-14',
      reviews: [review(aCard), review(gone)],
      states: [first, second] as Parameters<typeof recordReviewBatch>[2]['states'],
    }
    expect(await recordReviewBatch(racing, a, batch, T + 2)).toEqual({ status: 'recorded', xp: 10 })
    expect(calls).toBe(2)
    expect(await listCardStates(db, a)).toMatchObject([{ cardId: aCard, reps: 2 }])
  })
})
