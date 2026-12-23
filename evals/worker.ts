import { z } from 'zod'
import { askForCards, type AiRunner } from '../src/server/services/ai'
import { isQuoteInSource, MAX_AI_IMAGES, MAX_AI_TEXT, parseAiCards } from '../src/shared/aiCards'

const bodySchema = z.object({
  model: z.string().startsWith('@cf/'),
  text: z.string().max(MAX_AI_TEXT),
  images: z.array(z.string().startsWith('data:image/')).max(MAX_AI_IMAGES),
})

interface Env {
  AI: AiRunner
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== 'POST') return new Response('ready')
    // Any web page can send a POST to localhost and spend neurons. A browser always sends Origin with a POST,
    // and must ask first (preflight) when sending JSON.
    const isJson = request.headers.get('content-type')?.startsWith('application/json')
    if (request.headers.has('origin') || !isJson) return new Response('Forbidden', { status: 403 })
    const { model, text, images } = bodySchema.parse(await request.json())
    const started = Date.now()
    try {
      const answer = await askForCards(env.AI, model, { text, images })
      const parsed = parseAiCards(answer.content)
      return Response.json({
        ms: Date.now() - started,
        usage: answer.usage,
        finishReason: answer.finishReason,
        parsed: parsed !== null,
        invalid: parsed?.invalid ?? 0,
        // A source with images cannot be compared as text; it has to be checked by eye.
        cards: (parsed?.cards ?? []).map((c) => ({ ...c, quoteFound: images.length ? null : isQuoteInSource(c.quote, text) })),
        answer: parsed ? undefined : answer.content,
      })
    } catch (error) {
      return Response.json({ error: String(error) }, { status: 502 })
    }
  },
}
