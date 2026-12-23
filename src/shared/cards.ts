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

export interface Card extends CardInput {
  id: string
  deckId: string
  createdAt: number
  updatedAt: number
}

/** UUID v4. crypto.randomUUID is not used because it is unavailable when the app is opened over http on a home network. */
export function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6]! & 0x0f) | 0x40
  b[8] = (b[8]! & 0x3f) | 0x80
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}
