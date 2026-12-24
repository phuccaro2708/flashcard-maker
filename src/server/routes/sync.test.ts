import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import { apiErrorSchema } from '../../shared/api'
import { newId } from '../../shared/cards'
import {
  batchResultSchema,
  localDay,
  pushResultSchema,
  snapshotSchema,
  type PushBody,
  type SyncCardState,
  type SyncReview,
} from '../../shared/sync'
import { openDb } from '../db/repo'
import app from '../index'
import { AI_LIMITS, reserveAi } from '../services/quota'

const ORIGIN = 'http://localhost'
const DAY = 86_400_000

/** A new signed-in user. The email allowlist of each request holds only this user (and any added one). */
async function signedInUser(extraAllowed: string[] = []) {
  const email = `u-${newId()}@example.com`
  const testEnv = { ...env, ALLOWED_EMAILS: [email, ...extraAllowed].join(',') }
  const res = await app.request(
    `${ORIGIN}/api/auth/dev/sign-in`,
    { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ email }) },
    testEnv,
  )
  expect(res.status).toBe(200)
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ')
  const call = (path: string, init: RequestInit = {}, envOverride: Partial<Env> = {}) =>
    app.request(
      `${ORIGIN}/api${path}`,
      { ...init, headers: { cookie, 'content-type': 'application/json', ...init.headers } },
      { ...testEnv, ...envOverride },
    )
  return {
    email,
    call,
    push: async (body: PushBody) => {
      const r = await call('/sync/push', { method: 'POST', body: JSON.stringify(body) })
      expect(r.status).toBe(200)
      return pushResultSchema.parse(await r.json()).rejected
    },
    snapshot: async () => {
      const r = await call('/sync')
      expect(r.status).toBe(200)
      return snapshotSchema.parse(await r.json())
    },
    sendBatch: (batch: object) => call('/reviews', { method: 'POST', body: JSON.stringify(batch) }),
  }
}

function deckRow(t = 1_000) {
  return { id: newId(), name: 'Deck', createdAt: t, updatedAt: t }
}

function cardRow(deckId: string, t = 1_000, front = 'Q') {
  return { id: newId(), deckId, front, back: 'A', createdAt: t, updatedAt: t }
}

function state(cardId: string, lastReview: number, reps = 1): SyncCardState {
  return {
    cardId,
    due: lastReview + DAY,
    stability: 2,
    difficulty: 5,
    scheduledDays: 1,
    learningSteps: 0,
    reps,
    lapses: 0,
    state: 2,
    lastReview,
    fsrsVersion: 6,
  }
}

function review(cardId: string, reviewedAt: number, scheduled = true): SyncReview {
  return { id: newId(), cardId, rating: 'good', mode: 'flip', scheduled, reviewedAt }
}

function batch(reviews: SyncReview[], states: SyncCardState[] = [], at = reviews[0]!.reviewedAt) {
  return { id: newId(), localDay: localDay(at, 'UTC'), reviews, states }
}

async function oneCard(u: Awaited<ReturnType<typeof signedInUser>>) {
  const d = deckRow()
  const c = cardRow(d.id)
  expect(await u.push({ decks: [d], cards: [c] })).toEqual([])
  return { deck: d, card: c }
}

