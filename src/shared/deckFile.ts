import { z } from 'zod'
import { cardInputSchema, deckNameSchema, type CardInput } from './cards'
import { BACKUP_FORMAT, DECK_FORMAT } from './fileFormats'

// One deck as a file to send to someone else. It holds the text of the cards and nothing about the sender: no ids, no
// schedule, no review log, and no source quotes, which are copied from someone's material.

const VERSION = 1
/** Far above any real deck. There is no limit on the number of cards, or a deck could be sent that nobody can open. */
export const MAX_DECK_FILE_BYTES = 100_000_000

const deckFileSchema = z.object({
  format: z.literal(DECK_FORMAT),
  version: z.literal(VERSION),
  name: deckNameSchema,
  cards: z.array(cardInputSchema).min(1),
})

export interface SharedDeck {
  name: string
  cards: CardInput[]
}

export type ParsedDeckFile = { ok: true; deck: SharedDeck } | { ok: false; reason: 'invalid' | 'newer' | 'backup' }

export function serializeDeck({ name, cards }: SharedDeck): string {
  return JSON.stringify({
    format: DECK_FORMAT,
    version: VERSION,
    name,
    cards: cards.map(({ front, back }) => ({ front, back })),
  } satisfies z.input<typeof deckFileSchema>)
}

export function parseDeckFile(text: string): ParsedDeckFile {
  let json: unknown
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return { ok: false, reason: 'invalid' }
  }
  const header = z.object({ format: z.string(), version: z.number() }).safeParse(json)
  if (header.data?.format === BACKUP_FORMAT) return { ok: false, reason: 'backup' }
  if (header.data?.format === DECK_FORMAT && header.data.version > VERSION) return { ok: false, reason: 'newer' }
  const result = deckFileSchema.safeParse(json)
  if (!result.success) return { ok: false, reason: 'invalid' }
  const { name, cards } = result.data
  return { ok: true, deck: { name, cards } }
}

/**
 * A file name that Windows, macOS and phones all accept, keeping letters of every language. It has no spaces, because
 * some browsers replace them.
 */
export function deckFileName(name: string): string {
  const safe = name
    .replace(/[\p{Cc}\p{Cf}\\/:*?"<>|]+/gu, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .replace(/\s+/g, '-')
  return `${safe || 'deck'}.flashcards.json`
}
