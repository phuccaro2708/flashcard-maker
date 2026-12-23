import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TRANSCRIBE_PROMPT, transcribeResponseSchema } from '../../shared/aiImages'
import { newId } from '../../shared/cards'
import { fakeJpeg } from '../../shared/fakeJpeg'
import { openDb } from '../db/repo'
import { aiUsage } from '../db/schema'
import app from '../index'

// The AI is always fake: tests never call the real AI.

const ORIGIN = 'http://localhost'
const db = openDb(env.DB)
/** 1,000 input and 1,000 output tokens of Gemma: 9.091 + 27.273. */
const REAL_COST = 37
const answer = (content: string) => ({
  choices: [{ message: { content }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 1_000, completion_tokens: 1_000 },
})

beforeEach(async () => {
  await db.delete(aiUsage)
})
afterEach(() => {
  vi.restoreAllMocks()
})

/** A new signed-in user, with a fake AI. */
async function signedIn(run: (model: string, input: unknown) => Promise<unknown>) {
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
  return {
    ask,
    read: async (body: object = {}) => {
      const ctx = createExecutionContext()
      const r = await app.request(
        `${ORIGIN}/api/ai/transcribe`,
        {
          method: 'POST',
          headers: { cookie, 'content-type': 'application/json' },
          body: JSON.stringify({ requestId: newId(), image: fakeJpeg(900, 1200), ...body }),
        },
        testEnv,
        ctx,
      )
      await waitOnExecutionContext(ctx)
      return { status: r.status, body: await r.json<unknown>() }
    },
  }
}

const rows = () => db.select().from(aiUsage)

describe('reading the text in an image', () => {
  it('sends the image as data, returns the text and charges the real cost', async () => {
    const u = await signedIn(() => Promise.resolve(answer('```\nCells are alive.\n```')))
    const image = fakeJpeg(1200, 900)
    expect(await u.read({ image })).toEqual({ status: 200, body: { text: 'Cells are alive.' } })
    expect(u.ask.mock.calls[0]![1]).toMatchObject({
      messages: [
        { role: 'system', content: TRANSCRIBE_PROMPT },
        { role: 'user', content: [{ type: 'image_url', image_url: { url: image } }] },
      ],
    })
    const [row] = await rows()
    expect(row).toMatchObject({ status: 'done', actualNeurons: REAL_COST })
    expect(row!.reservedNeurons).toBeGreaterThan(REAL_COST)
    expect(row!.reservedNeurons).toBeLessThan(200)
  })

  it('says when the model ran out of room', async () => {
    const u = await signedIn(() =>
      Promise.resolve({ ...answer('Cells'), choices: [{ message: { content: 'Cells' }, finish_reason: 'length' }] }),
    )
    expect((await u.read()).body).toEqual({ text: 'Cells', truncated: true })
  })

  it('sent again returns the same text without asking the AI twice', async () => {
    const u = await signedIn(() => Promise.resolve(answer('')))
    const requestId = newId()
    const first = await u.read({ requestId })
    expect(transcribeResponseSchema.parse(first.body)).toEqual({ text: '' })
    expect(await u.read({ requestId })).toEqual(first)
    expect(u.ask).toHaveBeenCalledTimes(1)
  })

  it('refuses a large, wrong or oversized image before spending anything', async () => {
    const u = await signedIn(() => Promise.resolve(answer('x')))
    expect((await u.read({ image: fakeJpeg(1600, 900) })).status).toBe(400)
    expect((await u.read({ image: 'https://example.com/a.jpg' })).status).toBe(400)
    expect((await u.read({ image: `data:image/jpeg;base64,${'A'.repeat(2_000_300)}` })).status).toBe(413)
    expect(u.ask).not.toHaveBeenCalled()
    expect(await rows()).toHaveLength(0)
  })

  it('costs nothing when the AI fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const u = await signedIn(() => Promise.reject(new Error('3040: busy')))
    expect(await u.read()).toEqual({ status: 502, body: { error: 'ai_failed' } })
    expect((await rows())[0]).toMatchObject({ status: 'failed', actualNeurons: 0 })
  })

  it('needs a signed-in user', async () => {
    const res = await app.request(
      `${ORIGIN}/api/ai/transcribe`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
      env,
    )
    expect(res.status).toBe(401)
  })
})
