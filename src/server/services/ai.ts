import { z } from 'zod'
import { AI_CARDS_PROMPT, cardsMessage } from '../../shared/aiCards'
import { TRANSCRIBE_PROMPT } from '../../shared/aiImages'
import { MAX_OUTPUT_TOKENS, neuronCost } from '../../shared/aiModels'
import { EXPLAIN_MAX_TOKENS, EXPLAIN_PROMPT, explainMessage } from '../../shared/explain'

// The only place that calls the AI. Changing provider means editing only this file. evals/worker.ts uses it too,
// so quality measurements are always of the code that runs in the app.

export interface AiRunner {
  run(model: string, input: unknown): Promise<unknown>
}

export interface CardsInput {
  text: string
  /** Images as data URLs. Used only by evals: the app transcribes text from images first (askForTranscript), then makes cards. */
  images?: string[]
  maxCards?: number
}

const answerSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }), finish_reason: z.string().nullish() })).min(1),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }),
})

/** The AI answered, but in the wrong shape, so the cost is unknown. Any other error means the AI did not answer. */
export class UnexpectedAnswerError extends Error {
  override name = 'UnexpectedAnswerError'
}

/** Call only after the cost has been reserved (services/quota.ts). */
export function askForCards(ai: AiRunner, model: string, { text, images = [], maxCards }: CardsInput) {
  return ask(ai, model, {
    system: AI_CARDS_PROMPT,
    content: [
      { type: 'text', text: cardsMessage(text, maxCards) },
      ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
    ],
    maxTokens: MAX_OUTPUT_TOKENS,
  })
}

/** Explanation for a card. Call only after the cost has been reserved. */
export function askForExplanation(ai: AiRunner, model: string, { front, back }: { front: string; back: string }) {
  return ask(ai, model, {
    system: EXPLAIN_PROMPT,
    content: [{ type: 'text', text: explainMessage(front, back) }],
    maxTokens: EXPLAIN_MAX_TOKENS,
  })
}

/** Transcribes the text in one image. Call only after the cost has been reserved. */
export function askForTranscript(ai: AiRunner, model: string, image: string) {
  return ask(ai, model, {
    system: TRANSCRIBE_PROMPT,
    content: [{ type: 'image_url', image_url: { url: image } }],
    maxTokens: TRANSCRIBE_MAX_TOKENS,
  })
}

async function ask(
  ai: AiRunner,
  model: string,
  { system, content, maxTokens }: { system: string; content: unknown[]; maxTokens: number },
) {
  const raw = await ai.run(model, {
    messages: [
      { role: 'system', content: system },
      { role: 'user', content },
    ],
    max_tokens: maxTokens,
    temperature: 0.2,
    // Mistral has no reasoning mode and errors if it receives this option.
    ...(model.includes('/mistral') ? {} : { chat_template_kwargs: { enable_thinking: false } }),
  })
  const answer = answerSchema.safeParse(raw)
  if (!answer.success) throw new UnexpectedAnswerError()
  const { choices, usage } = answer.data
  return {
    content: choices[0]!.message.content ?? '',
    finishReason: choices[0]!.finish_reason ?? null,
    usage,
    neurons: neuronCost(model, usage.prompt_tokens, usage.completion_tokens),
  }
}

/** A dense page of text needs about 1,000 tokens; leaves ample room for Vietnamese and two-column pages. */
const TRANSCRIBE_MAX_TOKENS = 4000
/** Gemma counts about 300 tokens for a 1,200 px image (measured 2026-12-21); the ceiling is set much higher. */
const IMAGE_TOKENS = 1500

/** Highest possible cost of one image transcription. */
export function worstCaseTranscribeNeurons(model: string): number {
  const bytes = new TextEncoder().encode(TRANSCRIBE_PROMPT).length
  return neuronCost(model, bytes + IMAGE_TOKENS + TEMPLATE_TOKENS, TRANSCRIBE_MAX_TOKENS)
}

/** Chat template that the model adds around the messages. */
const TEMPLATE_TOKENS = 200

/** Highest possible cost of a text-only request. Every token is at least one byte, so the byte count is a ceiling on the token count. */
export function worstCaseNeurons(model: string, { text, maxCards }: CardsInput): number {
  const bytes = new TextEncoder().encode(AI_CARDS_PROMPT + cardsMessage(text, maxCards)).length
  return neuronCost(model, bytes + TEMPLATE_TOKENS, MAX_OUTPUT_TOKENS)
}

/** Highest possible cost of one explanation. */
export function worstCaseExplainNeurons(model: string, { front, back }: { front: string; back: string }): number {
  const bytes = new TextEncoder().encode(EXPLAIN_PROMPT + explainMessage(front, back)).length
  return neuronCost(model, bytes + TEMPLATE_TOKENS, EXPLAIN_MAX_TOKENS)
}