describe('upload from the device', () => {
  it('uploads 1,000 cards with schedules twice without duplicates', async () => {
    const u = await signedInUser()
    const d = deckRow()
    const cards = Array.from({ length: 1000 }, (_, i) => cardRow(d.id, 1_000 + i, `Q${i}`))
    const states = cards.map((c) => state(c.id, Date.now() - DAY))
    for (let round = 0; round < 2; round++) {
      await u.push({ decks: [d] })
      for (let i = 0; i < cards.length; i += 200) {
        await u.push({ cards: cards.slice(i, i + 200), cardStates: states.slice(i, i + 200) })
      }
    }
    const snap = await u.snapshot()
    expect(snap.decks.map((x) => x.id)).toEqual([d.id])
    expect(snap.cards).toHaveLength(1000)
    expect(new Set(snap.cards.map((c) => c.id)).size).toBe(1000)
    expect(snap.cardStates).toHaveLength(1000)
    expect(snap.cardStates[0]).toMatchObject({ deckId: d.id })
  })

  it('refuses more than 200 rows in one request', async () => {
    const u = await signedInUser()
    const d = deckRow()
    const res = await u.call('/sync/push', {
      method: 'POST',
      body: JSON.stringify({ cards: Array.from({ length: 201 }, () => cardRow(d.id)) }),
    })
    expect(res.status).toBe(400)
    expect(apiErrorSchema.parse(await res.json())).toEqual({ error: 'bad_request' })
  })

  it('refuses a body that is not JSON', async () => {
    const u = await signedInUser()
    expect((await u.call('/sync/push', { method: 'POST', body: '{nope' })).status).toBe(400)
  })

  it('keeps the newer copy: an old device cannot bring back a deleted card or overwrite an edit', async () => {
    const u = await signedInUser()
    const { deck, card } = await oneCard(u)
    expect(await u.push({ cards: [{ ...card, front: 'Edited', updatedAt: 3_000 }] })).toEqual([])
    expect(await u.push({ cards: [{ ...card, front: 'Old', updatedAt: 2_000 }] })).toEqual([card.id])
    expect((await u.snapshot()).cards[0]?.front).toBe('Edited')

    expect(await u.push({ deletions: [{ kind: 'card', id: card.id, deletedAt: 4_000 }] })).toEqual([])
    expect(await u.push({ cards: [{ ...card, updatedAt: 3_500 }] })).toEqual([card.id])
    expect((await u.snapshot()).cards).toEqual([])

    expect(await u.push({ deletions: [{ kind: 'deck', id: deck.id, deletedAt: 5_000 }] })).toEqual([])
    expect((await u.snapshot()).decks).toEqual([])
  })

  it('keeps the review state with the later review', async () => {
    const u = await signedInUser()
    const { card } = await oneCard(u)
    const now = Date.now()
    await u.push({ cardStates: [state(card.id, now - 1_000, 5)] })
    await u.push({ cardStates: [state(card.id, now - 5_000, 2)] })
    expect((await u.snapshot()).cardStates[0]?.reps).toBe(5)
  })
})

describe('card sources', () => {
  const source = { sourceQuote: 'The passage.', sourceStatus: 'verified' as const }

  /** One stored card with a verified quote. `send` pushes a later copy and returns what the server then holds. */
  async function quotedCard() {
    const u = await signedInUser()
    const d = deckRow()
    const c = { ...cardRow(d.id), ...source }
    await u.push({ decks: [d], cards: [c] })
    let at = c.updatedAt
    const send = async (change: Partial<NonNullable<PushBody['cards']>[number]>) => {
      const { sourceQuote: _q, sourceStatus: _s, ...plain } = c
      void _q
      void _s
      expect(await u.push({ cards: [{ ...plain, ...change, updatedAt: ++at }] })).toEqual([])
      return (await u.snapshot()).cards[0]!
    }
    return { u, c, send }
  }

  it('stores and returns the quote with its status, and nothing for a card without one', async () => {
    const { u, c } = await quotedCard()
    expect((await u.snapshot()).cards).toEqual([c])
    const plain = cardRow(c.deckId, 2_000)
    await u.push({ cards: [plain] })
    expect((await u.snapshot()).cards.find((x) => x.id === plain.id)).toEqual(plain)
  })

  it('keeps the quote when an older tab sends the card without it', async () => {
    const { send } = await quotedCard()
    expect(await send({})).toMatchObject(source)
    expect(await send({ back: 'New answer' })).toMatchObject({ ...source, back: 'New answer', sourceStatus: 'edited' })
  })

  it('does not believe "verified" once the text has changed, now or later', async () => {
    const { send } = await quotedCard()
    expect(await send({ ...source, front: 'New question' })).toMatchObject({ sourceStatus: 'edited' })
    // The same stale copy again: the text no longer differs from the stored one.
    expect(await send({ ...source, front: 'New question' })).toMatchObject({ sourceStatus: 'edited' })
  })

  it('removes the quote only when told there is none', async () => {
    const { send } = await quotedCard()
    const cleared = await send({ sourceQuote: null, sourceStatus: null })
    expect(cleared).not.toHaveProperty('sourceQuote')
    expect(cleared).not.toHaveProperty('sourceStatus')
  })

  it('does not vouch for a quote that arrives without a status', async () => {
    const u = await signedInUser()
    const d = deckRow()
    await u.push({ decks: [d], cards: [{ ...cardRow(d.id), sourceQuote: 'Unchecked.' }] })
    expect((await u.snapshot()).cards[0]).toMatchObject({ sourceStatus: 'not_found' })
  })

  it('B can neither read nor change the quote of A’s card', async () => {
    const { u, c } = await quotedCard()
    const b = await signedInUser()
    const d = deckRow()
    const stolen = { ...c, deckId: d.id, sourceQuote: 'hijacked', updatedAt: 9_000 }
    expect(await b.push({ decks: [d], cards: [stolen] })).toEqual([c.id])
    expect((await b.snapshot()).cards).toEqual([])
    expect((await u.snapshot()).cards).toEqual([c])
  })

  it('accepts the largest push a device can send', async () => {
    const u = await signedInUser()
    const d = deckRow()
    // A lone surrogate is written as \udXXX, six bytes: the most a character can take in JSON.
    const wide = '\ud800'
    const cards = Array.from({ length: 200 }, () => ({
      ...cardRow(d.id),
      front: wide.repeat(2000),
      back: wide.repeat(2000),
      sourceQuote: wide.repeat(1000),
      sourceStatus: 'from_image' as const,
    }))
    expect(JSON.stringify({ cards }).length).toBeGreaterThan(6_000_000)
    expect(await u.push({ decks: [d], cards })).toEqual([])
  })
})

