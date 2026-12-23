// Import nothing here: evals/run.ts runs directly with node, so it can only read files that depend on no other file.

/** Model that makes cards from text. */
export const TEXT_MODEL = '@cf/google/gemma-4-26b-a4b-it'
export const MAX_OUTPUT_TOKENS = 8000

/** Neurons per million input/output tokens. Source: developers.cloudflare.com/workers-ai/platform/pricing (2026-12-14). */
export const NEURON_RATES: Record<string, [input: number, output: number]> = {
  '@cf/google/gemma-4-26b-a4b-it': [9_091, 27_273],
  '@cf/mistralai/mistral-small-3.1-24b-instruct': [31_876, 50_488],
  '@cf/meta/llama-4-scout-17b-16e-instruct': [24_545, 77_273],
  '@cf/qwen/qwen3.8-27b': [40_909, 290_909],
}

export function neuronCost(model: string, inputTokens: number, outputTokens: number): number {
  const rates = NEURON_RATES[model]
  if (!rates) throw new Error(`No neuron rates for ${model}`)
  return (inputTokens * rates[0] + outputTokens * rates[1]) / 1e6
}
