import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiErrorSchema } from '../../shared/api'
import { newId } from '../../shared/cards'
import { EXPLAIN_PROMPT, explainResponseSchema } from '../../shared/explain'
import { deleteCard, deleteDeck, openDb, upsertCards, upsertDecks } from '../db/repo'
import { aiUsage, explanation, user } from '../db/schema'
import app from '../index'

// AI explanations. The AI is always fake: tests never call the real AI.

const ORIGIN = 'http://localhost'
const db = openDb(env.DB)
const FRONT = 'What makes energy in a cell?'
const BACK = 'Mitochondria'
const answer = (content: string) => ({
  choices: [{ message: { content }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 300, completion_tokens: 200 },
})

beforeEach(async () => {
  await db.delete(aiUsage)
})
afterEach(() => {
  vi.restoreAllMocks()
})

/** A new signed-in user with one deck holding one card on the server, and a fake AI. */
async function signedIn(run: (model: string, input: unknown) => Promise<unknown> = () => Promise.resolve(answer('Because.'))) {
  const email = `u-${newId()}@example.com`
  const ask = vi.fn(run)
  const testEnv = { ...env, ALLOWED_EMAILS: email, AI: { run: ask } as unknown as Ai }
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
  const [me] = await db.select({ id: user.id }).from(user).where(eq(user.email, email))
  const userId = me!.id
  const deckId = newId()
  const cardId = newId()
  await upsertDecks(db, userId, [{ id: deckId, name: 'Bio', createdAt: 1, updatedAt: 1 }])
  await upsertCards(db, userId, [{ id: cardId, deckId, front: FRONT, back: BACK, createdAt: 1, updatedAt: 1 }])
  return {
    ask,
    userId,
    deckId,
    cardId,
    explain: async (body: object = {}) => {
      const ctx = createExecutionContext()
      const r = await app.request(
        `${ORIGIN}/api/ai/explain`,
        {
          method: 'POST',
          headers: { cookie, 'content-type': 'application/json' },
          body: JSON.stringify({ requestId: newId(), cardId, front: FRONT, back: BACK, ...body }),
        },
        testEnv,
        ctx,
      )
      await waitOnExecutionContext(ctx)
      return { status: r.status, body: await r.json<unknown>() }
    },
    saved: () =>
      db.select().from(explanation).where(and(eq(explanation.userId, userId), eq(explanation.cardId, cardId))),
  }
}

const errorOf = (body: unknown) => apiErrorSchema.parse(body).error

describe('explaining a card', () => {
  it('returns the explanation, saves it and charges once', async () => {
    const u = await signedIn(() => Promise.resolve(answer('Mitochondria turn food into ATP.')))
    expect(await u.explain()).toEqual({ status: 200, body: { text: 'Mitochondria turn food into ATP.' } })
    expect(await u.saved()).toHaveLength(1)
    expect(await db.select().from(aiUsage)).toHaveLength(1)
  })

  it('opening it again costs nothing, even with a new requestId', async () => {
    const u = await signedIn()
    await u.explain()
    const again = await u.explain()
    expect(again).toEqual({ status: 200, body: { text: 'Because.' } })
    expect(u.ask).toHaveBeenCalledTimes(1)
    expect(await db.select().from(aiUsage)).toHaveLength(1)
  })

  it('making it again costs one more turn and replaces the old one', async () => {
    let n = 0
    const u = await signedIn(() => Promise.resolve(answer(`Version ${++n}`)))
    await u.explain()
    expect((await u.explain({ regenerate: true })).body).toEqual({ text: 'Version 2' })
    expect(await db.select().from(aiUsage)).toHaveLength(2)
    expect((await u.explain()).body).toEqual({ text: 'Version 2' })
    expect(u.ask).toHaveBeenCalledTimes(2)
  })

  it('sent again with the same requestId after a lost connection does not ask the AI twice', async () => {
    const u = await signedIn()
    const requestId = newId()
    await u.explain({ requestId, regenerate: true })
    expect((await u.explain({ requestId, regenerate: true })).body).toEqual({ text: 'Because.' })
    expect(u.ask).toHaveBeenCalledTimes(1)
  })

  it('wraps the card as data and asks for a short answer', async () => {
    const u = await signedIn()
    await u.explain()
    const input = u.ask.mock.calls[0]![1] as { messages: { content: unknown }[]; max_tokens: number; tools?: unknown }
    expect(input.messages[0]!.content).toBe(EXPLAIN_PROMPT)
    expect(input.tools).toBeUndefined()
    expect(input.max_tokens).toBeLessThanOrEqual(800)
    const { text } = (input.messages[1]!.content as { text: string }[])[0]!
    expect(text).toContain(`<question>\n${FRONT}\n</question>`)
  })
})

describe('editing the card removes the old explanation', () => {
  it('when an edit arrives through sync', async () => {
    const u = await signedIn()
    await u.explain()
    await upsertCards(db, u.userId, [{ id: u.cardId, deckId: u.deckId, front: FRONT, back: 'Mitochondrion', createdAt: 1, updatedAt: 2 }])
    expect(await u.saved()).toHaveLength(0)
  })

  it('but not when only the time changes', async () => {
    const u = await signedIn()
    await u.explain()
    await upsertCards(db, u.userId, [{ id: u.cardId, deckId: u.deckId, front: FRONT, back: BACK, createdAt: 1, updatedAt: 2 }])
    expect(await u.saved()).toHaveLength(1)
  })

  it('when the card or its deck is deleted', async () => {
    const a = await signedIn()
    await a.explain()
    await deleteCard(db, a.userId, a.cardId, 5)
    expect(await a.saved()).toHaveLength(0)

    const b = await signedIn()
    await b.explain()
    await deleteDeck(db, b.userId, b.deckId, 5)
    expect(await b.saved()).toHaveLength(0)
  })

  it('a device still showing the old text is told to sync, and nothing is spent', async () => {
    const u = await signedIn()
    await u.explain()
    await upsertCards(db, u.userId, [{ id: u.cardId, deckId: u.deckId, front: FRONT, back: 'ATP', createdAt: 1, updatedAt: 2 }])
    const res = await u.explain()
    expect(res.status).toBe(409)
    expect(errorOf(res.body)).toBe('card_out_of_date')
    expect(u.ask).toHaveBeenCalledTimes(1)
    // After syncing, the new card content needs a new explanation.
    expect((await u.explain({ back: 'ATP' })).status).toBe(200)
    expect(u.ask).toHaveBeenCalledTimes(2)
  })
})

describe('refuses', () => {
  it('a card that is not on the server yet', async () => {
    const u = await signedIn()
    const res = await u.explain({ cardId: newId() })
    expect(res.status).toBe(409)
    expect(u.ask).not.toHaveBeenCalled()
  })

  it("another user's card, even with its id and text", async () => {
    const owner = await signedIn()
    const other = await signedIn()
    const res = await other.explain({ cardId: owner.cardId })
    expect(errorOf(res.body)).toBe('card_out_of_date')
    expect(other.ask).not.toHaveBeenCalled()
  })

  it('bad input before spending anything', async () => {
    const u = await signedIn()
    expect((await u.explain({ cardId: 'not-a-uuid' })).status).toBe(400)
    expect((await u.explain({ front: '' })).status).toBe(400)
    expect(u.ask).not.toHaveBeenCalled()
  })

  it('an empty answer, keeping what it cost and saving nothing', async () => {
    const u = await signedIn(() => Promise.resolve(answer('   ')))
    const res = await u.explain()
    expect(errorOf(res.body)).toBe('ai_failed')
    expect(await u.saved()).toHaveLength(0)
    const [row] = await db.select().from(aiUsage)
    expect(row).toMatchObject({ status: 'failed' })
  })
})

it('an AI error costs nothing and saves nothing', async () => {
  const u = await signedIn(() => Promise.reject(new Error('3040 capacity')))
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const res = await u.explain()
  expect(res.status).toBe(502)
  expect(await u.saved()).toHaveLength(0)
  const [row] = await db.select().from(aiUsage)
  expect(row).toMatchObject({ status: 'failed', actualNeurons: 0 })
})

it('the explanation reaching the browser is plain, limited text', async () => {
  const u = await signedIn(() => Promise.resolve(answer(`**Bold** <b>x</b> ${'y'.repeat(5_000)}`)))
  const { body } = await u.explain()
  const { text } = explainResponseSchema.parse(body)
  expect(text.startsWith('Bold <b>x</b>')).toBe(true)
  expect(text.length).toBeLessThanOrEqual(3000)
})