describe('review batches', () => {
  it('records a batch once, so sending it again keeps XP and the schedule', async () => {
    const u = await signedInUser()
    const { card } = await oneCard(u)
    const now = Date.now()
    const b = batch([review(card.id, now - 3), review(card.id, now - 2), review(card.id, now - 1)], [state(card.id, now - 1, 3)])

    const first = await u.sendBatch(b)
    expect(first.status).toBe(200)
    expect(batchResultSchema.parse(await first.json())).toEqual({ status: 'recorded', xp: 30 })

    const again = await u.sendBatch({ ...b, states: [state(card.id, now, 9)] })
    expect(batchResultSchema.parse(await again.json())).toEqual({
      status: 'duplicate',
      xp: 30,
      recordedReviewIds: b.reviews.map((r) => r.id),
    })

    const snap = await u.snapshot()
    expect(snap.days).toEqual([{ localDay: b.localDay, xp: 30, reviewCount: 3 }])
    expect(snap.cardStates[0]?.reps).toBe(3)
  })

  it('caps XP at 500 a day but keeps counting reviews', async () => {
    const u = await signedInUser()
    const { card } = await oneCard(u)
    const now = Date.now()
    for (let i = 0; i < 2; i++) {
      const res = await u.sendBatch(batch(Array.from({ length: 50 }, (_, j) => review(card.id, now - 1000 + j)), [], now))
      expect(res.status).toBe(200)
    }
    const [day] = (await u.snapshot()).days
    expect(day).toMatchObject({ xp: 500, reviewCount: 100 })
  })

  it('still works when the AI spending cap is reached', async () => {
    const u = await signedInUser()
    const { card } = await oneCard(u)
    const now = Date.now()
    const owner = await env.DB.prepare('SELECT id FROM "user" WHERE email = ?').bind(u.email).first<{ id: string }>()
    const reserve = (neurons: number) => reserveAi(openDb(env.DB), owner!.id, newId(), neurons, now)
    expect((await reserve(AI_LIMITS.dailyNeurons)).status).toBe('reserved')
    expect((await reserve(1)).status).toBe('limit')

    expect((await u.sendBatch(batch([review(card.id, now)], [state(card.id, now)]))).status).toBe(200)
    const snap = await u.snapshot()
    expect(snap.days[0]).toMatchObject({ xp: 10 })
    expect(snap.cardStates).toHaveLength(1)
  })

  it('does not change the schedule for free practice', async () => {
    const u = await signedInUser()
    const { card } = await oneCard(u)
    const now = Date.now()
    await u.sendBatch(batch([review(card.id, now - 1, false)], [state(card.id, now - 1)]))
    const snap = await u.snapshot()
    expect(snap.cardStates).toEqual([])
    expect(snap.days[0]).toMatchObject({ xp: 10, reviewCount: 1 })
  })

  it('refuses reviews older than 7 days, from the future, or on an impossible local day', async () => {
    const u = await signedInUser()
    const { card } = await oneCard(u)
    const now = Date.now()
    expect((await u.sendBatch(batch([review(card.id, now - 7 * DAY - 60_000)]))).status).toBe(400)
    const future = await u.sendBatch(batch([review(card.id, now + 10 * 60_000)]))
    expect(future.status).toBe(400)
    expect(await future.json()).toEqual({ error: 'future_timestamp' })
    const wrongDay = { ...batch([review(card.id, now)]), localDay: localDay(now + 3 * DAY, 'UTC') }
    expect((await u.sendBatch(wrongDay)).status).toBe(400)
    expect((await u.snapshot()).days).toEqual([])
  })
})

