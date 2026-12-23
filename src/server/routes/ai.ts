import { and, eq, isNull, sql } from 'drizzle-orm'
import { Hono, type Context } from 'hono'
import type { z } from 'zod'
import {
  aiCardsRequestSchema,
  aiCardsResponseSchema,
  parseAiCards,
  type AiCardsResponse,
  type AiStatus,
} from '../../shared/aiCards'
import {
  MAX_IMAGE_DATA_URL,
  parseTranscript,
  transcribeRequestSchema,
  transcribeResponseSchema,
  type TranscribeResponse,
} from '../../shared/aiImages'
import { TEXT_MODEL } from '../../shared/aiModels'
import type { ApiError } from '../../shared/api'
import { explainRequestSchema, explainResponseSchema, parseExplanation, type ExplainResponse } from '../../shared/explain'
import { requireUser, type AppEnv } from '../auth/require-user'
import { openDb, type Db } from '../db/repo'
import { card, explanation } from '../db/schema'
import {
  askForCards,
  askForExplanation,
  askForTranscript,
  UnexpectedAnswerError,
  worstCaseExplainNeurons,
  worstCaseNeurons,
  worstCaseTranscribeNeurons,
  type AiRunner,
} from '../services/ai'
import { aiPercentLeft, deleteOldResults, reserveAi, settleAi } from '../services/quota'
import { readBody } from './body'

// Cards from text, transcribing text from images and card explanations. Documents and images only pass
// through here to the AI: not stored, not logged. Only results are kept for 24 hours, to be sent again after a lost connection.

/** 40,000 characters, each at most 6 bytes in JSON. */
const MAX_BODY_BYTES = 250_000
/** Two card sides, 2,000 characters each. */
const MAX_EXPLAIN_BODY_BYTES = 30_000
/** A request not finished after this long counts as stuck. */
const STALE_MS = 10 * 60_000

export const ai = new Hono<AppEnv>()

ai.get('/ai/status', requireUser, async (c) =>
  c.json<AiStatus>({ percentLeft: await aiPercentLeft(openDb(c.env.DB), Date.now()) }),
)

ai.post('/ai/cards', requireUser, async (c) => {
  const body = await readBody(c, aiCardsRequestSchema, MAX_BODY_BYTES)
  if ('error' in body) return body.error
  const request = body.data
  return charged<AiCardsResponse>(c, {
    requestId: `cards:${request.requestId}`,
    cost: worstCaseNeurons(TEXT_MODEL, request),
    schema: aiCardsResponseSchema,
    work: async () => {
      const answer = await askForCards(c.env.AI as unknown as AiRunner, TEXT_MODEL, request)
      const parsed = parseAiCards(answer.content)
      return { neurons: answer.neurons, response: parsed && { cards: parsed.cards.slice(0, request.maxCards) } }
    },
  })
})

ai.post('/ai/transcribe', requireUser, async (c) => {
  const body = await readBody(c, transcribeRequestSchema, MAX_IMAGE_DATA_URL + 200)
  if ('error' in body) return body.error
  const request = body.data
  return charged<TranscribeResponse>(c, {
    requestId: `read:${request.requestId}`,
    cost: worstCaseTranscribeNeurons(TEXT_MODEL),
    schema: transcribeResponseSchema,
    work: async () => {
      const answer = await askForTranscript(c.env.AI as unknown as AiRunner, TEXT_MODEL, request.image)
      const truncated = answer.finishReason === 'length' || undefined
      return { neurons: answer.neurons, response: { text: parseTranscript(answer.content), truncated } }
    },
  })
})

ai.post('/ai/explain', requireUser, async (c) => {
  const body = await readBody(c, explainRequestSchema, MAX_EXPLAIN_BODY_BYTES)
  if ('error' in body) return body.error
  const request = body.data
  const userId = c.get('user').id
  const db = openDb(c.env.DB)

  // Explain only the user's own card, with exactly the content they are seeing. For a card not yet uploaded
  // or just edited on the device, the client syncs and asks again.
  const [own] = await db
    .select({ front: card.front, back: card.back })
    .from(card)
    .where(and(eq(card.id, request.cardId), eq(card.userId, userId), isNull(card.deletedAt)))
  if (!own || own.front !== request.front || own.back !== request.back) {
    return c.json<ApiError>({ error: 'card_out_of_date' }, 409)
  }

  // Reopening costs nothing, even with a new requestId (page reload, another device).
  if (!request.regenerate) {
    const [saved] = await db
      .select({ text: explanation.text })
      .from(explanation)
      .where(and(eq(explanation.userId, userId), eq(explanation.cardId, request.cardId)))
    if (saved) return c.json<ExplainResponse>({ text: saved.text })
  }

  return charged<ExplainResponse>(c, {
    requestId: `explain:${request.cardId}:${request.requestId}`,
    cost: worstCaseExplainNeurons(TEXT_MODEL, request),
    schema: explainResponseSchema,
    work: async () => {
      const answer = await askForExplanation(c.env.AI as unknown as AiRunner, TEXT_MODEL, request)
      const text = parseExplanation(answer.content)
      return { neurons: answer.neurons, response: text === null ? null : { text } }
    },
    done: ({ text }) => saveExplanation(db, userId, request, text),
  })
})

