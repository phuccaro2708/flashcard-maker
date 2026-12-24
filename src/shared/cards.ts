import { z } from 'zod'

export const MAX_SIDE_LENGTH = 2000
export const MAX_DECK_NAME_LENGTH = 100

const side = z.string().trim().min(1).max(MAX_SIDE_LENGTH)

export const deckNameSchema = z.string().trim().min(1).max(MAX_DECK_NAME_LENGTH)
export const cardInputSchema = z.object({ front: side, back: side })

export type CardInput = z.infer<typeof cardInputSchema>

export interface Deck {
  id: string
  name: string
  createdAt: number
  updatedAt: number
}

export const MAX_QUOTE_LENGTH = 1000

/** Everything except "verified" is shown as "Not verified". */
const sourceStatusSchema = z.enum(['verified', 'not_found', 'from_image', 'edited'])

/**
 * The passage an AI card was made from. Absent means "not known here": it never erases a stored quote, because an older
 * open tab or backup sends cards without these fields. null means there is none.
 */
export const cardSourceSchema = z.object({
  sourceQuote: z.string().max(MAX_QUOTE_LENGTH).nullable().optional(),
  sourceStatus: sourceStatusSchema.nullable().optional(),
})

export type SourceStatus = z.infer<typeof sourceStatusSchema>
export type CardSource = z.infer<typeof cardSourceSchema>

export interface Card extends CardInput, CardSource {
  id: string
  deckId: string
  createdAt: number
  updatedAt: number
}

const sameText = (a: CardInput, b: CardInput) => a.front === b.front && a.back === b.back

/** The card with new text. Its quote no longer proves the answer, so it stops counting as verified. */
export function withText<T extends CardInput & CardSource>(card: T, { front, back }: CardInput): T {
  const next = { ...card, front, back }
  return card.sourceQuote && !sameText(card, next) ? { ...next, sourceStatus: 'edited' } : next
}

/** A row about to replace `current` that says nothing about its source, as in an older backup, keeps the known one. */
export function keepSource<T extends CardInput & CardSource>(row: T, current: (CardInput & CardSource) | undefined): T {
  if (row.sourceQuote !== undefined || !current?.sourceQuote) return row
  const { sourceQuote, sourceStatus } = current
  return { ...row, sourceQuote, sourceStatus: sameText(row, current) ? sourceStatus : 'edited' }
}

/** UUID v4. crypto.randomUUID is not used because it is unavailable when the app is opened over http on a home network. */
export function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6]! & 0x0f) | 0x40
  b[8] = (b[8]! & 0x3f) | 0x80
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}