describe('owner checks over HTTP: B cannot read or change A’s data', () => {
  it('ignores B’s writes that use A’s UUIDs', async () => {
    const a = await signedInUser()
    const b = await signedInUser()
    const { deck, card } = await oneCard(a)
    const now = Date.now()
    await a.push({ cardStates: [state(card.id, now - 10_000)] })
    const before = await a.snapshot()

    // B resends exactly A's UUIDs, with newer data.
    const rejected = await b.push({
      decks: [{ ...deck, name: 'Stolen', updatedAt: 9_999 }],
      cards: [{ ...card, front: 'Stolen', updatedAt: 9_999 }],
      cardStates: [state(card.id, now)],
      deletions: [
        { kind: 'card', id: card.id, deletedAt: 10_000 },
        { kind: 'deck', id: deck.id, deletedAt: 10_000 },
      ],
    })
    expect(rejected.sort()).toEqual([deck.id, card.id, card.id, deck.id, card.id].sort())
    const res = await b.sendBatch(batch([review(card.id, now)], [state(card.id, now, 7)]))
    expect(batchResultSchema.parse(await res.json())).toEqual({ status: 'recorded', xp: 0 })

    expect(await a.snapshot()).toEqual(before)
    const bSnap = await b.snapshot()
    expect([bSnap.decks, bSnap.cards, bSnap.cardStates, bSnap.days]).toEqual([[], [], [], []])
  })

  it('refuses B’s batch that reuses the id of A’s batch', async () => {
    const a = await signedInUser()
    const b = await signedInUser()
    const { card } = await oneCard(a)
    const now = Date.now()
    const aBatch = batch([review(card.id, now)])
    expect((await a.sendBatch(aBatch)).status).toBe(200)
    const bCard = (await oneCard(b)).card
    const res = await b.sendBatch({ ...aBatch, reviews: [review(bCard.id, now)] })
    expect(res.status).toBe(409)
    expect((await a.snapshot()).days[0]).toMatchObject({ xp: 10 })
  })

  it('cuts off sync for an email removed from the list, and answers 401 without a session', async () => {
    const u = await signedInUser()
    expect((await u.call('/sync', {}, { ALLOWED_EMAILS: 'owner@example.com' })).status).toBe(403)
    const anonymous = await app.request(`${ORIGIN}/api/sync`, {}, env)
    expect(anonymous.status).toBe(401)
  })
})

describe('time zone', () => {
  it('stores a valid IANA time zone and refuses others', async () => {
    const u = await signedInUser()
    const put = (timezone: string) => u.call('/me/timezone', { method: 'PUT', body: JSON.stringify({ timezone }) })
    expect((await put('Asia/Ho_Chi_Minh')).status).toBe(204)
    expect((await put('Nowhere/Land')).status).toBe(400)
    expect((await put('a'.repeat(300))).status).toBe(413)
    const row = await env.DB.prepare('SELECT timezone FROM "user" WHERE email = ?').bind(u.email).first<{ timezone: string }>()
    expect(row?.timezone).toBe('Asia/Ho_Chi_Minh')
  })
})