/**
 * Saves the explanation only if the card is still as it was when asked: if it was edited or deleted while the AI was writing,
 * discard it, because the trigger in migration 0006 would no longer get a chance to delete it.
 */
async function saveExplanation(db: Db, userId: string, c: { cardId: string; front: string; back: string }, text: string) {
  await db.run(sql`
    INSERT INTO explanation (user_id, card_id, text, created_at)
    SELECT ${userId}, ${c.cardId}, ${text}, ${Date.now()}
    WHERE EXISTS (
      SELECT 1 FROM card
      WHERE id = ${c.cardId} AND user_id = ${userId} AND deleted_at IS NULL AND front = ${c.front} AND back = ${c.back}
    )
    ON CONFLICT (user_id, card_id) DO UPDATE SET text = excluded.text, created_at = excluded.created_at`)
}

interface ChargedCall<T> {
  requestId: string
  /** Worst-case cost, reserved before calling the AI. */
  cost: number
  /** Validates the stored result when the same requestId is sent again. */
  schema: z.ZodType<T>
  /** Calls the AI. A null response means the AI answered in the wrong shape. */
  work: () => Promise<{ neurons: number; response: T | null }>
  /** Runs after the cost has been settled. */
  done?: (response: T) => Promise<void>
}

/** Reserves the cost, calls the AI, then adjusts to the real number. Resending the same requestId does not call the AI again. */
async function charged<T>(c: Context<AppEnv>, call: ChargedCall<T>): Promise<Response> {
  const db = openDb(c.env.DB)
  const now = Date.now()
  await deleteOldResults(db, now)

  const reservation = await reserveAi(db, c.get('user').id, call.requestId, call.cost, now)
  if (reservation.status === 'limit') {
    return c.json<ApiError>({ error: reservation.period === 'day' ? 'ai_limit_day' : 'ai_limit_month' }, 429)
  }
  if (reservation.status === 'duplicate') {
    if (reservation.result) {
      let json: unknown
      try {
        json = JSON.parse(reservation.result)
      } catch {
        return c.json<ApiError>({ error: 'conflict' }, 409)
      }
      const parsed = call.schema.safeParse(json)
      return parsed.success ? c.json(parsed.data) : c.json<ApiError>({ error: 'conflict' }, 409)
    }
    const running = reservation.state === 'reserved' && now - reservation.createdAt < STALE_MS
    return running ? c.json<ApiError>({ error: 'conflict' }, 409) : failed(c)
  }

  const job = run(db, reservation.id, call)
  // If the browser loses the connection midway, still finish and save the result, so resending the same requestId gets it.
  c.executionCtx.waitUntil(job)
  const response = await job
  return response ? c.json(response) : failed(c)
}

const failed = (c: Context<AppEnv>) => c.json<ApiError>({ error: 'ai_failed' }, 502)

async function run<T>(db: Db, id: string, call: ChargedCall<T>): Promise<T | null> {
  let outcome: Awaited<ReturnType<ChargedCall<T>['work']>>
  try {
    outcome = await call.work()
  } catch (error) {
    // Log only the name and error code: the provider's message may contain document content.
    console.error('AI call failed:', error instanceof Error ? error.name : 'unknown', /\b\d{4}\b/.exec(String(error))?.[0])
    // An AI error is refunded; a wrongly shaped answer keeps the reserved number.
    await settleAi(db, id, { status: 'failed', neurons: error instanceof UnexpectedAnswerError ? undefined : 0 })
    return null
  }
  if (!outcome.response) {
    await settleAi(db, id, { status: 'failed', neurons: outcome.neurons })
    return null
  }
  await settleAi(db, id, { status: 'done', neurons: outcome.neurons, result: JSON.stringify(outcome.response) })
  try {
    await call.done?.(outcome.response)
  } catch (error) {
    // Already charged and a result exists: still return it to the user, only the saving is lost.
    console.error('Saving AI result failed:', error instanceof Error ? error.name : 'unknown')
  }
  return outcome.response
}
