import { aiCardsResponseSchema, aiStatusSchema, type AiCard, type AiCardsRequest } from '../shared/aiCards'
import { transcribeResponseSchema, type TranscribeRequest, type TranscribeResponse } from '../shared/aiImages'
import { apiErrorSchema, type ApiError } from '../shared/api'
import { explainResponseSchema, type ExplainRequest } from '../shared/explain'

/** outOfDate: the card on the server still differs from the one on screen after syncing. */
export type AiProblem = 'limitDay' | 'limitMonth' | 'failed' | 'busy' | 'offline' | 'signedOut' | 'outOfDate'
export type AiOutcome = { cards: AiCard[] } | { problem: AiProblem }

/** Percent of today's AI quota left. null: not signed in or the server cannot be asked, so no AI section is shown. */
export async function fetchAiPercentLeft(): Promise<number | null> {
  try {
    const res = await fetch('/api/ai/status', { credentials: 'same-origin' })
    return res.ok ? aiStatusSchema.parse(await res.json()).percentLeft : null
  } catch {
    return null
  }
}

/** On 'offline' or 'busy', resend with the same requestId: the server returns the existing result at no extra use. */
export async function requestAiCards(request: AiCardsRequest): Promise<AiOutcome> {
  try {
    const res = await fetch('/api/ai/cards', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    })
    if (res.status === 401 || res.status === 403) return { problem: 'signedOut' }
    const body: unknown = await res.json().catch(() => null)
    if (res.ok) {
      const parsed = aiCardsResponseSchema.safeParse(body)
      return parsed.success ? parsed.data : { problem: 'failed' }
    }
    return { problem: problemOf(apiErrorSchema.safeParse(body).data?.error) }
  } catch {
    return { problem: 'offline' }
  }
}

export type TranscriptOutcome = TranscribeResponse | { problem: AiProblem }

/** The text in one image. As with requestAiCards, resend with the same requestId on 'offline' or 'busy'. */
export async function requestTranscript(request: TranscribeRequest): Promise<TranscriptOutcome> {
  try {
    const res = await fetch('/api/ai/transcribe', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    })
    if (res.status === 401 || res.status === 403) return { problem: 'signedOut' }
    const body: unknown = await res.json().catch(() => null)
    if (res.ok) {
      const parsed = transcribeResponseSchema.safeParse(body)
      return parsed.success ? parsed.data : { problem: 'failed' }
    }
    return { problem: problemOf(apiErrorSchema.safeParse(body).data?.error) }
  } catch {
    return { problem: 'offline' }
  }
}

function problemOf(error: ApiError['error'] | undefined): AiProblem {
  if (error === 'ai_limit_day') return 'limitDay'
  if (error === 'ai_limit_month') return 'limitMonth'
  if (error === 'card_out_of_date') return 'outOfDate'
  return error === 'conflict' ? 'busy' : 'failed'
}

export type ExplainOutcome = { text: string } | { problem: AiProblem }

/**
 * The explanation of one card. The server returns an existing one for free; `regenerate` costs one use.
 * If the server's card does not match yet (just created or edited on this device), sync the change and ask once more.
 */
export async function requestExplanation(
  card: { id: string; front: string; back: string },
  { requestId, regenerate }: { requestId: string; regenerate: boolean },
  sync: () => Promise<unknown>,
): Promise<ExplainOutcome> {
  const body: ExplainRequest = { requestId, cardId: card.id, front: card.front, back: card.back, regenerate }
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch('/api/ai/explain', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (res.status === 401 || res.status === 403) return { problem: 'signedOut' }
      const json: unknown = await res.json().catch(() => null)
      if (res.ok) {
        const parsed = explainResponseSchema.safeParse(json)
        return parsed.success ? parsed.data : { problem: 'failed' }
      }
      const error = apiErrorSchema.safeParse(json).data?.error
      if (error === 'card_out_of_date' && attempt === 0) {
        await sync()
        continue
      }
      return { problem: problemOf(error) }
    } catch {
      return { problem: 'offline' }
    }
  }
}
